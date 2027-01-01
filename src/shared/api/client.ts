import type { ZodIssue, ZodType, ZodTypeDef } from "zod";
import { buildApiPath, HTTP_STATUS_UNAUTHORIZED, TOKEN_HEADER } from "./protocol.js";
import {
  ApiErrorResponseSchema,
  DEFAULT_ERROR_MESSAGES,
  type ApiErrorCode,
} from "./schemas.js";

/** 未授权的错误码；与 HTTP_STATUS_UNAUTHORIZED 配对使用。 */
const UNAUTHORIZED_ERROR_CODE: ApiErrorCode = "unauthorized";

/** 可注入的 fetch 形状；默认使用运行环境的全局 fetch。 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiRequestOptions {
  /** 启动令牌，放到 TOKEN_HEADER 指定的请求头里。 */
  token: string;
  /** 本机服务地址；浏览器同源时可省略，在 Node 里请求时填写。 */
  baseUrl?: string;
  /** HTTP 方法，默认 GET。 */
  method?: RequestInit["method"];
  /** 请求体：存在时按 JSON 序列化并设置 content-type。 */
  body?: unknown;
  /** 取消信号。 */
  signal?: AbortSignal;
  /** 测试时可注入的 fetch 实现。 */
  fetchImpl?: FetchLike;
}

/** 非 2xx 响应：带 HTTP 状态码、错误码和中文说明。 */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
  }
}

/** 401 专用的可识别错误。 */
export class ApiUnauthorizedError extends ApiRequestError {
  constructor(message: string = DEFAULT_ERROR_MESSAGES.unauthorized) {
    super(HTTP_STATUS_UNAUTHORIZED, UNAUTHORIZED_ERROR_CODE, message);
  }
}

/** 2xx 响应但内容不是 JSON 或不符合调用方给出的 schema。 */
export class ApiResponseValidationError extends Error {
  readonly status: number;
  readonly issues: readonly ZodIssue[];

  constructor(status: number, message: string, issues: readonly ZodIssue[] = []) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.issues = issues;
  }
}

/** 调用方可用它单独识别未授权（401）。 */
export function isUnauthorizedError(error: unknown): error is ApiUnauthorizedError {
  return error instanceof ApiUnauthorizedError;
}

function codeForStatus(status: number): ApiErrorCode {
  if (status === 400) return "bad_request";
  if (status === HTTP_STATUS_UNAUTHORIZED) return UNAUTHORIZED_ERROR_CODE;
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 405) return "method_not_allowed";
  if (status === 409) return "conflict";
  return "internal";
}

async function readErrorResponse(response: Response): Promise<{ code: ApiErrorCode; message: string }> {
  const fallbackCode = codeForStatus(response.status);
  let payload: unknown;
  try {
    const text = await response.text();
    payload = text.length > 0 ? JSON.parse(text) : undefined;
  } catch {
    payload = undefined;
  }
  const parsed = ApiErrorResponseSchema.safeParse(payload);
  if (parsed.success) {
    const code =
      response.status === HTTP_STATUS_UNAUTHORIZED ? UNAUTHORIZED_ERROR_CODE : parsed.data.error;
    return { code, message: parsed.data.message };
  }
  return { code: fallbackCode, message: DEFAULT_ERROR_MESSAGES[fallbackCode] };
}

/**
 * 带启动令牌的类型化请求：路径相对 API_PREFIX 拼接，收到响应先按 schema 校验再返回。
 * 非 2xx 抛出 ApiRequestError（401 为 ApiUnauthorizedError）；校验失败抛出 ApiResponseValidationError。
 */
export async function apiRequest<T>(
  path: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  options: ApiRequestOptions,
): Promise<T> {
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = { [TOKEN_HEADER]: options.token };
  const init: RequestInit = {
    method: options.method ?? "GET",
    headers,
  };
  if (options.signal !== undefined) init.signal = options.signal;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  // 去掉 baseUrl 结尾的所有斜杠，再和以 / 开头的接口路径拼接，避免出现 //api。
  const baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  const url = `${baseUrl}${buildApiPath(path)}`;
  const response = await fetchImpl(url, init);

  if (!response.ok) {
    const detail = await readErrorResponse(response);
    if (response.status === HTTP_STATUS_UNAUTHORIZED) throw new ApiUnauthorizedError(detail.message);
    throw new ApiRequestError(response.status, detail.code, detail.message);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiResponseValidationError(response.status, "服务返回的内容不是有效的 JSON");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiResponseValidationError(response.status, "服务返回的数据不符合接口约定", parsed.error.issues);
  }
  return parsed.data;
}
