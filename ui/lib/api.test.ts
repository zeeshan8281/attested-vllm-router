import { test } from "node:test";
import assert from "node:assert/strict";
import { apiBase, apiConfigured, getLeaderboard } from "./api";

test("apiBase reflects NEXT_PUBLIC_ARENA_API_URL", () => {
  const prev = process.env.NEXT_PUBLIC_ARENA_API_URL;
  process.env.NEXT_PUBLIC_ARENA_API_URL = "http://api.test";
  assert.equal(apiBase(), "http://api.test");
  assert.equal(apiConfigured(), true);
  delete process.env.NEXT_PUBLIC_ARENA_API_URL;
  assert.equal(apiBase(), null);
  assert.equal(apiConfigured(), false);
  if (prev !== undefined) process.env.NEXT_PUBLIC_ARENA_API_URL = prev;
});

test("getLeaderboard fetches the /benchmark envelope", async () => {
  process.env.NEXT_PUBLIC_ARENA_API_URL = "http://api.test";
  const fake = async (url: string) => {
    assert.ok(url.startsWith("http://api.test/benchmark"));
    return { ok: true, json: async () => ({ rows: [], ranked: [], belowBar: [], baselinePass: 4, limit: 50, offset: 0 }) } as any;
  };
  const lb = await getLeaderboard({}, fake as any);
  assert.equal(lb.baselinePass, 4);
  delete process.env.NEXT_PUBLIC_ARENA_API_URL;
});
