import { describe, expect, it } from "bun:test";
import { list } from "../src/commands/list";
import { show } from "../src/commands/show";
import { status } from "../src/commands/status";
import type { ArenaClient } from "../src/api/client";

describe("browse", () => {
  it("list prints rows", async () => {
    const client = { list: async () => [{ submissionId: "s1", username: "me", model: "m", harness: "h", harnessVersion: "v", variant: "full", score: 30, durationMs: 1000, costUsd: 1.5 }] } as unknown as ArenaClient;
    const out: string[] = [];
    const code = await list({ client, query: {}, io: { log: (s) => out.push(s), error: () => {} } });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("s1");
    expect(out.join("\n")).toContain("h@v");
  });

  it("show prints detail", async () => {
    const client = { detail: async () => ({ id: "s1", state: "completed", tasksDone: 32, tasksTotal: 32, result: { score: 30, durationMs: 1000, costUsd: 1.5, error: null } }) } as unknown as ArenaClient;
    const out: string[] = [];
    await show({ client, id: "s1", io: { log: (s) => out.push(s), error: () => {} } });
    expect(out.join("\n")).toContain("completed");
    expect(out.join("\n")).toContain("score=30");
  });

  it("status prints progress", async () => {
    const client = { detail: async () => ({ id: "s1", state: "running", tasksDone: 5, tasksTotal: 32, result: null }) } as unknown as ArenaClient;
    const out: string[] = [];
    await status({ client, id: "s1", io: { log: (s) => out.push(s), error: () => {} } });
    expect(out.join("\n")).toContain("5/32");
  });
});
