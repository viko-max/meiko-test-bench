import type { ProxyOptions } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_ROOT, DEV_PROXY_TARGET_ENV } from "@shared/protocol";

// 配置文件在 web/ 根目录，这个测试在 web/src/test/ 下，所以是上两级。
type ViteConfig = typeof import("../../vite.config").default;

/** 配置文件在加载时读环境变量，所以要清掉模块缓存重新加载，才能看到每个用例自己的环境。 */
async function loadConfig(): Promise<ViteConfig> {
  vi.resetModules();
  return (await import("../../vite.config")).default;
}

describe("vite.config.ts 的开发代理", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("设置了本机服务地址时，把 API_ROOT 代理到它，并且改写 Host 头", async () => {
    const origin = "http://127.0.0.1:4321";
    vi.stubEnv(DEV_PROXY_TARGET_ENV, origin);
    const config = await loadConfig();

    const proxy = config.server?.proxy;
    expect(proxy).toBeDefined();
    // 只代理受令牌保护的路径根；页面本身和静态资源仍由 Vite 开发服务器提供。
    expect(Object.keys(proxy ?? {})).toEqual([API_ROOT]);
    expect(API_ROOT).toBe("/api");

    const options = proxy?.[API_ROOT] as ProxyOptions;
    expect(options.target).toBe(origin);
    // 本机服务只接受 127.0.0.1:<端口> 或 localhost:<端口> 的 Host，不改写就是 Vite 自己的端口，会被拒绝。
    expect(options.changeOrigin).toBe(true);
  });

  it("没有设置时不配代理", async () => {
    vi.stubEnv(DEV_PROXY_TARGET_ENV, undefined);
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBeUndefined();
    const config = await loadConfig();

    expect(config.server?.proxy).toBeUndefined();
  });
});
