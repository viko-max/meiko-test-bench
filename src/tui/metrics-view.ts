import type { MetricTotal, MetricsSummary, RequestMetrics } from "../shared/api/metrics.js";
import {
  EXECUTION_STATUS_LABELS,
  GRADING_STATUS_LABELS,
  STALE_GRADE_LABEL,
  TERMINATION_CAUSE_LABELS,
  UNSCORED_GRADE_LABEL,
} from "../shared/api/labels.js";

export const metricNumber = (value: number | null, digits = 1): string => value === null ? "未提供" : value.toFixed(digits);
export const seconds = (value: number | null): string => value === null ? "未提供" : `${(value / 1000).toFixed(1)}s`;
export function metricTotal(metric: MetricTotal): string {
  if (metric.value === null) return "未提供";
  return `${metric.value}${metric.known < metric.total ? `（已知 ${metric.known}/${metric.total}）` : ""}`;
}
export function summaryLines(summary: MetricsSummary): string[] {
  const t = summary.tokens;
  return [
    `Token 输入 ${metricTotal(t.input)} · 输出 ${metricTotal(t.output)} · 推理 ${metricTotal(t.reasoning)}`,
    `缓存 读 ${metricTotal(t.cacheRead)} · 写 ${metricTotal(t.cacheWrite)} · 命中 ${summary.cacheHitRate === null ? "未提供" : `${(summary.cacheHitRate * 100).toFixed(1)}%`}`,
    `TPS 请求均速(含等待) ${metricNumber(summary.requestTps)} · 批次吞吐 ${metricNumber(summary.batchTps)}`,
    `首输出均值 ${seconds(summary.firstOutputMs)} · 记录 ${summary.firstOutputKnown}/${summary.requests} · 未确认完成 ${summary.incompleteRequests}`,
  ];
}
/** 请求阶段与记录载入的补充标签：RequestMetrics 的 status/phase 和载入标记，不属于共享的四个枚举，终端专用。 */
const REQUEST_STATE_LABELS: Record<string, string> = {
  waiting: "等待接口/调度", reasoning: "推理中", answering: "输出正文",
  tool_call: "生成工具调用", tool: "执行工具", streaming: "接收输出", loaded: "已载入记录",
  failed: "请求失败", cancelled: "已取消",
};
/** 执行状态逐项引用共享标签（文字的家在 src/shared/api/labels.ts）。终端的表一直没有 pending 这一项（覆盖计数显示原标识），保持原样，行为不变。 */
export const STATE_LABELS: Record<string, string> = {
  ...REQUEST_STATE_LABELS,
  queued: EXECUTION_STATUS_LABELS.queued,
  running: EXECUTION_STATUS_LABELS.running,
  completed: EXECUTION_STATUS_LABELS.completed,
  outcome_unknown: EXECUTION_STATUS_LABELS.outcome_unknown,
  interrupted: EXECUTION_STATUS_LABELS.interrupted,
  limit_reached: EXECUTION_STATUS_LABELS.limit_reached,
  unsupported_input: EXECUTION_STATUS_LABELS.unsupported_input,
  failed_unprocessed: EXECUTION_STATUS_LABELS.failed_unprocessed,
};
/** 评分状态引用共享标签；unscored 和 stale 不属于 GradingStatus 枚举，单独引用共享常量。 */
const GRADE_LABELS: Record<string, string> = {
  ...GRADING_STATUS_LABELS,
  unscored: UNSCORED_GRADE_LABEL,
  stale: STALE_GRADE_LABEL,
};

/** 覆盖字段逐项保留；未知状态显示原标识，不能因为界面未认识而丢掉异常计数。 */
export function coverageLines(coverage: Record<string, number>): string[] {
  const entries = Object.entries(coverage);
  const groups = [
    { prefix: "exec:", heading: "作答状态", labels: STATE_LABELS },
    { prefix: "grade:", heading: "评分状态", labels: GRADE_LABELS },
  ];
  const lines = groups.flatMap(({ prefix, heading, labels }) => {
    const items = entries.filter(([key]) => key.startsWith(prefix));
    return items.length ? [`${heading}  ${items.map(([key, count]) => `${labels[key.slice(prefix.length)] ?? key} ${count}`).join(" · ")}`] : [];
  });
  const other = entries.filter(([key]) => !groups.some(({ prefix }) => key.startsWith(prefix)));
  if (other.length) lines.push(`其他覆盖  ${other.map(([key, count]) => `${key} ${count}`).join(" · ")}`);
  return lines.length ? lines : ["覆盖记录未提供"];
}
export const TERMINATION_LABELS: Record<string, string> = TERMINATION_CAUSE_LABELS;
export function requestLines(request: RequestMetrics): string[] {
  return [
    `${request.id} · ${STATE_LABELS[request.status] ?? request.status} · ${request.usageSource === "native" ? "接口 usage" : request.usageSource === "pi_positive" ? "Pi 正数记录" : "usage 未提供"}`,
    `耗时(含等待) ${seconds(request.elapsedMs)} · 首输出 ${seconds(request.firstOutputMs)} · 首正文 ${seconds(request.firstTextMs)}`,
    `推理请求 ${request.requestedThinkingLevel ?? "未记录"} · 发送 ${request.sentThinking ?? "未记录参数"}`,
    `服务端推理回执 ${request.reportedThinkingLevel ?? "未确认"} · 最新活动 ${request.lastActivityAt}`,
  ];
}
