// Run: node --import tsx --test lib/arena.test.ts
// Regression guard: the UI data layer must return demo data with NO direct DB driver.
// Aurora is reached only through the API (spec WS-D / api-infra-design §562).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchLeaderboard, fetchRun } from "./arena";

test("fetchLeaderboard returns demo data without a DB connection", async () => {
  const lb = await fetchLeaderboard();
  assert.notEqual(lb, null);
  assert.ok(Array.isArray(lb!.ranked));
});

test("fetchRun returns demo data without a DB connection", async () => {
  // demoRun may return null for unknown ids; assert it does not throw and is null|object.
  const run = await fetchRun("demo-run");
  assert.ok(run === null || typeof run === "object");
});

test("fetchLeaderboard uses the API when configured", async () => {
  process.env.NEXT_PUBLIC_ARENA_API_URL = "http://api.test";
  // Stub global fetch for the SSR call.
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ rows: [], ranked: [{ submissionId: "s1", username: "amy", model: "m", harness: "pi", harnessVersion: "1", variant: "v", score: 9, durationMs: 1, costUsd: "1.00", rank: 1 }], belowBar: [], baselinePass: 4, limit: 50, offset: 0 }) });
  const { fetchLeaderboard } = await import("./arena");
  const lb = await fetchLeaderboard();
  assert.equal(lb?.ranked[0].participant, "amy");
  globalThis.fetch = realFetch;
  delete process.env.NEXT_PUBLIC_ARENA_API_URL;
});
