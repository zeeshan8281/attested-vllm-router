import { afterAll, beforeEach, describe, expect, it, test } from "bun:test";
import {
  closeLeaderboardApp,
  getLeaderboard,
  leaderboardApp,
  seedBaseline,
  seedLeaderboardScenario,
  seedScoredSubmission,
} from "./helpers/benchmark";
import { seedCatalog } from "./helpers/seed";

afterAll(async () => { await closeLeaderboardApp(); });

// --- Baseline qualification gate (WS-B Task 4) ---

test("GET /benchmark ranks only submissions meeting the frozen baseline", async () => {
  // baseline_pass = 4; s1 pass=5 cost=2, s2 pass=5 cost=1, s3 pass=2 cost=0.1
  await seedLeaderboardScenario({ baselinePass: 4, submissions: [
    { key: "s1", pass: 5, cost: "2.00" },
    { key: "s2", pass: 5, cost: "1.00" },
    { key: "s3", pass: 2, cost: "0.10" },
  ]});
  const lb = await getLeaderboard();
  expect(lb.baselinePass).toBe(4);
  expect(lb.ranked.map((r: any) => Number(r.score) >= 4).every(Boolean)).toBe(true);
  expect(lb.ranked.length).toBe(2);
  expect(Number(lb.ranked[0].costUsd)).toBe(1.0); // cheapest qualified first
  expect(lb.belowBar.length).toBe(1);        // s3 below baseline
  expect(lb.rows.length).toBe(2);            // rows == ranked (backward compat)
  expect(Number(lb.rows[0].costUsd)).toBe(1.0);
});

test("GET /benchmark ranks nobody when the baseline is unfrozen (-1)", async () => {
  await seedLeaderboardScenario({ baselinePass: -1, submissions: [{ key: "s1", pass: 9, cost: "1.00" }] });
  const lb = await getLeaderboard();
  expect(lb.baselinePass).toBe(-1);
  expect(lb.ranked.length).toBe(0);
  expect(lb.rows.length).toBe(0);
  expect(lb.belowBar.length).toBe(1);
});

// --- Ordering / filtering, now behind a permissive frozen baseline (pass>=0) ---

describe("GET /benchmark filtering", () => {
  beforeEach(async () => { const t = await leaderboardApp(); await t.reset(); });

  it("orders qualified rows cheapest-first", async () => {
    const t = await leaderboardApp();
    const seeded = await seedCatalog(t.deps.db);
    await seedBaseline(t.deps.db, seeded, 0);
    await seedScoredSubmission(t.deps.db, seeded, { key: "a", score: "5", costUsd: "2.0" });
    await seedScoredSubmission(t.deps.db, seeded, { key: "b", score: "9", costUsd: "1.0" });
    const lb = await getLeaderboard();
    expect(lb.rows.length).toBe(2);
    expect(Number(lb.rows[0].costUsd)).toBe(1.0);
  });

  it("filters by username", async () => {
    const t = await leaderboardApp();
    const seeded = await seedCatalog(t.deps.db);
    await seedBaseline(t.deps.db, seeded, 0);
    await seedScoredSubmission(t.deps.db, seeded, { key: "a", score: "5", costUsd: "1.0" });
    expect((await getLeaderboard("?username=ada")).rows.length).toBe(1);
    expect((await getLeaderboard("?username=nobody")).rows.length).toBe(0);
  });

  it("model filters by primary; uses_model matches any role", async () => {
    const t = await leaderboardApp();
    const seeded = await seedCatalog(t.deps.db);
    await seedBaseline(t.deps.db, seeded, 0);
    await seedScoredSubmission(t.deps.db, seeded, { key: "a", score: "5", costUsd: "1.0" });
    expect((await getLeaderboard("?model=claude-sonnet")).rows.length).toBe(1);
    expect((await getLeaderboard("?model=anthropic/claude-haiku-4")).rows.length).toBe(0); // haiku is not the primary
    expect((await getLeaderboard("?uses_model=anthropic/claude-haiku-4")).rows.length).toBe(1); // used in the reviewer role
  });
});
