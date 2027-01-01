import { EventEmitter } from "node:events";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tmp } from "./helpers/tmp.js";
import { projectRoot } from "../src/server/paths.js";
import { META_PATH, TOKEN_HEADER, readTokenFragment } from "../src/shared/api/index.js";
import {
  UsageError,
  WEB_DIST_PATH,
  WEB_MESSAGES,
  WEB_PROJECT_DIR,
  browserCommandFor,
  ensureWebBuild,
  openInBrowser,
  runWeb,
  type SpawnFn,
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
