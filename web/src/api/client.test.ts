import { ApiUnauthorizedError, ApiResponseValidationError, type FetchLike } from "@shared/client";
import { EXIT_PATH, META_PATH } from "@shared/protocol";
import { describe, expect, it, vi } from "vitest";
import { fetchMeta, requestExit } from "./client";

const META = {
  version: "0.1.0",
  enabledFeatures: [],
  dataDir: "C:\\Users\\meiko\\data",
  offlineDemo: false,
};

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

/** 取出唯一一次调用的地址和请求参数。 */
function singleCall(fetchImpl: ReturnType<typeof vi.fn<FetchLike>>) {
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, init };
}

describe("fetchMeta", () => {
  it("向 meta 接口发 GET，带令牌头，返回通过 schema 校验的数据", async () => {
    const fetchImpl = vi.fn<FetchLike>(() => jsonResponse(META));

    await expect(fetchMeta("secret", { fetchImpl })).resolves.toEqual(META);

    const { url, init } = singleCall(fetchImpl);
    // 既核对字面值，也核对和共享契约里的完整路径一致，防止前缀被重复拼接。
    expect(url).toBe("/api/v1/meta");
    expect(url).toBe(META_PATH);
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({ "x-meiko-token": "secret" });
  });

  it("401 时抛出可识别的未授权错误", async () => {
    const fetchImpl = vi.fn<FetchLike>(() =>
      jsonResponse({ error: "unauthorized", message: "未授权：启动令牌缺失或不正确" }, 401),
    );

    await expect(fetchMeta("wrong", { fetchImpl })).rejects.toBeInstanceOf(ApiUnauthorizedError);
  });

  it("响应不符合接口约定时拒绝", async () => {
    const fetchImpl = vi.fn<FetchLike>(() => jsonResponse({ version: "" }));

    await expect(fetchMeta("secret", { fetchImpl })).rejects.toBeInstanceOf(
      ApiResponseValidationError,
    );
  });
});

describe("requestExit", () => {
  it("用 POST 调用退出接口，带令牌头，不带请求体", async () => {
    const fetchImpl = vi.fn<FetchLike>(() => jsonResponse({ exiting: true }));

    await expect(requestExit("secret", { fetchImpl })).resolves.toEqual({ exiting: true });

    const { url, init } = singleCall(fetchImpl);
    expect(url).toBe("/api/v1/exit");
    expect(url).toBe(EXIT_PATH);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "x-meiko-token": "secret" });
    expect(init?.body).toBeUndefined();
  });

  it("退出接口回 401 时同样抛出未授权错误", async () => {
    const fetchImpl = vi.fn<FetchLike>(() => jsonResponse({ error: "unauthorized", message: "nope" }, 401));

    await expect(requestExit("wrong", { fetchImpl })).rejects.toBeInstanceOf(ApiUnauthorizedError);
  });
});
