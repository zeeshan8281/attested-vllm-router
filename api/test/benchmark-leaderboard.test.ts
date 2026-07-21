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

import { eq } from "drizzle-orm";
import * as s from "../src/db";
import { reviseRankedVariant } from "../src/lib/reviseRankedVariant";

// --- Variant-swap revisions + benchmark scoping (minimal ranked protocol spec) ---

test("submissions on an archived variant drop off the ranked leaderboard", async () => {
  const app = await leaderboardApp();
  await app.reset();
  const seeded = await seedCatalog(app.deps.db);
  await seedBaseline(app.deps.db, seeded, 0);
  await seedScoredSubmission(app.deps.db, seeded, { key: "old", score: "9", costUsd: "0.10" });

  const rev = await reviseRankedVariant(app.deps.db, { benchmark: "terminal_bench", tasks: ["task-1"] });
  if (!rev.changed) throw new Error("expected a revision");
  await seedScoredSubmission(app.deps.db, seeded, { key: "new", score: "1", costUsd: "5.00", variantId: rev.variantId });
  // Freeze the NEW variant's baseline (revision resets it to -1).
  await app.deps.db.update(s.benchmarkBaselines)
    .set({ baselinePass: "0" })
    .where(eq(s.benchmarkBaselines.variantId, rev.variantId));

  const lb = await getLeaderboard();
  expect(lb.rows.length).toBe(1);
  expect(lb.rows[0].variant).toBe("full");
  expect(Number(lb.rows[0].costUsd)).toBe(5.0);
  // The leaderboard never serves archived (unranked) variants, even when asked
  // by name — history stays reachable via GET /benchmark/:id, not the ranking.
  const archived = await getLeaderboard("?variant=full-r1");
  expect(archived.rows.length).toBe(0);
  expect(archived.belowBar.length).toBe(0);
});

test("?benchmark scopes rows and the frozen baseline to that benchmark", async () => {
  const app = await leaderboardApp();
  await app.reset();
  const seeded = await seedCatalog(app.deps.db);
  await seedBaseline(app.deps.db, seeded, 4);
  await seedScoredSubmission(app.deps.db, seeded, { key: "tb", score: "5", costUsd: "1.00" });

  // Second benchmark with its own ranked variant + different frozen baseline.
  const [hb] = await app.deps.db.insert(s.benchmarks).values({ name: "harness_bench" }).returning();
  const [hbVariant] = await app.deps.db.insert(s.benchmarkVariants)
    .values({ benchmarkId: hb.id, name: "full", isRanked: true }).returning();
  await app.deps.db.insert(s.benchmarkBaselines)
    .values({ benchmarkId: hb.id, variantId: hbVariant.id, baselinePass: "7" });

  const lb = await getLeaderboard("?benchmark=terminal_bench");
  expect(lb.baselinePass).toBe(4);   // NOT harness_bench's 7, regardless of row order
  expect(lb.rows.length).toBe(1);
  expect(lb.rows[0].benchmark).toBe("terminal_bench");
  expect((await getLeaderboard("?benchmark=harness_bench")).rows.length).toBe(0);
  expect((await getLeaderboard("?benchmark=harness_bench")).baselinePass).toBe(7);
});
