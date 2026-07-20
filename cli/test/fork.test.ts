import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fork } from "../src/commands/fork";
import { assemble } from "../src/assemble";
import { contentHash } from "@harness-arena/shared";
import type { ArenaClient } from "../src/api/client";

describe("fork", () => {
  it("hydrates the repo and round-trips the content_hash", async () => {
    const repo = mkdtempSync(join(tmpdir(), "arena-fork-"));
    writeFileSync(join(repo, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="full"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
    const fetched = { instruction: "be cheap", skills: { planner: "plan" }, agents: { reviewer: "review" }, harness_version: "0.80.9" };
    const client = { fetchConfig: async () => fetched } as unknown as ArenaClient;

    const code = await fork({ client, id: "sub_1", repoRoot: repo, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(0);
    expect(readFileSync(join(repo, "AGENTS.md"), "utf8")).toBe("be cheap");
    expect(readFileSync(join(repo, "skills", "planner", "SKILL.md"), "utf8")).toBe("plan");
    expect(readFileSync(join(repo, "agents", "reviewer.md"), "utf8")).toBe("review");
    expect(readFileSync(join(repo, "arena.toml"), "utf8")).toContain('harness_version = "0.80.9"');

    const reassembled = assemble(repo);
    expect(reassembled.content_hash).toBe(contentHash(fetched.instruction, fetched.skills, fetched.agents));
  });
});
