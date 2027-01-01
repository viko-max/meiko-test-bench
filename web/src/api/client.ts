import { apiRequest, type FetchLike } from "@shared/client";
import { EXIT_PATH, META_PATH } from "@shared/protocol";
import {
  ExitResponseSchema,
  type ExitResponse,
  type MetaResponse,
  MetaResponseSchema,
} from "@shared/schemas";

export interface RequestOptions {
  /** 测试时可注入的 fetch 实现；默认用运行环境的全局 fetch。 */
  fetchImpl?: FetchLike;
  /** 取消信号，交给 TanStack Query 在卸载或重新请求时取消请求。 */
  signal?: AbortSignal;
}

/** GET /api/v1/meta：版本、已开放的功能、数据目录和是否离线演示。 */
export function fetchMeta(token: string, options: RequestOptions = {}): Promise<MetaResponse> {
  return apiRequest(META_PATH, MetaResponseSchema, {
    token,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

/** POST /api/v1/exit：通知本机服务退出。不带请求体；服务应答后自行关闭。 */
export function requestExit(token: string, options: RequestOptions = {}): Promise<ExitResponse> {
  return apiRequest(EXIT_PATH, ExitResponseSchema, {
    token,
    method: "POST",
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}
