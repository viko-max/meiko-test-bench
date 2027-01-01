/**
 * 启动入口：生成令牌、监听 127.0.0.1、就绪后把带令牌片段的访问地址交给调用方。
 * 不在这里注册 SIGINT/SIGTERM 处理：信号属于命令行入口（main.ts），否则测试里没法用。
 */
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { appendTokenFragment } from "../shared/api/protocol.js";
import { createServerApp } from "./app.js";
import { BIND_HOST, DEFAULT_PORT, EVENTS, MESSAGES, MAX_PORT, MIN_PORT, TOKEN_BYTES, URL_SCHEME, WEB_DIST_DIR } from "./constants.js";
import { projectRoot, readAppVersion } from "./paths.js";
import { createRedactingLog } from "./security.js";

export interface StartOptions {
  /** 数据目录；不传时是项目目录（仓库根）。传了就 path.resolve 成绝对路径。 */
  readonly dataDir?: string;
  /** 监听端口；不传时由系统随机分配。 */
  readonly port?: number;
  /** 日志输出；默认 console.log。任何日志里都不会出现令牌。 */
  readonly log?: (line: string) => void;
}

export interface RunningServer {
  /** 监听地址：127.0.0.1。 */
  readonly host: string;
  /** 实际监听的端口。 */
  readonly port: number;
  /** http://127.0.0.1:<端口>。 */
  readonly origin: string;
  /** 启动令牌。 */
  readonly token: string;
  /** origin 加上令牌片段；用来交给浏览器。 */
  readonly accessUrl: string;
  /** 服务关闭完成后 resolve。 */
  readonly closed: Promise<void>;
  /** 关闭监听并关闭空闲连接；幂等。 */
  close(): Promise<void>;
}

function assertPort(port: number): void {
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) throw new Error(MESSAGES.portOutOfRange(String(port)));
}

export async function startLocalServer(options: StartOptions = {}): Promise<RunningServer> {
  const dataDir = options.dataDir === undefined ? projectRoot() : resolve(options.dataDir);
  const requestedPort = options.port ?? DEFAULT_PORT;
  assertPort(requestedPort);

  // 每次启动随机生成令牌；所有日志都先抹掉它再输出。
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  const log = createRedactingLog(token, options.log);

  // 随机端口要监听之后才知道：getPort 读的是这个闭包里的值。
  let currentPort = requestedPort;
  let close: () => Promise<void>;
  const app = createServerApp({
    token,
    getPort: () => currentPort,
    dataDir,
    webDir: join(projectRoot(), WEB_DIST_DIR),
    version: readAppVersion(),
    onExit: () => close(),
    log,
  });

  // serve 默认用 node:http 的 createServer；地址只用 127.0.0.1。
  const server = serve({ fetch: app.fetch, hostname: BIND_HOST, port: requestedPort }) as Server;

  await new Promise<void>((resolveListening, rejectListening) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      server.off(EVENTS.listening, onListening);
      rejectListening(new Error(MESSAGES.listenFailed(BIND_HOST, requestedPort, error.code ?? error.message), { cause: error }));
    };
    const onListening = (): void => {
      server.off(EVENTS.error, onError);
      resolveListening();
    };
    server.once(EVENTS.error, onError);
    server.once(EVENTS.listening, onListening);
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error(MESSAGES.startupFailed + MESSAGES.noListeningPort);
  }
  currentPort = address.port;
  const origin = `${URL_SCHEME}://${BIND_HOST}:${currentPort}`;

  const closed = new Promise<void>((resolveClosed) => {
    server.once(EVENTS.close, resolveClosed);
  });
  // 监听成功后再出错只记日志（比如端口相关的运行期错误），不让进程因为没人处理的 error 事件崩掉。
  server.on(EVENTS.error, (error: NodeJS.ErrnoException) => log(`${MESSAGES.serverError}${error.message}`));

  let closing: Promise<void> | undefined;
  close = (): Promise<void> => {
    if (closing === undefined) {
      closing = new Promise<void>((resolveClosed, rejectClosed) => {
        server.close((error) => (error ? rejectClosed(error) : resolveClosed()));
      });
      server.closeIdleConnections();
    }
    return closing;
  };

  log(MESSAGES.started(origin, dataDir));
  return {
    host: BIND_HOST,
    port: currentPort,
    origin,
    token,
    accessUrl: appendTokenFragment(origin, token),
    closed,
    close,
  };
}
