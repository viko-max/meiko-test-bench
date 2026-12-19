/**
 * TUI entry. Interactive exam flow: 选择题集 → 检查输入 → 选模型与模式 →
 * 确认任务 → 运行/停止 → 查看记录 → 恢复 → 分模式成绩。The TUI only renders the
 * ExamTui controller + forwards keys (AGENTS.md §3); real (paid) runs require
 * --authorise-paid. The alternate-screen visual acceptance (Chinese, scrolling,
 * keyboard, resize, terminal restore) is a Windows-terminal step.
 */
import { runExamTui } from "./app.js";
import { join } from "node:path";
import { createDemoRegistry } from "../providers/offline-demo.js";
import { PROJECT_DEFAULTS } from "../config/defaults.js";

async function main(): Promise<void> {
  const demo = process.argv.includes("--demo");
  const authorisePaid = process.argv.includes("--authorise-paid");
  if (demo && authorisePaid) throw new Error("离线演示无需付费授权，请移除 --authorise-paid。");
  const demoRoot = join(PROJECT_DEFAULTS.workRoot, "offline-demo");
  const sourcePath = join(PROJECT_DEFAULTS.datasetsRoot, "demo");
  await runExamTui({
    datasetsRoot: demo ? join(demoRoot, PROJECT_DEFAULTS.datasetsRoot) : PROJECT_DEFAULTS.datasetsRoot,
    modelsConfigPath: demo ? join(demoRoot, "models.json") : PROJECT_DEFAULTS.modelsConfigPath,
    runsRoot: demo ? join(demoRoot, PROJECT_DEFAULTS.runsRoot) : PROJECT_DEFAULTS.runsRoot,
    workRoot: demo ? join(demoRoot, "trials") : PROJECT_DEFAULTS.workRoot,
    ...(demo ? {
      importRoot: join(demoRoot, "drafts"),
      advisoriesRoot: join(demoRoot, "advisories"),
      advisorConfigPath: join(demoRoot, "advisor.json"),
      offlineDemo: { sourcePath, registry: await createDemoRegistry(sourcePath) },
    } : {}),
    toolsVersion: PROJECT_DEFAULTS.toolsVersion,
    pythonInterpreter: PROJECT_DEFAULTS.pythonInterpreter,
    limitsPath: PROJECT_DEFAULTS.limitsPath,
    authorisePaid,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
