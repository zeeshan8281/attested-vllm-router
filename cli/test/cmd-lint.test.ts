import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runLint } from "../src/commands/lint";
import type { ArenaClient } from "../src/api/client";

function repo(): string {
  const r = mkdtempSync(join(tmpdir(), "arena-lint-"));
  writeFileSync(join(r, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="full"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
  writeFileSync(join(r, "AGENTS.md"), "be cheap");
  return r;
}
const catalog = { benchmarks: ["tb"], variants: { tb: ["full"] }, models: ["m"], harnesses: ["opencode"], latest_harness_version: { opencode: "0.80.9" } };

describe("runLint", () => {
  it("passes a clean repo", async () => {
    const client = { catalog: async () => catalog } as unknown as ArenaClient;
    const { code } = await runLint({ repoRoot: repo(), client, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(0);
  });

  it("fails on catalog violation", async () => {
    const bad = { ...catalog, models: ["other"] };
    const client = { catalog: async () => bad } as unknown as ArenaClient;
    const { code } = await runLint({ repoRoot: repo(), client, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(1);
  });
});
