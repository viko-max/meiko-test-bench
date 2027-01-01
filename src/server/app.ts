/**
 * 可测试的 app 工厂：接收配置，返回 Hono 应用。测试用 app.request()，不占端口；启动入口在 serve.ts。
 */
import type { HttpBindings } from "@hono/node-server";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { EXIT_PATH, META_PATH } from "../shared/api/protocol.js";
import { ExitResponseSchema, MetaResponseSchema } from "../shared/api/schemas.js";
import {
  ANY_PATH,
  CORS_HEADER_PREFIX,
  ENABLED_FEATURES,
  ERROR_CODES,
  EVENTS,
  HEADER_ALLOW,
  HTTP_STATUS,
  METHOD_GET,
  METHOD_POST,
  MESSAGES,
  OFFLINE_DEMO,
  STATIC_METHODS,
} from "./constants.js";
import { createRedactingLog, errorResponse, hostCheckMiddleware, isApiPath, jsonResponse, tokenMiddleware } from "./security.js";
import { staticFilesMiddleware } from "./static-files.js";

export interface ServerAppConfig {
  /** 启动令牌。 */
  readonly token: string;
  /** 本服务实际监听的端口。随机端口要监听之后才知道，所以是函数。 */
  readonly getPort: () => number;
  /** 数据目录，绝对路径。 */
  readonly dataDir: string;
  /** 网页产物目录，绝对路径，可以不存在。 */
  readonly webDir: string;
  /** 应用版本。 */
  readonly version: string;
  /** POST /api/v1/exit 应答之后调用，由启动入口负责关闭服务。 */
  readonly onExit?: () => void | Promise<void>;
  /** 日志输出；默认 console.log，只用于出错等少量信息。 */
  readonly log?: (line: string) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 兜底：响应返回前删掉所有以 access-control-allow- 开头的头。
 * 本服务不发任何 CORS 头（页面和服务同源），这里只是防止将来的中间件或路由无意中带上。
 * 最先注册，所以它的后半段包住了后面所有响应，包括 401/403 和兜底的 500。
 */
const stripCorsHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  const names: string[] = [];
  c.res.headers.forEach((_, name) => {
    if (name.toLowerCase().startsWith(CORS_HEADER_PREFIX)) names.push(name);
  });
  for (const name of names) c.res.headers.delete(name);
};

/** 响应发完之后再执行：真实监听时等 outgoing 的 finish/close，app.request() 测试里退回到下一个事件循环。只执行一次。 */
function afterResponse(c: Context, run: () => void): void {
  let done = false;
  const once = (): void => {
    if (done) return;
    done = true;
    run();
  };
  const outgoing = (c.env as Partial<HttpBindings> | undefined)?.outgoing;
  if (outgoing !== undefined && typeof outgoing.once === "function") {
    outgoing.once(EVENTS.finish, once);
    outgoing.once(EVENTS.close, once);
  } else {
    setImmediate(once);
  }
}

async function runExitHook(onExit: () => void | Promise<void>, log: (line: string) => void): Promise<void> {
  try {
    await onExit();
  } catch (error) {
    log(`${MESSAGES.exitCallbackFailed}${errorMessage(error)}`);
  }
}

function methodNotAllowed(allow: readonly string[]): Response {
  return errorResponse(HTTP_STATUS.methodNotAllowed, ERROR_CODES.method_not_allowed, MESSAGES.methodNotAllowed, {
    [HEADER_ALLOW]: allow.join(", "),
  });
}

export function createServerApp(config: ServerAppConfig): Hono {
  const app = new Hono();
  // 所有日志都先抹掉令牌再输出。
  const log = createRedactingLog(config.token, config.log);
  const onExit = config.onExit;

  app.use(ANY_PATH, stripCorsHeaders);
  app.use(ANY_PATH, hostCheckMiddleware(config.getPort));
  app.use(ANY_PATH, tokenMiddleware(config.token));

  app.get(META_PATH, () =>
    jsonResponse(
      MetaResponseSchema,
      {
        version: config.version,
        enabledFeatures: ENABLED_FEATURES,
        dataDir: config.dataDir,
        offlineDemo: OFFLINE_DEMO,
      },
      HTTP_STATUS.ok,
    ),
  );

  app.post(EXIT_PATH, (c) => {
    const response = jsonResponse(ExitResponseSchema, { exiting: true }, HTTP_STATUS.ok);
    if (onExit !== undefined) afterResponse(c, () => void runExitHook(onExit, log));
    return response;
  });

  // 路径存在但方法不对：405（Hono 默认对方法不匹配回 404，这里补上）。
  app.all(META_PATH, () => methodNotAllowed([METHOD_GET]));
  app.all(EXIT_PATH, () => methodNotAllowed([METHOD_POST]));

  // 不是 /api/ 的 GET 和 HEAD 都交给静态文件处理（接口路径它会自己跳过）。
  app.on([...STATIC_METHODS], ANY_PATH, staticFilesMiddleware(config.webDir));

  // 剩下的：接口路径是接口不存在（404）；其它路径只能是方法不对（405）。
  app.notFound((c) =>
    isApiPath(c.req.path)
      ? errorResponse(HTTP_STATUS.notFound, ERROR_CODES.not_found, MESSAGES.notFound)
      : methodNotAllowed(STATIC_METHODS),
  );

  // 处理过程抛错：500 和错误体，不把堆栈发给调用方。
  app.onError((error) => {
    log(`${MESSAGES.requestFailed}${error.message}`);
    return errorResponse(HTTP_STATUS.internalServerError, ERROR_CODES.internal, MESSAGES.internal);
  });

  return app;
}
