import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postInstall } from "../src/commands/postInstall";

describe("postInstall", () => {
  it("installs the skill into detected agents and reports the summary", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-postinstall-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    const out: string[] = [];
    postInstall({ home, io: { log: (s) => out.push(s), error: () => {} }, interactive: false });
    expect(existsSync(join(home, ".claude", "skills", "arena", "SKILL.md"))).toBe(true);
    const body = readFileSync(join(home, ".claude", "skills", "arena", "SKILL.md"), "utf8");
    expect(body).toContain("Harness Arena");
    expect(out.join("\n")).toContain("claude");
  });
});
