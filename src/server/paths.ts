/**
 * 项目目录和应用版本的推导。
 * 本文件要么在 <项目目录>/src/server/（用 tsx 运行），要么在 <项目目录>/dist/server/（构建后运行），
 * 往上两级都是项目目录。不用 `import pkg from "../../package.json"`：tsconfig 的 rootDir 是 src，那样会让构建报错。
 */
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MESSAGES } from "./constants.js";

/** 项目目录（仓库根）的真实路径。 */
export function projectRoot(): string {
  return realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
}

/** 读取 <项目目录>/package.json 里的 version。 */
export function readAppVersion(): string {
  const pkg = JSON.parse(readFileSync(join(projectRoot(), "package.json"), "utf8")) as { version?: unknown };
  if (typeof pkg.version !== "string" || pkg.version.length === 0) throw new Error(MESSAGES.invalidPackageVersion);
  return pkg.version;
}
