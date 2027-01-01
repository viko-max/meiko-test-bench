import { EventEmitter } from "node:events";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tmp } from "./helpers/tmp.js";
import { projectRoot } from "../src/server/paths.js";
import {
  DEV_PROXY_TARGET_ENV,
  EXIT_PATH,
  META_PATH,
  TOKEN_HEADER,
  appendTokenFragment,
  readTokenFragment,
} from "../src/shared/api/index.js";
import {
  UsageError,
  WEB_DIST_PATH,
  WEB_MESSAGES,
  WEB_PROJECT_DIR,
  browserCommandFor,
  ensureWebBuild,
  openInBrowser,
  runWeb,
  runWebDev,
  type SpawnFn,
  type WebCreateServer,
} from "../scripts/web-common.js";

const url = "http://127.0.0.1:4321/#token=abc";

interface SpawnCall {
  command: string;
  args: readonly string[];
  options: SpawnOptions;
}

/**
 * 假的 spawn：记录调用，并在下一个微任务里发出 spawn 或 error 事件。
 * 测试里绝不真的启动外部程序。
 */
function fakeSpawn(outcome: "spawn" | "error"): { spawn: SpawnFn; calls: SpawnCall[]; wasUnreffed: () => boolean } {
  const calls: SpawnCall[] = [];
  let unreffed = false;
  const spawn = ((command: string, args?: readonly string[], options?: SpawnOptions): ChildProcess => {
    calls.push({ command, args: args ?? [], options: options ?? {} });
    const child = new EventEmitter() as EventEmitter & { unref(): void };
    child.unref = () => {
      unreffed = true;
    };
    queueMicrotask(() => {
      child.emit(outcome, outcome === "error" ? new Error("spawn 失败") : undefined);
    });
    return child as unknown as ChildProcess;
  }) as unknown as SpawnFn;
  return { spawn, calls, wasUnreffed: () => unreffed };
}

interface CreateServerCall {
  root: string;
  server: { open: false };
  /** 调用那一刻 DEV_PROXY_TARGET_ENV 的值（runWebDev 应该已经把它设成本机服务地址）。 */
  proxyTarget: string | undefined;
}

/** 假开发服务器的配置：本地地址，以及 createServer / listen 环节的失败和 resolvedUrls 的形态。 */
interface FakeDevServerOptions {
  localUrl?: string;
  createServerError?: Error;
  listenError?: Error;
  resolvedUrls?: { readonly local: readonly string[] } | null;
}

/**
 * 假的 Vite createServer：绝不启动真的 Vite 开发服务器，只记录调用参数、事件顺序和 close 次数，
 * 并在调用那一刻抓下环境变量里的本机服务地址，供测试核对交给 Vite 的代理目标。
 */
function fakeCreateServer(options: FakeDevServerOptions = {}): {
  createServer: WebCreateServer;
  calls: CreateServerCall[];
  events: string[];
  closeCount: () => number;
} {
  const calls: CreateServerCall[] = [];
  const events: string[] = [];
  let closes = 0;
  const createServer: WebCreateServer = async (createOptions) => {
    calls.push({ root: createOptions.root, server: createOptions.server, proxyTarget: process.env[DEV_PROXY_TARGET_ENV] });
    events.push("createServer");
    if (options.createServerError !== undefined) throw options.createServerError;
    return {
      resolvedUrls: options.resolvedUrls === undefined ? { local: [options.localUrl ?? ""] } : options.resolvedUrls,
      // 先空转一个微任务再记事件：调用方没有 await listen() 时，顺序就会变成 open 在 listen 前面。
      listen: async () => {
        await Promise.resolve();
        if (options.listenError !== undefined) throw options.listenError;
        events.push("listen");
      },
      close: async () => {
        closes += 1;
        events.push("close");
      },
    };
  };
  return { createServer, calls, events, closeCount: () => closes };
}

describe("browserCommandFor", () => {
  it("Windows 用 explorer.exe 打开地址", () => {
    expect(browserCommandFor("win32", url)).toEqual({ command: "explorer.exe", args: [url] });
  });

  it("macOS 用 open 打开地址", () => {
    expect(browserCommandFor("darwin", url)).toEqual({ command: "open", args: [url] });
  });

  it("Linux 等类 Unix 桌面系统用 xdg-open 打开地址", () => {
    expect(browserCommandFor("linux", url)).toEqual({ command: "xdg-open", args: [url] });
    expect(browserCommandFor("freebsd", url).command).toBe("xdg-open");
  });

  it("不认识的平台抛出带中文说明的 Error", () => {
    expect(() => browserCommandFor("sunos", url)).toThrowError(Error);
    expect(() => browserCommandFor("sunos", url)).toThrowError(/不支持/);
    expect(() => browserCommandFor("plan9" as NodeJS.Platform, url)).toThrowError(/不支持/);
  });

  it("地址只作为参数数组里的一项，不经 shell", () => {
    const { args } = browserCommandFor("darwin", "http://127.0.0.1:1/#token=a b&c=d");
    expect(args).toHaveLength(1);
    expect(args[0]).toBe("http://127.0.0.1:1/#token=a b&c=d");
  });
});

describe("ensureWebBuild", () => {
  it("网页产物目录是 <项目目录>/web/dist，网页端工程目录是它的上一级", () => {
    expect(WEB_DIST_PATH).toBe(join(projectRoot(), "web/dist"));
    expect(WEB_PROJECT_DIR).toBe(join(projectRoot(), "web"));
  });

  it("产物里的 index.html 已存在时不构建", async () => {
    const webDistDir = tmp("meiko-web-dist-");
    writeFileSync(join(webDistDir, "index.html"), "<!doctype html>");
    const roots: string[] = [];
    const built = await ensureWebBuild({
      webDistDir,
      build: async (options) => {
        roots.push(options.root);
      },
    });
    expect(built).toBe(false);
    expect(roots).toEqual([]);
  });

  it("产物缺失时构建一次，并把网页端工程目录交给 build", async () => {
    const webDistDir = tmp("meiko-web-empty-");
    const roots: string[] = [];
    const built = await ensureWebBuild({
      webDistDir,
      log: () => {},
      build: async (options) => {
        roots.push(options.root);
      },
    });
    expect(built).toBe(true);
    expect(roots).toEqual([WEB_PROJECT_DIR]);
  });

  it("构建前后各输出一行中文提示；再次调用时产物已存在，不再构建", async () => {
    const webDistDir = tmp("meiko-web-log-");
    const lines: string[] = [];
    let builds = 0;
    const build = async (): Promise<void> => {
      builds += 1;
      writeFileSync(join(webDistDir, "index.html"), "<!doctype html>");
    };
    expect(await ensureWebBuild({ webDistDir, build, log: (line) => lines.push(line) })).toBe(true);
    expect(lines).toEqual([WEB_MESSAGES.building, WEB_MESSAGES.built]);
    expect(await ensureWebBuild({ webDistDir, build, log: (line) => lines.push(line) })).toBe(false);
    expect(builds).toBe(1);
    expect(lines).toHaveLength(2);
  });

  it("构建失败时抛出带中文说明的 Error", async () => {
    const webDistDir = tmp("meiko-web-fail-");
    await expect(
      ensureWebBuild({
        webDistDir,
        log: () => {},
        build: async () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrowError(WEB_MESSAGES.buildFailed);
  });
});

describe("openInBrowser", () => {
  it("子进程启动成功时返回 true，并按平台用参数数组打开地址", async () => {
    const { spawn, calls, wasUnreffed } = fakeSpawn("spawn");
    await expect(openInBrowser(url, { platform: "win32", spawn })).resolves.toBe(true);
    expect(calls).toEqual([
      { command: "explorer.exe", args: [url], options: { windowsHide: true, stdio: "ignore", shell: false } },
    ]);
    // 不等浏览器退出：取消对子进程的引用，命令行不会被它拖住。
    expect(wasUnreffed()).toBe(true);
  });

  it("macOS 和 Linux 分别用 open 和 xdg-open", async () => {
    const mac = fakeSpawn("spawn");
    await expect(openInBrowser(url, { platform: "darwin", spawn: mac.spawn })).resolves.toBe(true);
    expect(mac.calls[0]?.command).toBe("open");

    const linux = fakeSpawn("spawn");
    await expect(openInBrowser(url, { platform: "linux", spawn: linux.spawn })).resolves.toBe(true);
    expect(linux.calls[0]?.command).toBe("xdg-open");
  });

  it("子进程启动失败（比如找不到命令）时返回 false，不抛错", async () => {
    const { spawn } = fakeSpawn("error");
    await expect(openInBrowser(url, { platform: "linux", spawn })).resolves.toBe(false);
  });
});

describe("runWeb", () => {
  /** 不真的构建：产物目录指向一个已经放了 index.html 的临时目录。 */
  function preparedDist(): { webDistDir: string; build: () => Promise<never> } {
    const webDistDir = tmp("meiko-web-run-");
    writeFileSync(join(webDistDir, "index.html"), "<!doctype html>");
    return {
      webDistDir,
      build: async () => {
        throw new Error("产物已存在，不应该构建");
      },
    };
  }

  /** 启动后带令牌请求 meta，返回服务报告的数据目录。 */
  async function metaDataDir(handle: { accessUrl: string; close(): Promise<void> }): Promise<string> {
    const token = readTokenFragment(new URL(handle.accessUrl).hash) ?? "";
    const response = await fetch(`${new URL(handle.accessUrl).origin}${META_PATH}`, {
      headers: { [TOKEN_HEADER]: token },
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { dataDir: string }).dataDir;
  }

  it("启动服务，并把带令牌片段的访问地址交给打开函数；日志里不出现令牌", async () => {
    const { webDistDir, build } = preparedDist();
    const lines: string[] = [];
    const opened: string[] = [];
    const dataDir = tmp("meiko-web-data-");
    const handle = await runWeb({
      argv: [],
      dataDir,
      port: 0,
      log: (line) => lines.push(line),
      open: (address) => {
        opened.push(address);
        return true;
      },
      build,
      webDistDir,
    });
    try {
      expect(opened).toEqual([handle.accessUrl]);
      expect(handle.accessUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+#token=[0-9a-f]{64}$/);

      // 令牌只存在于访问地址里；服务能认它，日志行里没有它。
      const token = readTokenFragment(new URL(handle.accessUrl).hash);
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(lines.join("\n")).not.toContain(token ?? "never");
      // 直接给的 dataDir 生效。
      expect(await metaDataDir(handle)).toBe(dataDir);
    } finally {
      await handle.close();
    }
    await handle.closed;
    // 再次 close() 不报错。
    await expect(handle.close()).resolves.toBeUndefined();
  });

  it("启动参数里的 --data-dir 生效；和直接给的 dataDir 同时存在时以直接给的为准", async () => {
    const { webDistDir, build } = preparedDist();
    const fromArgv = tmp("meiko-web-argv-");
    const direct = tmp("meiko-web-direct-");
    const onlyArgv = await runWeb({ argv: ["--data-dir", fromArgv], port: 0, log: () => {}, open: () => true, build, webDistDir });
    try {
      expect(await metaDataDir(onlyArgv)).toBe(fromArgv);
    } finally {
      await onlyArgv.close();
    }
    const both = await runWeb({ argv: ["--data-dir", fromArgv], dataDir: direct, port: 0, log: () => {}, open: () => true, build, webDistDir });
    try {
      expect(await metaDataDir(both)).toBe(direct);
    } finally {
      await both.close();
    }
  });

  it("打不开浏览器时，把完整访问地址作为提示打印一次，其余日志里没有令牌", async () => {
    const { webDistDir, build } = preparedDist();
    const lines: string[] = [];
    const handle = await runWeb({
      argv: [],
      port: 0,
      log: (line) => lines.push(line),
      open: async () => false,
      build,
      webDistDir,
    });
    try {
      const token = readTokenFragment(new URL(handle.accessUrl).hash) ?? "never";
      const withToken = lines.filter((line) => line.includes(token));
      expect(withToken).toEqual([WEB_MESSAGES.openFailed(handle.accessUrl)]);
      expect(withToken[0]).toContain(handle.accessUrl);
      expect(withToken[0]).toMatch(/\p{Script=Han}/u);
      // 服务自己的日志行（含启动行）都在，且不含令牌。
      expect(lines.length).toBeGreaterThan(1);
    } finally {
      await handle.close();
    }
  });

  it("打开函数抛错时也按打不开处理", async () => {
    const { webDistDir, build } = preparedDist();
    const lines: string[] = [];
    const handle = await runWeb({
      argv: [],
      port: 0,
      log: (line) => lines.push(line),
      open: () => {
        throw new Error("boom");
      },
      build,
      webDistDir,
    });
    try {
      expect(lines).toContain(WEB_MESSAGES.openFailed(handle.accessUrl));
    } finally {
      await handle.close();
    }
  });

  it("启动参数不正确时抛出 UsageError（带中文说明），不启动服务", async () => {
    const { webDistDir, build } = preparedDist();
    let opened = 0;
    const promise = runWeb({
      argv: ["--bogus"],
      port: 0,
      log: () => {},
      open: () => {
        opened += 1;
        return true;
      },
      build,
      webDistDir,
    });
    await expect(promise).rejects.toBeInstanceOf(UsageError);
    await expect(promise).rejects.toThrowError(/无法识别/);
    expect(opened).toBe(0);
  });
});

describe("runWebDev", () => {
  /** 假开发服务器的本地地址：和本机服务的地址（127.0.0.1:随机端口）不同源，便于区分交给浏览器的是谁的地址。 */
  const devLocalUrl = "http://localhost:5173/";

  /** 测试开始时的环境变量值；afterEach 里恢复，断言失败也不会把值漏给其它测试。 */
  let savedTarget: string | undefined;
  beforeEach(() => {
    savedTarget = process.env[DEV_PROXY_TARGET_ENV];
  });
  afterEach(() => {
    if (savedTarget === undefined) delete process.env[DEV_PROXY_TARGET_ENV];
    else process.env[DEV_PROXY_TARGET_ENV] = savedTarget;
  });

  /** 用令牌请求本机服务的 meta 接口；服务已关闭（端口不再监听）时 fetch 会直接失败。 */
  function requestMeta(origin: string, token: string): Promise<Response> {
    return fetch(`${origin}${META_PATH}`, { headers: { [TOKEN_HEADER]: token } });
  }

  it("起本机服务和开发服务器，把带令牌片段的开发地址交给打开函数；环境变量指向本机服务", async () => {
    const previousTarget = process.env[DEV_PROXY_TARGET_ENV];
    const fake = fakeCreateServer({ localUrl: devLocalUrl });
    const opened: string[] = [];
    const lines: string[] = [];
    const dataDir = tmp("meiko-web-dev-");
    const handle = await runWebDev({
      argv: [],
      dataDir,
      port: 0,
      log: (line) => lines.push(line),
      open: (address) => {
        opened.push(address);
        fake.events.push("open");
        return true;
      },
      createServer: fake.createServer,
    });
    // 调用那一刻抓下的本机服务地址，和访问地址片段里的令牌；关闭后的断言还要用它们。
    const origin = fake.calls[0]?.proxyTarget;
    const token = readTokenFragment(new URL(handle.accessUrl).hash) ?? "";
    try {
      // createServer 只被调用一次，参数是网页端工程目录和 open: false。
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0]?.root).toBe(WEB_PROJECT_DIR);
      expect(fake.calls[0]?.server).toEqual({ open: false });
      // 调用那一刻环境变量已经是本机服务的地址（端口随机，监听之后才知道），打开期间保持不变。
      expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(process.env[DEV_PROXY_TARGET_ENV]).toBe(origin);

      // 交给浏览器的是假开发服务器的地址加令牌片段，只打开一次。
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(handle.accessUrl).toBe(appendTokenFragment(devLocalUrl, token));
      expect(opened).toEqual([handle.accessUrl]);

      // 这个令牌就是本机服务的令牌：用它请求环境变量地址上的 meta 返回 200，数据目录也是传入的那个。
      const response = await requestMeta(origin!, token);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { dataDir: string }).dataDir).toBe(dataDir);

      // 事件顺序：listen 完成之后才打开浏览器。
      expect(fake.events).toEqual(["createServer", "listen", "open"]);

      // 日志行（含本机服务自己的启动行）里没有令牌。
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join("\n")).not.toContain(token);
    } finally {
      await handle.close();
    }
    await handle.closed;
    // 关闭后：环境变量回到原状；开发服务器只关一次；本机服务不再应答。
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBe(previousTarget);
    expect(fake.closeCount()).toBe(1);
    await expect(requestMeta(origin!, token)).rejects.toThrow();
    // 再次 close() 不报错，也不再关开发服务器。
    await expect(handle.close()).resolves.toBeUndefined();
    expect(fake.closeCount()).toBe(1);
  });

  it("环境变量原有值在关闭后原样恢复", async () => {
    process.env[DEV_PROXY_TARGET_ENV] = "http://previous.example";
    const fake = fakeCreateServer({ localUrl: devLocalUrl });
    const handle = await runWebDev({
      argv: [],
      dataDir: tmp("meiko-web-dev-prev-"),
      port: 0,
      log: () => {},
      open: () => true,
      createServer: fake.createServer,
    });
    try {
      // 打开期间换成本机服务的地址。
      expect(process.env[DEV_PROXY_TARGET_ENV]).toBe(fake.calls[0]?.proxyTarget);
      expect(process.env[DEV_PROXY_TARGET_ENV]).not.toBe("http://previous.example");
    } finally {
      await handle.close();
    }
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBe("http://previous.example");
  });

  it("环境变量原本未设置时，关闭后回到未设置状态", async () => {
    delete process.env[DEV_PROXY_TARGET_ENV];
    const fake = fakeCreateServer({ localUrl: devLocalUrl });
    const handle = await runWebDev({
      argv: [],
      dataDir: tmp("meiko-web-dev-unset-"),
      port: 0,
      log: () => {},
      open: () => true,
      createServer: fake.createServer,
    });
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBe(fake.calls[0]?.proxyTarget);
    await handle.close();
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBeUndefined();
  });

  it("createServer 抛错时原样抛出：环境变量恢复、本机服务关闭、浏览器没打开", async () => {
    delete process.env[DEV_PROXY_TARGET_ENV];
    const createServerError = new Error("createServer 失败");
    const fake = fakeCreateServer({ localUrl: devLocalUrl, createServerError });
    let opened = 0;
    const promise = runWebDev({
      argv: [],
      dataDir: tmp("meiko-web-dev-create-fail-"),
      port: 0,
      log: () => {},
      open: () => {
        opened += 1;
        return true;
      },
      createServer: fake.createServer,
    });
    await expect(promise).rejects.toBe(createServerError);
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBeUndefined();
    // 本机服务已经不在监听：用它启动时的地址请求 meta，fetch 直接失败（还在监听的话这里会拿到 401 应答）。
    const origin = fake.calls[0]?.proxyTarget;
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await expect(requestMeta(origin!, "")).rejects.toThrow();
    expect(opened).toBe(0);
    // createServer 没成功，没有可以关的开发服务器。
    expect(fake.closeCount()).toBe(0);
  });

  it("listen 抛错时原样抛出：先关开发服务器，本机服务和环境变量也收拾干净，浏览器没打开", async () => {
    delete process.env[DEV_PROXY_TARGET_ENV];
    const listenError = new Error("listen 失败");
    const fake = fakeCreateServer({ localUrl: devLocalUrl, listenError });
    let opened = 0;
    const promise = runWebDev({
      argv: [],
      dataDir: tmp("meiko-web-dev-listen-fail-"),
      port: 0,
      log: () => {},
      open: () => {
        opened += 1;
        return true;
      },
      createServer: fake.createServer,
    });
    await expect(promise).rejects.toBe(listenError);
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBeUndefined();
    const origin = fake.calls[0]?.proxyTarget;
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await expect(requestMeta(origin!, "")).rejects.toThrow();
    expect(fake.closeCount()).toBe(1);
    expect(opened).toBe(0);
  });

  /** resolvedUrls 拿不到本地地址的两种形态：断言同样的中文错误和收拾动作。 */
  async function expectDevServerNoUrl(resolvedUrls: { readonly local: readonly string[] } | null): Promise<void> {
    delete process.env[DEV_PROXY_TARGET_ENV];
    const fake = fakeCreateServer({ localUrl: devLocalUrl, resolvedUrls });
    let opened = 0;
    const promise = runWebDev({
      argv: [],
      dataDir: tmp("meiko-web-dev-nourl-"),
      port: 0,
      log: () => {},
      open: () => {
        opened += 1;
        return true;
      },
      createServer: fake.createServer,
    });
    await expect(promise).rejects.toThrowError(WEB_MESSAGES.devServerNoUrl);
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBeUndefined();
    const origin = fake.calls[0]?.proxyTarget;
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await expect(requestMeta(origin!, "")).rejects.toThrow();
    expect(fake.closeCount()).toBe(1);
    expect(opened).toBe(0);
  }

  it("开发服务器报告 resolvedUrls 为 null 时，抛出无法取得地址的中文错误并收拾干净", async () => {
    await expectDevServerNoUrl(null);
  });

  it("本地地址列表为空时抛出同样的错误", async () => {
    await expectDevServerNoUrl({ local: [] });
  });

  it("本机服务自己退出（网页里的退出接口）时，closed 兑现、环境变量恢复、开发服务器跟着关闭", async () => {
    delete process.env[DEV_PROXY_TARGET_ENV];
    const fake = fakeCreateServer({ localUrl: devLocalUrl });
    const handle = await runWebDev({
      argv: [],
      dataDir: tmp("meiko-web-dev-exit-"),
      port: 0,
      log: () => {},
      open: () => true,
      createServer: fake.createServer,
    });
    const origin = fake.calls[0]?.proxyTarget;
    const token = readTokenFragment(new URL(handle.accessUrl).hash) ?? "";
    const response = await fetch(`${origin}${EXIT_PATH}`, { method: "POST", headers: { [TOKEN_HEADER]: token } });
    expect(response.status).toBe(200);
    await handle.closed;
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBeUndefined();
    expect(fake.closeCount()).toBe(1);
  });

  it("启动参数不正确时抛出 UsageError：不碰环境变量、不建开发服务器、不开浏览器", async () => {
    process.env[DEV_PROXY_TARGET_ENV] = "http://previous.example";
    const fake = fakeCreateServer({ localUrl: devLocalUrl });
    let opened = 0;
    const promise = runWebDev({
      argv: ["--bogus"],
      port: 0,
      log: () => {},
      open: () => {
        opened += 1;
        return true;
      },
      createServer: fake.createServer,
    });
    await expect(promise).rejects.toBeInstanceOf(UsageError);
    await expect(promise).rejects.toThrowError(/无法识别/);
    expect(process.env[DEV_PROXY_TARGET_ENV]).toBe("http://previous.example");
    expect(fake.calls).toEqual([]);
    expect(fake.closeCount()).toBe(0);
    expect(opened).toBe(0);
  });
});
