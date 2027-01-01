/**
 * 成绩报告（ModeReport）的接口 schema。核心的 ModeReport 是 src/reporting/report.ts
 * 里的普通接口，那个文件带 Node 依赖不能搬，所以在共享目录里用 zod 重述一份，
 * 并在类型层面与核心类型对齐：核心加了字段而这里没跟上（或字段收窄、加宽），
 * 下面的 *SchemaMatchesCore 断言会编译报错。类型引用一律用 import type，
 * 运行时的模块图仍然只依赖 zod 和同目录文件。
 */
import { z } from "zod";
import { AnswerKind, AnswerMode, ExecutionStatus, GradingStatus } from "./contracts.js";
import { TOKEN_FIELDS, type MetricsSummary, type TokenField } from "./metrics.js";
import type { Bucket, ModeReport, PerQuestionRow } from "../../reporting/report.js";

// ---------- 用量汇总（对应 src/shared/api/metrics.ts 里的 MetricsSummary） ----------
export const MetricTotalSchema = z
  .object({
    /** 该字段的合计；已知请求里一个都没记录到时为 null。 */
    value: z.number().nullable(),
    /** 记录到该字段的请求数。 */
    known: z.number().int().nonnegative(),
    /** 该字段涉及的请求总数。 */
    total: z.number().int().nonnegative(),
  })
  .strict();
export type MetricTotalParsed = z.infer<typeof MetricTotalSchema>;

/**
 * 七类 token 逐项汇总，键集合就是 TOKEN_FIELDS（不重复抄一份字段名）。
 * 不用 z.record(z.enum(TOKEN_FIELDS), …)：zod 3.25 对枚举键的 record 推断成
 * Partial<Record<…>>，类型上放行缺键的汇总；核心永远输出全部七项，这里要求齐。
 */
const tokenTotalShape = Object.fromEntries(TOKEN_FIELDS.map((field) => [field, MetricTotalSchema])) as {
  [Field in TokenField]: typeof MetricTotalSchema;
};
export const TokenTotalsSchema = z.object(tokenTotalShape).strict();
export type TokenTotals = z.infer<typeof TokenTotalsSchema>;

export const MetricsSummarySchema = z
  .object({
    requests: z.number().int().nonnegative(),
    incompleteRequests: z.number().int().nonnegative(),
    tokens: TokenTotalsSchema,
    cacheHitRate: z.number().nullable(),
    requestTps: z.number().nullable(),
    batchTps: z.number().nullable(),
    firstOutputMs: z.number().nullable(),
    firstOutputKnown: z.number().int().nonnegative(),
  })
  .strict();

/** MetricsSummarySchema 与核心 MetricsSummary 接口的类型级对齐断言。 */
type MetricsSummaryInferred = z.infer<typeof MetricsSummarySchema>;
export type MetricsSummarySchemaMatchesCore = MetricsSummaryInferred extends MetricsSummary
  ? MetricsSummary extends MetricsSummaryInferred
    ? true
    : never
  : never;
const metricsSummarySchemaMatchesCore: MetricsSummarySchemaMatchesCore = true;
void metricsSummarySchemaMatchesCore;

// ---------- 分项汇总（对应 report.ts 的 Bucket） ----------
export const BucketSchema = z
  .object({
    raw: z.number(),
    max: z.number(),
    /** 计入这一桶的确认题目数。 */
    counted: z.number().int().nonnegative(),
  })
  .strict();

/** BucketSchema 与核心 Bucket 接口的类型级对齐断言。 */
type BucketInferred = z.infer<typeof BucketSchema>;
export type BucketSchemaMatchesCore = BucketInferred extends Bucket
  ? Bucket extends BucketInferred
    ? true
    : never
  : never;
const bucketSchemaMatchesCore: BucketSchemaMatchesCore = true;
void bucketSchemaMatchesCore;

// ---------- 逐题一行（对应 report.ts 的 PerQuestionRow） ----------
export const PerQuestionRowSchema = z
  .object({
    questionId: z.string().min(1),
    /** 学科是自由文本；题目不在题集里时报告填 "unknown"。 */
    subject: z.string(),
    /** 题目不在题集里时报告填 "unknown"。 */
    answerKind: z.union([AnswerKind, z.literal("unknown")]),
    executionStatus: ExecutionStatus,
    /** 没有评分依据时报告填 "unscored"，不属于 GradingStatus 枚举。 */
    gradingStatus: z.union([GradingStatus, z.literal("unscored")]),
    rawScore: z.number().optional(),
    maxScore: z.number().optional(),
  })
  .strict();

/** PerQuestionRowSchema 与核心 PerQuestionRow 接口的类型级对齐断言。 */
type PerQuestionRowInferred = z.infer<typeof PerQuestionRowSchema>;
export type PerQuestionRowSchemaMatchesCore = PerQuestionRowInferred extends PerQuestionRow
  ? PerQuestionRow extends PerQuestionRowInferred
    ? true
    : never
  : never;
const perQuestionRowSchemaMatchesCore: PerQuestionRowSchemaMatchesCore = true;
void perQuestionRowSchemaMatchesCore;

// ---------- ModeReport ----------
export const ModeReportTotalsSchema = z
  .object({
    confirmedRaw: z.number(),
    confirmedMax: z.number(),
    /** 整个题集的计划满分；跑得不全时和 confirmedMax 的差就是缺口。 */
    plannedMax: z.number(),
  })
  .strict();
export type ModeReportTotals = z.infer<typeof ModeReportTotalsSchema>;

export const ModeReportSchema = z
  .object({
    mode: AnswerMode,
    /** 离线演示的运行带这个标记（脚本作答，成绩只用于验证流程）。 */
    offlineDemo: z.literal(true).optional(),
    totals: ModeReportTotalsSchema,
    /** 覆盖计数；键是 "exec:状态"/"grade:状态" 这类前缀分类。 */
    coverage: z.record(z.string(), z.number()),
    bySubject: z.record(z.string(), BucketSchema),
    byAnswerKind: z.record(z.string(), BucketSchema),
    perQuestion: z.array(PerQuestionRowSchema),
    /** 用量汇总；答卷全部缺失时整个字段缺失。 */
    metrics: z
      .object({
        recordedTrials: z.number().int().nonnegative(),
        totalTrials: z.number().int().nonnegative(),
        summary: MetricsSummarySchema,
      })
      .strict()
      .optional(),
  })
  .strict();

/** ModeReportSchema 与核心 ModeReport 接口的类型级对齐断言。 */
type ModeReportSchemaInferred = z.infer<typeof ModeReportSchema>;
export type ModeReportSchemaMatchesCore = ModeReportSchemaInferred extends ModeReport
  ? ModeReport extends ModeReportSchemaInferred
    ? true
    : never
  : never;
const modeReportSchemaMatchesCore: ModeReportSchemaMatchesCore = true;
void modeReportSchemaMatchesCore;

export type ModeReportParsed = z.infer<typeof ModeReportSchema>;
