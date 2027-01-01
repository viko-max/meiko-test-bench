/**
 * 核心状态枚举的中文标签（OVERVIEW.md：中文标签的家在 src/shared/api/）。
 * 文字逐字沿用终端 src/tui/metrics-view.ts 已有的表（搬，不改写）；终端没有的
 * AnswerMode 用 datasets/demo/README.md 的说法。都用 Record<枚举, string> 约束：
 * 枚举加了值而标签没跟上时类型检查报错。终端的 metrics-view.ts 改为引用这里，
 * 网页端也不再各自写一份。
 */
import type { AnswerMode, ExecutionStatus, GradingStatus, TerminationCause } from "./contracts.js";

/** 两种作答模式的标签；说法沿用 datasets/demo/README.md（终端此前没有这份表）。 */
export const ANSWER_MODE_LABELS: Record<AnswerMode, string> = {
  without_tool: "纯文本模式",
  with_tool: "工具模式",
};

/** 作答的执行状态；文字逐字沿用终端 STATE_LABELS 里属于 ExecutionStatus 的部分。 */
export const EXECUTION_STATUS_LABELS: Record<ExecutionStatus, string> = {
  // 终端的 STATE_LABELS 从来没有 pending 的条目（覆盖计数里显示原标识）；这里的文字取自
  // 终端显示未开始题目时的既有说法（app.ts 的「尚未开始」），终端自己的表保持原样不引入它。
  pending: "尚未开始",
  queued: "排队",
  running: "准备请求",
  completed: "已完成",
  outcome_unknown: "结果未知",
  interrupted: "已中断",
  limit_reached: "达到保护上限",
  unsupported_input: "不支持输入",
  failed_unprocessed: "未执行失败",
};

/** 评分状态；文字逐字沿用终端 GRADE_LABELS 里属于 GradingStatus 枚举的部分。 */
export const GRADING_STATUS_LABELS: Record<GradingStatus, string> = {
  ungraded: "未评分",
  rule_graded: "规则确认",
  model_preliminary: "模型初评",
  pending_human_review: "待人工复核",
  human_confirmed: "人工确认",
};

/** 终端 GRADE_LABELS 的额外键：逐题行没有评分依据时的取值，不属于 GradingStatus 枚举。 */
export const UNSCORED_GRADE_LABEL = "无评分依据";

/** 终端 GRADE_LABELS 的额外键：评分依据变化后旧评分的覆盖计数键（grade:stale），不属于枚举。 */
export const STALE_GRADE_LABEL = "评分已过期";

/** 停止原因；文字逐字沿用终端 TERMINATION_LABELS，十三个值一一对应。 */
export const TERMINATION_CAUSE_LABELS: Record<TerminationCause, string> = {
  batch_token_budget: "批次 Token 预算不足（该次请求未发送）",
  completed: "自主提交",
  user_stop: "用户停止",
  total_time_limit: "整题超时",
  context_limit: "上下文估算超限",
  turn_limit: "轮数上限",
  tool_call_limit: "工具次数上限",
  provider_error: "接口异常",
  provider_abort: "接口取消",
  execution_error: "执行异常",
  input_rejected: "输入被拒绝",
  output_token_limit: "输出长度上限",
  empty_response: "没有有效答卷",
};
