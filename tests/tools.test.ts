import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { ProtectionLimitsSchema } from "../src/shared/contracts.js";
import { makeToolContext, buildExamTools } from "../src/tools/index.js";
import type { AgentTool } from "@earendil-works/pi-agent-core";

let root: string;
let workDir: string;
let publicDir: string;
let tools: Record<string, AgentTool>;

const PYTHON_ENV_VAR = "PI_EXAM_TEST_PYTHON";
const DEFAULT_PYTHON = "python";
const PY = process.env[PYTHON_ENV_VAR] ?? DEFAULT_PYTHON;

// C5: probe the interpreter exactly once per test file, with a bounded wait so
// a hanging interpreter cannot stall the whole suite.
const PYTHON_PROBE_SNIPPET = "import numpy, sympy";
const PYTHON_PROBE_TIMEOUT_MS = 10_000;

// C11: importing numpy and sympy takes 1-2.2 s locally and longer under load;
// this generous limit only bounds failure detection. Tests that verify timeout
// behaviour keep the shared 1.5 s limit built in beforeAll below.
const NUMPY_SYMPY_TOOL_TIMEOUT_MS = 20_000;
// Same class of problem: a cold tsc start measured ~1.9-2 s on this machine,
// over the shared 1.5 s limit. This test verifies compile+run, not timeouts.
const TS_COMPILE_TOOL_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 65536;

// Tools are looked up from buildExamTools' result by name, never by position.
const PYTHON_TOOL_NAME = "execute_python";
const TS_TOOL_NAME = "execute_typescript";

function probeNumpySympy(interpreter: string): string | null {
  const r = spawnSync(interpreter, ["-c", PYTHON_PROBE_SNIPPET], { timeout: PYTHON_PROBE_TIMEOUT_MS, encoding: "utf8" });
  if (!r.error && r.status === 0) return null;
  if (r.error) return r.error.message;
  const lastStderrLine = r.stderr.split(/\r?\n/).filter((line) => line.trim() !== "").pop();
  return lastStderrLine?.trim() ?? `exited with code ${r.status}`;
}

const pythonLibsFailure = probeNumpySympy(PY);
if (pythonLibsFailure !== null) {
  console.warn(
    `[tools.test.ts] Skipping execute_python tests: interpreter "${PY}" could not import numpy and sympy within ${PYTHON_PROBE_TIMEOUT_MS} ms (${pythonLibsFailure})`,
  );
}

function textOf(res: { content: Array<{ type: string; text?: string }> }): string {
  return res.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
}

function buildToolsByName(ctx: ReturnType<typeof makeToolContext>): Record<string, AgentTool> {
  return Object.fromEntries(buildExamTools(ctx).map((t): [string, AgentTool] => [t.name, t]));
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "pi-tools-"));
  workDir = join(root, "work");
  publicDir = join(root, "public");
  mkdirSync(workDir, { recursive: true });
  mkdirSync(publicDir, { recursive: true });

  writeFileSync(join(publicDir, "data.txt"), "col\n1\n2\n3\n");
  writeFileSync(join(publicDir, "fig.png"), await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer());
  writeFileSync(join(publicDir, "other_question_secret.txt"), "OTHER QUESTIONS DATA"); // must NOT be readable (P2-7)
  writeFileSync(join(publicDir, "other.png"), await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 1, g: 1, b: 1 } } }).png().toBuffer());

  const ctx = makeToolContext({
    workDir,
    publicDir,
    questionFiles: [join(publicDir, "data.txt"), join(publicDir, "fig.png")],
    pythonInterpreter: PY,
    limits: ProtectionLimitsSchema.parse({ perToolTimeoutMs: 1500, maxOutputBytes: MAX_OUTPUT_BYTES }),
  });
  tools = buildToolsByName(ctx);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("local tools: real execution", () => {
  it("execute_typescript compiles with project tsc and runs in node", async () => {
    const ctx = makeToolContext({
      workDir,
      publicDir,
      questionFiles: [],
      pythonInterpreter: PY,
      limits: ProtectionLimitsSchema.parse({ perToolTimeoutMs: TS_COMPILE_TOOL_TIMEOUT_MS, maxOutputBytes: MAX_OUTPUT_BYTES }),
    });
    const tsTool = buildToolsByName(ctx)[TS_TOOL_NAME]!;
    const res = await tsTool.execute("c3", { code: "const x: number = 21 * 2;\nconsole.log('ts', x);" });
    expect(textOf(res)).toContain("ts 42");
    expect(textOf(res)).toContain("exit=0");
  });

  it("execute_typescript reports compile diagnostics", async () => {
    const res = await tools[TS_TOOL_NAME]!.execute("c4", { code: "const x: number = 'nope';" });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain("compile FAILED");
  });

  it("P2-8: execute_typescript runs import/export code inside the project .work (ESM)", async () => {
    const rel = ".work/_tsesm";
    mkdirSync(rel, { recursive: true });
    try {
      const ctx = makeToolContext({ workDir: rel, publicDir, questionFiles: [], pythonInterpreter: PY, limits: ProtectionLimitsSchema.parse({ perToolTimeoutMs: 120000 }) });
      const tsTool = buildToolsByName(ctx)[TS_TOOL_NAME]!;
      const res = await tsTool.execute("esm", { code: "export const mod = (n: number): number => n + 1;\nconsole.log('esm-ok', mod(41));" });
      expect(res.isError).toBeFalsy();
      expect(textOf(res)).toContain("esm-ok 42");
    } finally {
      rmSync(rel, { recursive: true, force: true });
    }
  }, 30000);

  it("read_file reads an allowed current-question attachment", async () => {
    const ok = await tools["read_file"]!.execute("c5", { path: "data.txt" });
    expect(textOf(ok)).toContain("col");
    expect(ok.isError).toBeUndefined();
  });

  it("P2-7: read_file rejects ANOTHER question's file and path escapes", async () => {
    const other = await tools["read_file"]!.execute("c6", { path: "other_question_secret.txt" });
    expect(other.isError).toBe(true);
    const esc = await tools["read_file"]!.execute("c6b", { path: "../secret.txt" });
    expect(esc.isError).toBe(true);
  });

  it("view_image returns a native image + dimensions", async () => {
    const res = await tools["view_image"]!.execute("c7", { path: "fig.png" });
    const img = res.content.find((c) => c.type === "image") as { type: "image"; data: string; mimeType: string } | undefined;
    expect(img).toBeTruthy();
    expect(img!.mimeType).toBe("image/png");
    expect(textOf(res)).toContain("8x8");
  });

  it("view_image rejects another question's image", async () => {
    const res = await tools["view_image"]!.execute("c7b", { path: "other.png" });
    expect(res.isError).toBe(true);
  });

  it("process_image scales and preserves the original", async () => {
    const before = statSync(join(publicDir, "fig.png")).size;
    const res = await tools["process_image"]!.execute("c8", { path: "fig.png", scale: 0.5 });
    const img = res.content.find((c) => c.type === "image");
    expect(img).toBeTruthy();
    expect(textOf(res)).toContain("4x4");
    expect(statSync(join(publicDir, "fig.png")).size).toBe(before);
  });
});

describe.skipIf(pythonLibsFailure !== null)("local tools: execute_python (real interpreter, numpy/sympy)", () => {
  it("execute_python really runs and returns stdout + exit 0", async () => {
    const res = await tools[PYTHON_TOOL_NAME]!.execute("c1", { code: "print('py', 2+3)" });
    expect(textOf(res)).toContain("py 5");
    expect(textOf(res)).toContain("exit=0");
    expect(res.isError).toBeUndefined();
  });

  it("execute_python can import the project compute libs (numpy/sympy)", async () => {
    const ctx = makeToolContext({
      workDir,
      publicDir,
      questionFiles: [],
      pythonInterpreter: PY,
      limits: ProtectionLimitsSchema.parse({ perToolTimeoutMs: NUMPY_SYMPY_TOOL_TIMEOUT_MS, maxOutputBytes: MAX_OUTPUT_BYTES }),
    });
    const py = buildToolsByName(ctx)[PYTHON_TOOL_NAME]!;
    const res = await py.execute("c1b", {
      code: "import numpy, sympy\nx=sympy.symbols('x')\nprint('roots', sympy.solve(sympy.Eq(x**2-4,0), x))\nprint('numpy', numpy.__version__)",
    });
    expect(textOf(res)).toContain("roots");
    expect(textOf(res)).toContain("numpy");
    expect(res.isError).toBeUndefined();
  });

  it("strips harness API-key env vars from the subprocess", async () => {
    process.env.PI_EXAM_FAKE_API_KEY = "secret123";
    try {
      const res = await tools[PYTHON_TOOL_NAME]!.execute("c9", {
        code: "import os; print('KEY=' + str(os.environ.get('PI_EXAM_FAKE_API_KEY')))",
      });
      expect(textOf(res)).toContain("KEY=None");
    } finally {
      delete process.env.PI_EXAM_FAKE_API_KEY;
    }
  });

  it("times out and kills the whole process tree (Windows taskkill /T /F)", async () => {
    const hb = join(workDir, "hb.txt");
    const code =
      "import subprocess, sys, time, os\n" +
      `hb = ${JSON.stringify(hb)}\n` +
      "child = subprocess.Popen([sys.executable, '-c', \"import time\\nwhile True:\\n    open(hb,'a').write('x')\\n    time.sleep(0.03)\"])\n" +
      "time.sleep(30)\n";
    const res = await tools[PYTHON_TOOL_NAME]!.execute("c10", { code });
    expect(textOf(res)).toContain("timedOut=true");
    const size1 = existsSync(hb) ? statSync(hb).size : 0;
    await new Promise((r) => setTimeout(r, 500));
    const size2 = existsSync(hb) ? statSync(hb).size : 0;
    expect(size2).toBe(size1);
  }, 15000);

  it("regression: execute_python works with a RELATIVE workDir (batch uses workRoot='.work')", async () => {
    const rel = "tests/.tmp-relwork";
    mkdirSync(rel, { recursive: true });
    try {
      const ctx = makeToolContext({ workDir: rel, publicDir, questionFiles: [], pythonInterpreter: PY, limits: ProtectionLimitsSchema.parse({ perToolTimeoutMs: 60000 }) });
      const py = buildToolsByName(ctx)[PYTHON_TOOL_NAME]!;
      const res = await py.execute("crel", { code: "print('relok', 6*7)" });
      expect(res.isError).toBeFalsy();
      expect(textOf(res)).toContain("exit=0");
      expect(textOf(res)).toContain("relok 42");
    } finally {
      rmSync(rel, { recursive: true, force: true });
    }
  }, 20000);
});
