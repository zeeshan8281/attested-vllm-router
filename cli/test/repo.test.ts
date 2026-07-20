import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRepoRoot, RepoContextError } from "../src/repo";

describe("findRepoRoot", () => {
  it("walks up to the dir containing arena.toml", () => {
    const root = mkdtempSync(join(tmpdir(), "arena-repo-"));
    writeFileSync(join(root, "arena.toml"), "");
    const nested = join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
    expect(findRepoRoot(nested)).toBe(root);
  });

  it("throws when no arena.toml is found", () => {
    const root = mkdtempSync(join(tmpdir(), "arena-empty-"));
    expect(() => findRepoRoot(root)).toThrow(RepoContextError);
  });
});
