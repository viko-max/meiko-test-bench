import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { createModels, fauxProvider, fauxAssistantMessage, type FauxModelDefinition } from "@earendil-works/pi-ai";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { ModelProfileSchema, ProtectionLimitsSchema } from "../src/shared/contracts.js";
import { AdvisorConfigSchema, readAdvisorConfig, saveAdvisorConfig } from "../src/advisor/advisor-config.js";
import { ReviewService, type ReviewQueueItem } from "../src/service/review-service.js";
import { runBatch } from "../src/runner/batch.js";
import { ExamTui } from "../src/tui/controller.js";
import { ExamApp } from "../src/tui/app.js";
import { createDemoRegistry } from "../src/providers/offline-demo.js";
import { OFFLINE_DEMO_PROVIDER, OFFLINE_DEMO_ADVISOR } from "../src/shared/offline-demo.js";

const answer = "第一步正确。第二步缺少单位。";
const triageReply = (ids: string[]) => JSON.stringify({ items: ids.map((trialId, i) => ({ trialId, priority: i === 0 ? "high" : "normal", suspicious: false, reason: "建议优先复核第一项", evidence: "第一步正确" })) });
const reanswerReply = JSON.stringify({ recommendation: "reanswer", reason: "中断原因明确，建议补答", evidence: "Execution status: outcome_unknown" });

// 镜像 judge-workflow / advisor-workflow 的离线夹具：faux 注册表 + runBatch + ExamTui。
async function fauxFixture(options: { unknown?: boolean } = {}) {
  mkdirSync(resolve(".work"), { recursive: true });
  const root = mkdtempSync(resolve(".work", "advise-tui-"));
  const datasetDir = join(root, "datasets", "demo");
  mkdirSync(join(datasetDir, "public"), { recursive: true }); mkdirSync(join(datasetDir, "scoring"));
  const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#389acd" } }).png().toBuffer();
  writeFileSync(join(datasetDir, "public", "figure.png"), png);
  for (const id of ["q1", "q2"]) {
    const figure = id === "q2" ? '\n\n![原图](figure.png)' : "";
    writeFileSync(join(datasetDir, "public", `${id}.md`), `---\nid: ${id}\nversion: "1"\nsubject: ${id === "q1" ? "math" : "physics"}\nanswer_kind: open\n---\n完整共享条件。证明 $a+b=2$。${figure}\n`);
    writeFileSync(join(datasetDir, "scoring", `${id}.json`), JSON.stringify({ questionId: id, questionVersion: "1", scoringVersion: "1", answerKind: "open", maxScore: 5,
      reference: "PRIVATE-REFERENCE", rubric: [{ points: 3, evidence: "PRIVATE-RUBRIC-ONE" }, { points: 2, evidence: "PRIVATE-RUBRIC-TWO" }] }));
  }
  const model = (id: string): FauxModelDefinition => ({ id, name: id, input: ["text", "image"], reasoning: false, contextWindow: 16384, maxTokens: 2048 });
  const answerProfile = ModelProfileSchema.parse({ id: "answer-profile", displayName: "离线作答", provider: "answer-hidden", api: "faux", baseUrl: "https://answer.invalid/v1", auth: { envVars: ["OFFLINE_ANSWER_KEY"] }, models: [model("candidate-hidden")], capability: { imageInput: "unverified" } });
  const advisorProfile = ModelProfileSchema.parse({ id: "advisor-profile", displayName: "离线参谋", provider: "advisor-test", api: "faux", baseUrl: "https://advisor.invalid/v1", auth: { envVars: ["OFFLINE_ADVISOR_KEY"] }, models: [model("advisor-model")], capability: { imageInput: "unverified" } });
  const answering = fauxProvider({ provider: "answer-hidden", models: [model("candidate-hidden")] });
  const advising = fauxProvider({ provider: "advisor-test", models: [model("advisor-model")] });
  const models = createModels(); models.setProvider(answering.provider); models.setProvider(advising.provider);
  answering.setResponses(options.unknown
    ? [fauxAssistantMessage("", { stopReason: "error", errorMessage: "离线断流" }), fauxAssistantMessage("", { stopReason: "error", errorMessage: "离线断流" })]
    : [fauxAssistantMessage(answer), fauxAssistantMessage(answer)]);
  advising.setResponses(Array.from({ length: 12 }, () => fauxAssistantMessage(triageReply([]))));
  const registry = { models, profilesById: new Map([[answerProfile.id, answerProfile], [advisorProfile.id, advisorProfile]]) };
  const cfg = { datasetsRoot: join(root, "datasets"), modelsConfigPath: join(root, "models.json"), advisorConfigPath: join(root, "advisor.json"), advisoriesRoot: join(root, "advisories"),
    runsRoot: join(root, "runs"), workRoot: join(root, "work"), toolsVersion: "v1", pythonInterpreter: "python", registryOverride: registry, animation: false };
  writeFileSync(cfg.modelsConfigPath, JSON.stringify({ version: "1", profiles: [answerProfile, advisorProfile] }));
  const batch = await runBatch({ ...cfg, datasetId: "demo", datasetDir, modes: ["without_tool"], profileId: answerProfile.id, modelId: "candidate-hidden", limit: 2 });
  const runId = batch.byMode.without_tool!.runId;
  const review = new ReviewService(cfg.runsRoot, datasetDir, "demo");
  const queue = await review.getQueue(runId, "without_tool");
  const config = AdvisorConfigSchema.parse({ version: 1, profileId: advisorProfile.id, modelId: "advisor-model", thinkingLevel: "off", maxTotalTokens: 50000, limits: ProtectionLimitsSchema.parse({ maxOutputTokens: 1024, requestTimeoutMs: 500, totalRunTimeMs: 2000 }) });
  const tui = new ExamTui(cfg);
  return { root, cfg, datasetDir, registry, answering, advising, config, review, runId, queue, tui };
}

function mockRows(app: ExamApp): void {
  vi.spyOn(app as unknown as { termRows(): number }, "termRows").mockReturnValue(24);
}
function renderApp(app: ExamApp, width = 80): string {
  const lines = app.render(width);
  expect(lines).toHaveLength(24);
  expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
  return stripTerminalSequences(lines.join("\n"));
}
/** 逐页下滚，收集运行页全部可见文本（建议/证据可能在折叠区）。 */
function readAll(app: ExamApp): string {
  const pages: string[] = [];
  for (let i = 0; i < 60; i++) { pages.push(renderApp(app)); app.handleInput("\x1b[B"); }
  return pages.join("\n");
}
const gradePath = (runsRoot: string, q: ReviewQueueItem) => join(runsRoot, q.sourceRunId, "trials", q.trialId, "grade.json");
const gradeText = (runsRoot: string, q: ReviewQueueItem) => existsSync(gradePath(runsRoot, q)) ? readFileSync(gradePath(runsRoot, q), "utf8") : null;
afterEach(() => vi.restoreAllMocks());

describe("决策参谋 TUI（/advise）", () => {
  it("演示离线分诊：目标→确认→运行→建议渲染；评分与队列不变，留痕在 advisories 而非 runs", async () => {
    mkdirSync(resolve(".work"), { recursive: true });
    const root = mkdtempSync(resolve(".work", "advise-tui-demo-"));
    const sourcePath = join("datasets", "demo");
    const registry = await createDemoRegistry(sourcePath, 0);
    const cfg = { datasetsRoot: "datasets", modelsConfigPath: join(root, "absent-models.json"), advisorConfigPath: join(root, "advisor.json"), advisoriesRoot: join(root, "advisories"),
      runsRoot: join(root, "runs"), workRoot: join(root, "trials"), toolsVersion: "v1", pythonInterpreter: "unused", offlineDemo: { sourcePath, registry }, animation: false };
    const batch = await runBatch({ ...cfg, registryOverride: registry, datasetId: "demo", datasetDir: sourcePath, modes: ["without_tool"], profileId: OFFLINE_DEMO_PROVIDER, modelId: "scripted-v1", limit: 6 });
    const runId = batch.byMode.without_tool!.runId;
    const review = new ReviewService(cfg.runsRoot, sourcePath, "demo");
    const queueBefore = await review.getQueue(runId, "without_tool");
    expect(queueBefore.length).toBeGreaterThan(0);
    const gradesBefore = queueBefore.map((q) => gradeText(cfg.runsRoot, q));
    const tui = new ExamTui(cfg);
    const app = new ExamApp(tui);
    mockRows(app);
    try {
      // 演示作答选择只暴露作答档案，参谋档案不混入。
      tui.openSetup();
      const setup = tui.getState().screen;
      if (setup.kind !== "setup") throw new Error("未打开模型选择。");
      expect(setup.groups.map((g) => g.providerId)).toEqual([OFFLINE_DEMO_PROVIDER]);

      await tui.openAdvise();
      expect(tui.getState().screen.kind).toBe("adviseTargets");
      expect(existsSync(cfg.advisorConfigPath)).toBe(true);
      expect(readAdvisorConfig(cfg.advisorConfigPath)?.profileId).toBe(OFFLINE_DEMO_ADVISOR);
      await tui.chooseAdviseRun(0);
      const targets = tui.getState().screen;
      if (targets.kind !== "adviseTargets") throw new Error("未打开目标页。");
      expect(targets.targets.map((t) => t.kind)).toEqual(["triage"]);
      expect(renderApp(app)).toContain("复核队列");
      await tui.chooseAdvise(0);
      const confirm = tui.getState().screen;
      if (confirm.kind !== "adviseConfirm") throw new Error("未打开确认页。");
      expect(confirm.plan.kind).toBe("triage");
      const confirmText = readAll(app);
      expect(confirmText).toContain("advisor-scripted-v1");
      expect(confirmText).toContain("50000");
      expect(confirmText).toContain("demo-sequence");
      expect(confirmText).toContain("明确开始参谋");

      const id = tui.startAdvise();
      expect(tui.getState().screen.kind).toBe("adviseRun");
      const status = await tui.getAdvisorService().whenDone(id);
      expect(status?.state, status?.error).toBe("done");
      const text = readAll(app);
      expect(text).toContain("优先级 high");
      expect(text).toContain("证据");
      expect(text).toContain("数列");

      // suggest-only：队列顺序与评分文件一律不变。
      const queueAfter = await review.getQueue(runId, "without_tool");
      expect(queueAfter.map((q) => q.trialId)).toEqual(queueBefore.map((q) => q.trialId));
      queueBefore.forEach((q, i) => expect(gradeText(cfg.runsRoot, q)).toBe(gradesBefore[i]));
      // 留痕在独立 advisories 目录，runs 目录无参谋文件。
      expect(readdirSync(join(cfg.advisoriesRoot, runId)).some((n) => n.startsWith("advisor-triage-"))).toBe(true);
      expect(readdirSync(join(cfg.runsRoot, runId)).some((n) => n.startsWith("advisor-"))).toBe(false);
      await tui.finishAdvise();
      expect(tui.getState().screen.kind).toBe("adviseTargets");
    } finally { await tui.stopAndWait(); app.dispose(); }
  }, 30000);

  it("补答建议：结果未知目标逐条列出，recommendation 渲染，不重发作答请求", async () => {
    const s = await fauxFixture({ unknown: true });
    saveAdvisorConfig(s.cfg.advisorConfigPath, s.config);
    s.advising.setResponses([fauxAssistantMessage(reanswerReply), fauxAssistantMessage(reanswerReply)]);
    const app = new ExamApp(s.tui);
    mockRows(app);
    try {
      await s.tui.openAdvise();
      expect(s.tui.getState().screen.kind).toBe("adviseTargets");
      await s.tui.chooseAdviseRun(0);
      const targets = s.tui.getState().screen;
      if (targets.kind !== "adviseTargets") throw new Error("未打开目标页。");
      expect(targets.targets).toHaveLength(2);
      expect(targets.targets.every((t) => t.kind === "reanswer")).toBe(true);
      expect(renderApp(app)).toContain("结果未知");
      await s.tui.chooseAdvise(0);
      expect(s.tui.getState().screen.kind).toBe("adviseConfirm");
      const id = s.tui.startAdvise();
      const status = await s.tui.getAdvisorService().whenDone(id);
      expect(status?.state, status?.error).toBe("done");
      expect(status?.items[0]!.advice).toMatchObject({ recommendation: "reanswer" });
      const text = readAll(app);
      expect(text).toContain("建议 reanswer");
      expect(text).toContain("中断原因明确");
      expect(readdirSync(join(s.cfg.advisoriesRoot, s.runId)).some((n) => n.startsWith("advisor-reanswer-"))).toBe(true);
      expect(readdirSync(join(s.cfg.runsRoot, s.runId)).some((n) => n.startsWith("advisor-"))).toBe(false);
      expect(s.answering.state.callCount).toBe(2);
      expect(s.advising.state.callCount).toBe(1);
    } finally { await s.tui.stopAndWait(); app.dispose(); }
  }, 30000);

  it("未配置参谋：/advise 打开配置页；不完整或失效档案保存被明确拒绝", async () => {
    const s = await fauxFixture();
    const app = new ExamApp(s.tui);
    mockRows(app);
    try {
      await s.tui.openAdvise();
      expect(s.tui.getState().screen.kind).toBe("advisor");
      expect(renderApp(app)).toContain("决策参谋配置");
      expect(() => s.tui.saveAdvisor()).toThrow("请先选择参谋模型");
      s.tui.advisorPicker();
      const picker = s.tui.getState().screen;
      if (picker.kind !== "advisor") throw new Error("未打开提供商选择。");
      const providerIndex = picker.groups.findIndex((g) => g.models.some((m) => m.modelId === "advisor-model"));
      s.tui.chooseAdvisor(providerIndex);
      s.tui.chooseAdvisor(0);
      s.tui.setAdvisorField("budget", "50000");
      const profile = s.registry.profilesById.get("advisor-profile")!;
      s.registry.profilesById.delete("advisor-profile");
      expect(() => s.tui.saveAdvisor()).toThrow("参谋提供商或模型不存在");
      s.registry.profilesById.set("advisor-profile", profile);
      s.tui.saveAdvisor();
      expect(readAdvisorConfig(s.cfg.advisorConfigPath)?.profileId).toBe("advisor-profile");
      expect(s.tui.getState().message).toContain("参谋配置已保存");
      expect(s.advising.state.callCount).toBe(0);
      await s.tui.openAdvise();
      expect(s.tui.getState().screen.kind).toBe("adviseTargets");
    } finally { await s.tui.stopAndWait(); app.dispose(); }
  }, 30000);

  it("付费派发需显式授权：未授权 start 抛付费授权，不发送任何请求", async () => {
    const s = await fauxFixture();
    // 真实模式（无 registryOverride / offlineDemo / authorisePaid）：配置指向 openai 兼容端点，
    // prepare 仅离线解析模型，start 在派发前被付费门拦截，绝不触网。
    const realAdvisorProfile = ModelProfileSchema.parse({ id: "advisor-profile", displayName: "离线参谋", provider: "advisor-test", api: "openai-completions", baseUrl: "https://advisor.invalid/v1",
      auth: { envVars: ["OFFLINE_ADVISOR_KEY"] }, models: [{ id: "advisor-model", name: "advisor-model", input: ["text", "image"], reasoning: false, contextWindow: 16384, maxTokens: 2048 }], capability: { imageInput: "unverified" } });
    const realModelsPath = join(s.root, "real-models.json");
    writeFileSync(realModelsPath, JSON.stringify({ version: "1", profiles: [realAdvisorProfile] }));
    const realCfg = { ...s.cfg, modelsConfigPath: realModelsPath, registryOverride: undefined, authorisePaid: undefined, offlineDemo: undefined };
    saveAdvisorConfig(realCfg.advisorConfigPath, s.config);
    const tui = new ExamTui(realCfg);
    try {
      await tui.openAdvise();
      await tui.chooseAdviseRun(0);
      await tui.chooseAdvise(0);
      expect(tui.getState().screen.kind).toBe("adviseConfirm");
      expect(() => tui.startAdvise()).toThrow("付费授权");
      expect(s.advising.state.callCount).toBe(0);
      expect(tui.getState().screen.kind).toBe("adviseConfirm");
    } finally { await tui.stopAndWait(); }
  }, 30000);
});