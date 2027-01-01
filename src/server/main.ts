/**
 * 本机服务的命令行入口：解析启动参数 → 监听 → Ctrl+C 或退出接口时正常关闭。
 * 和 src/tui/main.ts 一样在导入时就运行。打开浏览器由 npm run web 负责，不在这里。
 */
import { parseServerArgs, type ServerArgs } from "./args.js";
import { EXIT_CODES, MESSAGES } from "./constants.js";
import { startLocalServer } from "./serve.js";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  let args: ServerArgs;
  try {
    args = parseServerArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${MESSAGES.badArgs}${errorMessage(error)}\n`);
    process.exitCode = EXIT_CODES.usage;
    return;
  }

  const server = await startLocalServer({ dataDir: args.dataDir, port: args.port });

  const onSignal = (): void => {
    server.close().catch((error: unknown) => {
      process.stderr.write(`${MESSAGES.serverError}${errorMessage(error)}\n`);
      process.exitCode = EXIT_CODES.failure;
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  // 网页里的「退出」接口或 Ctrl+C 都会让它 resolve。
  await server.closed;
  process.exitCode = EXIT_CODES.ok;
}

main().catch((error: unknown) => {
  process.stderr.write(`${MESSAGES.startupFailed}${errorMessage(error)}\n`);
  process.exitCode = EXIT_CODES.failure;
});
