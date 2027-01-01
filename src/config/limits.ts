/**
 * Protection-limits file loader, shared verbatim by the batch runner and the
 * tests (issue #11): one implementation reads a limits file and applies the
 * ProtectionLimitsSchema defaults for anything it omits. A missing, unreadable
 * or invalid file throws — there is no silent fallback to defaults.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { ProtectionLimitsSchema } from "../shared/api/contracts.js";

export function loadLimits(path: string | undefined, requestTimeoutMs?: number): ReturnType<typeof ProtectionLimitsSchema.parse> {
  let base: Record<string, unknown> = {};
  if (path) {
    try {
      const positive = z.number().int().positive();
      const j = z.object({ version: z.string().optional(), $comment: z.string().optional(),
        request: z.object({ maxRetries: z.literal(0).optional(), requestTimeoutMs: positive.optional(), maxOutputTokens: positive.optional() }).strict().optional(),
        perTrial: z.object({ totalRunTimeMs: positive.optional(), maxTurns: positive.optional(), maxToolCalls: positive.optional() }).strict().optional(),
        perToolCall: z.object({ timeoutMs: positive.optional(), maxOutputBytes: positive.optional(), maxImagePixels: positive.optional() }).strict().optional(),
      }).strict().parse(JSON.parse(readFileSync(path, "utf8")));
      const req = j.request ?? {};
      const per = j.perTrial ?? {};
      const tool = j.perToolCall ?? {};
      base = {
        requestTimeoutMs: req.requestTimeoutMs,
        maxOutputTokens: req.maxOutputTokens,
        totalRunTimeMs: per.totalRunTimeMs,
        maxTurns: per.maxTurns,
        maxToolCalls: per.maxToolCalls,
        perToolTimeoutMs: tool.timeoutMs,
        maxOutputBytes: tool.maxOutputBytes,
        maxImagePixels: tool.maxImagePixels,
      };
    } catch (error) {
      throw new Error(`保护配置读取或校验失败，不会回退默认值：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
  return ProtectionLimitsSchema.parse({ ...base, ...(requestTimeoutMs !== undefined ? { requestTimeoutMs } : {}) });
}
