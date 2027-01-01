import { describe, expect, it } from "vitest";
import { readStartupToken } from "./token";

describe("readStartupToken", () => {
  it("从地址片段里读出令牌", () => {
    expect(readStartupToken("#token=abc123")).toBe("abc123");
  });

  it("解码经过编码的值", () => {
    expect(readStartupToken("#token=a%2Fb%3D")).toBe("a/b=");
  });

  it("多个参数里也能找到令牌", () => {
    expect(readStartupToken("#a=1&token=xyz&b=2")).toBe("xyz");
  });

  it("片段为空、没有该参数或值为空时返回 null", () => {
    expect(readStartupToken("")).toBeNull();
    expect(readStartupToken("#")).toBeNull();
    expect(readStartupToken("#other=1")).toBeNull();
    expect(readStartupToken("#token=")).toBeNull();
  });

  it("编码损坏时不抛错", () => {
    expect(readStartupToken("#token=%E0%A4%A")).toBeNull();
  });
});
