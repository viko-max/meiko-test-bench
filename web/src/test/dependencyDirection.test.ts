import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, URL as NodeURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 依赖方向的守护：网页端只允许引用 src/ 下的共享接口契约（src/shared/api），
 * 不引用 src/ 下其它 Node 侧代码，也不把终端里的大图和动画素材带进来。
 * 反向同样守护：src/shared/api 不引用 Node 模块，也不引用共享目录之外的
 * 核心代码（值导入）；为了把核心的普通接口类型（如 ModeReport）对齐进 schema，
 * 类型-only 导入是例外——它在编译后被擦除，不进入运行时的模块图。
 */

// 用 node:url 的 URL，而不是全局的 URL：happy-dom 会替换全局的 URL，它和 fileURLToPath 不兼容。
const WEB_DIR = fileURLToPath(new NodeURL("../..", import.meta.url));
const REPO_DIR = resolve(WEB_DIR, "..");
const SHARED_API_DIR = resolve(REPO_DIR, "src", "shared", "api");
const SOURCE_DIR = resolve(WEB_DIR, "src");
const ASSETS_DIR = resolve(SOURCE_DIR, "assets");

/** 单张图片允许的最大体积（字节）。 */
const MAX_ASSET_BYTES = 20 * 1024;
const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"]);
const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx"]);

/** 能拿到导入说明符的几种写法：静态导入和再导出、副作用导入、动态导入、require。 */
const IMPORT_PATTERNS: readonly RegExp[] = [
  /\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\(\s*["']([^"']+)["']\s*\)/g,
];

interface SourceFile {
  file: string;
  source: string;
}

function listSourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      found.push(...listSourceFiles(path));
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

/** 取出一段源码里的全部导入说明符。 */
function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      if (match[1] !== undefined) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

/** 返回所有越界的相对导入，格式为「文件 -> 说明符」；空数组表示没有问题。 */
function findForbiddenImports(files: readonly SourceFile[]): string[] {
  const forbidden: string[] = [];
  for (const { file, source } of files) {
    for (const specifier of importSpecifiers(source)) {
      if (!specifier.startsWith(".")) continue;
      const target = resolve(dirname(file), specifier);
      if (isInside(WEB_DIR, target) || isInside(SHARED_API_DIR, target)) continue;
      forbidden.push(`${relative(WEB_DIR, file)} -> ${specifier}`);
    }
  }
  return forbidden;
}

/** 返回所有以 node: 开头的导入，格式为「文件 -> 说明符」；空数组表示没有问题。 */
function findNodeImports(files: readonly SourceFile[]): string[] {
  const found: string[] = [];
  for (const { file, source } of files) {
    for (const specifier of importSpecifiers(source)) {
      if (specifier.startsWith("node:")) found.push(`${relative(WEB_DIR, file)} -> ${specifier}`);
    }
  }
  return found;
}

/** 类型-only 导入说明符（import type / export type 语句）：运行时会被擦除，不进入模块图。 */
const TYPE_ONLY_IMPORT_PATTERNS: readonly RegExp[] = [
  /\bimport\s+type\s+[^;]*?\bfrom\s*["']([^"']+)["']/g,
  /\bexport\s+type\s+[^;]*?\bfrom\s*["']([^"']+)["']/g,
];

/**
 * src/shared/api 自身的越界导入。Node 模块一律不许；相对的值导入只能落在共享目录内；
 * 类型-only 导入例外，允许指向仓库 src/ 下的其它文件（对齐核心的类型定义）。
 */
function findSharedApiViolations(files: readonly SourceFile[]): string[] {
  const violations: string[] = [];
  for (const { file, source } of files) {
    const typeOnly = new Set<string>();
    for (const pattern of TYPE_ONLY_IMPORT_PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        if (match[1] !== undefined) typeOnly.add(match[1]);
      }
    }
    for (const pattern of IMPORT_PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        const specifier = match[1];
        if (specifier === undefined) continue;
        if (specifier.startsWith("node:")) {
          violations.push(`${relative(REPO_DIR, file)} -> ${specifier}`);
          continue;
        }
        if (!specifier.startsWith(".")) continue; // zod 之类的依赖包不受目录限制。
        const target = resolve(dirname(file), specifier);
        if (typeOnly.has(specifier)) {
          if (!isInside(resolve(REPO_DIR, "src"), target)) violations.push(`${relative(REPO_DIR, file)} -> ${specifier}`);
          continue;
        }
        if (!isInside(SHARED_API_DIR, target)) violations.push(`${relative(REPO_DIR, file)} -> ${specifier}`);
      }
    }
  }
  return violations;
}

const toSourceFiles = (files: readonly string[]): SourceFile[] =>
  files.map((file) => ({ file, source: readFileSync(file, "utf8") }));

const readSourceFiles = (): SourceFile[] => toSourceFiles(listSourceFiles(SOURCE_DIR));

/** 除 test/ 目录以外的源文件：应用代码本身不在 Node 里运行，不该碰 Node 侧的模块。 */
const TEST_DIR = resolve(SOURCE_DIR, "test");
const readAppSourceFiles = (): SourceFile[] =>
  toSourceFiles(listSourceFiles(SOURCE_DIR).filter((file) => !isInside(TEST_DIR, file)));

describe("依赖方向", () => {
  it("web/src 下所有 .ts 和 .tsx 的导入都不指向 src/shared/api 之外的核心代码", () => {
    expect(findForbiddenImports(readSourceFiles())).toEqual([]);
  });

  // 下面用模板拼出说明符，避免这个测试文件自己被扫描时把示例当成真的导入。
  // 示例里的 web/src/sample.ts 并不真实存在，只是用来演算相对路径的假想位置：从它出发 ../../ 正好到仓库根目录。
  const sample = resolve(SOURCE_DIR, "sample.ts");
  const outside = "../../src/tui/main";
  const contractOutsideApi = "../../src/shared/ids";
  const shared = "../../src/shared/api/protocol";
  const inside = "../constants";

  it("识别出指向 src/ 其它位置的导入", () => {
    const cases: Array<{ source: string; forbidden: boolean }> = [
      { source: `import x from "${outside}"`, forbidden: true },
      { source: `import type { X } from "${contractOutsideApi}"`, forbidden: true },
      { source: `export * from "${outside}"`, forbidden: true },
      { source: `import "${outside}"`, forbidden: true },
      { source: `const m = await import("${outside}")`, forbidden: true },
      { source: `const m = require("${outside}")`, forbidden: true },
      { source: `import x from "${shared}"`, forbidden: false },
      { source: `import x from "${inside}"`, forbidden: false },
      { source: `import { META_PATH } from "@shared/protocol"`, forbidden: false },
    ];
    for (const { source, forbidden } of cases) {
      expect(findForbiddenImports([{ file: sample, source }]).length > 0, source).toBe(forbidden);
    }
  });

  it("即使写法先进子目录再绕回来，只要落点在 src/ 下就识别", () => {
    // 先进 web/assets，再上两级到仓库根，最后进 src/tui。
    const sneaky = "../assets/../../src/tui/meiko-mascot.png";
    expect(findForbiddenImports([{ file: sample, source: `import img from "${sneaky}"` }])).toHaveLength(1);
  });
});

describe("src/shared/api 的依赖方向", () => {
  const sharedApiFiles = toSourceFiles(listSourceFiles(SHARED_API_DIR));

  it("共享接口契约不导入 Node 模块，相对的值导入只落在共享目录内", () => {
    expect(sharedApiFiles.length).toBeGreaterThan(0);
    expect(findSharedApiViolations(sharedApiFiles)).toEqual([]);
  });

  // 同样用模板拼出说明符，避免示例被当成真的导入。
  // 假想的 src/shared/api/sample.ts 并不真实存在，只是用来演算相对路径。
  const apiSample = resolve(SHARED_API_DIR, "sample.ts");
  const coreValueImport = "../../tui/main";
  const coreTypeImport = "../../reporting/report.js";

  it("类型-only 导入可以指向 src/ 下其它文件，值导入和 Node 模块不行", () => {
    expect(findSharedApiViolations([{ file: apiSample, source: `import x from "${coreValueImport}"` }])).toHaveLength(1);
    expect(
      findSharedApiViolations([{ file: apiSample, source: `import type { ModeReport } from "${coreTypeImport}"` }]),
    ).toEqual([]);
    expect(findSharedApiViolations([{ file: apiSample, source: `import { readFileSync } from "node:fs"` }])).toHaveLength(1);
    expect(findSharedApiViolations([{ file: apiSample, source: `import type { Stats } from "node:fs"` }])).toHaveLength(1);
    expect(findSharedApiViolations([{ file: apiSample, source: `import { z } from "zod"` }])).toEqual([]);
  });
});

describe("Node 模块", () => {
  // 同样用模板拼出说明符，避免示例被当成真的导入。
  const sample = resolve(SOURCE_DIR, "sample.ts");
  const nodeModule = "node:fs";
  const anotherNodeModule = "node:child_process";
  const plain = "../constants";

  it("除 test/ 目录外，web/src 下的 .ts 和 .tsx 不导入以 node: 开头的模块", () => {
    // tsconfig 把 node 加进了 types，是为了测试文件；应用代码不该因此用上 Node 侧的模块。
    const appFiles = readAppSourceFiles();
    const testFiles = readSourceFiles().filter(({ file }) => isInside(TEST_DIR, file));
    expect(appFiles.some(({ file }) => isInside(TEST_DIR, file))).toBe(false);
    expect(testFiles.length).toBeGreaterThan(0);
    expect(appFiles.length).toBeGreaterThan(0);
    expect(findNodeImports(appFiles)).toEqual([]);
  });

  it("识别出以 node: 开头的导入，其它说明符不管", () => {
    expect(findNodeImports([{ file: sample, source: `import { readFileSync } from "${nodeModule}"` }])).toEqual([
      `src${sep}sample.ts -> ${nodeModule}`,
    ]);
    expect(findNodeImports([{ file: sample, source: `import { spawn } from "${anotherNodeModule}"` }])).toHaveLength(1);
    expect(findNodeImports([{ file: sample, source: `import x from "${plain}"` }])).toEqual([]);
    expect(findNodeImports([{ file: sample, source: `import { META_PATH } from "@shared/protocol"` }])).toEqual([]);
  });
});

describe("静态资源", () => {
  const entries = readdirSync(ASSETS_DIR, { withFileTypes: true });

  it("web/src/assets 里只有一张图片", () => {
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry?.isFile()).toBe(true);
    expect(entry === undefined ? "" : extname(entry.name).toLowerCase()).toBe(".png");
  });

  it("图片体积不超过上限", () => {
    const [entry] = entries;
    if (entry === undefined) throw new Error("web/src/assets 是空的");
    expect(statSync(join(ASSETS_DIR, entry.name)).size).toBeLessThanOrEqual(MAX_ASSET_BYTES);
  });
});
