/**
 * 本机服务的安全基线：Host 校验（挡 DNS 重绑定）、启动令牌校验、统一的错误响应。
 * 接口前缀、受保护的路径根、令牌头名、401 和错误体 schema 都来自 ../shared/api，这里不重复定义。
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { z } from "zod";
import { API_ROOT, HTTP_STATUS_UNAUTHORIZED, TOKEN_HEADER } from "../shared/api/protocol.js";
import { ApiErrorResponseSchema, type ApiErrorCode } from "../shared/api/schemas.js";
import {
  ALLOWED_HOSTNAMES,
  ERROR_CODES,
  HEADER_CACHE_CONTROL,
  HEADER_CONTENT_TYPE,
  HEADER_HOST,
  HTTP_STATUS,
  JSON_CONTENT_TYPE,
  CACHE_CONTROL_NO_STORE,
  MESSAGES,
} from "./constants.js";

/**
 * Host 头只接受 `<允许的主机名>:<本服务端口>`，主机名不区分大小写。
 * 缺少 Host、不带端口、端口对不上、带路径或其它写法一律不接受。
 */
export function isAllowedHost(hostHeader: string | undefined, port: number): boolean {
  if (hostHeader === undefined) return false;
  const separator = hostHeader.lastIndexOf(":");
  if (separator === -1) return false;
  const hostname = hostHeader.slice(0, separator).toLowerCase();
  const portText = hostHeader.slice(separator + 1);
  return ALLOWED_HOSTNAMES.includes(hostname) && portText === String(port);
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * 恒定时间比较启动令牌：两边各自先做 SHA-256（摘要长度固定），再 timingSafeEqual。
 * 长度不同的输入也不会抛错；缺少令牌一律为 false。
 */
export function tokenMatches(expected: string, provided: string | undefined): boolean {
  if (provided === undefined) return false;
  return timingSafeEqual(sha256(expected), sha256(provided));
}

/** 响应体先经共享 schema 校验再序列化发出；接口响应一律不缓存。 */
export function jsonResponse(
  schema: z.ZodTypeAny,
  payload: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  const validated = schema.parse(payload);
  return new Response(JSON.stringify(validated), {
    status,
    headers: {
      [HEADER_CONTENT_TYPE]: JSON_CONTENT_TYPE,
      [HEADER_CACHE_CONTROL]: CACHE_CONTROL_NO_STORE,
      ...headers,
    },
  });
}

/** 统一的错误响应；响应体经共享的 ApiErrorResponseSchema 校验。 */
export function errorResponse(
  status: number,
  code: ApiErrorCode,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse(ApiErrorResponseSchema, { error: code, message }, status, headers);
}

/** 路径是否落在受令牌保护的接口根下（/api 本身，或 /api/ 开头）。 */
export function isApiPath(path: string): boolean {
  return path === API_ROOT || path.startsWith(`${API_ROOT}/`);
}

/** 所有请求都先过 Host 检查，不通过返回 403 和错误体。端口通过函数读取：随机端口要监听之后才知道。 */
export function hostCheckMiddleware(getPort: () => number): MiddlewareHandler {
  return async (c, next) => {
    if (!isAllowedHost(c.req.header(HEADER_HOST), getPort())) {
      return errorResponse(HTTP_STATUS.forbidden, ERROR_CODES.forbidden, MESSAGES.hostRejected);
    }
    await next();
  };
}

/** 接口路径再过令牌检查：请求头里的令牌缺失或不正确返回 401 和错误体；静态资源不要令牌。 */
export function tokenMiddleware(token: string): MiddlewareHandler {
  return async (c, next) => {
    if (!isApiPath(c.req.path)) return next();
    if (!tokenMatches(token, c.req.header(TOKEN_HEADER))) {
      return errorResponse(HTTP_STATUS_UNAUTHORIZED, ERROR_CODES.unauthorized, MESSAGES.unauthorized);
    }
    await next();
  };
}

/** 把日志行里出现的令牌替换掉；任何日志都不允许出现令牌。 */
export function redactSecret(line: string, secret: string): string {
  return secret.length === 0 ? line : line.split(secret).join("[已隐藏]");
}

/** 包一层日志输出：先抹掉令牌，再交给 sink（默认 console.log）。 */
export function createRedactingLog(secret: string, sink: (line: string) => void = (line) => console.log(line)): (line: string) => void {
  return (line) => sink(redactSecret(line, secret));
}
