import { describe, expect, it } from "vitest";
import {
  API_PREFIX,
  API_ROOT,
  DEV_PROXY_TARGET_ENV,
  TOKEN_HEADER,
  TOKEN_FRAGMENT_PARAM,
  META_PATH,
  EXIT_PATH,
  HTTP_STATUS_UNAUTHORIZED,
  buildApiPath,
  appendTokenFragment,
  readTokenFragment,
  MetaResponseSchema,
  ApiErrorCodeSchema,
  ApiErrorResponseSchema,
  ExitResponseSchema,
  DEFAULT_ERROR_MESSAGES,
  apiRequest,
  ApiRequestError,
  ApiUnauthorizedError,
  ApiResponseValidationError,
  isUnauthorizedError,
  type MetaResponse,
} from "../src/shared/api/index.js";

const validMeta: MetaResponse = {
  version: "0.1.0",
  enabledFeatures: [],
  dataDir: "C:\\Users\\tester\\Meiko Test-Bench",
  offlineDemo: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function recordingFetch(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetchImpl };
}

function requestHeaders(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

describe("共享协议常量", () => {
  it("接口前缀、令牌头名、令牌片段参数名只定义一次且取值固定", () => {
    expect(API_PREFIX).toBe("/api/v1");
    expect(TOKEN_HEADER).toBe("x-meiko-token");
    expect(TOKEN_FRAGMENT_PARAM).toBe("token");
    expect(META_PATH).toBe("/api/v1/meta");
    expect(EXIT_PATH).toBe("/api/v1/exit");
    expect(EXIT_PATH.startsWith(API_PREFIX)).toBe(true);
  });

  it("buildApiPath 拼接前缀与路径，不产生重复斜杠", () => {
    expect(buildApiPath("/meta")).toBe("/api/v1/meta");
    expect(buildApiPath("meta")).toBe("/api/v1/meta");
    expect(buildApiPath("/runs/abc")).toBe("/api/v1/runs/abc");
    expect(buildApiPath("/")).toBe("/api/v1");
    expect(buildApiPath("")).toBe("/api/v1");
  });

  it("buildApiPath 接受已经带前缀的完整接口路径，不再重复拼前缀", () => {
    expect(buildApiPath("/api/v1/meta")).toBe("/api/v1/meta");
    expect(buildApiPath("api/v1/meta")).toBe("/api/v1/meta");
    expect(buildApiPath("/api/v1")).toBe("/api/v1");
    expect(buildApiPath("api/v1")).toBe("/api/v1");
    // META_PATH、EXIT_PATH 这类常量本身就是完整路径，可以直接交给 apiRequest。
    expect(buildApiPath(META_PATH)).toBe(META_PATH);
    expect(buildApiPath(EXIT_PATH)).toBe(EXIT_PATH);
  });

  it("buildApiPath 只把前缀本身或前缀之下的路径当作完整路径，其余照旧拼前缀", () => {
    expect(buildApiPath("/api/v10/meta")).toBe("/api/v1/api/v10/meta");
    expect(buildApiPath("/api/meta")).toBe("/api/v1/api/meta");
  });

  it("未授权的 HTTP 状态码只定义一次且固定为 401", () => {
    expect(HTTP_STATUS_UNAUTHORIZED).toBe(401);
    expect(new ApiUnauthorizedError().status).toBe(HTTP_STATUS_UNAUTHORIZED);
  });

  it("受令牌保护的路径根是接口前缀的第一段，所有接口路径都落在它之下", () => {
    expect(API_ROOT).toBe("/api");
    // 将来增加新版本号（/api/v2/…）时，只要前缀还是 /api 开头就仍在保护范围内。
    expect(API_PREFIX === API_ROOT || API_PREFIX.startsWith(`${API_ROOT}/`)).toBe(true);
    for (const path of [META_PATH, EXIT_PATH, buildApiPath("/runs/abc")]) {
      expect(path === API_ROOT || path.startsWith(`${API_ROOT}/`)).toBe(true);
    }
    // 不是 /api 开头的路径不算接口路径。
    expect("/apiv1/meta".startsWith(`${API_ROOT}/`)).toBe(false);
    expect("/".startsWith(`${API_ROOT}/`)).toBe(false);
  });

  it("开发脚本把本机服务地址交给 Vite 时用的环境变量名只定义一次且是合法的环境变量名", () => {
    expect(DEV_PROXY_TARGET_ENV).toBe("MEIKO_LOCAL_SERVER_ORIGIN");
    expect(DEV_PROXY_TARGET_ENV).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });
});

describe("令牌片段", () => {
  it("appendTokenFragment 在没有片段的地址后加上令牌片段", () => {
    expect(appendTokenFragment("http://127.0.0.1:4321/", "abc")).toBe("http://127.0.0.1:4321/#token=abc");
  });

  it("appendTokenFragment 保持查询字符串不变", () => {
    expect(appendTokenFragment("http://127.0.0.1:4321/?a=1&b=2", "abc")).toBe(
      "http://127.0.0.1:4321/?a=1&b=2#token=abc",
    );
  });

  it("appendTokenFragment 用新片段替换已有片段", () => {
    expect(appendTokenFragment("http://127.0.0.1:4321/#token=old", "new")).toBe(
      "http://127.0.0.1:4321/#token=new",
    );
    expect(appendTokenFragment("http://127.0.0.1:4321/?a=1#other=x&token=old", "new")).toBe(
      "http://127.0.0.1:4321/?a=1#token=new",
    );
  });

  it("令牌里需要编码的字符写入时被编码，读取时解码还原", () => {
    const token = "a b&c=d#e/f?g+中";
    expect(appendTokenFragment("http://127.0.0.1:4321/", token)).toBe(
      "http://127.0.0.1:4321/#token=a%20b%26c%3Dd%23e%2Ff%3Fg%2B%E4%B8%AD",
    );
    expect(readTokenFragment("#token=a%20b%26c%3Dd%23e%2Ff%3Fg%2B%E4%B8%AD")).toBe(token);
  });

  it("readTokenFragment 带不带开头的 # 都能读到令牌，并跳过其他参数", () => {
    expect(readTokenFragment("#token=abc")).toBe("abc");
    expect(readTokenFragment("token=abc")).toBe("abc");
    expect(readTokenFragment("#other=1&token=abc&x=2")).toBe("abc");
  });

  it("readTokenFragment 在片段为空、没有该参数、值为空或编码损坏时返回 null", () => {
    expect(readTokenFragment("")).toBeNull();
    expect(readTokenFragment("#")).toBeNull();
    expect(readTokenFragment("#other=abc")).toBeNull();
    expect(readTokenFragment("#token")).toBeNull();
    expect(readTokenFragment("#token=")).toBeNull();
    expect(readTokenFragment("#token=%E0%A4%A")).toBeNull();
    expect(readTokenFragment("#token=%zz")).toBeNull();
    expect(readTokenFragment("token=abc%")).toBeNull();
  });

  it("写入后读出得到同一个令牌", () => {
    const token = "s3cr et+/=";
    const url = appendTokenFragment("http://127.0.0.1:4321/?a=1", token);
    expect(readTokenFragment(url.slice(url.indexOf("#")))).toBe(token);
  });
});

describe("MetaResponseSchema", () => {
  it("接受合法响应（含 POSIX 绝对路径与里程碑 0 的空功能清单）", () => {
    expect(MetaResponseSchema.parse(validMeta)).toEqual(validMeta);
    const posix = { ...validMeta, dataDir: "/home/tester/meiko" };
    expect(MetaResponseSchema.parse(posix)).toEqual(posix);
  });

  it("缺字段被拒", () => {
    for (const key of ["version", "enabledFeatures", "dataDir", "offlineDemo"]) {
      const copy: Record<string, unknown> = { ...validMeta };
      delete copy[key];
      expect(() => MetaResponseSchema.parse(copy)).toThrow();
    }
  });

  it("字段类型不对被拒", () => {
    expect(() => MetaResponseSchema.parse({ ...validMeta, version: 1 })).toThrow();
    expect(() => MetaResponseSchema.parse({ ...validMeta, enabledFeatures: [1] })).toThrow();
    expect(() => MetaResponseSchema.parse({ ...validMeta, enabledFeatures: "runs" })).toThrow();
    expect(() => MetaResponseSchema.parse({ ...validMeta, dataDir: "relative/dir" })).toThrow();
    expect(() => MetaResponseSchema.parse({ ...validMeta, offlineDemo: "false" })).toThrow();
  });

  it("拒绝多余字段", () => {
    expect(() => MetaResponseSchema.parse({ ...validMeta, extra: 1 })).toThrow();
  });
});

describe("ApiErrorResponseSchema", () => {
  it("接受错误码加中文说明", () => {
    const sample = { error: "not_found", message: "运行不存在" };
    expect(ApiErrorResponseSchema.parse(sample)).toEqual(sample);
  });

  it("缺字段、未知错误码或说明为空被拒", () => {
    expect(() => ApiErrorResponseSchema.parse({ error: "not_found" })).toThrow();
    expect(() => ApiErrorResponseSchema.parse({ message: "运行不存在" })).toThrow();
    expect(() => ApiErrorResponseSchema.parse({ error: "unknown_code", message: "未知" })).toThrow();
    expect(() => ApiErrorResponseSchema.parse({ error: "not_found", message: "" })).toThrow();
    expect(() => ApiErrorResponseSchema.parse({ error: "not_found", message: 500 })).toThrow();
    expect(() => ApiErrorResponseSchema.parse({ error: "not_found", message: "运行不存在", extra: true })).toThrow();
  });

  it("每个错误码都有中文兜底说明", () => {
    for (const code of ApiErrorCodeSchema.options) {
      expect(DEFAULT_ERROR_MESSAGES[code]).toMatch(/\p{Script=Han}/u);
    }
  });
});

describe("ExitResponseSchema", () => {
  it("接受退出响应", () => {
    expect(ExitResponseSchema.parse({ exiting: true })).toEqual({ exiting: true });
  });

  it("缺字段、非 true 或类型不对被拒", () => {
    expect(() => ExitResponseSchema.parse({})).toThrow();
    expect(() => ExitResponseSchema.parse({ exiting: false })).toThrow();
    expect(() => ExitResponseSchema.parse({ exiting: "true" })).toThrow();
    expect(() => ExitResponseSchema.parse({ exiting: true, extra: 1 })).toThrow();
  });
});

describe("apiRequest", () => {
  it("拼接接口前缀、带上令牌头，并按 schema 校验后返回数据", async () => {
    const { calls, fetchImpl } = recordingFetch(() => jsonResponse(validMeta));
    const result = await apiRequest("/meta", MetaResponseSchema, { token: "secret-token", fetchImpl });
    expect(result).toEqual(validMeta);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/v1/meta");
    expect(calls[0]!.init?.method).toBe("GET");
    expect(requestHeaders(calls[0]!.init)[TOKEN_HEADER]).toBe("secret-token");
  });

  it("路径不带前导斜杠时仍正确拼接前缀，并支持 baseUrl", async () => {
    const { calls, fetchImpl } = recordingFetch(() => jsonResponse(validMeta));
    await apiRequest("meta", MetaResponseSchema, {
      token: "t",
      baseUrl: "http://127.0.0.1:4321",
      fetchImpl,
    });
    expect(calls[0]!.url).toBe("http://127.0.0.1:4321/api/v1/meta");
  });

  it("baseUrl 带一个或多个结尾斜杠时，拼出的地址只用一个斜杠分隔", async () => {
    for (const baseUrl of ["http://127.0.0.1:4321/", "http://127.0.0.1:4321///"]) {
      const { calls, fetchImpl } = recordingFetch(() => jsonResponse(validMeta));
      await apiRequest("/meta", MetaResponseSchema, { token: "t", baseUrl, fetchImpl });
      expect(calls[0]!.url).toBe("http://127.0.0.1:4321/api/v1/meta");
    }
  });

  it("signal 选项传入 fetch 的 init.signal；不传时 init 里没有 signal", async () => {
    const controller = new AbortController();
    const withSignal = recordingFetch(() => jsonResponse(validMeta));
    await apiRequest("/meta", MetaResponseSchema, { token: "t", signal: controller.signal, fetchImpl: withSignal.fetchImpl });
    expect(withSignal.calls[0]!.init?.signal).toBe(controller.signal);

    const withoutSignal = recordingFetch(() => jsonResponse(validMeta));
    await apiRequest("/meta", MetaResponseSchema, { token: "t", fetchImpl: withoutSignal.fetchImpl });
    const init = withoutSignal.calls[0]!.init;
    expect(init).toBeDefined();
    expect(init?.signal).toBeUndefined();
    expect(Object.keys(init ?? {})).not.toContain("signal");
  });

  it("退出接口使用 POST 且不带请求体", async () => {
    const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ exiting: true }));
    const result = await apiRequest("/exit", ExitResponseSchema, {
      token: "t",
      method: "POST",
      fetchImpl,
    });
    expect(result).toEqual({ exiting: true });
    expect(calls[0]!.url).toBe("/api/v1/exit");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(calls[0]!.init?.body).toBeUndefined();
    const headers = requestHeaders(calls[0]!.init);
    expect(headers["content-type"]).toBeUndefined();
    expect(headers[TOKEN_HEADER]).toBe("t");
  });

  it("带请求体时按 JSON 发送并设置 content-type", async () => {
    const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ exiting: true }));
    await apiRequest("/exit", ExitResponseSchema, {
      token: "t",
      method: "POST",
      body: { reason: "quit" },
      fetchImpl,
    });
    expect(calls[0]!.init?.body).toBe(JSON.stringify({ reason: "quit" }));
    expect(requestHeaders(calls[0]!.init)["content-type"]).toBe("application/json");
  });

  it("响应不符合 schema 时抛 ApiResponseValidationError", async () => {
    const { fetchImpl } = recordingFetch(() => jsonResponse({ ...validMeta, offlineDemo: "no" }));
    await expect(apiRequest("/meta", MetaResponseSchema, { token: "t", fetchImpl })).rejects.toBeInstanceOf(
      ApiResponseValidationError,
    );
  });

  it("响应不是 JSON 时抛 ApiResponseValidationError", async () => {
    const { fetchImpl } = recordingFetch(() => new Response("<html>oops</html>", { status: 200 }));
    await expect(apiRequest("/meta", MetaResponseSchema, { token: "t", fetchImpl })).rejects.toBeInstanceOf(
      ApiResponseValidationError,
    );
  });

  it("非 2xx 响应抛出带状态码、错误码和中文说明的错误", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ error: "not_found", message: "运行不存在" }, 404),
    );
    const caught = await apiRequest("/runs/none", MetaResponseSchema, { token: "t", fetchImpl }).catch(
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(ApiRequestError);
    expect(caught).not.toBeInstanceOf(ApiUnauthorizedError);
    const error = caught as ApiRequestError;
    expect(error.status).toBe(404);
    expect(error.code).toBe("not_found");
    expect(error.message).toBe("运行不存在");
    expect(isUnauthorizedError(error)).toBe(false);
  });

  it("401 转为可单独识别的未授权错误并携带服务端说明", async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonResponse({ error: "unauthorized", message: "启动令牌无效" }, 401),
    );
    const caught = await apiRequest("/meta", MetaResponseSchema, { token: "bad", fetchImpl }).catch(
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(ApiUnauthorizedError);
    expect(caught).toBeInstanceOf(ApiRequestError);
    expect(isUnauthorizedError(caught)).toBe(true);
    const error = caught as ApiUnauthorizedError;
    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthorized");
    expect(error.message).toBe("启动令牌无效");
  });

  it("401 响应体不是约定格式时仍返回未授权错误和中文兜底说明", async () => {
    const { fetchImpl } = recordingFetch(() => new Response("Unauthorized", { status: 401 }));
    const caught = await apiRequest("/meta", MetaResponseSchema, { token: "bad", fetchImpl }).catch(
      (error: unknown) => error,
    );
    expect(isUnauthorizedError(caught)).toBe(true);
    const error = caught as ApiUnauthorizedError;
    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthorized");
    expect(error.message).toBe(DEFAULT_ERROR_MESSAGES.unauthorized);
    expect(error.message).toMatch(/\p{Script=Han}/u);
  });

  it("其他非 2xx 且响应体非约定格式时用中文兜底说明", async () => {
    const { fetchImpl } = recordingFetch(() => new Response("boom", { status: 500 }));
    const caught = await apiRequest("/meta", MetaResponseSchema, { token: "t", fetchImpl }).catch(
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(ApiRequestError);
    const error = caught as ApiRequestError;
    expect(error.status).toBe(500);
    expect(error.code).toBe("internal");
    expect(error.message).toBe(DEFAULT_ERROR_MESSAGES.internal);
  });

  it("isUnauthorizedError 对普通错误和非错误值返回 false", () => {
    expect(isUnauthorizedError(new Error("x"))).toBe(false);
    expect(isUnauthorizedError(null)).toBe(false);
  });
});
