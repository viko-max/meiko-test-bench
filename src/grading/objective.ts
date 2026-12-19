/**
 * Deterministic objective grading (AGENTS.md §8; v0.2 §12). Extract candidates
 * with clear textual evidence from a FREE-FORM answer sheet, then judge against
 * the scoring spec. Conservative: contradictory, disjunctive, uncertain, revised
 * or unit-mismatched answers become PENDING_HUMAN_REVIEW or INCORRECT — never a
 * guessed full mark.
 *
 * Choice grading (P1-A / P1-A2 / P1-3): a clear FINAL declaration (Answer:/boxed/
 * 故选) is the submission and WINS over incidental option letters in reasoning.
 * Uniqueness, parallelism and uncertainty are judged WITHIN the final-answer
 * region (not the whole sheet): an earlier "I was not sure" no longer blocks a
 * clear final, while a final that itself lists "a or b" / "A and B" is not a
 * unique choice, and several \boxed letters are a genuine conflict. Two DIFFERENT
 * final declarations ("Answer: A. On reflection, answer: B.") stay pending.
 * Numeric keeps the strong/weak split + case-sensitive units + boxed-evidence.
 * Numeric notation (unicode minus, thousands separators, scientific notation) is
 * normalized BEFORE extraction — the evidence still quotes the model's original
 * text — and anything the rules cannot read unambiguously (fractions, ambiguous
 * commas, non-numeric expressions) stays pending instead of being judged wrong.
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { GradeItem, GradingStatus, PublicQuestion, ScoringSpec } from "../shared/contracts.js";
import { normalizeOptionLabel } from "./scoring.js";

export const OBJECTIVE_GRADER_VERSION = "objective-v4";

export interface ObjectiveResult {
  judgement: "correct" | "incorrect" | "partial" | "pending";
  rawScore: number;
  maxScore: number;
  items: GradeItem[];
  reviewStatus: GradingStatus;
  evidence: string;
}

// ---------------- single / multi choice ----------------
const SELECTION_MARKERS =
  /(?:final\s+answer|correct\s+answer|答案为|答案是|正确答案|选项|answer|option|choice|答案|选)\s*(?:is|为|是)?\s*[：:]?\s*[（(]?[$*_\\]{0,4}\s*([A-Za-z])(?=[^A-Za-z0-9]|$)/gi;

// TEXT final-submission markers (boxed handled separately). Bare connectives
// (因此/therefore...) are NOT markers — they often precede a variable, not an option.
const TEXT_FINAL_CHOICE_RE = new RegExp(
  "(?:最终答案|最终选项|最终结果|最终|正确答案|答案是|答案为|final\\s+answer|correct\\s+answer|\\banswer\\b|correct\\s+(?:choice|option)|故选|应选)" +
    "\\s*(?:is|为|是)?\\s*[：:]?\\s*[（(]?[$*_\\\\{}\\\\s]*(?:\\\\text\\s*\\{)?\\s*([A-Za-z])(?![A-Za-z0-9])",
  "gi",
);

/** 裸形式 \boxed B / \boxed 42：命令后隔空白，取单个记号（字母、数字、小数点、正负号）。 */
const BOXED_BARE_RE = /^\s+([A-Za-z0-9.\-+]+)/;
// 整层 LaTeX 命令包裹且包裹内无花括号（\text{B} 扩展到 \textbf{B}、\mathbf{B}、\mathrm{B} 等）：
// 包裹层内与 \text 同规则取字母（单个字母，或字母后随非字母，如 \text{G. …}）。数值不做命令层展开。
const BOXED_CMD_LETTER_RE = /^\\[A-Za-z]+\s*\{([^{}]*)\}$/;
// 命令包裹层内的字母：其后不能是字母/数字/斜杠（\mathrm{m/s}、\mathrm{kg} 是单位写法，不是选项字母）。
const BOXED_CMD_LEAD_RE = /^([A-Za-z])(?![A-Za-z0-9/])/;
const SINGLE_LETTER_RE = /^[A-Za-z]$/;

/** 从 answer[open] 的 "{" 起按深度扫描，返回配对 "}" 的下标；缺失返回 -1。 */
function matchBrace(answer: string, open: number): number {
  let depth = 0;
  for (let i = open; i < answer.length; i++) {
    if (answer[i] === "{") depth++;
    else if (answer[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/** 扫描到的每个 \boxed：内容与它在答卷中的区间（证据引用原文时用）。 */
interface BoxedSpan {
  content: string;
  start: number;
  end: number;
}

/**
 * 按花括号深度扫描答卷里的全部 \boxed（审查 A2）：支持任意层嵌套，按出现顺序返回。
 * 规则：右花括号缺失的 \boxed{ 不是框，忽略；空内容的框忽略；框内容里的 \boxed 归外层框
 * 所有，不再单独算一个。裸形式 \boxed B / \boxed 42 同样收录。
 */
function scanBoxed(answer: string): BoxedSpan[] {
  const out: BoxedSpan[] = [];
  const re = /\\boxed/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer)) !== null) {
    // 花括号形式（\boxed 与 { 之间允许空白）：找到配对右花括号才算一个框。
    let open = m.index + m[0].length;
    while (open < answer.length && /\s/.test(answer[open]!)) open++;
    if (answer[open] === "{") {
      const close = matchBrace(answer, open);
      if (close >= 0) {
        const content = answer.slice(open + 1, close).trim();
        if (content) out.push({ content, start: m.index, end: close + 1 });
        re.lastIndex = close + 1; // 框内容里的 \boxed 已归外层所有，从框后继续扫。
        continue;
      }
      continue; // 右花括号缺失：不是框，忽略，从 \boxed 之后继续扫。
    }
    const bare = answer.slice(m.index + m[0].length).match(BOXED_BARE_RE);
    if (bare) out.push({ content: bare[1]!, start: m.index, end: m.index + m[0].length + bare[0].length });
  }
  return out;
}

/** 答卷中全部 \boxed 的内容，按出现顺序。 */
export function extractBoxedContents(answer: string): string[] {
  return scanBoxed(answer).map((box) => box.content);
}

/** 单个 boxed 内容的判读：数字（可带单位）、单个字母，或 \text / 整层命令包裹里的首字母。 */
function parseBoxedContent(content: string): { value?: number; unit?: string; letter?: string; raw: string } | undefined {
  const hadText = /\\text\s*\{/.test(content);
  const unwrapped = content.replace(/\\text\s*\{([^}]*)\}/, "$1").trim();
  if (unwrapped) {
    // 只提取明确写出的常数，不计算等号右侧的表达式。
    const num = unwrapped.match(new RegExp("^(?:[A-Za-z]\\s*=\\s*)?(" + NUM + ")\\s*" + UNIT + "?$"));
    if (num) return { value: Number(num[1]), ...(num[2] ? { unit: num[2] } : {}), raw: unwrapped };
    if (SINGLE_LETTER_RE.test(unwrapped)) return { letter: unwrapped.toUpperCase(), raw: unwrapped };
    if (hadText) {
      const lead = unwrapped.match(/^([A-Za-z])\b/); // \text{G. ...} -> G
      if (lead) return { letter: lead[1]!.toUpperCase(), raw: unwrapped };
    }
  }
  const wrapped = content.match(BOXED_CMD_LETTER_RE);
  if (wrapped) {
    const inner = wrapped[1]!.trim();
    const lead = inner.match(BOXED_CMD_LEAD_RE);
    // \mathrm{C}（库仑）这类“命令 + 单个 SI 单位符号”是单位，不当选项字母。
    if (lead && !(SINGLE_LETTER_RE.test(inner) && parseUnit(inner) !== null)) {
      return { letter: lead[1]!.toUpperCase(), raw: inner };
    }
  }
  return undefined;
}

/** The LAST \boxed{...}: a number(+unit), or a letter from a bare single letter,
 *  a \text{}-wrapped one, any whole-content command wrap like \mathbf{B}, or a
 *  leading \boxed{\text{X (a complex "C=..." is NOT a letter). */
export function extractBoxed(answer: string): { value?: number; unit?: string; letter?: string; raw: string } | undefined {
  const content = extractBoxedContents(answer).at(-1);
  return content === undefined ? undefined : parseBoxedContent(content);
}

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[] };
const markdown = unified().use(remarkParse);

function markdownText(node: MarkdownNode): string {
  if (node.type === "text") return node.value ?? "";
  if (["paragraph", "heading", "strong", "emphasis", "link", "root"].includes(node.type)) return (node.children ?? []).map(markdownText).join("");
  return "";
}

// 只接受首尾段落中与公开选项全文一致的选项行；代码、引文和推理变量不作为提交。
function optionLines(answer: string, options: Record<string, string>): { label: string; evidence: string }[] {
  const tree = markdown.parse(answer) as unknown as MarkdownNode;
  const nodes = tree.children ?? [];
  const out: { label: string; evidence: string }[] = [];
  for (const node of [nodes[0], nodes.at(-1)]) {
    if (!node || !["paragraph", "heading"].includes(node.type)) continue;
    const line = markdownText(node).split(/\r?\n/)[0]?.trim() ?? "";
    const match = line.match(/^([A-Z])[.)、]\s+(.+)$/);
    if (!match) continue;
    const label = match[1]!, option = options[label];
    if (option === undefined) continue;
    const expected = markdownText(markdown.parse(option) as unknown as MarkdownNode).trim();
    if (match[2]!.trim() === expected) out.push({ label, evidence: line });
  }
  return out;
}

export function extractChoiceCandidates(answer: string, labels: string[], options?: Record<string, string>): { candidates: string[]; evidence: string[] } {
  const upper = new Set(labels.map(normalizeOptionLabel));
  // 1. FINAL declarations = text markers + boxed. Distinct: one -> the submission;
  //    several DIFFERENT -> genuine conflict (gradeSingleChoice -> pending).
  const finals: string[] = [];
  // Strip every \boxed first (both forms, any depth — handled by extractBoxed) so
  // "correct choice: \boxed{X}" doesn't let the text regex misfire on the "b" of
  // "boxed", and a nested box cannot leave its text behind.
  const textPart = blankBoxed(answer);
  for (const m of textPart.matchAll(TEXT_FINAL_CHOICE_RE)) {
    const L = m[1]!.toUpperCase();
    if (upper.has(L)) finals.push(L);
  }
  const boxed = extractBoxed(answer);
  if (boxed?.letter && upper.has(boxed.letter)) finals.push(boxed.letter);
  const distinct = [...new Set(finals)];
  if (distinct.length >= 1) {
    return { candidates: distinct, evidence: distinct.length === 1 ? [`final declaration -> ${distinct[0]}`] : [`conflicting finals: ${distinct.join(",")}`] };
  }
  // 2. No final declaration: fall back to incidental option mentions.
  const found: string[] = [];
  const evidence: string[] = [];
  for (const m of answer.matchAll(SELECTION_MARKERS)) {
    const letter = m[1]!.toUpperCase();
    if (upper.has(letter)) {
      found.push(letter);
      evidence.push(m[0].trim());
    }
  }
  for (const line of options ? optionLines(answer, options) : []) {
    found.push(line.label);
    evidence.push(line.evidence);
  }
  return { candidates: [...new Set(found)], evidence };
}

/** 把答卷中扫描到的每个 \boxed 区域（含嵌套与裸形式）替换成一个空格，框内文本不再参与后续搜索。 */
function blankBoxed(answer: string): string {
  let out = "";
  let last = 0;
  for (const box of scanBoxed(answer)) {
    out += answer.slice(last, box.start) + " ";
    last = box.end;
  }
  return out + answer.slice(last);
}

/** Distinct option letters appearing inside ANY \boxed{...} in the answer. */
function boxedLetters(answer: string): string[] {
  const out: string[] = [];
  for (const content of extractBoxedContents(answer)) {
    const boxed = parseBoxedContent(content);
    if (boxed?.letter) out.push(boxed.letter);
  }
  return [...new Set(out)];
}
/** Offset where the final-answer region begins (last final marker or \boxed). */
function finalScopeStart(answer: string): number {
  let idx = -1;
  for (const m of answer.matchAll(TEXT_FINAL_CHOICE_RE)) if (m.index !== undefined) idx = Math.max(idx, m.index);
  for (const m of answer.matchAll(/\\boxed/g)) if (m.index !== undefined) idx = Math.max(idx, m.index);
  return idx < 0 ? 0 : idx;
}

// ---------------- numeric + unit ----------------
const NUM = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";

// 写法归一化（审查 A1）：提取数值前把常见记法转成本文法可解析的形式。归一化只用于
// 提取与歧义检查；证据一律回引答卷原文（normalizeNumericText 的 map 记录归一化文本
// 每个字符在原文中的下标）。字符表与模式集中在此，新增映射也放这里。
const MINUS_ALWAYS = "\u2212"; // − 数学负号：任何位置都视为负号
const MINUS_BEFORE_DIGIT = "\u2013\u2014\uFF0D\uFE63"; // – — － ﹣：仅直接后随数字时是负号（“答案 — 6 N”的分隔破折号不动）
const MINUS_SIGNS_RE = new RegExp("[" + MINUS_ALWAYS + "]|[" + MINUS_BEFORE_DIGIT + "](?=\\d)", "g");
// 千分位：1-3 位数字后跟逗号分隔的 3 位数字组（"1,234" -> "1234"）；逗号后有空格不是千分位。
const THOUSANDS_RE = /(?<!\d)\d{1,3}(?:,\d{3})+(?!\d)/g;
const MULTIPLY_SIGNS = "\u00D7\u00B7\u22C5"; // × · ⋅ 科学计数法的乘号
const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "\u2070": "0", "\u00B9": "1", "\u00B2": "2", "\u00B3": "3", "\u2074": "4",
  "\u2075": "5", "\u2076": "6", "\u2077": "7", "\u2078": "8", "\u2079": "9",
  "\u207B": "-", "\u207A": "+",
};
const SUPERSCRIPT_CHARS = Object.keys(SUPERSCRIPT_DIGITS).join("");
// a×10ⁿ / a·10ⁿ / a 10ⁿ（乘号或空白间隔）与 a×10^n -> "aen"；底数必须是 10，"2^10" 不动。
const SCI_SUP_RE = new RegExp("([-+]?(?:\\d+\\.?\\d*|\\.\\d+))(\\s*[" + MULTIPLY_SIGNS + "]\\s*|\\s)10([" + SUPERSCRIPT_CHARS + "]+)", "g");
const SCI_CARET_RE = new RegExp("([-+]?(?:\\d+\\.?\\d*|\\.\\d+))(\\s*[" + MULTIPLY_SIGNS + "]\\s*|\\s)10\\^([+-]?\\d+)", "g");

const UNIT = "([A-Za-zµΩ°%][\\wµΩ°%·/^*•-]*)";
const STRONG_MARKERS = "(?:final\\s+answer|correct\\s+answer|answer|最终答案|最终结果|最终|答案是|答案为|答案|therefore|thus|hence)";
const STRONG_ANCHOR_RE = new RegExp(STRONG_MARKERS + "\\s*(?:是|为|is|are|was|equal|equals)?\\s*[：:=\\s]*(" + NUM + ")\\s*" + UNIT + "?", "gi");
const ANCHOR_RE = new RegExp("(?:result|因此|所以|得|解得|=|≈)\\s*(?:是|为|is|are|was|equal|equals)?\\s*[：:=\\s]*(" + NUM + ")\\s*" + UNIT + "?", "gi");
const UNCERTAINTY_RE = /无法确定|不能确定|不确定|无法得出|难以确定|不能肯定|无法肯定|未必|cannot determine|can'?t determine|unable to determine|not certain|not sure|indeterminate/i;
const DISJUNCTION_RE = /(?:[-+]?\d(?:\.\d+)?(?:\s*[A-Za-zµΩ°%][\wµΩ°%·/^*•-]*)?)\s*(?:或|或者|or)\s*(?:[-+]?\d(?:\.\d+)?)/i;
// 最终标记后紧跟 LaTeX 命令或 $：答案位置是规则无法计算的表达式（\boxed 框出数值另有处理）。
// 标记与答案值之间除连接词/冒号/空白外，还可能隔 Markdown 强调字符（"**Final answer:**"）。
const STRONG_MARKER_RE = new RegExp(STRONG_MARKERS, "gi");
const MARKDOWN_EMPHASIS = "*_`";
const MARKER_SKIP_RE = new RegExp("^\\s*(?:是|为|is|are|was|equal|equals)?\\s*[：:=\\s" + MARKDOWN_EMPHASIS + "]*");
const NON_NUMERIC_VALUE_RE = /^(?:\\(?!\s*boxed)|\$)/;
// 无法解析表达式进入复核时，证据只引用标记后的那一句：到第一个 。、后随空白或文本结尾的 . 或换行为止（含句读）。
const SENTENCE_END_RE = /[\s\S]*?(?:。|\.(?=\s|$)|\n)/;
// 被判分的值是手写分数的分子（"1/2"）：规则不做符号运算。单位内的斜杠（"6 m/s"）不触发。
const FRACTION_AHEAD_RE = /^\s*\/\s*\d+/;
// 歧义逗号：数值后紧跟逗号和 1-2 位数字（"5,5" 是小数逗号还是列表）。
const AMBIGUOUS_COMMA_RE = /^,\d{1,2}(?!\d)/;
// 数值区间（"5-7 N"、"6~7 N"）：范围写法本身有歧义，不给确定结论。破折号形式的
// 区间号已在负号归一化中转为 '-'（仅当直接后随数字时）；单位内连字符（"6 kg-m"）不触发。
const RANGE_MARKS = "-~\uFF5E"; // - ~ ～
const RANGE_AHEAD_RE = new RegExp("^\\s*[" + RANGE_MARKS + "]\\s*\\d");

/** 归一化文本：map[i] 是归一化后第 i 个字符在原文中的下标，用于把证据回引到原文。 */
interface NormalizedText {
  text: string;
  map: number[];
}

/** 归一化区间 [start, end) 对应的答卷原文切片（归一化只改写法，证据引用原文）。 */
function originalSlice(answer: string, map: number[], text: string, start: number, end: number): string {
  if (start >= map.length || start >= end) return text.slice(start, end);
  const from = map[start]!;
  const to = map[Math.min(end, map.length) - 1]! + 1;
  return answer.slice(from, to);
}

function normalizeNumericText(answer: string): NormalizedText {
  let text = answer;
  let map = Array.from({ length: answer.length }, (_, i) => i);
  // 按 matchAll 语义逐个替换，同时维护归一化字符 -> 原文下标的映射。
  const apply = (re: RegExp, build: (m: RegExpExecArray, at: (i: number) => number) => { out: string; map: number[] }): void => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let out = "";
    let outMap: number[] = [];
    let last = 0;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      out += text.slice(last, start);
      outMap = outMap.concat(map.slice(last, start));
      const built = build(m, (i) => map[start + i]!);
      out += built.out;
      outMap = outMap.concat(built.map);
      last = end;
    }
    if (last === 0) return;
    text = out + text.slice(last);
    map = outMap.concat(map.slice(last));
  };
  // 1. 负号统一为 ASCII '-'（一一对应）。
  apply(MINUS_SIGNS_RE, (_m, at) => ({ out: "-", map: [at(0)] }));
  // 2. 去掉千分位逗号，数字字符按原位保留。
  apply(THOUSANDS_RE, (m, at) => {
    const out: string[] = [];
    const outMap: number[] = [];
    m[0]!.split("").forEach((ch, i) => {
      if (ch !== ",") {
        out.push(ch);
        outMap.push(at(i));
      }
    });
    return { out: out.join(""), map: outMap };
  });
  // 3. 科学计数法 -> "aen"：尾数字符原位保留，"e" 锚在乘号/间隔的原文位置，指数字符一一对应。
  //    baseLen 是间隔符之后、指数之前的部分："10"（上标形式）或 "10^"（脱字符形式）。
  const sciBuild = (m: RegExpExecArray, at: (i: number) => number, baseLen: number, exp: string) => {
    const expStart = m[1]!.length + m[2]!.length + baseLen;
    const outMap: number[] = [];
    for (let i = 0; i < m[1]!.length; i++) outMap.push(at(i));
    outMap.push(at(m[1]!.length));
    for (let i = 0; i < exp.length; i++) outMap.push(at(expStart + i));
    return { out: m[1] + "e" + exp, map: outMap };
  };
  apply(SCI_SUP_RE, (m, at) => sciBuild(m, at, "10".length, m[3]!.split("").map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch).join("")));
  apply(SCI_CARET_RE, (m, at) => sciBuild(m, at, "10^".length, m[3]!));
  return { text, map };
}

export interface NumericCandidate {
  value: number;
  unit: string;
  evidence: string;
  index: number;
  anchored: boolean;
  /** 数值在归一化文本中的结束下标（分数/歧义逗号检查用）。 */
  numEnd?: number;
}

/** 强证据层：框出的数值 + 最终标记后紧跟的普通数字。最终答案无法解析成普通数字时的复核规则，只在没有任何强候选时介入。 */
function extractStrongNumericCandidates(answer: string, norm: NormalizedText): NumericCandidate[] {
  const text = norm.text;
  const quote = (start: number, end: number) => originalSlice(answer, norm.map, text, start, end).trim();
  const numEnd = (m: RegExpExecArray) => (m.index ?? 0) + m[0].indexOf(m[1]!) + m[1]!.length;
  const strong: NumericCandidate[] = [];
  for (const box of scanBoxed(text)) {
    const boxed = parseBoxedContent(box.content);
    if (boxed?.value !== undefined) strong.push({ value: boxed.value, unit: boxed.unit ?? "", evidence: quote(box.start, box.end), index: box.start, anchored: true, numEnd: box.end });
  }
  for (const m of text.matchAll(STRONG_ANCHOR_RE)) {
    strong.push({ value: Number(m[1]), unit: (m[2] ?? "").trim(), evidence: quote(m.index ?? 0, (m.index ?? 0) + m[0].length), index: m.index ?? 0, anchored: true, numEnd: numEnd(m) });
  }
  return strong;
}

export function extractNumericCandidates(answer: string, norm: NormalizedText = normalizeNumericText(answer)): NumericCandidate[] {
  const text = norm.text;
  // 证据从原文切片；start/end 是归一化文本中的区间。
  const quote = (start: number, end: number) => originalSlice(answer, norm.map, text, start, end).trim();
  const numEnd = (m: RegExpExecArray) => (m.index ?? 0) + m[0].indexOf(m[1]!) + m[1]!.length;
  const strong = extractStrongNumericCandidates(answer, norm);
  if (strong.length > 0) return strong;

  const anchored: NumericCandidate[] = [];
  for (const m of text.matchAll(ANCHOR_RE)) {
    anchored.push({ value: Number(m[1]), unit: (m[2] ?? "").trim(), evidence: quote(m.index ?? 0, (m.index ?? 0) + m[0].length), index: m.index ?? 0, anchored: true, numEnd: numEnd(m) });
  }
  if (anchored.length > 0) return anchored;
  const out: NumericCandidate[] = [];
  const numRe = new RegExp("(" + NUM + ")\\s*" + UNIT + "?", "g");
  for (const m of text.matchAll(numRe)) {
    out.push({ value: Number(m[1]), unit: (m[2] ?? "").trim(), evidence: quote(m.index ?? 0, (m.index ?? 0) + m[0].length), index: m.index ?? 0, anchored: false, numEnd: numEnd(m) });
  }
  return out;
}

function parseReference(reference: string): { value: number | null; unit: string } {
  const m = reference.match(new RegExp(NUM));
  if (!m || m.index === undefined) return { value: null, unit: "" };
  const rest = reference.slice(m.index + m[0].length).trim();
  return { value: Number(m[0]), unit: rest.split(/\s+/)[0] ?? "" };
}

const SI_PREFIX: Record<string, number> = {
  da: 1e1, h: 1e2, k: 1e3, M: 1e6, G: 1e9, T: 1e12,
  n: 1e-9, "µ": 1e-6, u: 1e-6, m: 1e-3, c: 1e-2, d: 1e-1,
};
const BASE_UNITS = new Set(["m", "g", "s", "A", "K", "mol", "cd", "N", "Pa", "J", "W", "C", "V", "F", "Ω", "Hz", "L", "bar", "eV", "m/s^2"]);

export function parseUnit(u: string): { base: string; scale: number } | null {
  if (!u) return null;
  if (BASE_UNITS.has(u)) return { base: u, scale: 1 };
  for (const p of Object.keys(SI_PREFIX)) {
    if (u.startsWith(p)) {
      const rest = u.slice(p.length);
      if (BASE_UNITS.has(rest)) return { base: rest, scale: SI_PREFIX[p]! };
    }
  }
  return null;
}

type UnitCmp = "ok" | "wrong" | "unknown_unit" | "missing_unit";

function compareValueUnit(ansValue: number, ansUnit: string, refValue: number, refUnit: string, accepted: string[], tol: number): UnitCmp {
  const target = refUnit || accepted[0] || "";
  if (!target) return Math.abs(ansValue - refValue) <= Math.max(tol, 1e-9) ? "ok" : "wrong";
  if (!ansUnit) {
    return Math.abs(ansValue - refValue) <= Math.max(tol, 1e-9) ? "missing_unit" : "wrong";
  }
  const a = parseUnit(ansUnit);
  const r = parseUnit(target);
  if (!a || !r) return "unknown_unit";
  if (a.base !== r.base) return "wrong";
  const converted = (ansValue * a.scale) / r.scale;
  return Math.abs(converted - refValue) <= Math.max(tol, 1e-9) ? "ok" : "wrong";
}

function result(partial: Omit<ObjectiveResult, "maxScore">, maxScore: number): ObjectiveResult {
  return { ...partial, maxScore };
}

export function gradeSingleChoice(q: PublicQuestion, s: ScoringSpec, answer: string): ObjectiveResult {
  const labels = Object.keys(q.options ?? {});
  const ref = typeof s.reference === "string" ? normalizeOptionLabel(s.reference) : "";
  const max = s.maxScore;

  const { candidates, evidence } = extractChoiceCandidates(answer, labels, q.options);

  if (candidates.length === 0) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "no clear final selection found" }, max);
  }
  if (candidates.length > 1) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `conflicting selections: ${candidates.join(",")}` }, max);
  }
  const chosen = candidates[0]!;

  // Single clear final declaration — judge uniqueness / parallelism / uncertainty
  // WITHIN the final-answer region only (P1-3).
  const scope = answer.slice(finalScopeStart(answer));
  // P1-2: STRUCTURAL uniqueness — tokenize the final declaration (marker text + the
  // rest of its sentence) and count SINGLE-letter option tokens. More than one
  // distinct valid option (A or B / A, B / A/B / A & B) is NOT a unique choice.
  // (Uniform — no per-connector string list, so novel separators are covered too.)
  const labelSet = new Set(labels.map(normalizeOptionLabel));
  let markerText = "";
  let markerEnd = -1;
  let firstLetter = "";
  for (const m of answer.matchAll(TEXT_FINAL_CHOICE_RE)) {
    if (labelSet.has(m[1]!.toUpperCase())) {
      markerText = m[0];
      markerEnd = (m.index ?? 0) + m[0].length;
      firstLetter = m[1]!.toUpperCase();
    }
  }
  if (markerEnd >= 0) {
    // Walk the option list right after the final marker: single-letter valid
    // options count; english connectors (or/and) are skipped; the first real WORD
    // (or a sentence terminator immediately after) ends the list. >1 distinct
    // option -> not a unique choice (covers A or B / A, B / A/B / A & B / A和B),
    // while a dismissed "Option B is wrong" in the next clause is NOT counted.
    const opts = new Set<string>([firstLetter]);
    const after = answer.slice(markerEnd);
    if (!/^\s*[.。!?;；\n]/.test(after)) {
      for (const tok of after.split(/[^A-Za-z]+/).filter(Boolean)) {
        if (tok.length === 1 && labelSet.has(tok.toUpperCase())) {
          opts.add(tok.toUpperCase());
          continue;
        }
        if (/^(or|and)$/i.test(tok)) continue;
        break;
      }
    }
    if (opts.size > 1) {
      return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `final answer names multiple options: ${[...opts].sort().join(",")}` }, max);
    }
  }
  if (markerEnd < 0) {
    // No clear final marker: a bare option list / disjunction anywhere is ambiguous
    // (e.g. "选 B、C", "B/C"). Conservative -> pending (never a guessed full mark).
    const cls = [...labelSet].join("").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const alternatives = cls ? [...answer.matchAll(new RegExp(`(?<![A-Za-z0-9])([${cls}])(?![A-Za-z0-9])\\s*(?:或|或者|or\\b|and\\b|、|,|/|&|和)\\s*([${cls}])(?![A-Za-z0-9])`, "gi"))] : [];
    if (alternatives.some((match) => match[1]!.toUpperCase() !== match[2]!.toUpperCase())) {
      return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "disjunction / multiple options with no clear final selection" }, max);
    }
  }
  const boxes = boxedLetters(answer);
  if (boxes.length > 1) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `multiple boxed options: ${boxes.join(",")}` }, max);
  }
  if (UNCERTAINTY_RE.test(scope)) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "final answer expresses uncertainty" }, max);
  }

  const alternatives = s.acceptableAlternatives.map(normalizeOptionLabel);
  const accepted = new Set([ref, ...alternatives.filter((alternative) => labelSet.has(alternative))]);
  const correct = accepted.has(chosen);
  if (!correct && alternatives.some((alternative) => !labelSet.has(alternative))) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "acceptable alternatives require interpretation beyond option labels" }, max);
  }
  return result(
    {
      judgement: correct ? "correct" : "incorrect",
      rawScore: correct ? max : 0,
      items: [{ points: correct ? max : 0, evidence: evidence.join(" | "), note: `chose ${chosen}, reference ${ref}${accepted.size > 1 ? `, accepted ${[...accepted].join(",")}` : ""}` }],
      reviewStatus: "rule_graded",
      evidence: evidence.join(" | "),
    },
    max,
  );
}

/** 最终标记后（跳过连接词/标点/Markdown 强调字符）是 LaTeX 命令或 $ 而非普通数字。 */
function unparseableFinalExpression(text: string): { start: number; end: number } | undefined {
  for (const m of text.matchAll(STRONG_MARKER_RE)) {
    const from = (m.index ?? 0) + m[0].length;
    const skip = text.slice(from).match(MARKER_SKIP_RE)?.[0]?.length ?? 0;
    const valueAt = from + skip;
    if (NON_NUMERIC_VALUE_RE.test(text.slice(valueAt))) {
      // 证据只引用那一句：第一个 。 / 后随空白或结尾的 . / 换行，取最先出现者。
      const sentence = text.slice(valueAt).match(SENTENCE_END_RE);
      const end = valueAt + (sentence ? sentence[0]!.length : text.length - valueAt);
      return { start: valueAt, end };
    }
  }
  return undefined;
}

export function gradeNumericUnit(s: ScoringSpec, answer: string): ObjectiveResult {
  const ref = parseReference(typeof s.reference === "string" ? s.reference : "");
  const tol = s.tolerance ?? 0;
  const max = s.maxScore;

  if (ref.value === null) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "reference not numeric" }, max);
  }
  if (UNCERTAINTY_RE.test(answer)) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "answer expresses uncertainty" }, max);
  }
  if (DISJUNCTION_RE.test(answer)) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "disjunction / alternative values" }, max);
  }

  // 写法归一化（A1）：提取与歧义检查都在归一化文本上做，quote 把区间映射回答卷原文。
  const norm = normalizeNumericText(answer);
  const quote = (start: number, end: number) => originalSlice(answer, norm.map, norm.text, start, end).trim();

  if (extractBoxedContents(norm.text).some((content) => parseBoxedContent(content)?.value === undefined)) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "boxed numeric expression requires interpretation" }, max);
  }

  // 最终答案是规则无法计算的表达式 -> 待复核，绝不因写法判“错误”。
  // 只在没有任何强候选（框出数值/标记后紧跟的数字）时介入：有强候选时照旧判分。
  if (extractStrongNumericCandidates(answer, norm).length === 0) {
    const expr = unparseableFinalExpression(norm.text);
    if (expr) {
      return result(
        { judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `final answer is not a plain number: ${quote(expr.start, expr.end)}` },
        max,
      );
    }
  }

  const candidates = extractNumericCandidates(answer, norm);
  if (candidates.length === 0) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "no numeric answer found" }, max);
  }
  if (candidates.some((candidate) => !Number.isFinite(candidate.value))) {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: "numeric candidate is not finite" }, max);
  }

  const seen = new Map<string, NumericCandidate>();
  for (const c of candidates) {
    const key = `${c.value}|${c.unit}`;
    if (!seen.has(key)) seen.set(key, c);
  }
  const distinct = [...seen.values()];
  if (distinct.length > 1) {
    return result(
      {
        judgement: "pending",
        rawScore: 0,
        items: [],
        reviewStatus: "pending_human_review",
        evidence: `conflicting candidates: ${distinct.map((c) => c.value + (c.unit ? " " + c.unit : "")).join(" / ")}`,
      },
      max,
    );
  }

  const fin = candidates[candidates.length - 1]!;
  // 只看最终被判分的值：手写分数的分子不做符号运算；单位里的斜杠（"6 m/s"）不触发。
  const afterNum = fin.numEnd !== undefined ? norm.text.slice(fin.numEnd) : "";
  const fraction = afterNum.match(FRACTION_AHEAD_RE);
  if (fraction && fin.numEnd !== undefined) {
    return result(
      { judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `${fin.evidence}: written fraction ${quote(fin.numEnd, fin.numEnd + fraction[0].length)} needs interpretation (no symbolic arithmetic)` },
      max,
    );
  }
  // 数值区间（"5-7 N"、"6~7 N"）是范围写法，同样不给确定结论；单位内连字符（"6 kg-m"）在候选匹配内，不触发。
  const range = afterNum.match(RANGE_AHEAD_RE);
  if (range && fin.numEnd !== undefined) {
    return result(
      { judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `${fin.evidence}: written range ${quote(fin.numEnd, fin.numEnd + range[0].length)} needs review` },
      max,
    );
  }
  // 歧义逗号（"5,5" 是小数逗号还是列表）同样不给出确定结论。
  if (AMBIGUOUS_COMMA_RE.test(afterNum)) {
    return result(
      { judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `${fin.evidence}: ambiguous comma — decimal separator or list, needs review` },
      max,
    );
  }
  const cmp = compareValueUnit(fin.value, fin.unit, ref.value, ref.unit, s.units, tol);
  if (cmp === "ok") {
    return result(
      { judgement: "correct", rawScore: max, items: [{ points: max, evidence: fin.evidence, note: `final ${fin.value}${fin.unit ? " " + fin.unit : ""} matches ${ref.value}${ref.unit ? " " + ref.unit : ""}` }], reviewStatus: "rule_graded", evidence: fin.evidence },
      max,
    );
  }
  if (cmp === "unknown_unit") {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `unit '${fin.unit}' not recognized — not guessed` }, max);
  }
  if (cmp === "missing_unit") {
    return result({ judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `value ${fin.value} matches but required unit not stated (expected ${ref.unit || s.units.join("/")})` }, max);
  }
  return result({ judgement: "incorrect", rawScore: 0, items: [{ points: 0, evidence: fin.evidence, note: `final ${fin.value}${fin.unit ? " " + fin.unit : ""} != ${ref.value}${ref.unit ? " " + ref.unit : ""}` }], reviewStatus: "rule_graded", evidence: fin.evidence }, max);
}

export function gradeNonDeterministic(s: ScoringSpec): ObjectiveResult {
  return result(
    { judgement: "pending", rawScore: 0, items: [], reviewStatus: "pending_human_review", evidence: `${s.answerKind} requires human/model review in v1` },
    s.maxScore,
  );
}

export function gradeObjective(q: PublicQuestion, s: ScoringSpec, answer: string): ObjectiveResult {
  switch (s.answerKind) {
    case "single_choice":
      return gradeSingleChoice(q, s, answer);
    case "numeric_unit":
      return gradeNumericUnit(s, answer);
    case "multi_choice":
    case "multi_blank":
    case "expression":
    case "open":
    case "out_of_scope":
      return gradeNonDeterministic(s);
  }
}
