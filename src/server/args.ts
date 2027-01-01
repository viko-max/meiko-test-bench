/** 命令行启动参数的解析：--data-dir <路径>、--port <端口>。 */
import { ARG_DATA_DIR, ARG_PORT, MAX_PORT, MESSAGES } from "./constants.js";

export interface ServerArgs {
  /** `--data-dir` 的值；没有传时为 undefined，表示用项目目录。 */
  readonly dataDir?: string;
  /** `--port` 的值；没有传时为 undefined，表示由系统随机分配。 */
  readonly port?: number;
}

/** 只由 1 到 5 位数字组成，再另外检查上限。 */
const PORT_PATTERN = /^\d{1,5}$/;

/**
 * 解析启动参数。遇到不认识的参数、`--port` 不是 0 到 65535 的整数、`--data-dir` 没有值时，抛出带中文说明的 Error。
 */
export function parseServerArgs(argv: readonly string[]): ServerArgs {
  const args: { dataDir?: string; port?: number } = {};
  for (let i = 0; i < argv.length; i++) {
    // 循环条件保证下标在范围内；?? "" 只是满足 noUncheckedIndexedAccess。
    const arg = argv[i] ?? "";
    if (arg === ARG_DATA_DIR) {
      args.dataDir = readValue(argv, i + 1, ARG_DATA_DIR);
      i += 1;
    } else if (arg === ARG_PORT) {
      const text = readValue(argv, i + 1, ARG_PORT);
      if (!PORT_PATTERN.test(text)) throw new Error(MESSAGES.argPortOutOfRange(text));
      const port = Number(text);
      if (port > MAX_PORT) throw new Error(MESSAGES.argPortOutOfRange(text));
      args.port = port;
      i += 1;
    } else {
      throw new Error(MESSAGES.unknownArg(arg));
    }
  }
  return args;
}

/** 读取某个参数后面的值；没有或为空就抛错。 */
function readValue(argv: readonly string[], index: number, arg: string): string {
  const value = argv[index];
  if (value === undefined || value.length === 0) throw new Error(MESSAGES.argMissingValue(arg));
  return value;
}
