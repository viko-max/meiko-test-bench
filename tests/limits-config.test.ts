/**
 * A3 / issue #11: 随仓库分发的限制配置与 schema 默认值一致，加载逻辑只有一份实现。
 * 接缝：用导出的 loadLimits 读取真实 configs/limits.json，构建工具后调用看图工具。
 */
import { describe, it, expect } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { DEFAULT_MAX_IMAGE_PIXELS } from "../src/shared/contracts.js";
import { loadLimits } from "../src/config/limits.js";
import { makeToolContext, buildExamTools } from "../src/tools/index.js";
import { tmp } from "./helpers/tmp.js";

// 随仓库分发的限制配置：默认配置的像素上限在 perToolCall 下，两个模板在 limits 下。
const DEFAULT_LIMITS_FILE = "../configs/limits.json";
const JUDGE_TEMPLATE_FILE = "../templates/judge.json";
const ADVISOR_TEMPLATE_FILE = "../templates/advisor.json";

interface LimitsJsonShape {
  perToolCall?: { maxImagePixels?: number };
  limits?: { maxImagePixels?: number };
}

const SHIPPED_LIMITS_FILES: ReadonlyArray<{ file: string; pick: (j: LimitsJsonShape) => number | undefined }> = [
  { file: DEFAULT_LIMITS_FILE, pick: (j) => j.perToolCall?.maxImagePixels },
  { file: JUDGE_TEMPLATE_FILE, pick: (j) => j.limits?.maxImagePixels },
  { file: ADVISOR_TEMPLATE_FILE, pick: (j) => j.limits?.maxImagePixels },
];

// 独立写出的字面量：4096 × 4096 的总像素数，不复述 schema 常量的推导。
const EXPECTED_MAX_IMAGE_PIXELS = 16_777_216;

// Tools are looked up from buildExamTools' result by name, never by position.
const VIEW_IMAGE_TOOL_NAME = "view_image";

function repoFile(relative: string): string {
  return fileURLToPath(new URL(relative, import.meta.url));
}

function readJson(relative: string): LimitsJsonShape {
  return JSON.parse(readFileSync(repoFile(relative), "utf8")) as LimitsJsonShape;
}

function textOf(res: { content: Array<{ type: string; text?: string }> }): string {
  return res.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
}

async function makePng(path: string, w: number, h: number): Promise<void> {
  await sharp({ create: { width: w, height: h, channels: 3, background: { r: 12, g: 34, b: 56 } } }).png().toFile(path);
}

function buildToolsByName(ctx: ReturnType<typeof makeToolContext>): Record<string, AgentTool> {
  return Object.fromEntries(buildExamTools(ctx).map((t): [string, AgentTool] => [t.name, t]));
}

/** 用随仓库分发的默认限制配置在给定目录上构建工具，返回按名索引的工具表。 */
function toolsWithShippedLimits(workDir: string, publicDir: string, questionFiles: string[]): Record<string, AgentTool> {
  const limits = loadLimits(repoFile(DEFAULT_LIMITS_FILE));
  return buildToolsByName(makeToolContext({ workDir, publicDir, questionFiles, pythonInterpreter: "python", limits }));
}

describe("限制配置：图片像素上限", () => {
  it("随仓库分发的每个限制配置文件的 maxImagePixels 都等于 schema 默认的总像素数", () => {
    for (const { file, pick } of SHIPPED_LIMITS_FILES) {
      const value = pick(readJson(file));
      expect(value, `${file} 的 maxImagePixels`).toBe(EXPECTED_MAX_IMAGE_PIXELS);
      expect(value, `${file} 的 maxImagePixels`).toBe(DEFAULT_MAX_IMAGE_PIXELS);
    }
  });

  it("用随仓库分发的默认限制配置构建工具后，看图工具能查看 480×300 的图片", async () => {
    const dir = tmp("limits-config-");
    const publicDir = join(dir, "public");
    const workDir = join(dir, "work");
    mkdirSync(publicDir, { recursive: true });
    mkdirSync(workDir, { recursive: true });
    const image = join(publicDir, "fig.png");
    await makePng(image, 480, 300);
    const tools = toolsWithShippedLimits(workDir, publicDir, [image]);
    const res = await tools[VIEW_IMAGE_TOOL_NAME]!.execute("c1", { path: "fig.png" });
    expect(res.isError).toBeFalsy();
    expect(textOf(res)).toContain("480x300");
  });

  it("超过默认上限的图片仍被看图工具拒绝（4097×4096 > 16777216）", async () => {
    const dir = tmp("limits-config-");
    const publicDir = join(dir, "public");
    const workDir = join(dir, "work");
    mkdirSync(publicDir, { recursive: true });
    mkdirSync(workDir, { recursive: true });
    const image = join(publicDir, "big.png");
    await makePng(image, 4097, 4096);
    const tools = toolsWithShippedLimits(workDir, publicDir, [image]);
    const res = await tools[VIEW_IMAGE_TOOL_NAME]!.execute("c2", { path: "big.png" });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/pixel limit/i);
  });
});

describe("限制配置：加载函数", () => {
  it("省略的字段回填 schema 默认值", () => {
    const dir = tmp("limits-config-");
    const file = join(dir, "limits.json");
    writeFileSync(file, JSON.stringify({ perToolCall: { timeoutMs: 1500 } }), "utf8");
    const limits = loadLimits(file);
    expect(limits.perToolTimeoutMs).toBe(1500);
    expect(limits.maxImagePixels).toBe(DEFAULT_MAX_IMAGE_PIXELS);
  });

  it("无效的限制配置文件抛出既有错误信息，不回退默认值", () => {
    const dir = tmp("limits-config-");
    const file = join(dir, "limits.json");
    writeFileSync(file, "{ not json", "utf8");
    expect(() => loadLimits(file)).toThrow("不会回退默认值");
  });
});
