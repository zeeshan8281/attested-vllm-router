import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harborRunArgs, harborEnv, collectFiles, type LocalSpawnOpts } from "../src/local/spawn";

function opts(over: Partial<LocalSpawnOpts> = {}): LocalSpawnOpts {
  return {
    repoRoot: "/repo",
    trials: 1,
    outDir: "/out",
    model: "openrouter/m",
    benchmark: "tb",
    harness: "opencode",
    providerKey: "sk-secret",
    ...over,
  };
}

describe("harborRunArgs", () => {
  it("builds the base invocation with no tasks", () => {
    expect(harborRunArgs(opts(), "/out/trial-0-harbor")).toEqual([
      "run", "-d", "tb", "--agent", "opencode", "-m", "openrouter/m", "-o", "/out/trial-0-harbor",
    ]);
  });

  it("appends -t per task", () => {
    expect(harborRunArgs(opts({ tasks: ["a", "b"] }), "/out/trial-0-harbor")).toEqual([
      "run", "-d", "tb", "--agent", "opencode", "-m", "openrouter/m", "-o", "/out/trial-0-harbor",
      "-t", "a", "-t", "b",
    ]);
  });

  it("treats empty tasks like no tasks", () => {
    expect(harborRunArgs(opts({ tasks: [] }), "/out/t")).toEqual([
      "run", "-d", "tb", "--agent", "opencode", "-m", "openrouter/m", "-o", "/out/t",
    ]);
  });

  it("never places the provider key in argv", () => {
    const args = harborRunArgs(opts({ tasks: ["x"] }), "/out/t");
    expect(args).not.toContain("sk-secret");
  });
});

describe("harborEnv", () => {
  it("injects the provider key by name and points harbor at repoRoot", () => {
    const env = harborEnv({ PATH: "/usr/bin", HOME: "/h" }, opts());
    expect(env.OPENROUTER_API_KEY).toBe("sk-secret");
    expect(env.PI_SUBMISSION_DIR).toBe("/repo");
  });

  it("preserves the base env", () => {
    const env = harborEnv({ PATH: "/usr/bin" }, opts());
    expect(env.PATH).toBe("/usr/bin");
  });
});

describe("collectFiles", () => {
  it("returns all file paths recursively, sorted, excluding dirs", () => {
    const root = mkdtempSync(join(tmpdir(), "arena-collect-"));
    mkdirSync(join(root, "sub", "deep"), { recursive: true });
    writeFileSync(join(root, "b.json"), "{}");
    writeFileSync(join(root, "a.txt"), "x");
    writeFileSync(join(root, "sub", "c.log"), "l");
    writeFileSync(join(root, "sub", "deep", "d.jsonl"), "{}");
    const files = collectFiles(root);
    expect(files).toEqual([
      join(root, "a.txt"),
      join(root, "b.json"),
      join(root, "sub", "c.log"),
      join(root, "sub", "deep", "d.jsonl"),
    ]);
  });

  it("returns [] for a missing directory", () => {
    expect(collectFiles(join(tmpdir(), "arena-does-not-exist-xyz"))).toEqual([]);
  });
});
