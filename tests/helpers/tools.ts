/**
 * Shared tool-result helpers. `textOf` flattens a tool result's text content
 * into one string and `buildToolsByName` indexes `buildExamTools`' result by
 * tool name (tools are looked up by name, never by position). Defined once
 * here instead of being copied into each test file.
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { buildExamTools, makeToolContext } from "../../src/tools/index.js";

export function textOf(res: { content: Array<{ type: string; text?: string }> }): string {
  return res.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
}

export function buildToolsByName(ctx: ReturnType<typeof makeToolContext>): Record<string, AgentTool> {
  return Object.fromEntries(buildExamTools(ctx).map((t): [string, AgentTool] => [t.name, t]));
}
