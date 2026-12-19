/**
 * Project defaults, each defined exactly once: dataset/run/work roots, local
 * config paths, tools version and the Python interpreter path. The TUI, CLI,
 * batch runner and acceptance probe entries import from here instead of
 * repeating literals. Path parts are joined with forward slashes (never
 * path.join, which yields backslashes on Windows) so no value depends on the
 * host's path separator.
 */
import { EXAM_TOOLS_VERSION } from "../tools/index.js";

const VENV_DIR = "pyenv/.venv";
const VENV_PYTHON_WINDOWS = "Scripts/python.exe";
const VENV_PYTHON_POSIX = "bin/python";

/** Default Python interpreter path for a platform (defaults to the host platform). */
export function defaultPythonInterpreter(platform: NodeJS.Platform = process.platform): string {
  const interpreter = platform === "win32" ? VENV_PYTHON_WINDOWS : VENV_PYTHON_POSIX;
  return `${VENV_DIR}/${interpreter}`;
}

/** Frozen defaults passed by the entry points. */
export const PROJECT_DEFAULTS = Object.freeze({
  datasetsRoot: "datasets",
  modelsConfigPath: "configs/models.json",
  limitsPath: "configs/limits.json",
  runsRoot: "runs",
  workRoot: ".work",
  toolsVersion: EXAM_TOOLS_VERSION,
  pythonInterpreter: defaultPythonInterpreter(),
});
