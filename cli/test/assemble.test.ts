import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { assemble, AssembleError } from "../src/assemble";
import { contentHash } from "@harness-arena/shared";

const OK = join(import.meta.dir, "fixtures", "repo-ok");

describe("assemble", () => {
  it("maps files to the HarnessConfig shape", () => {
    const cfg = assemble(OK);
    expect(cfg.instruction.trim()).toBe("Be cheap. Prefer caching.");
    expect(cfg.skills.planner.trim()).toBe("plan first");
    expect(cfg.agents.reviewer).toContain("review diffs");
  });

  it("computes the shared content_hash", () => {
    const cfg = assemble(OK);
    expect(cfg.content_hash).toBe(contentHash(cfg.instruction, cfg.skills, cfg.agents));
  });

  it("throws when AGENTS.md is missing", () => {
    expect(() => assemble(join(import.meta.dir, "fixtures", "does-not-exist"))).toThrow(AssembleError);
  });
});
