/**
 * 自写的静态文件处理：只提供网页产物目录里的文件，带单页应用回退，挡住路径穿越。
 * 不用 @hono/node-server/serve-static：它把相对的 root 相对于启动目录解析，行为不好测。
 */
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import type { MiddlewareHandler } from "hono";
import type { ApiErrorCode } from "../shared/api/schemas.js";
import {
  CACHE_CONTROL_NO_CACHE,
  CACHE_CONTROL_NO_STORE,
  DEFAULT_CONTENT_TYPE,
  ERROR_CODES,
  HEADER_ALLOW,
  HEADER_CACHE_CONTROL,
  HEADER_CONTENT_LENGTH,
  HEADER_CONTENT_TYPE,
  HTTP_STATUS,
  INDEX_FILE,
  MESSAGES,
  STATIC_CONTENT_TYPES,
  STATIC_METHODS,
  TEXT_CONTENT_TYPE,
} from "./constants.js";
import { errorResponse, isApiPath } from "./security.js";

/** 拒绝结果：路径不合法或试图离开产物目录。 */
interface StaticRejection {
  readonly kind: "rejected";
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly message: string;
}

/** 一个请求路径最终对应什么。 */
export type StaticResolution =
  /** 产物目录里的普通文件（含目录的 index.html）。 */
  | { readonly kind: "file"; readonly file: string }
  /** 文件不存在，回退到产物目录的 index.html（单页应用）。 */
  | { readonly kind: "spa"; readonly file: string }
  /** 产物目录不存在或没有 index.html：网页端还没有构建。 */
  | { readonly kind: "not-built" }
  | StaticRejection;

const NULL_CHARACTER = "\0";
const BACKSLASH = "\\";
const SEGMENT_CURRENT = ".";
const SEGMENT_PARENT = "..";

type PathCheck =
  | { readonly ok: true; readonly segments: readonly string[] }
  | { readonly ok: false; readonly rejection: StaticRejection };

/** 文件不存在的错误码；其它错误（权限等）照常抛出，由兜底错误处理接住。 */
function isMissingError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** Windows 上文件名不区分大小写，比较时统一转成小写。 */
function normalizeForCompare(path: string): string {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

/** candidate 是否在 root 之内（含 root 自身）；按路径段比较，..foo 这样的文件名不会被误判。 */
function isWithin(root: string, candidate: string): boolean {
  const relativePath = relative(normalizeForCompare(root), normalizeForCompare(candidate));
  if (relativePath === "") return true;
  return relativePath !== SEGMENT_PARENT && !relativePath.startsWith(`${SEGMENT_PARENT}${sep}`) && !isAbsolute(relativePath);
}

/** 路径逃逸的拒绝结果；出现 `..` 段和真实路径落在产物目录之外共用这一处。 */
function pathEscape(): StaticRejection {
  return { kind: "rejected", status: HTTP_STATUS.forbidden, code: ERROR_CODES.forbidden, message: MESSAGES.pathEscape };
}

/**
 * 路径处理的前半段（纯函数，不碰文件系统）：
 * 拒绝空字节 → decodeURIComponent（失败 400）→ 拒绝反斜杠（400）→ 按 / 切段，丢掉空段和 `.`，出现 `..` 直接拒绝（403）。
 */
function checkStaticPath(rawPath: string): PathCheck {
  const badRequest: PathCheck = {
    ok: false,
    rejection: { kind: "rejected", status: HTTP_STATUS.badRequest, code: ERROR_CODES.bad_request, message: MESSAGES.badPath },
  };
  if (rawPath.includes(NULL_CHARACTER)) return badRequest;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return badRequest;
  }
  if (decoded.includes(NULL_CHARACTER) || decoded.includes(BACKSLASH)) return badRequest;
  const segments: string[] = [];
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === SEGMENT_CURRENT) continue;
    if (segment === SEGMENT_PARENT) return { ok: false, rejection: pathEscape() };
    segments.push(segment);
  }
  return { ok: true, segments };
}

/** 取真实路径并判断类型；不存在时返回 null，其它错误照常抛出。 */
async function locate(file: string): Promise<{ real: string; kind: "file" | "directory" | "other" } | null> {
  try {
    const real = await realpath(file);
    const stats = await stat(real);
    return { real, kind: stats.isDirectory() ? "directory" : stats.isFile() ? "file" : "other" };
  } catch (error) {
    if (isMissingError(error)) return null;
    throw error;
  }
}

/**
 * 把请求路径解析成产物目录内的目标。任何情况下都不会返回产物目录之外的文件：
 * 先做纯路径检查，再逐级用 fs.realpath 取真实路径，任何一级（目录联接、符号链接也算）落在产物目录之外都拒绝，
 * 哪怕最终文件不存在——这样也不会暴露外面文件是否存在。
 */
export async function resolveStaticTarget(webDir: string, rawPath: string): Promise<StaticResolution> {
  const check = checkStaticPath(rawPath);
  if (!check.ok) return check.rejection;

  const webRoot = await locate(webDir);
  if (webRoot === null || webRoot.kind !== "directory") return { kind: "not-built" };
  const spa = (index: string): StaticResolution => ({ kind: "spa", file: index });

  const index = await locate(join(webRoot.real, INDEX_FILE));
  if (index === null || index.kind !== "file") return { kind: "not-built" };
  if (!isWithin(webRoot.real, index.real)) return pathEscape();

  if (check.segments.length === 0) return { kind: "file", file: index.real };

  let current = webRoot.real;
  for (const [i, segment] of check.segments.entries()) {
    const isLast = i === check.segments.length - 1;
    const entry = await locate(join(current, segment));
    if (entry === null) return spa(index.real);
    if (!isWithin(webRoot.real, entry.real)) return pathEscape();
    if (entry.kind !== "directory") return isLast && entry.kind === "file" ? { kind: "file", file: entry.real } : spa(index.real);
    // 是目录：继续往下走；最后一级是目录就找它里面的 index.html。
    current = entry.real;
    if (isLast) {
      const nestedIndex = await locate(join(current, INDEX_FILE));
      if (nestedIndex === null) return spa(index.real);
      if (!isWithin(webRoot.real, nestedIndex.real)) return pathEscape();
      return nestedIndex.kind === "file" ? { kind: "file", file: nestedIndex.real } : spa(index.real);
    }
  }
  return spa(index.real);
}

function contentTypeFor(file: string): string {
  return STATIC_CONTENT_TYPES[extname(file).toLowerCase()] ?? DEFAULT_CONTENT_TYPE;
}

/** 读文件返回；HEAD 返回同样的响应头、不带正文；index.html 加 Cache-Control: no-cache。 */
async function fileResponse(file: string, method: string): Promise<Response> {
  const body = await readFile(file);
  const headers: Record<string, string> = {
    [HEADER_CONTENT_TYPE]: contentTypeFor(file),
    [HEADER_CONTENT_LENGTH]: String(body.length),
  };
  if (basename(file) === INDEX_FILE) headers[HEADER_CACHE_CONTROL] = CACHE_CONTROL_NO_CACHE;
  return new Response(method === "HEAD" ? null : body, { status: HTTP_STATUS.ok, headers });
}

function notBuiltResponse(method: string): Response {
  return new Response(method === "HEAD" ? null : MESSAGES.webNotBuilt, {
    status: HTTP_STATUS.notFound,
    headers: { [HEADER_CONTENT_TYPE]: TEXT_CONTENT_TYPE, [HEADER_CACHE_CONTROL]: CACHE_CONTROL_NO_STORE },
  });
}

/**
 * 静态资源的中间件：只处理 GET 和 HEAD，其他方法 405；接口路径交给后面的路由（不在产物目录里找文件）。
 * 路径从请求地址的原始路径段取（仍是百分号编码的形态），只解码一次；不用 c.req.path，它已经被部分解码过。
 */
export function staticFilesMiddleware(webDir: string): MiddlewareHandler {
  return async (c, next) => {
    if (isApiPath(c.req.path)) return next();
    const method = c.req.method.toUpperCase();
    if (!(STATIC_METHODS as readonly string[]).includes(method)) {
      return errorResponse(HTTP_STATUS.methodNotAllowed, ERROR_CODES.method_not_allowed, MESSAGES.methodNotAllowed, {
        [HEADER_ALLOW]: STATIC_METHODS.join(", "),
      });
    }
    const target = await resolveStaticTarget(webDir, new URL(c.req.url).pathname);
    if (target.kind === "rejected") return errorResponse(target.status, target.code, target.message);
    if (target.kind === "not-built") return notBuiltResponse(method);
    return fileResponse(target.file, method);
  };
}
