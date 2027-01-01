/**
 * 本机服务的常量：所有可变的值只在这里定义一次。
 * 与网页端共享的协议常量（接口前缀、令牌头名、令牌片段参数名、401 等）从 ../shared/api 导入，这里不重复定义。
 */
import { API_PREFIX } from "../shared/api/protocol.js";
import type { ApiErrorCode } from "../shared/api/schemas.js";

// ---------- 地址与端口 ----------

/** 监听地址：只绑定本机回环地址，不对局域网开放。 */
export const BIND_HOST = "127.0.0.1";
/** 访问地址的协议。 */
export const URL_SCHEME = "http";
/** 默认端口；0 表示由操作系统随机分配。 */
export const DEFAULT_PORT = 0;
/** 端口取值范围（含两端）。 */
export const MIN_PORT = 0;
export const MAX_PORT = 65535;
/** Host 头里允许出现的主机名（不区分大小写）；端口必须等于本服务实际监听的端口。 */
export const ALLOWED_HOSTNAMES: readonly string[] = Object.freeze(["127.0.0.1", "localhost"]);

// ---------- 令牌 ----------

/** 启动令牌的随机字节数；编码成十六进制后长度是它的两倍。 */
export const TOKEN_BYTES = 32;

// ---------- 协议 ----------

/** 本机服务自己会用的 HTTP 状态码；401 用共享的 HTTP_STATUS_UNAUTHORIZED。 */
export const HTTP_STATUS = Object.freeze({
  ok: 200,
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  internalServerError: 500,
} as const);

/** 统一错误响应的错误码；键和值都是共享 ApiErrorCode 的字面量，少一个或写错都过不了类型检查。 */
export const ERROR_CODES = Object.freeze({
  bad_request: "bad_request",
  unauthorized: "unauthorized",
  forbidden: "forbidden",
  not_found: "not_found",
  method_not_allowed: "method_not_allowed",
  conflict: "conflict",
  internal: "internal",
} satisfies Record<ApiErrorCode, ApiErrorCode>);

/** 进程退出码。 */
export const EXIT_CODES = Object.freeze({ ok: 0, failure: 1, usage: 2 } as const);

/** 请求方法。 */
export const METHOD_GET = "GET";
export const METHOD_POST = "POST";
export const METHOD_HEAD = "HEAD";
/** 静态资源允许的请求方法。 */
export const STATIC_METHODS: readonly [typeof METHOD_GET, typeof METHOD_HEAD] = Object.freeze([METHOD_GET, METHOD_HEAD]);

/** 用到的 Node 事件名（http.Server 和 ServerResponse）。 */
export const EVENTS = Object.freeze({
  error: "error",
  listening: "listening",
  close: "close",
  finish: "finish",
} as const);

/** 请求头名。 */
export const HEADER_HOST = "Host";
export const HEADER_CONTENT_TYPE = "Content-Type";
export const HEADER_CONTENT_LENGTH = "Content-Length";
export const HEADER_CACHE_CONTROL = "Cache-Control";
export const HEADER_ALLOW = "Allow";

/** 响应头取值。 */
export const CACHE_CONTROL_NO_STORE = "no-store";
export const CACHE_CONTROL_NO_CACHE = "no-cache";
export const JSON_CONTENT_TYPE = "application/json; charset=UTF-8";
export const TEXT_CONTENT_TYPE = "text/plain; charset=UTF-8";
/** 一律不能出现在响应里的响应头前缀（CORS）。 */
export const CORS_HEADER_PREFIX = "access-control-allow-";

// ---------- 路径与产物 ----------

/** 受令牌保护的路径根：取共享接口前缀的第一段（/api/v1 → /api），将来增加新版本号时也在保护范围内。 */
const apiPrefixSegments = API_PREFIX.split("/").filter((segment) => segment.length > 0);
export const API_ROOT = `/${apiPrefixSegments[0] ?? ""}`;
/** Hono 路由的通配路径：匹配所有路径。 */
export const ANY_PATH = "*";

/** 网页产物目录相对项目目录的位置，以及入口文件名。 */
export const WEB_DIST_DIR = "web/dist";
export const INDEX_FILE = "index.html";

/** 里程碑 0 的 meta 内容：已开放的功能为空，不是离线演示。 */
export const ENABLED_FEATURES: readonly string[] = Object.freeze([]);
export const OFFLINE_DEMO = false;

// ---------- 启动参数 ----------

export const ARG_DATA_DIR = "--data-dir";
export const ARG_PORT = "--port";

// ---------- 静态文件 ----------

/** 扩展名（小写）到 Content-Type 的对照表。 */
export const STATIC_CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
});
/** 对照表里没有的扩展名用它。 */
export const DEFAULT_CONTENT_TYPE = "application/octet-stream";

// ---------- 给使用者看的文字（只有中文） ----------

export const MESSAGES = Object.freeze({
  /** Host 不是本机地址或端口对不上。 */
  hostRejected: "Host 不被允许：只能通过本机地址访问本机服务",
  /** 令牌缺失或不正确。 */
  unauthorized: "启动令牌缺失或不正确",
  /** 带了正确令牌但接口不存在。 */
  notFound: "请求的资源不存在",
  /** 请求方法不对。 */
  methodNotAllowed: "不支持该请求方法",
  /** 路径里有空字节、反斜杠或编码损坏。 */
  badPath: "请求的路径格式不正确",
  /** 路径里的 .. 试图离开产物目录。 */
  pathEscape: "禁止访问网页产物目录之外的路径",
  /** 网页产物不存在。 */
  webNotBuilt: "网页端还没有构建：请先在仓库根目录构建网页端（生成 web/dist），再刷新页面",
  /** 处理过程抛错时发给调用方的说明；不包含堆栈。 */
  internal: "本机服务处理请求时出错",
  /** 日志前缀。 */
  requestFailed: "处理请求时出错：",
  exitCallbackFailed: "退出时执行收尾出错：",
  serverError: "本机服务出错：",
  /** 命令行输出。 */
  badArgs: "启动参数不正确：",
  startupFailed: "本机服务启动失败：",
  noListeningPort: "无法取得监听端口",
  /** 空版本号、缺文件等编程错误。 */
  invalidPackageVersion: "package.json 里没有有效的 version 字段",

  /** 启动时打印的一行；不含令牌。 */
  started: (origin: string, dataDir: string): string => `本机服务已启动：${origin}（数据目录：${dataDir}）`,
  listenFailed: (host: string, port: number, reason: string): string =>
    `本机服务无法监听 ${URL_SCHEME}://${host}:${port}：${reason}。端口可能已被占用，可以换一个端口再试`,
  portOutOfRange: (value: string): string => `端口必须是 ${MIN_PORT} 到 ${MAX_PORT} 之间的整数，收到的是「${value}」`,
  unknownArg: (arg: string): string =>
    `无法识别的启动参数「${arg}」；支持的参数：${ARG_DATA_DIR} <路径>、${ARG_PORT} <${MIN_PORT}-${MAX_PORT}>`,
  argMissingValue: (arg: string): string => `启动参数 ${arg} 后面要跟一个值`,
  argPortOutOfRange: (value: string): string =>
    `启动参数 ${ARG_PORT} 要是 ${MIN_PORT} 到 ${MAX_PORT} 之间的整数，收到的是「${value}」`,
});
