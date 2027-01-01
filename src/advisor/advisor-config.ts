import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { ProtectionLimitsSchema, ThinkingLevelSchema } from "../shared/api/contracts.js";
import { assertNoCredentials } from "../shared/creds.js";
import { writeJsonAtomic } from "../shared/json.js";
import { BatchTokenLimitSchema } from "../runner/batch-budget.js";

export const AdvisorConfigSchema = z.object({
  version: z.literal(1), profileId: z.string().trim().min(1), modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema.default("off"),
  maxTotalTokens: BatchTokenLimitSchema,
  limits: ProtectionLimitsSchema.superRefine((limits, ctx) => {
    if (limits.requestTimeoutMs > 2147483647 || limits.totalRunTimeMs > 2147483647 || !Number.isSafeInteger(limits.maxOutputTokens)) ctx.addIssue({ code: "custom", message: "参谋时间上限超过系统计时范围，或输出上限不是安全整数。" });
  }),
}).strict();
export type AdvisorConfig = z.infer<typeof AdvisorConfigSchema>;
export type AdvisorDraft = Omit<AdvisorConfig, "maxTotalTokens"> & { maxTotalTokens: number | null };

export function readAdvisorConfig(path: string): AdvisorConfig | undefined {
  if (!existsSync(path)) return undefined;
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  assertNoCredentials(value, path);
  return AdvisorConfigSchema.parse(value);
}
export function saveAdvisorConfig(path: string, value: AdvisorConfig): void {
  assertNoCredentials(value, path);
  writeJsonAtomic(path, AdvisorConfigSchema.parse(value));
}
export function defaultAdvisorDraft(): AdvisorDraft {
  return { version: 1, profileId: "", modelId: "", thinkingLevel: "off", maxTotalTokens: null,
    limits: ProtectionLimitsSchema.parse({ maxOutputTokens: 2048, maxTurns: 1, maxToolCalls: 1 }) };
}