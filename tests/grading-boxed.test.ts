import { describe, it, expect } from "vitest";
import { gradeNumericUnit, gradeObjective } from "../src/grading/objective.js";
import { PublicQuestionSchema, ScoringSpecSchema } from "../src/shared/api/contracts.js";

const numSpec = (reference: string, units: string[] = []) =>
  ScoringSpecSchema.parse({ questionId: "q", questionVersion: "1", scoringVersion: "1", answerKind: "numeric_unit", maxScore: 5, reference, tolerance: 0.01, units, deterministicLocked: true });

const choiceQ = PublicQuestionSchema.parse({ id: "q", version: "1", subject: "math", answerKind: "single_choice", stem: "pick one", options: { A: "1", B: "2", C: "3", D: "4" }, assets: [] });
const choiceSpec = (reference: string) =>
  ScoringSpecSchema.parse({ questionId: "q", questionVersion: "1", scoringVersion: "1", answerKind: "single_choice", maxScore: 1, reference, deterministicLocked: true });

describe("R1+ boxed final answer is extracted with priority", () => {
  it("numeric: \\boxed{N} wins over intermediate '=' values", () => {
    // Real LongCat answer shape: several intermediate '=' numbers, boxed final 2, ref 2.
    expect(gradeNumericUnit(numSpec("2"), "we get 1/2, then = 1, and = 2, finally \\boxed{2}").judgement).toBe("correct");
    expect(gradeNumericUnit(numSpec("6", ["N"]), "steps... \\boxed{6 N}").judgement).toBe("correct");
    expect(gradeNumericUnit(numSpec("6"), "steps... \\boxed{5}").judgement).toBe("incorrect"); // boxed final is wrong
  });

  it("choice: \\boxed{X} wins over other letters mentioned in prose", () => {
    expect(gradeObjective(choiceQ, choiceSpec("B"), "A is tempting, but B is direct, \\boxed{B}").judgement).toBe("correct");
    expect(gradeObjective(choiceQ, choiceSpec("B"), "\\boxed{A}").judgement).toBe("incorrect"); // declared final A != ref B
  });

  it("no boxed -> unchanged behavior (anchored / ambiguity still handled)", () => {
    expect(gradeNumericUnit(numSpec("6", ["N"]), "因此 F = 6 N").judgement).toBe("correct");
    expect(gradeNumericUnit(numSpec("6", ["N"]), "5 或 6 N").judgement).toBe("pending");
  });
});

describe("A2 boxed extraction scans any brace depth", () => {
  it("numeric: a nested final box needs interpretation instead of the bare numbers", () => {
    // A single-level pattern cannot see this box, so grading would fall back to the bare 2s.
    const r = gradeNumericUnit(numSpec("0.707"), "\\boxed{\\frac{\\sqrt{2}}{2} m/s}");
    expect(r.judgement).toBe("pending");
    expect(r.evidence).toMatch(/interpretation/i);
  });

  it("numeric: an intermediate box does not shadow a nested final box", () => {
    const ans = "we get 4.0 m/s, so \\boxed{4.0 m/s}. Re-checking the direction, the final answer is \\boxed{\\frac{\\sqrt{2}}{2} m/s}";
    expect(gradeNumericUnit(numSpec("0.707"), ans).judgement).toBe("pending"); // not graded on 4.0 m/s
  });

  it("numeric: three levels of braces still reach the box", () => {
    expect(gradeNumericUnit(numSpec("0.707"), "\\boxed{\\frac{\\sqrt{2}}{2}}").judgement).toBe("pending");
  });

  it("numeric: the last plain box is still the final answer", () => {
    expect(gradeNumericUnit(numSpec("2"), "we get = 1, finally \\boxed{2}").judgement).toBe("correct");
  });

  it("choice: a letter wrapped in a LaTeX command inside a nested box is recognized", () => {
    expect(gradeObjective(choiceQ, choiceSpec("B"), "A is tempting, but \\boxed{\\mathbf{B}}").judgement).toBe("correct");
    expect(gradeObjective(choiceQ, choiceSpec("B"), "A is tempting, but \\boxed{\\mathrm{B}}").judgement).toBe("correct");
  });

  it("choice: a nested box takes part in the multiple-boxed-options conflict", () => {
    expect(gradeObjective(choiceQ, choiceSpec("B"), "\\boxed{A} ... on reflection \\boxed{\\mathbf{B}}").judgement).toBe("pending");
  });

  it("choice: a wrapped unit symbol is not an option letter", () => {
    // \mathrm{C} is coulomb, not option C; the final \text{B} must grade, not conflict.
    expect(gradeObjective(choiceQ, choiceSpec("B"), "The charge is \\boxed{\\mathrm{C}}. So the final answer is \\boxed{\\text{B}}").judgement).toBe("correct");
  });

  it("choice: a nested box does not leak its text into the final-marker search", () => {
    expect(gradeObjective(choiceQ, choiceSpec("B"), "The final answer is \\boxed{\\text{B}}").judgement).toBe("correct");
    // No valid option letter anywhere: no final selection, no crash.
    expect(gradeObjective(choiceQ, choiceSpec("B"), "I first chose \\boxed{\\frac{1}{A}}").judgement).toBe("pending");
  });

  it("depth rules: an unbalanced \\boxed{ is ignored and the bare form still works", () => {
    // The unclosed box is not a box: grading stays on the anchored "x = 1", not the fraction.
    expect(gradeNumericUnit(numSpec("2"), "x = 1, \\boxed{\\frac{1}{2}").judgement).toBe("incorrect");
    expect(gradeObjective(choiceQ, choiceSpec("B"), "\\boxed B").judgement).toBe("correct");
  });
});
