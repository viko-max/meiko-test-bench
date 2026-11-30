import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { createModels, fauxProvider, fauxAssistantMessage, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import { ModelProfileSchema, ProtectionLimitsSchema } from "../src/shared/contracts.js";
import { AdvisorConfigSchema } from "../src/advisor/advisor-config.js";
import { AdvisorService } from "../src/service/advisor-service.js";
import { ReviewService } from "../src/service/review-service.js";
import { runBatch } from "../src/runner/batch.js";

const answer = "第一步正确。第二步缺少单位。";
const triageReply = (ids: string[]) => JSON.stringify({ items: ids.map((trialId, i) => ({ trialId, priority: i === 0 ? "high" : "normal", suspicious: false, reason: "建议优先复核第一项", evidence: "第一步正确" })) });
const reanswerReply = JSON.stringify({ recommendation: "reanswer", reason: "中断原因明确，建议补答", evidence: "Execution status: outcome_unknown" });

async function fixture(options: { unknown?: boolean } = {}) {
  mkdirSync(resolve(".work"), { recursive: true }); const root = mkdtempSync(resolve(".work", "advisor-workflow-"));
  const datasetDir = join(root, "datasets", "demo"); mkdirSync(join(datasetDir, "public"), { recursive: true }); mkdirSync(join(datasetDir, "scoring"));
  const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#389acd" } }).png().toBuffer();
  writeFileSync(join(datasetDir, "public", "figure.png"), png);
  for (const id of ["q1", "q2"]) {
    const figure = id === "q2" ? '\n\n![原图](figure.png)' : "";
    writeFileSync(join(datasetDir, "public", `${id}.md`), `---\nid: ${id}\nversion: "1"\nsubject: ${id === "q1" ? "math" : "physics"}\nanswer_kind: open\n---\n完整共享条件。证明 $a+b=2$。${figure}\n`);
    writeFileSync(join(datasetDir, "scoring", `${id}.json`), JSON.stringify({ questionId: id, questionVersion: "1", scoringVersion: "1", answerKind: "open", maxScore: 5,
      reference: "PRIVATE-REFERENCE", rubric: [{ points: 3, evidence: "PRIVATE-RUBRIC-ONE" }, { points: 2, evidence: "PRIVATE-RUBRIC-TWO" }] }));
  }
  const model = (id: string) => ({ id, name: id, input: ["text", "image"], reasoning: false, contextWindow: 16384, maxTokens: 2048 });
  const answerProfile = ModelProfileSchema.parse({ id: "answer-profile", displayName: "离线作答", provider: "answer-hidden", api: "faux", baseUrl: "https://answer.invalid/v1", auth: { envVars: ["OFFLINE_ANSWER_KEY"] }, models: [model("candidate-hidden")], capability: { imageInput: "unverified" } });
  const advisorProfile = ModelProfileSchema.parse({ id: "advisor-profile", displayName: "离线参谋", provider: "advisor-test", api: "faux", baseUrl: "https://advisor.invalid/v1", auth: { envVars: ["OFFLINE_ADVISOR_KEY"] }, models: [model("advisor-model")], capability: { imageInput: "unverified" } });
  const answering = fauxProvider({ provider: "answer-hidden", models: [{ ...model("candidate-hidden"), input: ["text", "image"] }] });
  const advising = fauxProvider({ provider: "advisor-test", models: [{ ...model("advisor-model"), input: ["text", "image"] }] });
  const models = createModels(); models.setProvider(answering.provider); models.setProvider(advising.provider);
  answering.setResponses(options.unknown
    ? [fauxAssistantMessage("", { stopReason: "error", errorMessage: "离线断流" }), fauxAssistantMessage("", { stopReason: "error", errorMessage: "离线断流" })]
    : [fauxAssistantMessage(answer), fauxAssistantMessage(answer)]);
  advising.setResponses(Array.from({ length: 12 }, () => fauxAssistantMessage(triageReply([]))));
  const registry = { models, profilesById: new Map([[answerProfile.id, answerProfile], [advisorProfile.id, advisorProfile]]) };
  const cfg = { datasetsRoot: join(root, "datasets"), modelsConfigPath: join(root, "models.json"), runsRoot: join(root, "runs"), workRoot: join(root, "work"), toolsVersion: "v1", pythonInterpreter: "python", registryOverride: registry, animation: false };
  writeFileSync(cfg.modelsConfigPath, JSON.stringify({ version: "1", profiles: [answerProfile, advisorProfile] }));
  const batch = await runBatch({ ...cfg, datasetId: "demo", datasetDir, modes: ["without_tool"], profileId: answerProfile.id, modelId: "candidate-hidden", limit: 2 });
  const runId = batch.byMode.without_tool!.runId;
  const advisoriesRoot = join(root, "advisories");
  const advisor = new AdvisorService(cfg.runsRoot, advisoriesRoot);
  const review = new ReviewService(cfg.runsRoot, datasetDir, "demo");
  const config = AdvisorConfigSchema.parse({ version: 1, profileId: advisorProfile.id, modelId: "advisor-model", thinkingLevel: "off", maxTotalTokens: 50000, limits: ProtectionLimitsSchema.parse({ maxOutputTokens: 1024, requestTimeoutMs: 500, totalRunTimeMs: 2000 }) });
  const queue = await review.getQueue(runId, "without_tool");
  const triagePlan = (configValue = config) => advisor.prepare("triage", runId, datasetDir, "demo", [], configValue, registry);
  return { root, cfg, datasetDir, registry, answering, advising, config, advisor, review, runId, advisoriesRoot, queue, triagePlan };
}

describe("advisor 复核分诊", () => {
  it("真实 Pi Agent 接收完整复核材料；无工具、无重试；建议不改评分与队列", async () => {
    const s = await fixture(); let context = ""; let sent: SimpleStreamOptions | undefined;
    const ids = s.queue.map((q) => q.trialId);
    s.advising.setResponses([(value, options) => { context = JSON.stringify(value); sent = options; return fauxAssistantMessage(triageReply(ids)); }]);
    const plan = await s.triagePlan();
    const gradePath = (q: { sourceRunId: string; trialId: string }) => join(s.cfg.runsRoot, q.sourceRunId, "trials", q.trialId, "grade.json");
    const gradesBefore = s.queue.map((q) => existsSync(gradePath(q)) ? readFileSync(gradePath(q), "utf8") : null);
    const status = await s.advisor.whenDone(s.advisor.start(plan, true));
    expect(status).toMatchObject({ state: "done", kind: "triage" });
    expect(status?.items.every((row) => row.state === "completed")).toBe(true);
    expect(status?.items[0]!.advice).toMatchObject({ priority: "high", evidence: "第一步正确" });
    expect(s.advising.state.callCount).toBe(1); expect(s.answering.state.callCount).toBe(2);
    for (const text of ["PRIVATE-RUBRIC-ONE", "PRIVATE-RUBRIC-TWO", "PRIVATE-REFERENCE", answer, "完整共享条件"]) expect(context).toContain(text);
    for (const hidden of ["candidate-hidden", "answer-hidden"]) expect(context).not.toContain(hidden);
    expect(sent?.maxRetries).toBe(0); expect(sent?.maxTokens).toBe(1024); expect(sent?.signal).toBeDefined();
    expect(context).not.toMatch(/toolsAdded":\[\{/);
    // suggest-only：队列与评分一律不变
    expect((await s.review.getQueue(s.runId, "without_tool")).map((q) => q.trialId)).toEqual(ids);
    s.queue.forEach((q, i) => expect(existsSync(gradePath(q)) ? readFileSync(gradePath(q), "utf8") : null).toBe(gradesBefore[i]));
    // 留痕在独立 advisories 目录，runs 目录无参谋文件
    expect(readdirSync(join(s.advisoriesRoot, s.runId)).some((name) => name.startsWith("advisor-triage-"))).toBe(true);
    expect(readdirSync(join(s.cfg.runsRoot, s.runId)).some((name) => name.startsWith("advisor-"))).toBe(false);
    expect(status?.budget?.knownTokens).toBeGreaterThan(0);
  });

  it("同材料同配置完成建议离线复用；计划不可重复授权；付费需显式授权", async () => {
    const s = await fixture(); const ids = s.queue.map((q) => q.trialId);
    s.advising.setResponses([fauxAssistantMessage(triageReply(ids))]);
    const plan = await s.triagePlan(); await s.advisor.whenDone(s.advisor.start(plan, true));
    expect(() => s.advisor.start(plan, true)).toThrow("已使用");
    const repeat = await s.triagePlan(); expect(repeat.items[0]!.disposition).toBe("reuse");
    await s.advisor.whenDone(s.advisor.start(repeat, true)); expect(s.advising.state.callCount).toBe(1);
    const denied = await s.triagePlan(); expect(() => s.advisor.start(denied, false)).toThrow("付费授权"); expect(s.advising.state.callCount).toBe(1);
  });

  it("伪造证据、缺项、无效 JSON 均判 invalid，不落建议", async () => {
    const s = await fixture(); const ids = s.queue.map((q) => q.trialId);
    const invalid = ["not json", triageReply([ids[0]!]), triageReply(ids).replace("第一步正确", "伪造引用"),
      JSON.stringify({ items: [{ trialId: ids[0], priority: "high", suspicious: false, reason: "ok", evidence: "第一步正确" }, { trialId: ids[0], priority: "low", suspicious: false, reason: "dup", evidence: "第一步正确" }] })];
    for (const raw of invalid) {
      const t = await fixture(); const tids = t.queue.map((q) => q.trialId);
      t.advising.setResponses([fauxAssistantMessage(raw === triageReply([ids[0]!]) ? triageReply([tids[0]!]) : raw.replace(ids[0]!, tids[0]!).replace(ids[1]!, tids[1]!))]);
      const status = await t.advisor.whenDone(t.advisor.start(await t.triagePlan(), true));
      expect(status?.items.filter((row) => row.state === "running" || row.state === "invalid").every((row) => row.state === "invalid")).toBe(true);
      expect(status?.items.some((row) => row.advice)).toBe(false);
    }
  });

  it("断流不自动重发；预算不足请求前停止", async () => {
    const s = await fixture(); const ids = s.queue.map((q) => q.trialId);
    s.advising.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "离线断流" })]);
    const status = await s.advisor.whenDone(s.advisor.start(await s.triagePlan(), true));
    expect(status?.items.some((row) => row.state === "outcome_unknown")).toBe(true);
    const repeat = await s.triagePlan(); expect(repeat.items[0]!.disposition).toBe("blocked");
    await s.advisor.whenDone(s.advisor.start(repeat, true)); expect(s.advising.state.callCount).toBe(1);
    const t = await fixture(); t.advising.setResponses([fauxAssistantMessage(triageReply(t.queue.map((q) => q.trialId)))]);
    const poor = await t.triagePlan({ ...t.config, maxTotalTokens: 1 });
    expect((await t.advisor.whenDone(t.advisor.start(poor, true)))?.state).toBe("budget_paused"); expect(t.advising.state.callCount).toBe(0);
  });

  it("不支持原图的参谋模型：带图条目被屏蔽，纯文本条目仍可分诊", async () => {
    const s = await fixture();
    s.registry.profilesById.set("advisor-profile", { ...s.registry.profilesById.get("advisor-profile")!, capability: { ...s.registry.profilesById.get("advisor-profile")!.capability, imageInput: "unsupported" } });
    const plan = await s.triagePlan();
    const blocked = plan.items.filter((item) => item.disposition === "blocked");
    expect(blocked).toHaveLength(1); expect(blocked[0]!.reason).toContain("原图");
    expect(plan.items.filter((item) => item.disposition === "request")).toHaveLength(1);
  });
});

describe("advisor 补答建议", () => {
  it("结果未知请求只读运行元数据；不碰评分依据；建议留痕", async () => {
    const s = await fixture({ unknown: true });
    const targets = await s.advisor.targets(s.runId, s.datasetDir, "demo");
    expect(targets.length).toBe(2); expect(targets.every((t) => t.kind === "reanswer")).toBe(true);
    let context = "";
    s.advising.setResponses([(value) => { context = JSON.stringify(value); return fauxAssistantMessage(reanswerReply); }]);
    const plan = await s.advisor.prepare("reanswer", s.runId, s.datasetDir, "demo", [targets[0]!.trialId], s.config, s.registry);
    const status = await s.advisor.whenDone(s.advisor.start(plan, true));
    expect(status).toMatchObject({ state: "done", kind: "reanswer" });
    expect(status?.items[0]!.advice).toMatchObject({ recommendation: "reanswer", evidence: "Execution status: outcome_unknown" });
    expect(context).toContain("outcome_unknown"); expect(context).toContain("完整共享条件");
    for (const secret of ["PRIVATE-REFERENCE", "PRIVATE-RUBRIC-ONE", "PRIVATE-RUBRIC-TWO"]) expect(context).not.toContain(secret);
    expect(readdirSync(join(s.advisoriesRoot, s.runId)).some((name) => name.startsWith("advisor-reanswer-"))).toBe(true);
  });

  it("完成请求不是补答目标；混合运行同时给出两类目标", async () => {
    const s = await fixture();
    const targets = await s.advisor.targets(s.runId, s.datasetDir, "demo");
    expect(targets.some((t) => t.kind === "reanswer")).toBe(false);
    expect(targets.filter((t) => t.kind === "triage")).toHaveLength(1);
    await expect(s.advisor.prepare("reanswer", s.runId, s.datasetDir, "demo", ["no-such-trial"], s.config, s.registry)).rejects.toThrow("结果未知");
  });
});