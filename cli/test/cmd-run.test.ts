import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/commands/run";
import type { ArenaClient } from "../src/api/client";

function repo(): string {
  const r = mkdtempSync(join(tmpdir(), "arena-run-"));
  writeFileSync(join(r, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="text_only"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
  writeFileSync(join(r, "AGENTS.md"), "be cheap");
  return r;
}
const catalog = { benchmarks: ["tb"], variants: { tb: ["text_only", "full"] }, models: ["m"], harnesses: ["opencode"], latest_harness_version: { opencode: "0.80.9" } };

describe("run", () => {
  it("lightweight submits the manifest variant", async () => {
    let sent: any;
    const client = { catalog: async () => catalog, submit: async (r: any) => { sent = r; return { id: "run_1" }; } } as unknown as ArenaClient;
    const home = mkdtempSync(join(tmpdir(), "arena-home-"));
    const code = await run({ mode: "lightweight", repoRoot: repo(), client, home, env: {}, io: { log: () => {}, error: () => {} }, spawn: async () => ({ outDir: "", files: [] }) });
    expect(code).toBe(0);
    expect(sent.variant).toBe("text_only");
  });

  it("local invokes the spawn seam and uploads under consent", async () => {
    const d = mkdtempSync(join(tmpdir(), "arena-run-out-"));
    const f = join(d, "trace.json");
    writeFileSync(f, "{}");
    let uploaded = false;
    const client = {
      uploadTrace: async () => { uploaded = true; return { accepted: 1 }; },
    } as unknown as ArenaClient;
    // consent on
    const { saveConfig } = await import("../src/config");
    const home = mkdtempSync(join(tmpdir(), "arena-home-"));
    saveConfig(home, { apiBase: "x", consentShare: true });
    let spawned = false;
    const code = await run({
      mode: "local", repoRoot: repo(), client, home, env: { OPENROUTER_API_KEY: "k" },
      io: { log: () => {}, error: () => {} },
      spawn: async () => { spawned = true; return { outDir: d, files: [f] }; },
    });
    expect(code).toBe(0);
    expect(spawned).toBe(true);
    expect(uploaded).toBe(true);
  });

  it("local errors without a provider key and never spawns", async () => {
    const client = { catalog: async () => catalog } as unknown as ArenaClient;
    const home = mkdtempSync(join(tmpdir(), "arena-home-"));
    let spawned = false;
    const code = await run({ mode: "local", repoRoot: repo(), client, home, env: {}, io: { log: () => {}, error: () => {} }, spawn: async () => { spawned = true; return { outDir: "o", files: [] }; } });
    expect(code).not.toBe(0);
    expect(spawned).toBe(false);
  });
});
