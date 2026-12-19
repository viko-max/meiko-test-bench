import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EXAM_TOOLS_VERSION } from "../src/tools/index.js";
import { PROJECT_DEFAULTS, defaultPythonInterpreter } from "../src/config/defaults.js";

// 入口文件里不得再出现的默认值字面量；按源码文本匹配，保留两侧引号，
// 避免误伤 PROJECT_DEFAULTS.datasetsRoot 这类对模块的引用。
const FORBIDDEN_LITERALS = [
  '"pyenv/.venv"',
  '"pyenv/.venv/Scripts/python.exe"',
  '"configs/limits.json"',
  '"configs/models.json"',
  '"datasets"',
  '"runs"',
  '".work"',
  '"v1"',
] as const;
const ENTRY_FILES = ["../src/tui/main.ts", "../src/tui/cli.ts", "../scripts/run-batch.ts", "../src/accept.ts"] as const;

function entrySource(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
}

describe("项目默认值", () => {
  it("Windows 解释器路径为 pyenv/.venv/Scripts/python.exe，其他平台为 pyenv/.venv/bin/python", () => {
    expect(defaultPythonInterpreter("win32")).toBe("pyenv/.venv/Scripts/python.exe");
    expect(defaultPythonInterpreter("linux")).toBe("pyenv/.venv/bin/python");
    expect(defaultPythonInterpreter("darwin")).toBe("pyenv/.venv/bin/python");
  });
  it("缺省平台参数取当前平台，与显式传参一致", () => {
    expect(defaultPythonInterpreter()).toBe(defaultPythonInterpreter(process.platform));
  });
  it("路径与版本默认值各等于独立写出的字面量，工具版本复用 EXAM_TOOLS_VERSION", () => {
    expect(PROJECT_DEFAULTS.datasetsRoot).toBe("datasets");
    expect(PROJECT_DEFAULTS.modelsConfigPath).toBe("configs/models.json");
    expect(PROJECT_DEFAULTS.limitsPath).toBe("configs/limits.json");
    expect(PROJECT_DEFAULTS.runsRoot).toBe("runs");
    expect(PROJECT_DEFAULTS.workRoot).toBe(".work");
    expect(PROJECT_DEFAULTS.pythonInterpreter).toBe(defaultPythonInterpreter());
    expect(PROJECT_DEFAULTS.toolsVersion).toBe("v1");
    expect(PROJECT_DEFAULTS.toolsVersion).toBe(EXAM_TOOLS_VERSION);
  });
  it("默认值对象已冻结", () => {
    expect(Object.isFrozen(PROJECT_DEFAULTS)).toBe(true);
  });
  // 本条是对“可变的值只定义一次”这一规则的刻意约束检查而非行为测试，是“只通过公共接口测试”原则的一个已被接受的例外。
  it("各入口文件不再出现这些默认值的字面量", () => {
    for (const file of ENTRY_FILES) {
      const source = entrySource(file);
      for (const literal of FORBIDDEN_LITERALS) {
        expect(source, `${file} 仍包含 ${literal}`).not.toContain(literal);
      }
    }
  });
});
