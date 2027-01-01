import { describe, it, expect } from "vitest";
import { ScoringSpecSchema } from "../src/shared/api/contracts.js";
import { gradeNumericUnit } from "../src/grading/objective.js";

// ref = "6 N", accepted unit N (case-sensitive), tolerance 0.01.
const s = ScoringSpecSchema.parse({
  questionId: "q",
  questionVersion: "1",
  scoringVersion: "1",
  answerKind: "numeric_unit",
  maxScore: 5,
  reference: "6 N",
  tolerance: 0.01,
  units: ["N"],
  deterministicLocked: true,
});

const notFull = (ans: string) => {
  const r = gradeNumericUnit(s, ans);
  expect(r.judgement, `"${ans}" must not be a full mark`).not.toBe("correct");
  expect(r.rawScore, `"${ans}" rawScore must be 0`).toBe(0);
};
const pending = (ans: string) => {
  const r = gradeNumericUnit(s, ans);
  expect(r.judgement, `"${ans}" should be pending`).toBe("pending");
  expect(r.reviewStatus, `"${ans}" reviewStatus`).toBe("pending_human_review");
};

describe("R1-1 numeric: candidate/comparison split + ambiguity", () => {
  it("final value wins over an annotated/conditional reference (no full mark)", () => {
    notFull("最终 7 N，附注 6 N"); // final is 7, ref is 6
    notFull("已知条件为 6 N，但最终算得 7 N"); // 6 is a given, 7 is the answer
  });

  it("disjunction ('或'/'or') between values -> pending", () => {
    pending("答案是 5 或 6 N");
    pending("结果为 6 或 7 N");
    pending("the answer is 5 or 6 N");
  });

  it("explicit uncertainty -> pending (never a full mark)", () => {
    pending("答案是无法确定，但计算中得到 6 N");
    pending("无法确定");
  });

  it("a clear single final answer still grades correctly", () => {
    expect(gradeNumericUnit(s, "因此 F = 6 N").judgement).toBe("correct");
    expect(gradeNumericUnit(s, "答案是 6 N").judgement).toBe("correct");
  });

  it("明确框出的单变量常数是提交值，中间推导的数字不作为冲突答案", () => {
    const scalar = ScoringSpecSchema.parse({ ...s, reference: "2", units: [] });
    expect(gradeNumericUnit(scalar, "Given 1-t/2=0, then t=2. \\boxed{t=2}").judgement).toBe("correct");
    expect(gradeNumericUnit(scalar, "Given 1-t/2=0. \\boxed{t=3}").judgement).toBe("incorrect");
    expect(gradeNumericUnit(s, "\\boxed{F=6 N}").judgement).toBe("correct");
  });

  it("多个框出数值、无法确定或非有限值仍需复核", () => {
    pending("\\boxed{F=5 N} and \\boxed{F=6 N}");
    pending("\\boxed{F=6 N}, but I am not certain");
    pending("\\boxed{F=1e999 N}");
    pending("\\boxed{F=2+4 N}");
    pending("\\boxed{\\frac{12}{2} N}");
  });
});

describe("R2-A1 numeric: notation normalization keeps ambiguity in review, never a wrong verdict", () => {
  const specRef = (reference: string, units: string[] = []) =>
    ScoringSpecSchema.parse({
      questionId: "q",
      questionVersion: "1",
      scoringVersion: "1",
      answerKind: "numeric_unit",
      maxScore: 5,
      reference,
      tolerance: 0.01,
      units,
      deterministicLocked: true,
    });

  it("thousands separators and unicode minus signs normalize before extraction", () => {
    // Regression guards: the plain forms still grade as before.
    expect(gradeNumericUnit(specRef("1234 m", ["m"]), "The final answer is 1234 m").judgement).toBe("correct");
    expect(gradeNumericUnit(specRef("-3.5 m", ["m"]), "最终答案：-3.5 m").judgement).toBe("correct");
    // U+2212 minus sign keeps the sign; thousands separators disappear.
    expect(gradeNumericUnit(specRef("-3.5 m", ["m"]), "The final answer is −3.5 m").judgement).toBe("correct");
    expect(gradeNumericUnit(specRef("1234 m", ["m"]), "The final answer is 1,234 m").judgement).toBe("correct");
  });

  it("scientific notation (×10ⁿ / ·10ⁿ, superscripts) converts; evidence quotes the original text", () => {
    const r = gradeNumericUnit(specRef("300000"), "final answer: 3×10⁵");
    expect(r.judgement).toBe("correct");
    expect(r.evidence).toContain("3×10⁵"); // the model's original text, not the normalized 3e5
    expect(gradeNumericUnit(specRef("0.0015"), "final answer: 1.5·10⁻³").judgement).toBe("correct");
  });

  it("a written fraction never gets a numeric verdict -> pending with a reason", () => {
    const r = gradeNumericUnit(specRef("0.5"), "final answer: 1/2");
    expect(r.judgement).toBe("pending");
    expect(r.reviewStatus).toBe("pending_human_review");
    expect(r.evidence).toMatch(/fraction/);
  });

  it("an ambiguous comma (decimal or list?) -> pending, never incorrect", () => {
    const r = gradeNumericUnit(specRef("5.5"), "The final answer is 5,5");
    expect(r.judgement).toBe("pending");
    expect(r.reviewStatus).toBe("pending_human_review");
  });

  it("an unparseable final expression -> pending ('final answer is not a plain number')", () => {
    const r = gradeNumericUnit(specRef("1.41"), "The area is 2 m. The final answer is \\sqrt{2} m");
    expect(r.judgement).toBe("pending");
    expect(r.reviewStatus).toBe("pending_human_review");
    expect(r.evidence).toContain("not a plain number");
  });

  it("prose merely containing 答案 does not change weaker-anchor grading", () => {
    expect(gradeNumericUnit(specRef("6 N", ["N"]), "答案见上文。因此 F = 6 N").judgement).toBe("correct");
  });

  it("an unparseable expression is ignored once a strong candidate exists ($-wrapped \\boxed or a plain final)", () => {
    expect(gradeNumericUnit(specRef("6 N", ["N"]), "The answer is $\\boxed{6 N}$").judgement).toBe("correct");
    expect(gradeNumericUnit(specRef("2"), "The answer is $x = 2$. The final answer is 2.").judgement).toBe("correct");
    expect(gradeNumericUnit(specRef("2"), "The final answer is $\\boxed{2}$. ").judgement).toBe("correct");
  });

  it("markdown emphasis between marker and value does not hide an unparseable expression", () => {
    const r = gradeNumericUnit(specRef("300000000"), "**Final answer:** $v = 3\\times10^{8}\\ \\mathrm{m/s}$");
    expect(r.judgement).toBe("pending");
    expect(r.reviewStatus).toBe("pending_human_review");
    expect(r.evidence).toContain("3\\times10^{8}");
  });

  it("evidence for an unparseable final expression quotes only its sentence", () => {
    const r = gradeNumericUnit(specRef("6 N", ["N"]), "The answer is $x$. Using F = ma we get 6 N.");
    expect(r.judgement).toBe("pending");
    expect(r.reviewStatus).toBe("pending_human_review");
    expect(r.evidence).toContain("not a plain number");
    expect(r.evidence).not.toContain("Using F = ma");
    expect(gradeNumericUnit(specRef("0.5"), "The answer is $\\frac{1}{2}$").judgement).toBe("pending");
  });

  it("a written range after the graded value -> pending with a reason, never incorrect", () => {
    for (const answer of ["The final answer is 5–7 N", "The final answer is 5-7 N", "The final answer is 6~7 N"]) {
      const r = gradeNumericUnit(specRef("6 N", ["N"]), answer);
      expect(r.judgement, `"${answer}"`).toBe("pending");
      expect(r.reviewStatus, `"${answer}"`).toBe("pending_human_review");
      expect(r.evidence, `"${answer}"`).toContain("written range");
    }
  });

  it("a hyphen inside a unit does not trigger the written-range gate", () => {
    // kg-m 不在单位表里，该形状今天的结论就是 pending（单位无法识别）；
    // 这里固定的是：区间闸门没有因单位内的连字符触发（证据里不出现 range）。
    const r = gradeNumericUnit(specRef("6 kg-m", ["kg-m"]), "The final answer is 6 kg-m");
    expect(r.judgement).toBe("pending");
    expect(r.reviewStatus).toBe("pending_human_review");
    expect(r.evidence).toContain("not recognized");
    expect(r.evidence).not.toContain("written range");
  });
});
