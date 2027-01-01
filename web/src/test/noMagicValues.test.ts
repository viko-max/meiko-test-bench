import { readdirSync, readFileSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, URL as NodeURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 魔法值的守护：web/src 下的组件和页面不出现写死的数字和颜色。
 * 可变的值只定义一次——图表配色与尺寸放 constants/chart.ts，布局断点与分页放
 * constants/layout.ts，数字与时间的显示格式放 constants/formats.ts，定时刷新间隔放
 * constants/polling.ts，界面文字放 constants.ts 的 TEXT；组件引用常量，不写魔法值。
 * 0、1、-1 和数组下标不算魔法值；字符串里的数字（含模板串）也不算。
 * 本文件只做文本扫描，不做类型分析：正则字面量里的字符可能被误当字符串边界，
 * 现有代码里没有这种写法；新增时若触发误报，请改写为等价的常量或字符串。
 */

// 用 node:url 的 URL，而不是全局的 URL：happy-dom 会替换全局的 URL，它和 fileURLToPath 不兼容。
const WEB_DIR = fileURLToPath(new NodeURL("../..", import.meta.url));
const SOURCE_DIR = resolve(WEB_DIR, "src");
const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx"]);
const CONSTANTS_DIR = resolve(SOURCE_DIR, "constants");
const CONSTANTS_FILE = resolve(SOURCE_DIR, "constants.ts");
const TEST_DIR = resolve(SOURCE_DIR, "test");

function listScanTargets(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...listScanTargets(path));
    } else if (SOURCE_EXTENSIONS.has(extname(entry.name))) {
      found.push(path);
    }
  }
  return found;
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
}

/** 扫描对象：constants 目录与文件、测试文件、本目录（test/）除外。 */
const scanTargets = listScanTargets(SOURCE_DIR).filter(
  (file) =>
    !isInside(TEST_DIR, file) && !isInside(CONSTANTS_DIR, file) && file !== CONSTANTS_FILE && !/\.test\.tsx?$/.test(file),
);

type StripMode = "keep-strings" | "blank-strings";

/**
 * 逐字符扫描源码：注释一律去掉；字符串内容按模式原样保留或替换成空格。
 * 换行始终保留，所以行号和原文件一致。先判字符串再判注释，字符串里的 //、/* 不受影响。
 */
function stripComments(source: string, mode: StripMode): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    const next = i + 1 < n ? source[i + 1]! : "";
    if (ch === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && i + 1 < n && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      if (mode === "blank-strings") {
        out += " ";
        i += 1;
        while (i < n && source[i] !== quote) {
          if (source[i] === "\\") i += 1; // 跳过转义字符
          if (i < n && source[i] === "\n") out += "\n";
          i += 1;
        }
        i += 1;
        out += " ";
        continue;
      }
      out += ch;
      i += 1;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") {
          out += source[i]!;
          i += 1;
        }
        if (i < n) {
          out += source[i]!;
          i += 1;
        }
      }
      if (i < n) {
        out += source[i]!; // 结束的引号
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** 颜色字符串：#rgb/#rgba/#rrggbb/#rrggbbaa 与 rgb()/rgba()/hsl()/hsla()。 */
const COLOUR_PATTERNS: readonly RegExp[] = [
  /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g,
  /\b(?:rgba?|hsla?)\s*\(/gi,
];

/** 数字字面量（不在标识符、属性访问和小数点后面）。 */
const NUMBER_PATTERN = /(?<![\w$.])-?\d+(?:\.\d+)?/g;

/** JSX 属性里的纯数字字面量：width={600} 这样的写法。 */
const JSX_NUMBER_PATTERN = /=\{\s*(-?\d+(?:\.\d+)?)\s*\}/g;

/** style={{ … }} 的开头。 */
const STYLE_START_PATTERN = /style\s*=\s*\{\{/g;

/** 0、1、-1 不算魔法值。 */
const ALLOWED_NUMBERS: ReadonlySet<string> = new Set(["0", "1", "-1"]);

/** style={{ 与配对的 }} 之间的区间（花括号配对，支持嵌套对象）。 */
function styleSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const match of text.matchAll(STYLE_START_PATTERN)) {
    const open = text.indexOf("{{", match.index!);
    let depth = 0;
    let end = -1;
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      else if (text[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end !== -1) spans.push([open, end]);
  }
  return spans;
}

interface NumericHit {
  value: string;
  offset: number;
}

/** 区间内的数字字面量；arrayIndices 为真时放行紧跟在 [ 后面的数组下标。 */
function numericHits(text: string, start: number, end: number, arrayIndices: boolean): NumericHit[] {
  const region = text.slice(start, end);
  const hits: NumericHit[] = [];
  for (const match of region.matchAll(NUMBER_PATTERN)) {
    const value = match[0];
    if (ALLOWED_NUMBERS.has(value)) continue;
    if (arrayIndices) {
      let p = (match.index ?? 0) - 1;
      while (p >= 0 && /\s/.test(region[p]!)) p -= 1;
      if (p >= 0 && region[p] === "[") continue;
    }
    hits.push({ value, offset: start + (match.index ?? 0) });
  }
  return hits;
}

interface Violation {
  file: string;
  line: number;
  message: string;
}

function lineOf(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length;
}

function findViolations(file: string, source: string): Violation[] {
  const relFile = relative(WEB_DIR, file).split(sep).join("/");
  const violations: Violation[] = [];
  const withStrings = stripComments(source, "keep-strings");
  const code = stripComments(source, "blank-strings");

  // (b) 颜色字符串（任何位置，含 JSX 属性里的字符串）
  for (const pattern of COLOUR_PATTERNS) {
    for (const match of withStrings.matchAll(pattern)) {
      violations.push({ file: relFile, line: lineOf(withStrings, match.index ?? 0), message: `颜色字符串「${match[0]}」` });
    }
  }

  // (c)(d) style={{ … }} 对象里的数字字面量和颜色字符串
  for (const [start, end] of styleSpans(code)) {
    for (const hit of numericHits(code, start, end, true)) {
      violations.push({ file: relFile, line: lineOf(code, hit.offset), message: `style 对象里的数字字面量 ${hit.value}` });
    }
    const styleText = withStrings.slice(start, end + 1);
    for (const pattern of COLOUR_PATTERNS) {
      for (const match of styleText.matchAll(pattern)) {
        violations.push({ file: relFile, line: lineOf(withStrings, start + (match.index ?? 0)), message: `style 对象里的颜色字符串「${match[0]}」` });
      }
    }
  }

  // (a) JSX 属性里的数字字面量
  for (const match of code.matchAll(JSX_NUMBER_PATTERN)) {
    const value = match[1]!;
    if (ALLOWED_NUMBERS.has(value)) continue;
    const valueOffset = (match.index ?? 0) + match[0].indexOf(value);
    violations.push({ file: relFile, line: lineOf(code, valueOffset), message: `JSX 属性里的数字字面量 ${value}` });
  }
  return violations;
}

const violations = scanTargets.flatMap((file) => findViolations(file, readFileSync(file, "utf8")));

describe("魔法值守护", () => {
  it("web/src 的组件和页面不写死数字与颜色（0、1、-1 和数组下标除外）", () => {
    expect(scanTargets.length).toBeGreaterThan(0);
    expect(
      violations.map((v) => `${v.file}:${v.line} ${v.message}`),
      violations.length > 0
        ? "组件里发现了写死的值。可变的值只定义一次：图表配色与尺寸放 web/src/constants/chart.ts，" +
          "布局断点与分页放 web/src/constants/layout.ts，数字与时间的显示格式放 web/src/constants/formats.ts，" +
          "定时刷新间隔放 web/src/constants/polling.ts，界面文字放 web/src/constants.ts 的 TEXT；组件引用常量，不写魔法值。"
        : undefined,
    ).toEqual([]);
  });
});
