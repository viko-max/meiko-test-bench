import { describe, expect, it } from "vitest";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers/tmp.js";
import { projectRoot, readAppVersion } from "../src/server/paths.js";
import { startLocalServer } from "../src/server/serve.js";
import {
  ApiErrorResponseSchema,
  ExitResponseSchema,
  MetaResponseSchema,
  EXIT_PATH,
  META_PATH,
  TOKEN_HEADER,
  readTokenFragment,
} from "../src/shared/api/index.js";

/** 等待服务关闭的上限；超时说明退出流程没有把连接收干净。 */
const CLOSE_TIMEOUT_MS = 5_000;

describe("startLocalServer", () => {
  it("真实监听：接口要令牌，退出接口能关闭服务，日志里没有令牌", async () => {
    const dataDir = tmp("meiko-server-data-");
    const lines: string[] = [];
    const server = await startLocalServer({ dataDir, port: 0, log: (line) => lines.push(line) });
    try {
      expect(server.host).toBe("127.0.0.1");
      expect(server.port).toBeGreaterThan(0);
      expect(server.origin).toBe(`http://127.0.0.1:${server.port}`);
      // 共享的 readTokenFragment 接收的是地址的片段部分（网页端用 location.hash）。
      expect(readTokenFragment(new URL(server.accessUrl).hash)).toBe(server.token);
      expect(server.accessUrl.startsWith(`${server.origin}#`)).toBe(true);

      // 没有令牌：401 和统一错误体。
      const anonymous = await fetch(`${server.origin}${META_PATH}`);
      expect(anonymous.status).toBe(401);
      expect(ApiErrorResponseSchema.parse(await anonymous.json()).error).toBe("unauthorized");

      // 令牌错误：401。
      const wrongToken = await fetch(`${server.origin}${META_PATH}`, { headers: { [TOKEN_HEADER]: "wrong" } });
      expect(wrongToken.status).toBe(401);

      // 带令牌：200，响应体符合共享 schema，字段等于启动配置。
      const ok = await fetch(`${server.origin}${META_PATH}`, { headers: { [TOKEN_HEADER]: server.token } });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("cache-control")).toBe("no-store");
      const meta = MetaResponseSchema.parse(await ok.json());
      expect(meta).toEqual({ version: readAppVersion(), enabledFeatures: [], dataDir, offlineDemo: false });
      expect(ok.headers.get("access-control-allow-origin")).toBeNull();

      // 启动行打印了地址；所有日志里都没有令牌。
      const startupLogs = lines.join("\n");
      expect(startupLogs).toContain(server.origin);
      expect(startupLogs).toContain(dataDir);
      expect(startupLogs).not.toContain(server.token);

      // 退出接口：应答之后服务关闭。
      const exitResponse = await fetch(`${server.origin}${EXIT_PATH}`, {
        method: "POST",
        headers: { [TOKEN_HEADER]: server.token },
      });
      expect(exitResponse.status).toBe(200);
      expect(ExitResponseSchema.parse(await exitResponse.json())).toEqual({ exiting: true });

      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        server.closed,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`closed 没有在 ${CLOSE_TIMEOUT_MS} 毫秒内 resolve`)), CLOSE_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));

      expect(lines.join("\n")).not.toContain(server.token);
      // 再次 close() 不报错。
      await expect(server.close()).resolves.toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it("不传 dataDir 时数据目录是项目目录（仓库根）", async () => {
    const server = await startLocalServer({ port: 0, log: () => {} });
    try {
      const response = await fetch(`${server.origin}${META_PATH}`, { headers: { [TOKEN_HEADER]: server.token } });
      expect(response.status).toBe(200);
      expect(MetaResponseSchema.parse(await response.json()).dataDir).toBe(projectRoot());
    } finally {
      await server.close();
    }
  });

  it("每次启动生成不同的随机令牌", async () => {
    const first = await startLocalServer({ dataDir: tmp("meiko-server-a-"), port: 0, log: () => {} });
    const second = await startLocalServer({ dataDir: tmp("meiko-server-b-"), port: 0, log: () => {} });
    try {
      // 32 个随机字节的十六进制编码。
      expect(first.token).toMatch(/^[0-9a-f]{64}$/);
      expect(second.token).toMatch(/^[0-9a-f]{64}$/);
      expect(first.token).not.toBe(second.token);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it("端口被占用时启动失败并给出中文说明", async () => {
    const blocker = await startLocalServer({ dataDir: tmp("meiko-server-block-"), port: 0, log: () => {} });
    try {
      await expect(startLocalServer({ dataDir: tmp("meiko-server-dup-"), port: blocker.port, log: () => {} })).rejects.toThrowError(
        /监听/,
      );
    } finally {
      await blocker.close();
    }
  });
});

describe("项目路径", () => {
  it("projectRoot() 是仓库根的真实路径", () => {
    const repoRoot = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
    expect(projectRoot()).toBe(repoRoot);
    expect(projectRoot().endsWith("src")).toBe(false);
  });

  it("readAppVersion() 等于根 package.json 里的 version", () => {
    const pkg = JSON.parse(readFileSync(join(projectRoot(), "package.json"), "utf8")) as { version: string };
    expect(readAppVersion()).toBe(pkg.version);
    expect(readAppVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
