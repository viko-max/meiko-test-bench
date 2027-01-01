/** 本机服务与网页端共用的接口协议常量；可变的值只在这里定义一次。 */
import { z } from "zod";

/** 所有接口共用的版本化前缀。 */
export const API_PREFIX = "/api/v1";

/** 受令牌保护的路径根：取接口前缀的第一段（/api/v1 → /api），将来增加新版本号时也在保护范围内。服务端用它做令牌校验，开发服务器的代理也以它为键。 */
const apiPrefixSegments = API_PREFIX.split("/").filter((segment) => segment.length > 0);
export const API_ROOT = `/${apiPrefixSegments[0] ?? ""}`;

/** 开发脚本（npm run web:dev）把本机服务地址交给 Vite 开发服务器时用的环境变量名；Vite 把 API_ROOT 下的请求代理到这个地址。 */
export const DEV_PROXY_TARGET_ENV = "MEIKO_LOCAL_SERVER_ORIGIN";

/** 请求头中承载启动令牌的字段名。 */
export const TOKEN_HEADER = "x-meiko-token";

/** 访问地址片段（#token=…）里令牌的参数名。 */
export const TOKEN_FRAGMENT_PARAM = "token";

/** 未授权（启动令牌缺失或不正确）的 HTTP 状态码；服务端回 401 和网页端识别 401 都用它。 */
export const HTTP_STATUS_UNAUTHORIZED = 401;

/**
 * 把接口路径拼到统一前缀下，避免出现重复或缺失的斜杠。
 * 传入的路径已经是完整接口路径（等于 API_PREFIX，或在其之下）时原样返回，不再拼前缀；
 * 所以 META_PATH、EXIT_PATH 这类常量可以直接交给 apiRequest。
 */
export function buildApiPath(path: string): string {
  const normalized = `/${path.replace(/^\/+/, "")}`;
  if (normalized === "/") return API_PREFIX;
  if (normalized === API_PREFIX || normalized.startsWith(`${API_PREFIX}/`)) return normalized;
  return `${API_PREFIX}${normalized}`;
}

/**
 * 在访问地址后面放上启动令牌：`<地址>#<TOKEN_FRAGMENT_PARAM>=<令牌>`。
 * 地址已有片段时整体替换；查询字符串保持不变。
 */
export function appendTokenFragment(url: string, token: string): string {
  const hashIndex = url.indexOf("#");
  const withoutFragment = hashIndex === -1 ? url : url.slice(0, hashIndex);
  return `${withoutFragment}#${TOKEN_FRAGMENT_PARAM}=${encodeURIComponent(token)}`;
}

/**
 * 从片段字符串里读出启动令牌并解码；入参带不带开头的 `#` 都可以。
 * 片段为空、没有该参数、值为空或编码损坏时返回 null，不抛错。
 */
export function readTokenFragment(fragment: string): string | null {
  const content = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  for (const pair of content.split("&")) {
    const separator = pair.indexOf("=");
    if (separator === -1 || pair.slice(0, separator) !== TOKEN_FRAGMENT_PARAM) continue;
    const value = pair.slice(separator + 1);
    if (value.length === 0) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  return null;
}

/** 元信息接口路径。 */
export const META_PATH = buildApiPath("/meta");

/** 退出接口路径（POST，无请求体）。 */
export const EXIT_PATH = buildApiPath("/exit");

/** 运行列表接口路径（GET，可带筛选查询参数）。 */
export const RUNS_PATH = buildApiPath("/runs");

/**
 * 运行目录名的真实格式，来源是代码而不是猜测：
 * src/shared/ids.ts 的 deriveRunId 生成 `<datasetId>@<datasetVersion>__<provider>__<modelId>__<10位十六进制摘要>`，
 * src/runner/batch.ts 再追加 `__<批次后缀>`（批次后缀 = base36 时间戳-8位十六进制）。
 * datasetId 和 datasetVersion 是小写 ASCII 标识符；@ 前的段就是 datasetId（终端用 runId.split("@")[0] 恢复它）。
 */
export const RUN_ID_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,127}@[a-z0-9][a-z0-9_.-]{0,63}__[^/]+__[^/]+__[0-9a-f]{10}(?:__[0-9a-z]+-[0-9a-f]{8})?$/;

/** 运行标识 schema：按真实格式校验路径参数里的 runId。 */
export const RunIdSchema = z.string().regex(RUN_ID_PATTERN, "runId 必须是运行目录的真实格式");
export type RunId = z.infer<typeof RunIdSchema>;

/** 单个运行的详情接口路径（GET /api/v1/runs/{runId}）。 */
export function buildRunPath(runId: string): string {
  return buildApiPath(`/runs/${encodeURIComponent(runId)}`);
}

/** 运行下单个题目答卷的接口路径（GET /api/v1/runs/{runId}/trials/{trialId}）。 */
export function buildTrialPath(runId: string, trialId: string): string {
  return buildApiPath(`/runs/${encodeURIComponent(runId)}/trials/${encodeURIComponent(trialId)}`);
}
