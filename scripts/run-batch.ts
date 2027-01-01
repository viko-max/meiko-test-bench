/** Batch exam runner entry. PAID/network — requires --authorise-paid. */
import type { AnswerMode } from "../src/shared/api/contracts.js";
import { runBatch } from "../src/runner/batch.js";
import { PROJECT_DEFAULTS } from "../src/config/defaults.js";

function arg(name: string, d?: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : d;
}

async function main(): Promise<void> {
  if (!process.argv.includes("--authorise-paid")) {
    console.error("REFUSED: batch run places real (paid) model calls. Add --authorise-paid with an explicit --limit/--modes.");
    process.exit(2);
  }
  const datasetId = arg("--dataset", "demo")!;
  const profileId = arg("--profile", "spark")!;
  const modelId = arg("--model", "spark-x2.6")!;
  const limit = Number(arg("--limit", "40"));
  const modesArg = arg("--modes", "both")!;
  const modes: AnswerMode[] = modesArg === "both" ? ["without_tool", "with_tool"] : (modesArg.split(",") as AnswerMode[]);

  const result = await runBatch({
    datasetId,
    datasetVersion: arg("--dataset-version", "1"),
    datasetDir: `${PROJECT_DEFAULTS.datasetsRoot}/${datasetId}`,
    modes,
    profileId,
    modelId,
    limit,
    runsRoot: PROJECT_DEFAULTS.runsRoot,
    workRoot: PROJECT_DEFAULTS.workRoot,
    toolsVersion: PROJECT_DEFAULTS.toolsVersion,
    pythonInterpreter: PROJECT_DEFAULTS.pythonInterpreter,
    modelsConfigPath: PROJECT_DEFAULTS.modelsConfigPath,
    limitsPath: PROJECT_DEFAULTS.limitsPath,
    resume: process.argv.includes("--resume"), // dedup against archives is now the DEFAULT; --resume kept for compatibility
    fresh: process.argv.includes("--fresh"), // P1-1: explicitly ignore existing answers and re-bill (loud warning)
    runId: arg("--run-id"), // explicit Run to resume (P1-3)
    requestSchedulerLimits: process.argv.includes("--request-scheduler")
      ? { maxConcurrent: Number(arg("--max-concurrent-requests", "2")), minIntervalMs: Number(arg("--min-request-interval-ms", "0")) }
      : undefined,
    concurrency: Math.max(1, Number(arg("--concurrency", "1"))), // default 1 = serial (unchanged)
    requestTimeoutMs: Number(arg("--request-timeout-ms", "120000")),
    onProgress: (m) => console.log(`[${new Date().toISOString()}] ${m}`),
  });

  for (const [mode, r] of Object.entries(result.byMode)) {
    const t = r!.report.totals;
    console.log(`MODE ${mode}: confirmed ${t.confirmedRaw}/${t.confirmedMax} (plannedMax ${t.plannedMax}) -> ${r!.reportMdPath}`);
  }
  console.log(`BATCH_DONE questions=${result.questionCount} plannedMax=${result.plannedMax}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
