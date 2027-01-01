/**
 * 运行列表、运行详情和逐题答卷的接口 schema（里程碑 1 只读接口）。
 * 列表页一行是一个测评：同一题集、同一模型的两种作答模式是两个兄弟运行目录，
 * 由服务端的内存索引（第 2 张 ticket）合并成一行，两个模式各给一份 RunModeSummary。
 * 字段名与核心的 RunManifest（src/runner/answer-source.ts）和 TaskSummary
 * （src/service/task-service.ts）对齐；schema 是新概念，不与核心类型做断言。
 */
import { z } from "zod";
import { AnswerMode, GradeSchema, IdentifierSchema, PublicQuestionSchema, TrialSchema, VersionSchema } from "./contracts.js";
import { ModeReportSchema, ModeReportTotalsSchema } from "./report.js";
import { RunIdSchema } from "./protocol.js";

// ---------- GET /api/v1/runs ----------
/** 时间的格式：核心里 startedAt 一律 ISO，可带时区偏移（task-service 读取时同样校验）。 */
const IsoDateTimeSchema = z.string().datetime({ offset: true });

/** 单个运行的摘要：一个运行目录就是一种作答模式的一次执行。 */
export const RunSummarySchema = z
  .object({
    runId: RunIdSchema,
    datasetId: IdentifierSchema,
    datasetVersion: VersionSchema,
    provider: z.string().min(1),
    modelId: z.string().min(1),
    /** 模型的展示名；目录里没有这个模型时回退为 modelId（由服务端索引填好）。 */
    modelDisplayName: z.string().min(1),
    mode: AnswerMode,
    startedAt: IsoDateTimeSchema.optional(),
    trialCount: z.number().int().nonnegative(),
    plannedQuestionCount: z.number().int().nonnegative(),
    /** 目录里是否已生成报告。 */
    hasReport: z.boolean(),
    /** 是否有被中断的答卷（结果未知，需要续跑或补答）。 */
    hasInterruptedTrials: z.boolean(),
    /** 确认得分；报告还没生成时缺失。 */
    totals: ModeReportTotalsSchema.optional(),
  })
  .strict();
export type RunSummary = z.infer<typeof RunSummarySchema>;

/** 列表页里单个模式那一列需要的内容：runId、该模式的得分与状态。 */
export const RunModeSummarySchema = RunSummarySchema.pick({
  runId: true,
  mode: true,
  startedAt: true,
  trialCount: true,
  hasReport: true,
  hasInterruptedTrials: true,
  totals: true,
}).strict();
export type RunModeSummary = z.infer<typeof RunModeSummarySchema>;

/**
 * 两种模式的键来自 AnswerMode 枚举本身（不重复抄一份字段名）。
 * 不用 z.record(AnswerMode, …)：zod 3.25 对枚举键的 record 推断成 Partial<Record<…>>，
 * 类型上放行缺键的一行；列表页的一行必须两种模式都在，缺的那个是 null。
 */
const modeSummaryShape = Object.fromEntries(
  AnswerMode.options.map((mode) => [mode, RunModeSummarySchema.nullable()]),
) as { [Mode in AnswerMode]: z.ZodNullable<typeof RunModeSummarySchema> };

/** 列表页的一行：一个测评（题集 × 模型 × 配置），两种模式各一份，缺的那个模式为 null。 */
export const AssessmentSummarySchema = z
  .object({
    datasetId: IdentifierSchema,
    datasetVersion: VersionSchema,
    provider: z.string().min(1),
    modelId: z.string().min(1),
    modelDisplayName: z.string().min(1),
    /** 计划题数：同一个测评的两个运行共用一份计划。 */
    plannedQuestionCount: z.number().int().nonnegative(),
    /** 键是两种作答模式；报告还没生成的模式为 null。 */
    modes: z.object(modeSummaryShape).strict(),
  })
  .strict();
export type AssessmentSummary = z.infer<typeof AssessmentSummarySchema>;

/** 列表接口的查询参数（筛选）：都不填就是全部运行。 */
export const RunListQuerySchema = z
  .object({
    datasetId: IdentifierSchema.optional(),
    mode: AnswerMode.optional(),
    modelId: z.string().min(1).optional(),
  })
  .strict();
export type RunListQuery = z.infer<typeof RunListQuerySchema>;

export const RunListResponseSchema = z
  .object({
    /** 服务端启动时扫磁盘建的内存索引是否已就绪；未就绪时 runs 可能不全。 */
    indexReady: z.boolean(),
    runs: z.array(AssessmentSummarySchema),
    generatedAt: IsoDateTimeSchema,
  })
  .strict();
export type RunListResponse = z.infer<typeof RunListResponseSchema>;

// ---------- GET /api/v1/runs/{runId} ----------
/** 同一测评的另一个模式（兄弟运行目录，resolveRunMode 找到的那个）；报告还没生成时 totals 缺失。 */
export const SiblingRunSchema = z
  .object({
    runId: RunIdSchema,
    totals: ModeReportTotalsSchema.optional(),
  })
  .strict();
export type SiblingRun = z.infer<typeof SiblingRunSchema>;

/** 运行详情：清单字段 + 本模式的完整报告 + 兄弟运行的得分。 */
export const RunDetailSchema = z
  .object({
    runId: RunIdSchema,
    datasetId: IdentifierSchema,
    datasetVersion: VersionSchema,
    provider: z.string().min(1),
    modelId: z.string().min(1),
    mode: AnswerMode,
    /** 整个题集的计划满分（RunManifest.plannedMaxScore）。 */
    plannedMaxScore: z.number().finite().nonnegative(),
    startedAt: IsoDateTimeSchema.optional(),
    /** 计划的题目清单（RunManifest.plannedQuestionIds）。 */
    plannedQuestionIds: z.array(z.string().min(1)),
    /** 本模式的完整成绩报告；数字以服务端重新生成的报告为准，不是目录里的 report.json。 */
    report: ModeReportSchema,
    sibling: SiblingRunSchema.nullable(),
  })
  .strict();
export type RunDetail = z.infer<typeof RunDetailSchema>;

// ---------- GET /api/v1/runs/{runId}/trials/{trialId} ----------
/** 一次工具调用的摘要；完整参数与输出留在归档文件里，接口不返回。 */
export const ToolCallSummarySchema = z
  .object({
    name: z.string().min(1),
    summary: z.string(),
    errored: z.boolean(),
  })
  .strict();
export type ToolCallSummary = z.infer<typeof ToolCallSummarySchema>;

/** 逐题下钻：题干（公开字段）、答卷、判分结论、工具调用摘要。 */
export const QuestionDetailSchema = z
  .object({
    question: PublicQuestionSchema,
    trial: TrialSchema,
    /** 还没判分（或被判分规则拒绝）时为 null。 */
    grade: GradeSchema.nullable(),
    toolCalls: z.array(ToolCallSummarySchema),
  })
  .strict();
export type QuestionDetail = z.infer<typeof QuestionDetailSchema>;
