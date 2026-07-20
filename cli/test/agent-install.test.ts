import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSkill } from "../src/agents/install";
import type { AgentTarget } from "../src/agents/registry";

const targets: AgentTarget[] = [
  { id: "claude", detect: (h) => existsSync(join(h, ".claude")), skillDir: (h) => join(h, ".claude", "skills", "arena") },
  { id: "opencode", detect: (h) => existsSync(join(h, ".config", "opencode")), skillDir: (h) => join(h, ".config", "opencode", "skills", "arena") },
];

describe("installSkill", () => {
  it("installs into present agents and skips absent ones", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-agents-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    const res = installSkill({ home, skillBody: "SKILL BODY", targets });
    expect(res.installed).toContain("claude");
    expect(res.skipped).toContain("opencode");
    expect(readFileSync(join(home, ".claude", "skills", "arena", "SKILL.md"), "utf8")).toBe("SKILL BODY");
  });

  it("is idempotent", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-agents-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    installSkill({ home, skillBody: "v1", targets });
    const res = installSkill({ home, skillBody: "v2", targets });
    expect(res.installed).toContain("claude");
    expect(readFileSync(join(home, ".claude", "skills", "arena", "SKILL.md"), "utf8")).toBe("v2");
  });
});
