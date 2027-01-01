/**
 * npm run web 与 npm run web:dev 共用的部分：常量、中文提示、保证网页产物存在、打开浏览器，以及两个流程主体和命令行入口的公共流程。
 * 这里不在流程主体（runWeb、runWebDev）里注册信号处理：信号属于命令行入口（runWebCli），否则测试里没法用。
 * 任何日志行里都不出现令牌；唯一的例外是打不开浏览器时给使用者的那条提示——它把完整的访问地址交给使用者。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { appendTokenFragment, DEV_PROXY_TARGET_ENV } from "../src/shared/api/protocol.js";
import { parseServerArgs, type ServerArgs } from "../src/server/args.js";
import { EXIT_CODES, INDEX_FILE, MESSAGES, WEB_DIST_DIR } from "../src/server/constants.js";
import { projectRoot } from "../src/server/paths.js";
import { startLocalServer, type StartOptions } from "../src/server/serve.js";

// ---------- 路径 ----------

/** 网页端工程目录（Vite 的根目录）的绝对路径：产物目录的上一级（web/dist → web）。 */
export const WEB_PROJECT_DIR: string = join(projectRoot(), dirname(WEB_DIST_DIR));
/** 网页产物目录的绝对路径；本机服务托管的也是它。 */
export const WEB_DIST_PATH: string = join(projectRoot(), WEB_DIST_DIR);

// ---------- 打开浏览器 ----------

/** 各平台打开系统默认浏览器用的命令；表里没有的平台不知道该用什么命令，抛错。 */
const BROWSER_COMMANDS: Readonly<Record<string, string>> = Object.freeze({
  win32: "explorer.exe",
  darwin: "open",
  linux: "xdg-open",
  freebsd: "xdg-open",
  openbsd: "xdg-open",
  netbsd: "xdg-open",
});

// ---------- 给使用者看的文字（只有中文） ----------

export const WEB_MESSAGES = Object.freeze({
  building: "网页产物不存在，正在先构建网页端……",
  built: "网页端构建完成",
  /** 构建过程抛错时的前缀；后面接构建工具自己的说明。 */
  buildFailed: "构建网页端失败：",
  unknownPlatform: (platform: string): string => `不支持的平台「${platform}」：不知道该用什么命令打开浏览器`,
  /** 打不开浏览器时给使用者的提示；带着完整的访问地址（含令牌），是唯一允许出现令牌的输出，只打印一次。 */
  openFailed: (accessUrl: string): string =>
    `没能自动打开浏览器。请在浏览器地址栏里手动打开下面的地址（地址末尾是本次启动的令牌，请勿转发给他人）：\n${accessUrl}`,
  devServerNoUrl: "无法取得网页端开发服务器的地址",
  viteLoadFailed: "无法加载网页端的 Vite：请在仓库根目录执行 npm ci 安装依赖后再试",
});

// ---------- Vite 里本文件用到的部分 ----------
// 入口把网页端那份 Vite 的 build / createServer 交给这里，测试传假的；只依赖这几个函数用到的一小部分签名。

/** 交给 build 的选项：网页端工程目录。 */
export interface WebBuildOptions {
  readonly root: string;
}
export type WebBuild = (options: WebBuildOptions) => Promise<unknown>;

/** Vite 开发服务器里本文件用到的部分。 */
export interface WebDevServer {
  /** 开发服务器实际的本地地址；没有在监听时是 null。 */
  readonly resolvedUrls: { readonly local: readonly string[] } | null;
  listen(): Promise<unknown>;
  close(): Promise<void>;
}
export interface WebCreateServerOptions {
  /** Vite 的根目录：网页端工程目录，它会自己找到里面的 vite.config.ts。 */
  readonly root: string;
  /** 不让 Vite 自己打开浏览器：地址要带上令牌片段，由本文件打开。 */
  readonly server: { readonly open: false };
}
export type WebCreateServer = (options: WebCreateServerOptions) => Promise<WebDevServer>;

/** 网页端实际使用的那份 Vite 的 Node 接口。 */
interface WebVite {
  readonly build: WebBuild;
  readonly createServer: WebCreateServer;
}

/**
 * 加载网页端实际使用的 Vite。不能在 scripts/ 下直接 import "vite"：仓库根目录的 node_modules 里还有一份
 * 根目录的 vitest 带进来的旧版 Vite，从 scripts/ 解析到的是它。这里从网页端工程（web/package.json）的位置解析，
 * 拿到的是 npm 给网页端装的那一份，和 npm run dev -w web 用的是同一个。
 */
async function loadWebVite(): Promise<WebVite> {
  const webRequire = createRequire(join(WEB_PROJECT_DIR, "package.json"));
  let entry: string;
  try {
    entry = webRequire.resolve("vite");
  } catch (error) {
    throw new Error(`${WEB_MESSAGES.viteLoadFailed}（${errorMessage(error)}）`, { cause: error });
  }
  return (await import(pathToFileURL(entry).href)) as WebVite;
}

// ---------- 小工具 ----------

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const defaultLog = (line: string): void => console.log(line);

/** 启动参数不正确：命令行入口据此用退出码 2 结束（其它启动失败是 1）。 */
export class UsageError extends Error {}

/** 解析启动参数；不正确时抛 UsageError，说明沿用本机服务的中文文字。 */
function parseArgs(argv: readonly string[]): ServerArgs {
  try {
    return parseServerArgs(argv);
  } catch (error) {
    throw new UsageError(errorMessage(error), { cause: error });
  }
}

/** 打开浏览器的函数：成功返回 true。测试和冒烟里换成只记录地址的假实现，不真的弹窗口。 */
export type OpenUrl = (url: string) => boolean | Promise<boolean>;

/** 打开浏览器；打不开（启动失败或抛错）就把完整访问地址作为提示打印一次，让使用者手动打开。 */
async function openOrHint(url: string, open: OpenUrl, log: (line: string) => void): Promise<void> {
  let opened = false;
  try {
    opened = await open(url);
  } catch {
    opened = false;
  }
  if (!opened) log(WEB_MESSAGES.openFailed(url));
}

/** 交给 startLocalServer 的选项：直接给的 dataDir/port 优先于启动参数里解析出来的。 */
function serverOptions(options: RunWebOptions, args: ServerArgs, log: (line: string) => void): StartOptions {
  return { dataDir: options.dataDir ?? args.dataDir, port: options.port ?? args.port, log };
}

// ---------- 保证网页产物存在 ----------

export interface EnsureWebBuildOptions {
  /** 产物目录；默认是 <项目目录>/web/dist。 */
  readonly webDistDir?: string;
  /** 构建函数：入口传 Vite 的 build，测试传假的。 */
  readonly build: WebBuild;
  /** 日志输出；默认 console.log。 */
  readonly log?: (line: string) => void;
}

/** 产物里有 index.html 就什么都不做；没有就构建一次。返回这次有没有构建。 */
export async function ensureWebBuild(options: EnsureWebBuildOptions): Promise<boolean> {
  const webDistDir = options.webDistDir ?? WEB_DIST_PATH;
  if (existsSync(join(webDistDir, INDEX_FILE))) return false;
  const log = options.log ?? defaultLog;
  log(WEB_MESSAGES.building);
  try {
    await options.build({ root: WEB_PROJECT_DIR });
  } catch (error) {
    throw new Error(`${WEB_MESSAGES.buildFailed}${errorMessage(error)}`, { cause: error });
  }
  log(WEB_MESSAGES.built);
  return true;
}

// ---------- 打开浏览器 ----------

export interface BrowserCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** 各平台打开默认浏览器用的命令和参数；地址只作为参数数组里的一项，不经 shell。 */
export function browserCommandFor(platform: NodeJS.Platform, url: string): BrowserCommand {
  const command = BROWSER_COMMANDS[platform];
  if (command === undefined) throw new Error(WEB_MESSAGES.unknownPlatform(platform));
  return { command, args: [url] };
}

/** 启动外部程序的函数；默认是 node:child_process 的 spawn。测试必须传假的。 */
export type SpawnFn = typeof spawn;

export interface OpenInBrowserOptions {
  /** 平台；默认 process.platform。 */
  readonly platform?: NodeJS.Platform;
  readonly spawn?: SpawnFn;
}

/** 用系统默认浏览器打开地址；程序启动成功返回 true，启动失败返回 false。不等浏览器退出。 */
export function openInBrowser(url: string, options: OpenInBrowserOptions = {}): Promise<boolean> {
  const { command, args } = browserCommandFor(options.platform ?? process.platform, url);
  const spawnFn = options.spawn ?? spawn;
  return new Promise((resolve) => {
    const child: ChildProcess = spawnFn(command, args, { windowsHide: true, stdio: "ignore", shell: false });
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}

// ---------- 流程主体 ----------

export interface RunWebOptions {
  /** 启动参数（--data-dir、--port）；默认 process.argv.slice(2)。嵌在别的程序里调用时请传 []，免得把宿主的参数当成启动参数。 */
  readonly argv?: readonly string[];
  /** 直接指定数据目录；和 argv 里的 --data-dir 同时给出时以它为准。 */
  readonly dataDir?: StartOptions["dataDir"];
  /** 直接指定端口；和 argv 里的 --port 同时给出时以它为准。 */
  readonly port?: StartOptions["port"];
  /** 日志输出；默认 console.log。 */
  readonly log?: (line: string) => void;
  /** 打开浏览器；默认 openInBrowser。 */
  readonly open?: OpenUrl;
  /** 网页端构建函数；默认用网页端那份 Vite 构建。 */
  readonly build?: WebBuild;
  /** 产物目录；默认 <项目目录>/web/dist。 */
  readonly webDistDir?: string;
}

export interface RunWebDevOptions extends RunWebOptions {
  /** Vite 的 createServer；默认用网页端那份 Vite。 */
  readonly createServer?: WebCreateServer;
}

/** 流程主体返回的句柄。 */
export interface WebHandle {
  /** 交给浏览器的地址：页面地址加令牌片段。 */
  readonly accessUrl: string;
  /** 服务关闭（Ctrl+C 或网页里点「退出」）后 resolve。 */
  readonly closed: Promise<void>;
  /** 关闭本流程启动的全部服务；幂等。 */
  close(): Promise<void>;
}

/** npm run web 的主体：解析参数 → 保证网页产物存在 → 起本机服务 → 打开浏览器；之后等调用方关闭或服务自己关闭。 */
export async function runWeb(options: RunWebOptions = {}): Promise<WebHandle> {
  const args = parseArgs(options.argv ?? process.argv.slice(2));
  const log = options.log ?? defaultLog;
  // 懒加载：产物已经存在时不碰 Vite。
  const build: WebBuild =
    options.build ?? ((buildOptions) => loadWebVite().then((vite) => vite.build(buildOptions)));
  await ensureWebBuild({ webDistDir: options.webDistDir, build, log });
  const server = await startLocalServer(serverOptions(options, args, log));
  await openOrHint(server.accessUrl, options.open ?? openInBrowser, log);
  return { accessUrl: server.accessUrl, closed: server.closed, close: () => server.close() };
}

/** 起 Vite 开发服务器并返回它和它的本地地址；失败时先把它关掉再抛，本机服务由调用方收拾。 */
async function listenDevServer(options: RunWebDevOptions): Promise<{ dev: WebDevServer; localUrl: string }> {
  const createServer = options.createServer ?? (await loadWebVite()).createServer;
  const dev = await createServer({ root: WEB_PROJECT_DIR, server: { open: false } });
  try {
    await dev.listen();
    const localUrl = dev.resolvedUrls?.local[0];
    if (localUrl === undefined) throw new Error(WEB_MESSAGES.devServerNoUrl);
    return { dev, localUrl };
  } catch (error) {
    await dev.close().catch(() => undefined);
    throw error;
  }
}

/**
 * npm run web:dev 的主体：解析参数 → 起本机服务 → 把服务地址交给 Vite（环境变量）→ 起 Vite 开发服务器 →
 * 打开浏览器到 Vite 的地址加令牌片段。本机服务关闭时 Vite 跟着关；调用方关闭时两者都关。
 */
export async function runWebDev(options: RunWebDevOptions = {}): Promise<WebHandle> {
  const args = parseArgs(options.argv ?? process.argv.slice(2));
  const log = options.log ?? defaultLog;
  // 先起本机服务：端口随机时要监听之后才知道地址，Vite 的代理目标用的就是它。
  const server = await startLocalServer(serverOptions(options, args, log));

  // 交给 Vite 的方式是环境变量：vite.config.ts 加载时读它。记下原值，关闭时恢复。
  const previousTarget = process.env[DEV_PROXY_TARGET_ENV];
  process.env[DEV_PROXY_TARGET_ENV] = server.origin;
  const restoreEnv = (): void => {
    if (previousTarget === undefined) delete process.env[DEV_PROXY_TARGET_ENV];
    else process.env[DEV_PROXY_TARGET_ENV] = previousTarget;
  };

  let launched: { dev: WebDevServer; localUrl: string };
  try {
    launched = await listenDevServer(options);
  } catch (error) {
    restoreEnv();
    // 原来的错误优先，收拾本机服务时的错误不覆盖它。
    await server.close().catch(() => undefined);
    throw error;
  }
  const { dev, localUrl } = launched;

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    restoreEnv();
    closing ??= Promise.all([server.close(), dev.close()]).then(() => undefined);
    return closing;
  };
  // 网页里点「退出」或其它原因服务关掉时，Vite 也跟着关。
  const closed = server.closed.then(() => close());

  const accessUrl = appendTokenFragment(localUrl, server.token);
  await openOrHint(accessUrl, options.open ?? openInBrowser, log);
  return { accessUrl, closed, close };
}

// ---------- 命令行入口的公共流程 ----------

/**
 * 启动 → 注册 SIGINT/SIGTERM → 等服务关闭。启动参数不正确退出码 2，其它启动失败 1，正常关闭 0。
 * 信号触发时调用句柄的 close()，等它完成再让进程自然退出。
 */
export async function runWebCli(start: () => Promise<WebHandle>): Promise<void> {
  let handle: WebHandle;
  try {
    handle = await start();
  } catch (error) {
    const usage = error instanceof UsageError;
    process.stderr.write(`${usage ? MESSAGES.badArgs : MESSAGES.startupFailed}${errorMessage(error)}\n`);
    process.exitCode = usage ? EXIT_CODES.usage : EXIT_CODES.failure;
    return;
  }

  const onSignal = (): void => {
    handle.close().catch((error: unknown) => {
      process.stderr.write(`${MESSAGES.serverError}${errorMessage(error)}\n`);
      process.exitCode = EXIT_CODES.failure;
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  // 网页里的「退出」接口或 Ctrl+C 都会让它 resolve。
  try {
    await handle.closed;
    process.exitCode = EXIT_CODES.ok;
  } catch (error) {
    process.stderr.write(`${MESSAGES.serverError}${errorMessage(error)}\n`);
    process.exitCode = EXIT_CODES.failure;
  }
}
