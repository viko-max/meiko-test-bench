import { ScoringSpecSchema, type PublicQuestion, type ScoringSpec } from "../shared/api/contracts.js";
import { sha256OfJsonable } from "../shared/hashing.js";

export function scoringDigest(scoring: ScoringSpec): string {
  return sha256OfJsonable(ScoringSpecSchema.parse(scoring));
}

/** 选项标签的唯一归一化（A9）：去首尾空白、转大写。校验与判分共用。 */
export function normalizeOptionLabel(label: string): string {
  return label.trim().toUpperCase();
}

export function assertScoring(scoring: ScoringSpec, question?: PublicQuestion): void {
  const checked = ScoringSpecSchema.parse(scoring);
  if (checked.rubric.length && Math.abs(checked.rubric.reduce((sum, item) => sum + item.points, 0) - checked.maxScore) > 1e-8) {
    throw new Error(`评分细则分值之和与满分不一致 (${checked.rubric.reduce((sum, item) => sum + item.points, 0)} != maxScore ${checked.maxScore})。`);
  }
  if (!question) return;
  if (checked.questionId !== question.id || checked.questionVersion !== question.version || checked.answerKind !== question.answerKind) {
    throw new Error("评分与题面的题号、版本或题型不一致。");
  }
  if (checked.answerKind === "single_choice") {
    const optionLabels = new Set(Object.keys(question.options ?? {}).map(normalizeOptionLabel));
    // A9: 参考答案必须是题面选项之一（归一化后），否则判分时无人能对。缺省保持原行为。
    if (checked.reference !== undefined) {
      if (typeof checked.reference !== "string") throw new Error(`单选题参考答案必须是选项字母，实际为 ${JSON.stringify(checked.reference)}。`);
      const reference = normalizeOptionLabel(checked.reference);
      if (!optionLabels.has(reference)) throw new Error(`单选题参考答案 ${JSON.stringify(checked.reference)} 不是题面选项之一。`);
    }
    for (const alternative of checked.acceptableAlternatives) {
      const label = normalizeOptionLabel(alternative);
      if (/^[A-Z]$/.test(label) && !optionLabels.has(label)) throw new Error(`可接受答案引用了不存在的选项 ${label}。`);
    }
  }
  const labels = (question.parts ?? []).map((part) => part.label);
  if (new Set(labels).size !== labels.length) throw new Error("小问标签重复。");
  if (checked.rubric.some((item) => item.partLabel && !labels.includes(item.partLabel))) throw new Error("评分细则引用了不存在的小问。");
}
