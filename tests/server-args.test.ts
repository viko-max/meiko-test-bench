import { describe, expect, it } from "vitest";
import { parseServerArgs } from "../src/server/args.js";

describe("parseServerArgs", () => {
  it("没有参数时返回空对象", () => {
    expect(parseServerArgs([])).toEqual({});
  });

  it("--data-dir 带一个路径", () => {
    expect(parseServerArgs(["--data-dir", "D:/meiko-data"])).toEqual({ dataDir: "D:/meiko-data" });
  });

  it("--port 带一个整数，0 表示由系统随机分配", () => {
    expect(parseServerArgs(["--port", "8080"])).toEqual({ port: 8080 });
    expect(parseServerArgs(["--port", "0"])).toEqual({ port: 0 });
    expect(parseServerArgs(["--port", "65535"])).toEqual({ port: 65535 });
  });

  it("两个参数可以一起用，顺序任意", () => {
    expect(parseServerArgs(["--data-dir", "D:/x", "--port", "1234"])).toEqual({ dataDir: "D:/x", port: 1234 });
    expect(parseServerArgs(["--port", "1234", "--data-dir", "D:/x"])).toEqual({ dataDir: "D:/x", port: 1234 });
  });

  it("后面的同名参数覆盖前面的", () => {
    expect(parseServerArgs(["--port", "1", "--port", "2"])).toEqual({ port: 2 });
  });

  it("不认识的参数抛出带中文说明的 Error", () => {
    expect(() => parseServerArgs(["--bogus"])).toThrowError(Error);
    expect(() => parseServerArgs(["--bogus"])).toThrowError(/无法识别/);
    expect(() => parseServerArgs(["extra"])).toThrowError(/无法识别/);
  });

  it.each([
    { argv: ["--port", "abc"], why: "端口不是数字" },
    { argv: ["--port", "1.5"], why: "端口是小数" },
    { argv: ["--port", "-1"], why: "端口是负数" },
    { argv: ["--port", "65536"], why: "端口超出上限" },
    { argv: ["--port", "999999999999"], why: "端口远超上限" },
    { argv: ["--port", ""], why: "端口是空字符串" },
    { argv: ["--port"], why: "端口缺少值" },
    { argv: ["--port", "8080.0"], why: "端口带小数点" },
    { argv: ["--port=8080"], why: "等号写法不支持" },
    { argv: ["--data-dir"], why: "数据目录缺少值" },
    { argv: ["--data-dir", ""], why: "数据目录是空字符串" },
  ])("非法输入 $argv（$why）抛出带中文说明的 Error", ({ argv }) => {
    expect(() => parseServerArgs(argv)).toThrowError(Error);
    expect(() => parseServerArgs(argv)).toThrowError(/启动参数/);
  });

  it("不修改传入的数组", () => {
    const argv = ["--port", "80"];
    parseServerArgs(argv);
    expect(argv).toEqual(["--port", "80"]);
  });
});
