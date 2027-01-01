import { describe, expect, it } from "vitest";
import { colorSchemeFor, parseThemeMode, resolveTheme } from "./model";

describe("resolveTheme", () => {
  it("跟随系统时采用系统偏好", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("手动选择时不看系统偏好", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("colorSchemeFor", () => {
  it("跟随系统时同时声明两种配色方案", () => {
    expect(colorSchemeFor("system")).toBe("light dark");
  });

  it("手动选择时只声明对应的那一种", () => {
    expect(colorSchemeFor("light")).toBe("light");
    expect(colorSchemeFor("dark")).toBe("dark");
  });
});

describe("parseThemeMode", () => {
  it("接受三种合法值", () => {
    expect(parseThemeMode("system")).toBe("system");
    expect(parseThemeMode("light")).toBe("light");
    expect(parseThemeMode("dark")).toBe("dark");
  });

  it("缺失或不合法时回退到默认值", () => {
    expect(parseThemeMode(null)).toBe("system");
    expect(parseThemeMode("")).toBe("system");
    expect(parseThemeMode("blue")).toBe("system");
  });
});
