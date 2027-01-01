/**
 * npm run web 的命令行入口：和 run-batch.ts 一样在导入时就运行。
 * 参数、退出码和信号处理都在 web-common.ts 的 runWebCli 里。
 */
import { runWeb, runWebCli } from "./web-common.js";

void runWebCli(runWeb);
