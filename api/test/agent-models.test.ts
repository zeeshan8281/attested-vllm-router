import { describe, expect, it } from "bun:test";
import { getAgentModelParser, parseOpencodeAgentModels } from "../src/harness/agentModels";

const reviewer = `---
description: reviews code
mode: subagent
model: anthropic/claude-haiku-4
---
You review code.`;

const noModel = `---
description: no model pinned
mode: subagent
---
body`;

describe("opencode agent-model parser", () => {
  it("extracts the model from each definition's frontmatter", () => {
    const refs = parseOpencodeAgentModels({ reviewer, planner: reviewer });
    expect(refs).toEqual([
      { agentName: "reviewer", model: "anthropic/claude-haiku-4" },
      { agentName: "planner", model: "anthropic/claude-haiku-4" },
    ]);
  });

  it("skips definitions without a model", () => {
    expect(parseOpencodeAgentModels({ x: noModel })).toEqual([]);
  });

  it("returns nothing for empty agents", () => {
    expect(parseOpencodeAgentModels({})).toEqual([]);
  });
});

describe("registry", () => {
  it("returns the opencode parser by name", () => {
    expect(getAgentModelParser("opencode")({ reviewer })).toEqual([
      { agentName: "reviewer", model: "anthropic/claude-haiku-4" },
    ]);
  });

  it("returns a no-op parser for unknown harnesses", () => {
    expect(getAgentModelParser("pi")({ reviewer })).toEqual([]);
  });
});
