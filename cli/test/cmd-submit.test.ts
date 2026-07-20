import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { submit } from "../src/commands/submit";
import type { ArenaClient } from "../src/api/client";

function repo(): string {
  const r = mkdtempSync(join(tmpdir(), "arena-submit-"));
  writeFileSync(join(r, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="full"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
  writeFileSync(join(r, "AGENTS.md"), "be cheap");
  return r;
}
const catalog = { benchmarks: ["tb"], variants: { tb: ["full"] }, models: ["m"], harnesses: ["opencode"], latest_harness_version: { opencode: "0.80.9" } };

describe("submit", () => {
  it("submits after a clean lint and prints the id", async () => {
    let sent: any;
    const client = { catalog: async () => catalog, submit: async (r: any) => { sent = r; return { id: "sub_9" }; } } as unknown as ArenaClient;
    const out: string[] = [];
    const code = await submit({ repoRoot: repo(), client, io: { log: (s) => out.push(s), error: () => {} } });
    expect(code).toBe(0);
    expect(sent.variant).toBe("full");
    expect(sent.harness_version).toBe("latest");
    expect(sent.agents).toBeUndefined();
    expect(out.join("\n")).toContain("sub_9");
  });

  it("refuses to submit when lint fails", async () => {
    const bad = { ...catalog, models: ["other"] };
    let called = false;
    const client = { catalog: async () => bad, submit: async () => { called = true; return { id: "x" }; } } as unknown as ArenaClient;
    const code = await submit({ repoRoot: repo(), client, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(1);
    expect(called).toBe(false);
  });
});
