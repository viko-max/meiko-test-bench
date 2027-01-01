import { describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmp } from "./helpers/tmp.js";
import { createServerApp, type ServerAppConfig } from "../src/server/app.js";
import { isAllowedHost, tokenMatches } from "../src/server/security.js";
import { resolveStaticTarget } from "../src/server/static-files.js";
import {
  ApiErrorResponseSchema,
  ExitResponseSchema,
  MetaResponseSchema,
  EXIT_PATH,
  META_PATH,
  TOKEN_HEADER,
} from "../src/shared/api/index.js";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const PORT = 45678;
const HOST = `127.0.0.1:${PORT}`;
const LOCALHOST = `localhost:${PORT}`;
const VERSION = "9.9.9-test";
const INDEX_HTML = "<!doctype html><title>首页</title><div id=\"root\"></div>";

/** 只带 Host（没有令牌）的请求头。 */
const hostOnly = { host: HOST };
/** Host 和正确令牌都带上的请求头。 */
const authed = { host: HOST, [TOKEN_HEADER]: TOKEN };

function makeConfig(overrides: Partial<ServerAppConfig> = {}): ServerAppConfig {
  return {
    token: TOKEN,
    getPort: () => PORT,
    dataDir: resolve("server-test-data"),
    webDir: join(tmp("meiko-server-app-"), "web", "dist"),
    version: VERSION,
    ...overrides,
  };
}

async function expectError(response: Response, status: number, error: string): Promise<void> {
  expect(response.status).toBe(status);
  const body = ApiErrorResponseSchema.parse(await response.json());
  expect(body.error).toBe(error);
  expect(body.message.length).toBeGreaterThan(0);
}

/** 收集日志行的数组，供检查日志里没有令牌。 */
function collectLogs(): { lines: string[]; log: (line: string) => void } {
  const lines: string[] = [];
  return { lines, log: (line) => lines.push(line) };
}

/** 在临时目录里搭一个最小的网页产物目录，返回产物目录。 */
function buildWebDir(): string {
  const webDir = join(tmp("meiko-web-"), "web", "dist");
  mkdirSync(webDir, { recursive: true });
  writeFileSync(join(webDir, "index.html"), INDEX_HTML);
  mkdirSync(join(webDir, "assets"), { recursive: true });
  mkdirSync(join(webDir, "sub"), { recursive: true });
  mkdirSync(join(webDir, "empty-dir"), { recursive: true });
  writeFileSync(join(webDir, "assets", "app.js"), 'console.log("app");\n');
  writeFileSync(join(webDir, "assets", "style.css"), "body { margin: 0; }\n");
  writeFileSync(join(webDir, "assets", "data.bin"), new Uint8Array([0, 1, 2, 255]));
  writeFileSync(join(webDir, "sub", "index.html"), "<p>子目录首页</p>");
  return webDir;
}

/** 列出响应里所有以 access-control-allow- 开头的头名。 */
function corsHeaders(response: Response): string[] {
  const names: string[] = [];
  response.headers.forEach((_, name) => {
    if (name.toLowerCase().startsWith("access-control-allow-")) names.push(name);
  });
  return names;
}

describe("isAllowedHost", () => {
  it.each(["127.0.0.1:4444", "localhost:4444", "LOCALHOST:4444", "LocalHost:4444"])("接受 %s", (host) => {
    expect(isAllowedHost(host, 4444)).toBe(true);
  });

  it.each([
    "evil.example:4444",
    "127.0.0.1:5555",
    "localhost:5555",
    "127.0.0.1",
    "localhost",
    "[::1]:4444",
    "0.0.0.0:4444",
    "127.0.0.1:4444 ",
    " 127.0.0.1:4444",
    "127.0.0.1:04444",
    "127.0.0.1:4444:1",
    "evil.example/127.0.0.1:4444",
    "",
  ])("拒绝 %s", (host) => {
    expect(isAllowedHost(host, 4444)).toBe(false);
  });

  it("缺少 Host 头时拒绝", () => {
    expect(isAllowedHost(undefined, 4444)).toBe(false);
  });
});

describe("tokenMatches", () => {
  it("两边相同时为 true", () => {
    expect(tokenMatches("abc", "abc")).toBe(true);
    expect(tokenMatches("", "")).toBe(true);
  });

  it("两边不同时为 false", () => {
    expect(tokenMatches("abc", "abd")).toBe(false);
    expect(tokenMatches("abc", "ABC")).toBe(false);
    expect(tokenMatches("abc", " abc")).toBe(false);
  });

  it("缺少令牌时为 false", () => {
    expect(tokenMatches("abc", undefined)).toBe(false);
    expect(tokenMatches("", undefined)).toBe(false);
  });

  it("长度不同的输入不抛错且为 false", () => {
    expect(() => tokenMatches("abc", "ab")).not.toThrow();
    expect(tokenMatches("abc", "ab")).toBe(false);
    expect(tokenMatches("ab", "abc")).toBe(false);
    expect(tokenMatches("a".repeat(64), "a")).toBe(false);
    expect(tokenMatches("a", "a".repeat(100_000))).toBe(false);
  });
});

describe("Host 检查", () => {
  it.each([
    "evil.example",
    `127.0.0.1:${PORT + 1}`,
    `localhost:${PORT + 1}`,
    "127.0.0.1",
    "localhost",
    `127.0.0.1:${PORT}:${PORT}`,
  ])("Host 为 %s 时返回 403 和错误体", async (host) => {
    const app = createServerApp(makeConfig());
    const response = await app.request(META_PATH, { headers: { host, [TOKEN_HEADER]: TOKEN } });
    await expectError(response, 403, "forbidden");
    expect(corsHeaders(response)).toEqual([]);
  });

  it("没有 Host 头时返回 403", async () => {
    const app = createServerApp(makeConfig());
    const response = await app.request(META_PATH, { headers: { [TOKEN_HEADER]: TOKEN } });
    await expectError(response, 403, "forbidden");
  });

  it("Host 不对时静态资源也一样被拒", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request("/", { headers: { host: "evil.example" } });
    await expectError(response, 403, "forbidden");
  });

  it.each([HOST, LOCALHOST, `LOCALHOST:${PORT}`])("Host 为 %s 时通过", async (host) => {
    const app = createServerApp(makeConfig());
    const response = await app.request(META_PATH, { headers: { host, [TOKEN_HEADER]: TOKEN } });
    expect(response.status).toBe(200);
  });
});

describe("令牌检查", () => {
  it("没有令牌 401", async () => {
    const app = createServerApp(makeConfig());
    await expectError(await app.request(META_PATH, { headers: hostOnly }), 401, "unauthorized");
  });

  it("令牌错误 401", async () => {
    const app = createServerApp(makeConfig());
    await expectError(await app.request(META_PATH, { headers: { host: HOST, [TOKEN_HEADER]: `${TOKEN}x` } }), 401, "unauthorized");
    await expectError(await app.request(META_PATH, { headers: { host: HOST, [TOKEN_HEADER]: "" } }), 401, "unauthorized");
  });

  it("令牌正确 200", async () => {
    const app = createServerApp(makeConfig());
    expect((await app.request(META_PATH, { headers: authed })).status).toBe(200);
  });

  it("/api/ 下不存在的路径没有令牌时也是 401 而不是 404", async () => {
    const app = createServerApp(makeConfig());
    await expectError(await app.request("/api/v1/nothing", { headers: hostOnly }), 401, "unauthorized");
    await expectError(await app.request("/api/nothing", { headers: hostOnly }), 401, "unauthorized");
    await expectError(await app.request("/api", { headers: hostOnly }), 401, "unauthorized");
    await expectError(await app.request("/api/", { headers: hostOnly }), 401, "unauthorized");
  });

  it("令牌错误时退出接口也是 401，且不会触发退出", async () => {
    const onExit = vi.fn();
    const app = createServerApp(makeConfig({ onExit }));
    await expectError(
      await app.request(EXIT_PATH, { method: "POST", headers: { host: HOST, [TOKEN_HEADER]: "nope" } }),
      401,
      "unauthorized",
    );
    await new Promise((wake) => setTimeout(wake, 10));
    expect(onExit).not.toHaveBeenCalled();
  });

  it("静态资源不需要令牌", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    for (const path of ["/", "/index.html", "/assets/app.js", "/some/client/route"]) {
      const response = await app.request(path, { headers: hostOnly });
      expect(response.status).toBe(200);
      expect(await response.text()).not.toContain("unauthorized");
    }
  });

  it("/api 之外但以 api 开头的路径不在保护范围内", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request("/apix", { headers: hostOnly });
    expect(response.status).not.toBe(401);
  });
});

describe("GET /api/v1/meta", () => {
  it("返回 200，响应体能被 MetaResponseSchema 解析，字段等于配置", async () => {
    const config = makeConfig();
    const app = createServerApp(config);
    const response = await app.request(META_PATH, { headers: authed });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const meta = MetaResponseSchema.parse(await response.json());
    expect(meta).toEqual({
      version: config.version,
      enabledFeatures: [],
      dataDir: config.dataDir,
      offlineDemo: false,
    });
  });

  it("用 HEAD 也能访问", async () => {
    const app = createServerApp(makeConfig());
    const response = await app.request(META_PATH, { method: "HEAD", headers: authed });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it.each(["POST", "PUT", "DELETE", "PATCH"])("用 %s 访问返回 405", async (method) => {
    const app = createServerApp(makeConfig());
    await expectError(await app.request(META_PATH, { method, headers: authed }), 405, "method_not_allowed");
  });
});

describe("CORS", () => {
  it("接口响应里没有 CORS 头", async () => {
    const app = createServerApp(makeConfig());
    const response = await app.request(META_PATH, {
      headers: { ...authed, origin: "http://evil.example" },
    });
    expect(corsHeaders(response)).toEqual([]);
  });

  it("错误响应里没有 CORS 头", async () => {
    const app = createServerApp(makeConfig());
    expect(corsHeaders(await app.request(META_PATH, { headers: { host: HOST } }))).toEqual([]);
    expect(corsHeaders(await app.request(META_PATH, { headers: { host: "evil.example" } }))).toEqual([]);
  });

  it("静态响应里没有 CORS 头", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request("/", { headers: { ...hostOnly, origin: "http://evil.example" } });
    expect(response.status).toBe(200);
    expect(corsHeaders(response)).toEqual([]);
  });

  it("OPTIONS 请求的响应里没有 CORS 头", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const preflight = {
      host: HOST,
      origin: "http://evil.example",
      "access-control-request-method": "GET",
      "access-control-request-headers": TOKEN_HEADER,
    };
    for (const path of [META_PATH, "/", "/assets/app.js"]) {
      const response = await app.request(path, { method: "OPTIONS", headers: preflight });
      expect(corsHeaders(response)).toEqual([]);
    }
  });

  it("兜底：处理链里哪怕有路由设置了 CORS 头，返回前也会被删掉", async () => {
    const app = createServerApp(makeConfig());
    app.post("/leak", (c) => c.text("leak", 200, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Credentials": "true" }));
    const response = await app.request("/leak", { method: "POST", headers: hostOnly });
    expect(response.status).toBe(200);
    expect(corsHeaders(response)).toEqual([]);
  });
});

describe("POST /api/v1/exit", () => {
  it("没有令牌 401", async () => {
    const app = createServerApp(makeConfig({ onExit: vi.fn() }));
    await expectError(await app.request(EXIT_PATH, { method: "POST", headers: hostOnly }), 401, "unauthorized");
  });

  it("有令牌的 POST 返回 { exiting: true }，之后 onExit 恰好被调用一次", async () => {
    const onExit = vi.fn();
    const app = createServerApp(makeConfig({ onExit }));
    const response = await app.request(EXIT_PATH, { method: "POST", headers: authed });
    expect(response.status).toBe(200);
    expect(ExitResponseSchema.parse(await response.json())).toEqual({ exiting: true });
    expect(onExit).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    await new Promise((wake) => setTimeout(wake, 20));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("没有配置 onExit 时也能正常应答", async () => {
    const app = createServerApp(makeConfig());
    const response = await app.request(EXIT_PATH, { method: "POST", headers: authed });
    expect(response.status).toBe(200);
  });

  it("GET 返回 405，且不会触发退出", async () => {
    const onExit = vi.fn();
    const app = createServerApp(makeConfig({ onExit }));
    await expectError(await app.request(EXIT_PATH, { headers: authed }), 405, "method_not_allowed");
    await expectError(await app.request(EXIT_PATH, { method: "DELETE", headers: authed }), 405, "method_not_allowed");
    await new Promise((wake) => setTimeout(wake, 10));
    expect(onExit).not.toHaveBeenCalled();
  });

  it("onExit 同步抛错时服务不崩，日志里有一行，且不含令牌", async () => {
    const onExit = vi.fn(() => {
      throw new Error("退出失败");
    });
    const { lines, log } = collectLogs();
    const app = createServerApp(makeConfig({ onExit, log }));
    const response = await app.request(EXIT_PATH, { method: "POST", headers: authed });
    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(lines.length).toBe(1));
    expect(lines[0]).toContain("退出失败");
    expect(lines.join("\n")).not.toContain(TOKEN);
    // 服务还能继续应答。
    expect((await app.request(META_PATH, { headers: authed })).status).toBe(200);
  });

  it("onExit 返回被拒绝的 Promise 时也一样", async () => {
    const onExit = vi.fn(async () => {
      throw new Error("异步退出失败");
    });
    const { lines, log } = collectLogs();
    const app = createServerApp(makeConfig({ onExit, log }));
    expect((await app.request(EXIT_PATH, { method: "POST", headers: authed })).status).toBe(200);
    await vi.waitFor(() => expect(lines.length).toBe(1));
    expect(lines[0]).toContain("异步退出失败");
  });
});

describe("静态文件", () => {
  it("/ 返回 index.html", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request("/", { headers: hostOnly });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(INDEX_HTML);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(response.headers.get("content-length")).toBe(String(Buffer.byteLength(INDEX_HTML)));
  });

  it("/index.html 返回 index.html 并带 Cache-Control: no-cache", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request("/index.html", { headers: hostOnly });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(INDEX_HTML);
    expect(response.headers.get("cache-control")).toBe("no-cache");
  });

  it.each([
    { path: "/assets/app.js", body: 'console.log("app");\n', contentType: "text/javascript" },
    { path: "/assets/style.css", body: "body { margin: 0; }\n", contentType: "text/css" },
    { path: "/sub/index.html", body: "<p>子目录首页</p>", contentType: "text/html" },
    { path: "/assets/data.bin", contentType: "application/octet-stream" },
  ])("$path 被返回且 Content-Type 正确（$contentType）", async ({ path, body, contentType }) => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request(path, { headers: hostOnly });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(contentType);
    if (body !== undefined) expect(await response.text()).toBe(body);
    else expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 1, 2, 255]));
    if (!path.endsWith(".html")) expect(response.headers.get("cache-control")).toBeNull();
  });

  it("目录里有 index.html 时返回它", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    for (const path of ["/sub", "/sub/"]) {
      const response = await app.request(path, { headers: hostOnly });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("<p>子目录首页</p>");
    }
  });

  it.each(["/nope", "/assets/missing.js", "/some/client/route", "/empty-dir", "/empty-dir/", "/a/b/c"])(
    "不存在的路径 %s 回退到 index.html",
    async (path) => {
      const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
      const response = await app.request(path, { headers: hostOnly });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(INDEX_HTML);
      expect(response.headers.get("cache-control")).toBe("no-cache");
    },
  );

  it("HEAD 没有正文，响应头与 GET 一致", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const get = await app.request("/assets/app.js", { headers: hostOnly });
    const head = await app.request("/assets/app.js", { method: "HEAD", headers: hostOnly });
    expect(head.status).toBe(get.status);
    expect(head.headers.get("content-type")).toBe(get.headers.get("content-type"));
    expect(head.headers.get("content-length")).toBe(get.headers.get("content-length"));
    expect(await head.text()).toBe("");
  });

  it.each(["POST", "PUT", "DELETE", "PATCH", "OPTIONS"])("静态路径用 %s 返回 405", async (method) => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    await expectError(await app.request("/assets/app.js", { method, headers: hostOnly }), 405, "method_not_allowed");
  });

  it("带查询字符串和片段不影响定位文件", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    const response = await app.request("/assets/app.js?v=1#x", { headers: hostOnly });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('console.log("app");\n');
  });

  it("产物目录不存在时返回 404 和含「构建」的中文提示", async () => {
    const app = createServerApp(makeConfig());
    const response = await app.request("/", { headers: hostOnly });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("text/plain");
    const text = await response.text();
    expect(text).toContain("构建");
    expect(text).toMatch(/[\u4e00-\u9fff]/);
  });

  it("产物目录里没有 index.html 时返回 404 和含「构建」的中文提示", async () => {
    const webDir = join(tmp("meiko-web-empty-"), "web", "dist");
    mkdirSync(webDir, { recursive: true });
    writeFileSync(join(webDir, "assets.txt"), "有文件但没有 index.html");
    const app = createServerApp(makeConfig({ webDir }));
    for (const path of ["/", "/assets.txt", "/nope"]) {
      const response = await app.request(path, { headers: hostOnly });
      expect(response.status).toBe(404);
      expect(await response.text()).toContain("构建");
    }
  });
});

describe("路径穿越", () => {
  const traversalPaths = [
    "/../package.json",
    "/%2e%2e/package.json",
    "/..%2fpackage.json",
    "/assets/../../package.json",
    "/%5c..%5cpackage.json",
    "/a%00b",
    "/%00",
    "/%e0%a4%a",
    "/assets\\..\\..\\package.json",
    "/assets/%2e%2e/%2e%2e/package.json",
    "/..%5cpackage.json",
    "/%252e%252e/package.json",
    "/sub/../../../package.json",
    "/./../package.json",
    "/assets/..%2f..%2fpackage.json",
  ];

  /** 在产物目录的上一级放一个带随机标记的文件，证明没有被发出去。 */
  function buildEscapeFixture(): { app: ReturnType<typeof createServerApp>; marker: string; root: string; webDir: string } {
    const root = tmp("meiko-escape-");
    const webDir = join(root, "web", "dist");
    mkdirSync(webDir, { recursive: true });
    writeFileSync(join(webDir, "index.html"), INDEX_HTML);
    mkdirSync(join(webDir, "assets"), { recursive: true });
    const marker = `OUTSIDE-${randomBytes(8).toString("hex")}`;
    writeFileSync(join(root, "package.json"), `{"secret":"${marker}"}`);
    return { app: createServerApp(makeConfig({ webDir })), marker, root, webDir };
  }

  it.each(traversalPaths)("%s 不泄露产物目录之外的内容", async (path) => {
    const { app, marker } = buildEscapeFixture();
    const response = await app.request(path, { headers: hostOnly });
    expect([200, 400, 403, 404]).toContain(response.status);
    const text = await response.text();
    expect(text).not.toContain(marker);
    expect(text).not.toContain("secret");
  });

  it.each([
    { path: "/..%2fpackage.json", status: 403 },
    { path: "/assets/..%2f..%2fpackage.json", status: 403 },
  ])("$path 由本服务拒绝为 $status", async ({ path, status }) => {
    const { app } = buildEscapeFixture();
    const response = await app.request(path, { headers: hostOnly });
    await expectError(response, status, "forbidden");
  });

  it.each([{ path: "/%5c..%5cpackage.json", status: 400 }, { path: "/a%00b", status: 400 }, { path: "/%e0%a4%a", status: 400 }])(
    "$path 由本服务拒绝为 $status",
    async ({ path, status }) => {
      const { app } = buildEscapeFixture();
      await expectError(await app.request(path, { headers: hostOnly }), status, "bad_request");
    },
  );

  it("产物目录里的目录联接指向外面时拒绝（403），不泄露", async () => {
    const { app, marker, root, webDir } = buildEscapeFixture();
    try {
      symlinkSync(root, join(webDir, "escape"), "junction"); // junction：Windows 上不需要管理员权限
    } catch {
      return; // 没有创建联接的权限：无法构造这种场景，跳过
    }
    // 联接确实通到外面：外面的文件带着标记。
    expect(readFileSync(join(webDir, "escape", "package.json"), "utf8")).toContain(marker);

    const bodies: string[] = [];
    // 穿过联接的路径一律拒绝：最终文件存在、不存在、或者绕出去又绕回来，都一样。
    for (const path of [
      "/escape/package.json",
      "/escape/web/package.json",
      "/escape/nope.json",
      "/escape",
      "/escape/",
      "/escape/web/dist/index.html",
    ]) {
      const response = await app.request(path, { headers: hostOnly });
      const text = await response.text();
      expect(response.status, path).toBe(403);
      expect(ApiErrorResponseSchema.parse(JSON.parse(text)).error, path).toBe("forbidden");
      bodies.push(text);
    }
    expect(bodies.join("\n")).not.toContain(marker);
    // 联接不影响产物目录里正常文件的访问。
    expect((await app.request("/index.html", { headers: hostOnly })).status).toBe(200);
  });
});

describe("resolveStaticTarget", () => {
  function fixture(): { root: string; webDir: string; marker: string } {
    const root = tmp("meiko-resolve-");
    const webDir = join(root, "web", "dist");
    mkdirSync(join(webDir, "assets"), { recursive: true });
    mkdirSync(join(webDir, "sub"), { recursive: true });
    mkdirSync(join(webDir, "empty-dir"), { recursive: true });
    writeFileSync(join(webDir, "index.html"), INDEX_HTML);
    writeFileSync(join(webDir, "assets", "app.js"), "app");
    writeFileSync(join(webDir, "sub", "index.html"), "sub index");
    const marker = `OUTSIDE-${randomBytes(8).toString("hex")}`;
    writeFileSync(join(root, "package.json"), `{"secret":"${marker}"}`);
    return { root, webDir, marker };
  }

  it.each([
    { path: "/", expected: "index.html" },
    { path: "/index.html", expected: "index.html" },
    { path: "/assets/app.js", expected: join("assets", "app.js") },
    { path: "/sub", expected: join("sub", "index.html") },
    { path: "/sub/", expected: join("sub", "index.html") },
    { path: "/sub/index.html", expected: join("sub", "index.html") },
    { path: "/assets//app.js", expected: join("assets", "app.js") },
  ])("$path 解析为产物目录内的 $expected", async ({ path, expected }) => {
    const { webDir } = fixture();
    const result = await resolveStaticTarget(webDir, path);
    expect(result.kind).toBe("file");
    // 期望值用 native 版：Windows 上 JavaScript 实现的 realpathSync 不展开 8.3 短文件名，
    // 而实现用的异步 realpath 会展开；GitHub 的 Windows 机器上临时目录就是短名（C:\Users\RUNNER~1\...）。
    if (result.kind === "file") expect(result.file).toBe(join(realpathSync.native(webDir), expected));
  });

  it.each(["/nope", "/assets/missing.js", "/empty-dir", "/empty-dir/", "/a/b/c"])("$path 回退到产物目录的 index.html", async (path) => {
    const { webDir } = fixture();
    const result = await resolveStaticTarget(webDir, path);
    expect(result.kind).toBe("spa");
    // 期望值同样用 native 版，和实现里异步 realpath 一样展开 8.3 短文件名（原因见上）。
    if (result.kind === "spa") expect(result.file).toBe(join(realpathSync.native(webDir), "index.html"));
  });

  it.each([
    "/../package.json",
    "/assets/../../package.json",
    "/%2e%2e/package.json",
    "/..%2fpackage.json",
    "/assets/%2e%2e/%2e%2e/package.json",
    "/./../package.json",
    "/sub/../../../package.json",
    "/assets/..",
    "/..",
    "//a//../assets/app.js",
  ])("%s 含 .. 时拒绝为 403", async (path) => {
    const { webDir, marker } = fixture();
    const result = await resolveStaticTarget(webDir, path);
    expect(result).toMatchObject({ kind: "rejected", status: 403 });
    expect(JSON.stringify(result)).not.toContain(marker);
  });

  it.each([
    "/%5c..%5cpackage.json",
    "/..%5cpackage.json",
    "/a\\b",
    "\\",
    "/a%00b",
    "/a\0b",
    "/%00",
    "/%e0%a4%a",
    "/%zz",
    "/%",
    "/assets/%",
  ])("%s 编码损坏、含空字节或反斜杠时拒绝为 400", async (path) => {
    const { webDir } = fixture();
    const result = await resolveStaticTarget(webDir, path);
    expect(result).toMatchObject({ kind: "rejected", status: 400 });
  });

  it("产物目录不存在或没有 index.html 时是 not-built", async () => {
    const { root } = fixture();
    expect((await resolveStaticTarget(join(root, "missing"), "/")).kind).toBe("not-built");
    const empty = join(root, "empty");
    mkdirSync(empty);
    writeFileSync(join(empty, "assets.txt"), "x");
    expect((await resolveStaticTarget(empty, "/")).kind).toBe("not-built");
    expect((await resolveStaticTarget(empty, "/assets.txt")).kind).toBe("not-built");
  });

  it("产物目录里的目录联接指向外面时拒绝为 403", async () => {
    const { root, webDir, marker } = fixture();
    try {
      symlinkSync(root, join(webDir, "escape"), "junction");
    } catch {
      return;
    }
    for (const path of [
      "/escape/package.json",
      "/escape",
      "/escape/",
      "/escape/nope.json",
      "/escape/web/dist/index.html",
    ]) {
      const result = await resolveStaticTarget(webDir, path);
      expect(result, path).toMatchObject({ kind: "rejected", status: 403 });
      expect(JSON.stringify(result)).not.toContain(marker);
    }
    // 联接不影响产物目录里正常文件的访问。
    expect((await resolveStaticTarget(webDir, "/index.html")).kind).toBe("file");
  });

  it("Windows 上文件名不区分大小写", async () => {
    const { webDir } = fixture();
    const result = await resolveStaticTarget(webDir, "/ASSETS/APP.JS");
    if (process.platform === "win32") expect(result.kind).toBe("file");
    else expect(result.kind).toBe("spa");
  });
});

describe("错误兜底与未知接口", () => {
  it("带了正确令牌但接口不存在返回 404", async () => {
    const app = createServerApp(makeConfig({ webDir: buildWebDir() }));
    for (const path of ["/api", "/api/", "/api/v1", "/api/v1/nothing", "/api/v1/meta/", "/api/v2/meta"]) {
      await expectError(await app.request(path, { headers: authed }), 404, "not_found");
    }
  });

  it("处理过程抛错时返回 500 和错误体，不把堆栈发给调用方", async () => {
    const { lines, log } = collectLogs();
    // 空版本号不满足共享的 MetaResponseSchema，处理过程会抛错。
    const app = createServerApp(makeConfig({ version: "", log }));
    const response = await app.request(META_PATH, { headers: authed });
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(ApiErrorResponseSchema.parse(JSON.parse(text)).error).toBe("internal");
    expect(text).not.toContain("at ");
    expect(text).not.toContain("ZodError");
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain("出错");
    expect(lines.join("\n")).not.toContain(TOKEN);
  });

  it("错误响应不缓存", async () => {
    const app = createServerApp(makeConfig());
    expect((await app.request(META_PATH, { headers: hostOnly })).headers.get("cache-control")).toBe("no-store");
  });
});
