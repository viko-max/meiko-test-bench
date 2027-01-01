import { describe, it, expect } from "vitest";
import { listProviderGroups, createMergedRegistry, synthesizeBuiltinProfile } from "../src/providers/pi-catalog.js";
import { resolveModel } from "../src/providers/pi-adapter.js";
import { ModelProfileSchema, ModelsConfigSchema, type ModelsConfig } from "../src/shared/api/contracts.js";

const custom = ModelProfileSchema.parse({ id: "my-compat", displayName: "Custom", provider: "my-compat", api: "openai-completions",
  baseUrl: "https://example.invalid/v1", auth: { envVars: ["OFFLINE_ALLOWLIST_KEY"] }, models: [{ id: "my-model", name: "My", input: ["text"], contextWindow: 32768, maxTokens: 4096 }] });
const withList = (builtinAllowlist?: string[]): ModelsConfig => ModelsConfigSchema.parse({ version: "1", profiles: [custom], ...(builtinAllowlist ? { builtinAllowlist } : {}) });

describe("builtinAllowlist: 目录显示", () => {
  it("缺省白名单维持现状：内置全显示", () => {
    const ids = listProviderGroups(withList()).map((g) => g.providerId);
    expect(ids).toContain("openai");
    expect(ids).toContain("anthropic");
    expect(ids).toContain("my-compat");
  });

  it("白名单只保留列出的内置，自定义档案不受影响", () => {
    const groups = listProviderGroups(withList(["deepseek", "openrouter"]));
    const builtinIds = groups.filter((g) => g.source === "builtin").map((g) => g.providerId);
    expect(builtinIds.sort()).toEqual(["deepseek", "openrouter"]);
    expect(groups.some((g) => g.providerId === "my-compat")).toBe(true);
  });

  it("空白名单屏蔽全部内置，自定义仍在", () => {
    const groups = listProviderGroups(withList([]));
    expect(groups.every((g) => g.source === "custom")).toBe(true);
    expect(groups.map((g) => g.providerId)).toEqual(["my-compat"]);
  });
});

describe("builtinAllowlist: 运行注册表", () => {
  it("白名单外的内置模型解析不到，白名单内的可以", () => {
    const reg = createMergedRegistry(withList(["deepseek"]));
    expect(reg.models.getModel("openai", "gpt-4")).toBeUndefined();
    expect(reg.models.getModel("deepseek", "deepseek-flash")?.id).toBe("deepseek-flash");
  });

  it("自定义档案不在白名单内仍可解析", () => {
    const reg = createMergedRegistry(withList(["deepseek"]));
    expect(resolveModel(reg, "my-compat", "my-model")?.id).toBe("my-model");
  });

  it("自定义端点覆盖被屏蔽的内置 provider id 时重新放行", () => {
    const override = ModelProfileSchema.parse({ id: "openai-endpoint", displayName: "My OpenAI endpoint", provider: "openai", api: "openai-completions",
      baseUrl: "https://example.invalid/v1", auth: { envVars: ["OFFLINE_ALLOWLIST_KEY"] }, models: [{ id: "endpoint-only", name: "Only", input: ["text"], contextWindow: 32768, maxTokens: 4096 }] });
    const config = ModelsConfigSchema.parse({ version: "1", profiles: [override], builtinAllowlist: [] });
    const groups = listProviderGroups(config);
    expect(groups.map((g) => g.providerId)).toEqual(["openai"]);
    expect(groups[0]!.source).toBe("custom");
    expect(resolveModel(createMergedRegistry(config), "openai-endpoint", "endpoint-only")?.id).toBe("endpoint-only");
  });

  it("缺省白名单注册表保留内置解析能力", () => {
    const reg = createMergedRegistry(withList());
    const synth = synthesizeBuiltinProfile("openai", "gpt-4")!;
    reg.profilesById.set(synth.id, synth);
    expect(resolveModel(reg, "openai", "gpt-4")?.id).toBe("gpt-4");
  });
});