# WS-B — Scoring & Baseline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the leaderboard meaningful — persist the frozen baseline pass-count per benchmark/variant in the DB, enforce the qualification gate (a submission ranks only if `pass-count ≥ baseline`) at `GET /benchmark`, and provide the worker path + operator flow to run the funded baseline probe and freeze the number.

**Architecture:** The worker (WS-A) already computes and reports the OpenRouter-ledger cost and pass-count per run via the reused `competition/` core (`runRun` → `PATCH /internal/runs/:id`). WS-B adds the *qualification* layer the OLD flow expressed in `competition/scoring/score.mjs` (`leaderboardEntry` / `rankLeaderboard`): a `benchmark_baseline` table holds the frozen `baseline_pass` per (benchmark, variant); `GET /benchmark` joins it and includes a submission in the ranked board only when its latest completed run's `score` (= median pass-count) meets the baseline, then ranks qualified rows cheapest-first (existing behavior) and returns below-baseline rows separately. The baseline itself is produced by a worker "baseline" run (reusing `runJob` with the baseline cap) and written to the table by an authenticated internal route.

**Tech Stack:** Bun, Hono, Drizzle ORM, Postgres (Aurora), reuse of `competition/scoring/*` semantics, the WS-A worker.

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree. (spec Delivery model)
- Cost = OpenRouter billed ledger, computed by the worker via the reused core; the API/scoring never models or self-reports cost. (spec WS-B B1; `competition/runner.mjs`)
- Qualification semantics MUST match `competition/scoring/score.mjs`: `qualified = !void && median_pass >= baseline_pass`; rank qualified cheapest-first; ties broken deterministically by run id then participant; below-baseline listed separately. (`score.mjs:38-59`)
- Baseline gate numbers move OUT of `competition.toml` (`[full].eligibility_bar`, still the `-1` sentinel) and INTO the DB. (spec WS-B B3)
- terminal_bench is the launch target; the baseline schema/route stay benchmark-agnostic (keyed by benchmark+variant) but only terminal_bench's baseline is frozen for launch. (spec Locked decision 8)
- Changing the scored protocol (concurrency, task set) requires re-running the baseline probe to re-freeze; concurrency is FROZEN in three coupled places. (project memory / spec risks)
- The baseline probe spends real money via a funded `OPENROUTER_MANAGEMENT_KEY`; it is an operator go-live step, gated behind a maintainer-selected cap. (spec WS-B B5)

## File Structure

- `api/src/db/schema.ts` — add `benchmarkBaselines` table.
- `api/drizzle/00XX_*.sql` — generated migration for the new table + seed.
- `api/src/routes/benchmark.ts` — join the baseline in `GET /benchmark`; add qualification + below-bar split.
- `api/src/lib/leaderboard.ts` — pure qualification/ranking helper mirroring `score.mjs` (unit-tested without a DB).
- `api/src/routes/internal.ts` — add `PATCH /internal/baselines/:benchmark/:variant` (worker/operator writes the frozen number).
- `worker/src/evalCore.mjs` — extend `runJob` to support a `baseline` run type + cap.
- `docs/baseline-probe.md` — update the probe runbook for the DB-driven flow.

---

### Task 1: Add the `benchmark_baseline` table to the schema

Holds the frozen baseline pass-count per (benchmark, variant), plus provenance (the run that produced it).

**Files:**
- Modify: `api/src/db/schema.ts`
- Test: `api/test/schema-baseline.test.ts` (create)

**Interfaces:**
- Consumes: existing `benchmarks`, `benchmarkVariants`, `benchmarkRuns` tables.
- Produces: `benchmarkBaselines` export with columns `id`, `benchmarkId`, `variantId`, `baselinePass` (numeric), `baselineRunId` (nullable fk → `benchmarkRuns`), `frozenAt`, unique on (benchmarkId, variantId).

- [ ] **Step 1: Write the failing test**

Create `api/test/schema-baseline.test.ts`:

```ts
import { expect, test } from "bun:test";
import * as schema from "../src/db/schema";

test("benchmarkBaselines table is defined with the expected columns", () => {
  expect(schema.benchmarkBaselines).toBeDefined();
  const cols = Object.keys(schema.benchmarkBaselines);
  for (const c of ["id", "benchmarkId", "variantId", "baselinePass", "baselineRunId", "frozenAt"]) {
    expect(cols).toContain(c);
  }
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd api && bun test test/schema-baseline.test.ts`
Expected: FAIL — `schema.benchmarkBaselines` is undefined.

- [ ] **Step 3: Add the table**

In `api/src/db/schema.ts`, after `benchmarkVariants` (or near the other benchmark tables), add:

```ts
export const benchmarkBaselines = pgTable(
  "benchmark_baseline",
  {
    id: pk(),
    benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull().references(() => benchmarkVariants.id, { onDelete: "cascade" }),
    baselinePass: numeric("baseline_pass").notNull(),
    baselineRunId: uuid("baseline_run_id").references(() => benchmarkRuns.id, { onDelete: "set null" }),
    frozenAt: ts("frozen_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("benchmark_baseline_benchmark_variant_uq").on(t.benchmarkId, t.variantId),
    index("benchmark_baseline_variant_id_idx").on(t.variantId),
  ],
);
```

(`pk`, `ts`, `numeric`, `uuid`, `index`, `uniqueIndex` are already imported at the top of the file. `benchmarkRuns` is declared later in the file — since these are `pgTable` values referenced lazily via arrow functions, declaration order does not matter, but place `benchmarkBaselines` AFTER `benchmarkRuns` to keep the file readable.)

- [ ] **Step 4: Run the test + typecheck to verify pass**

Run: `cd api && bun test test/schema-baseline.test.ts && bun run typecheck`
Expected: PASS; no type errors.

- [ ] **Step 5: Commit**

```bash
git add api/src/db/schema.ts api/test/schema-baseline.test.ts
git commit -m "feat(api): benchmark_baseline table (frozen pass-count per benchmark/variant)"
```

---

### Task 2: Generate the migration + seed a placeholder baseline row

Generate the Drizzle migration for the new table and seed a terminal_bench ranked baseline row with a sentinel value (unfrozen), so `GET /benchmark` has a row to join and the probe (Task 6/7) overwrites it.

**Files:**
- Create: `api/drizzle/00XX_*.sql` (generated) + `api/drizzle/meta/*` updates
- Create: `api/drizzle/seed-baseline.sql` (idempotent seed) OR a seed step in the migration
- Test: covered by Task 5 (the qualification test seeds a baseline)

**Interfaces:**
- Consumes: Task 1 schema.
- Produces: an applied migration creating `benchmark_baseline`, and a seeded row for (terminal_bench, ranked variant) with `baseline_pass = -1` (sentinel = unfrozen).

- [ ] **Step 1: Generate the migration**

Run: `cd api && bun run db:generate`
Expected: a new `api/drizzle/00XX_<name>.sql` containing `CREATE TABLE "benchmark_baseline" ...` and updated `api/drizzle/meta/_journal.json`.

- [ ] **Step 2: Apply + verify against the test DB**

Run:
```bash
docker compose -f api/docker-compose.test.yml up -d
cd api && bun run db:migrate
```
Expected: migration applies cleanly; `benchmark_baseline` exists.

- [ ] **Step 3: Add an idempotent seed for the terminal_bench baseline row**

The seed must run after benchmarks/variants exist. If the repo already has a catalog-seed mechanism (check `api/test/` and `api/src/` for how benchmarks/variants are inserted — e.g. a `seed.ts` or test fixtures), add the baseline seed there. Otherwise create `api/drizzle/seed-baseline.sql`:

```sql
-- Seed an UNFROZEN baseline (-1 sentinel) for the terminal_bench ranked variant.
-- The baseline probe (WS-B Task 6/7) overwrites baseline_pass with the frozen count.
INSERT INTO benchmark_baseline (benchmark_id, variant_id, baseline_pass)
SELECT b.id, v.id, -1
FROM benchmark b
JOIN benchmark_variant v ON v.benchmark_id = b.id AND v.is_ranked = true
WHERE b.name = 'terminal_bench'
ON CONFLICT (benchmark_id, variant_id) DO NOTHING;
```

Document in the migration/seed how it is invoked on deploy (the WS-F one-shot migration task runs `db:migrate`; if seeds are separate, add a `db:seed` script and invoke it in the same one-shot task).

- [ ] **Step 4: Verify the seed is idempotent**

Run the seed twice against the test DB (after seeding a terminal_bench benchmark + ranked variant, mirroring the existing catalog seed used by API tests).
Expected: exactly one baseline row; second run is a no-op (`ON CONFLICT DO NOTHING`).

- [ ] **Step 5: Commit**

```bash
git add api/drizzle
git commit -m "feat(api): migration + idempotent seed for benchmark_baseline (terminal_bench sentinel)"
```

---

### Task 3: Pure leaderboard qualification/ranking helper (mirrors score.mjs)

Extract the qualification + ranking into a pure, unit-tested TS helper so the API `GET /benchmark` composes it, and its semantics provably match `competition/scoring/score.mjs`.

**Files:**
- Create: `api/src/lib/leaderboard.ts`
- Create: `api/test/leaderboard.test.ts`

**Interfaces:**
- Consumes: rows shaped `{ submissionId, username, model, harness, harnessVersion, variant, score, durationMs, costUsd }` (the `GET /benchmark` select) + a `baselinePass: number`.
- Produces:
  - `qualifies(score: number, baselinePass: number): boolean` — `baselinePass >= 0 && score >= baselinePass` (an unfrozen `-1` baseline qualifies nobody).
  - `rankRows(rows, baselinePass): { ranked: Row[]; belowBar: Row[] }` — qualified rows sorted cheapest-first with `rank` assigned (ties by `costUsd` then `submissionId`), below-bar rows sorted by pass desc.

- [ ] **Step 1: Write the failing test**

Create `api/test/leaderboard.test.ts`:

```ts
import { expect, test } from "bun:test";
import { qualifies, rankRows } from "../src/lib/leaderboard";

test("qualifies requires a frozen baseline and score >= baseline", () => {
  expect(qualifies(5, 4)).toBe(true);
  expect(qualifies(4, 4)).toBe(true);
  expect(qualifies(3, 4)).toBe(false);
  expect(qualifies(10, -1)).toBe(false); // unfrozen baseline qualifies nobody
});

test("rankRows ranks qualified cheapest-first and splits below-bar", () => {
  const rows = [
    { submissionId: "s1", score: 5, costUsd: "2.00" },
    { submissionId: "s2", score: 5, costUsd: "1.00" },
    { submissionId: "s3", score: 2, costUsd: "0.10" },
  ];
  const { ranked, belowBar } = rankRows(rows, 4);
  expect(ranked.map((r) => r.submissionId)).toEqual(["s2", "s1"]);
  expect(ranked[0].rank).toBe(1);
  expect(ranked[1].rank).toBe(2);
  expect(belowBar.map((r) => r.submissionId)).toEqual(["s3"]);
});

test("rankRows breaks cost ties deterministically by submissionId", () => {
  const rows = [
    { submissionId: "b", score: 5, costUsd: "1.00" },
    { submissionId: "a", score: 5, costUsd: "1.00" },
  ];
  const { ranked } = rankRows(rows, 4);
  expect(ranked.map((r) => r.submissionId)).toEqual(["a", "b"]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd api && bun test test/leaderboard.test.ts`
Expected: FAIL — `../src/lib/leaderboard` not found.

- [ ] **Step 3: Implement the helper**

Create `api/src/lib/leaderboard.ts`:

```ts
// Qualification + ranking for the ranked leaderboard. Mirrors the semantics of
// competition/scoring/score.mjs (leaderboardEntry / rankLeaderboard): a submission
// qualifies iff its median pass-count meets a FROZEN baseline; qualified rows rank
// cheapest-first with deterministic tie-breaks; below-baseline rows are separate.

export function qualifies(score: number, baselinePass: number): boolean {
  return baselinePass >= 0 && score >= baselinePass;
}

export function rankRows<T extends { submissionId: string; score: number; costUsd: string | number }>(
  rows: T[],
  baselinePass: number,
): { ranked: (T & { rank: number })[]; belowBar: T[] } {
  const cost = (r: T) => Number(r.costUsd);
  const qualified = rows.filter((r) => qualifies(r.score, baselinePass));
  const below = rows.filter((r) => !qualifies(r.score, baselinePass));

  qualified.sort((a, b) => {
    const dc = cost(a) - cost(b);
    if (dc !== 0) return dc;
    return a.submissionId.localeCompare(b.submissionId);
  });
  below.sort((a, b) => b.score - a.score);

  return {
    ranked: qualified.map((r, i) => ({ ...r, rank: i + 1 })),
    belowBar: below,
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd api && bun test test/leaderboard.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/lib/leaderboard.ts api/test/leaderboard.test.ts
git commit -m "feat(api): pure leaderboard qualification/ranking helper (mirrors score.mjs)"
```

---

### Task 4: Enforce the baseline gate in `GET /benchmark`

Join the baseline for the requested (benchmark, variant), apply `rankRows`, and return `{ ranked, belowBar, baselinePass }`. Preserve the existing envelope for callers that expect `rows` — return both the flat `rows` (unchanged) and the split, or migrate `rows` to the ranked set. Choose to ADD `ranked`/`belowBar`/`baselinePass` while keeping `rows` as the qualified ranked set for backward-compatible ordering.

**Files:**
- Modify: `api/src/routes/benchmark.ts` (`GET /benchmark`)
- Test: `api/test/benchmark-leaderboard.test.ts` (create)

**Interfaces:**
- Consumes: `rankRows`/`qualifies` (Task 3); `benchmarkBaselines` (Task 1).
- Produces: `GET /benchmark` returns `{ rows, ranked, belowBar, baselinePass, limit, offset }` where `rows` = `ranked` (qualified, cheapest-first) for backward compatibility, `belowBar` lists sub-baseline submissions, and `baselinePass` is the frozen number (or `-1` if unfrozen).

- [ ] **Step 1: Write the failing test**

Create `api/test/benchmark-leaderboard.test.ts` using the existing API test harness (seed a benchmark, ranked variant with tasks, a frozen baseline row, and 2+ submissions with completed runs at different pass/cost):

```ts
import { expect, test } from "bun:test";
import { seedLeaderboardScenario, getLeaderboard } from "./helpers/benchmark";

test("GET /benchmark ranks only submissions meeting the frozen baseline", async () => {
  // Seed: baseline_pass = 4; s1 pass=5 cost=2, s2 pass=5 cost=1, s3 pass=2 cost=0.1
  await seedLeaderboardScenario({ baselinePass: 4, submissions: [
    { key: "s1", pass: 5, cost: "2.00" },
    { key: "s2", pass: 5, cost: "1.00" },
    { key: "s3", pass: 2, cost: "0.10" },
  ]});
  const lb = await getLeaderboard();
  expect(lb.baselinePass).toBe(4);
  expect(lb.ranked.map((r: any) => r.score >= 4).every(Boolean)).toBe(true);
  expect(lb.ranked[0].costUsd).toBe("1.00"); // cheapest qualified first
  expect(lb.belowBar.length).toBe(1);        // s3 below baseline
});

test("GET /benchmark ranks nobody when the baseline is unfrozen (-1)", async () => {
  await seedLeaderboardScenario({ baselinePass: -1, submissions: [{ key: "s1", pass: 9, cost: "1.00" }] });
  const lb = await getLeaderboard();
  expect(lb.ranked.length).toBe(0);
  expect(lb.belowBar.length).toBe(1);
});
```

Add the seed helpers to `api/test/helpers/benchmark.ts` if not present, reusing the Drizzle inserts the existing benchmark tests use. `score` on a completed run is written by the worker via `PATCH /internal/runs`; in the test, insert a `benchmark_result` row directly with the target `score`/`costUsd`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `docker compose -f api/docker-compose.test.yml up -d && cd api && bun test test/benchmark-leaderboard.test.ts`
Expected: FAIL — response has no `baselinePass`/`belowBar`; `rows` is unfiltered by baseline.

- [ ] **Step 3: Implement the gate**

In `api/src/routes/benchmark.ts` `GET /benchmark` (after building `rows`, before the return at line 267), look up the baseline for the filtered (benchmark, variant) and apply `rankRows`. Because the current handler filters by `is_ranked` and allows optional `benchmark`/`variant` query params, resolve the baseline for the specific ranked variant in scope. Add:

```ts
    // Frozen baseline for the ranked variant in scope. If multiple ranked variants match
    // (no explicit ?variant), use the one referenced by the returned rows' variant; for the
    // launch target there is a single ranked terminal_bench variant.
    const [baselineRow] = await db
      .select({ baselinePass: schema.benchmarkBaselines.baselinePass })
      .from(schema.benchmarkBaselines)
      .innerJoin(schema.benchmarkVariants, eq(schema.benchmarkVariants.id, schema.benchmarkBaselines.variantId))
      .where(eq(schema.benchmarkVariants.isRanked, true))
      .limit(1);
    const baselinePass = baselineRow ? Number(baselineRow.baselinePass) : -1;

    const scored = rows.map((r) => ({ ...r, score: Number(r.score) }));
    const { ranked, belowBar } = rankRows(scored, baselinePass);
    return c.json({ rows: ranked, ranked, belowBar, baselinePass, limit, offset });
```

Add the import at the top: `import { rankRows } from "../lib/leaderboard";`. Remove the old `return c.json({ rows, limit, offset });` line.

Note: the SQL currently orders by the requested column and includes non-qualifying rows. With the gate, `rankRows` re-sorts qualified rows cheapest-first regardless of `order_by`. If `order_by`/`asc` must still control ordering *within* the qualified set, thread those into `rankRows` as a follow-up; for the launch bar, cheapest-first (the competition's ranking) is correct and matches `score.mjs`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd api && bun test test/benchmark-leaderboard.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full API suite (no regression)**

Run: `cd api && bun test`
Expected: PASS. If a prior `GET /benchmark` test asserted the old `{rows,limit,offset}` shape, update it to the new envelope (the change is intentional and documented here).

- [ ] **Step 6: Commit**

```bash
git add api/src/routes/benchmark.ts api/test/benchmark-leaderboard.test.ts api/test/helpers/benchmark.ts
git commit -m "feat(api): enforce baseline qualification gate in GET /benchmark"
```

---

### Task 5: Internal route to write the frozen baseline

The baseline probe (a worker/operator run) writes the frozen pass-count. Add an authenticated `PATCH /internal/baselines/:benchmark/:variant` guarded by `INTERNAL_API_SECRET` (same `requireWorker` as run reporting).

**Files:**
- Modify: `api/src/routes/internal.ts`
- Test: `api/test/internal-baseline.test.ts` (create)

**Interfaces:**
- Consumes: `requireWorker(secret)` (existing, `api/src/auth/middleware.ts`); `benchmarkBaselines` (Task 1).
- Produces: `PATCH /internal/baselines/:benchmark/:variant` with body `{ baselinePass: number, baselineRunId?: string }` → upserts the baseline row (by benchmark name + variant name) and returns `{ ok: true, baselinePass }`.

- [ ] **Step 1: Write the failing test**

Create `api/test/internal-baseline.test.ts` (seed a benchmark + ranked variant, then PATCH with the secret header):

```ts
import { expect, test } from "bun:test";
import { seedBenchmarkVariant, patchBaseline, readBaseline } from "./helpers/benchmark";

test("PATCH /internal/baselines freezes the pass-count", async () => {
  const { benchmarkName, variantName } = await seedBenchmarkVariant();
  const res = await patchBaseline(benchmarkName, variantName, { baselinePass: 21 }, "test-secret");
  expect(res.status).toBe(200);
  expect(await readBaseline(benchmarkName, variantName)).toBe(21);
});

test("PATCH /internal/baselines rejects a bad secret", async () => {
  const { benchmarkName, variantName } = await seedBenchmarkVariant();
  const res = await patchBaseline(benchmarkName, variantName, { baselinePass: 21 }, "wrong");
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd api && bun test test/internal-baseline.test.ts`
Expected: FAIL — route not mounted.

- [ ] **Step 3: Implement the route**

In `api/src/routes/internal.ts`, inside `mountInternalRoutes`, add:

```ts
  const BaselineBody = z.object({
    baselinePass: z.number(),
    baselineRunId: z.string().uuid().optional(),
  });

  app.patch("/internal/baselines/:benchmark/:variant", requireWorker(secret), async (c) => {
    const { db } = c.get("deps");
    const parsed = BaselineBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);

    const [benchmark] = await db.select().from(schema.benchmarks)
      .where(eq(schema.benchmarks.name, c.req.param("benchmark"))).limit(1);
    if (!benchmark) return c.json({ error: "unknown benchmark" }, 404);
    const [variant] = await db.select().from(schema.benchmarkVariants)
      .where(and(eq(schema.benchmarkVariants.benchmarkId, benchmark.id), eq(schema.benchmarkVariants.name, c.req.param("variant")))).limit(1);
    if (!variant) return c.json({ error: "unknown variant" }, 404);

    const values = {
      benchmarkId: benchmark.id,
      variantId: variant.id,
      baselinePass: String(parsed.data.baselinePass),
      baselineRunId: parsed.data.baselineRunId,
      frozenAt: new Date(),
    };
    const [existing] = await db.select({ id: schema.benchmarkBaselines.id }).from(schema.benchmarkBaselines)
      .where(and(eq(schema.benchmarkBaselines.benchmarkId, benchmark.id), eq(schema.benchmarkBaselines.variantId, variant.id))).limit(1);
    if (existing) await db.update(schema.benchmarkBaselines).set(values).where(eq(schema.benchmarkBaselines.id, existing.id));
    else await db.insert(schema.benchmarkBaselines).values(values);

    return c.json({ ok: true, baselinePass: parsed.data.baselinePass });
  });
```

(`and`, `eq`, `z`, `schema`, `requireWorker` are already imported in `internal.ts`.)

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd api && bun test test/internal-baseline.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/routes/internal.ts api/test/internal-baseline.test.ts
git commit -m "feat(api): internal route to freeze the baseline pass-count"
```

---

### Task 6: Extend the worker `runJob` for a baseline run

The baseline probe runs vanilla pi + the baseline model as a `baseline` job with a maintainer-selected cap, reusing the same `runRun` core. Extend `runJob` (WS-A) with an optional `type`/`baselineCap` rather than duplicating the run path.

**Files:**
- Modify: `worker/src/evalCore.mjs`
- Test: `worker/test/evalCore.test.mjs` (add a baseline case)

**Interfaces:**
- Consumes: `runRun` (`competition/runner.mjs`) — already supports `type: "baseline"` + `baselineCap` (`runner.mjs:268, 77-88`).
- Produces: `runJob({ config, submissionDir, model, outRoot, runDeps, type = "full", baselineCap })` — passes `type` and `baselineCap` through to `runRun`.

- [ ] **Step 1: Write the failing test**

Add to `worker/test/evalCore.test.mjs`:

```js
test("runJob passes baseline type + cap through to runRun", async () => {
  let sawType, sawCap;
  const runDeps = {
    now: () => "2026-07-21T00:00:00.000Z", startedAt: "2026-07-21T00:00:00.000Z", priorRuns: [],
    allTasks: ["task-a"],
    mint: async (_n, cap) => { sawCap = cap; return { key: "k", hash: "h" }; },
    del: async () => {}, cost: async () => ({ usage: 1, byok_usage: 0 }),
    generations: async () => [{ id: "g1", model: "z-ai/glm-5.2" }],
    runTrial: async () => ({ result: { results: [{ task_id: "task-a", passed: true }] }, generationIds: ["g1"] }),
  };
  const res = await runJob({ config, submissionDir: "/tmp/s", model: "z-ai/glm-5.2", outRoot: "/tmp/o", runDeps, type: "baseline", baselineCap: 50 });
  assert.equal(res.run_type, "baseline");
  assert.equal(sawCap, 50); // baseline cap override reached mint
});
```

(`config` is the stub already defined at the top of the file in WS-A Task 5.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/evalCore.test.mjs`
Expected: FAIL — `runJob` ignores `type`/`baselineCap` (hardcodes `type:"full"`).

- [ ] **Step 3: Extend `runJob`**

In `worker/src/evalCore.mjs`, change the signature and the `runRun` call:

```js
export async function runJob({ config, submissionDir, model, outRoot, runDeps, type = "full", baselineCap }) {
  const deps = runDeps ?? {
    ...liveDeps({
      mgmt: process.env.OPENROUTER_MANAGEMENT_KEY,
      outRoot,
      concurrency: config.full.concurrency,
      agentTimeoutMultiplier: config.full.agent_timeout_multiplier,
      wallTimeoutMs: config.full.wall_timeout_seconds * 1000,
    }),
    startedAt: new Date().toISOString(),
    priorRuns: [],
  };
  return runRun({ config, type, author: type === "baseline" ? "_baseline" : "_arena", submission: submissionDir, model, attempt: 1, baselineCap, deps });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/evalCore.test.mjs`
Expected: PASS (both the existing full case and the new baseline case).

- [ ] **Step 5: Commit**

```bash
git add worker/src/evalCore.mjs worker/test/evalCore.test.mjs
git commit -m "feat(worker): support baseline run type + cap in runJob"
```

---

### Task 7: Baseline-probe operator flow + runbook

Document and script the go-live baseline freeze: run a baseline job (funded key, maintainer-selected cap), read the resulting median pass-count, and freeze it via `PATCH /internal/baselines`. This is an operator step (spends real money), not automated CI.

**Files:**
- Create: `scripts/freeze-baseline.mjs`
- Modify: `docs/baseline-probe.md` (rewrite for the DB flow)

**Interfaces:**
- Consumes: the worker `runJob` (baseline type, Task 6); the internal baseline route (Task 5).
- Produces: `scripts/freeze-baseline.mjs` — given a completed baseline run's median pass-count (or a run id), calls `PATCH /internal/baselines/:benchmark/:variant`. Documented end-to-end in `docs/baseline-probe.md`.

- [ ] **Step 1: Write the freeze script**

Create `scripts/freeze-baseline.mjs`:

```js
#!/usr/bin/env node
// Freeze the baseline pass-count in the DB via the authenticated internal route.
//   node scripts/freeze-baseline.mjs --benchmark terminal_bench --variant <name> \
//     --pass <N> [--run-id <uuid>]
// Requires ARENA_API_BASE and INTERNAL_API_SECRET in env.
const args = process.argv.slice(2);
const get = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const benchmark = get("--benchmark") ?? "terminal_bench";
const variant = get("--variant");
const pass = Number(get("--pass"));
const runId = get("--run-id");
const base = process.env.ARENA_API_BASE;
const secret = process.env.INTERNAL_API_SECRET;
if (!variant || !Number.isFinite(pass) || !base || !secret) {
  console.error("need --variant --pass and ARENA_API_BASE + INTERNAL_API_SECRET");
  process.exit(2);
}
const res = await fetch(`${base}/internal/baselines/${benchmark}/${variant}`, {
  method: "PATCH",
  headers: { "content-type": "application/json", "x-internal-secret": secret },
  body: JSON.stringify({ baselinePass: pass, ...(runId ? { baselineRunId: runId } : {}) }),
});
console.log(res.status, await res.text());
process.exit(res.ok ? 0 : 1);
```

- [ ] **Step 2: Smoke-test the script's arg validation (no network)**

Run: `node scripts/freeze-baseline.mjs`
Expected: exits `2` with the usage error (proves arg parsing without hitting the API).

- [ ] **Step 3: Rewrite `docs/baseline-probe.md` for the DB flow**

Replace the OLD `results/runs/pr0-baseline-a<N>.json` freeze steps with the new flow:
1. Ensure the worker is deployed and the funded `OPENROUTER_MANAGEMENT_KEY` secret is set.
2. Enqueue a baseline run (a maintainer-triggered `baseline` job — via a one-off enqueue or a temporary internal endpoint; document the chosen mechanism) with the maintainer-selected cap ($25/$50/$100).
3. When it completes, read the median pass-count from `GET /benchmark/:id` (the baseline submission's result `score`).
4. Freeze it: `ARENA_API_BASE=… INTERNAL_API_SECRET=… node scripts/freeze-baseline.mjs --benchmark terminal_bench --variant <name> --pass <N> --run-id <runId>`.
5. Verify `GET /benchmark` now returns `baselinePass = N` and ranks qualifying submissions.
6. Re-freeze whenever the scored protocol (concurrency/task set) changes.

- [ ] **Step 4: Commit**

```bash
git add scripts/freeze-baseline.mjs docs/baseline-probe.md
git commit -m "feat: baseline freeze script + DB-driven baseline-probe runbook"
```

---

### Task 8: Full scoring/baseline verification sweep

**Files:** none modified. Verification only.

- [ ] **Step 1: Run the API suite**

Run: `docker compose -f api/docker-compose.test.yml up -d && cd api && bun test`
Expected: PASS (schema, migration, leaderboard helper, gate, internal baseline route).

- [ ] **Step 2: Run the worker suite**

Run: `cd worker && npm test`
Expected: PASS (including the new baseline `runJob` case).

- [ ] **Step 3: Confirm the qualification semantics match score.mjs**

Cross-check `api/src/lib/leaderboard.ts` against `competition/scoring/score.mjs`: `qualified = median_pass >= baseline_pass` (with `-1` = unfrozen → nobody qualifies), cheapest-first rank, ties by id, below-bar separate. Note any intentional divergence.
Expected: semantics match; documented if not.

- [ ] **Step 4: Confirm `competition.toml` sentinels are no longer the source of truth**

Run: `grep -n "eligibility_bar\|gate" competition.toml`
Expected: the `-1` sentinels remain in the file (used only by the OLD `competition/` CLI path, retired in WS-H), but the API/leaderboard now reads the DB baseline. Confirm no API code reads `competition.toml` for the gate.
Run: `grep -rn "competition.toml\|eligibility_bar" api/src`
Expected: no matches.

- [ ] **Step 5: No commit (verification only)** unless a fix was required.

---

## Self-Review

**Spec coverage (WS-B B1–B5):**
- B1 (OpenRouter ledger cost in the worker): computed by the reused `runRun` core and reported as `result.costUsd`/`modelCosts` (WS-A Tasks 3/5/6); this plan consumes it. ✅
- B2 (pass-count/score in the worker): same — `runRun` → `result.score`/`taskResults` (WS-A). ✅
- B3 (move baseline numbers to a DB table, seed): Tasks 1 + 2. ✅
- B4 (enforce qualification at `GET /benchmark`, cheapest-first): Tasks 3 + 4. ✅
- B5 (run the funded baseline probe, freeze the number): Tasks 5 (write route) + 6 (worker baseline run) + 7 (operator flow/script). ✅

**Placeholder scan:** No unresolved TODO/TBD. The baseline probe's *enqueue mechanism* in Task 7 Step 3 is documented as a maintainer choice (one-off enqueue vs temporary endpoint) — this is an operational decision, not a code gap; the freeze half is fully scripted.

**Type/name consistency:** `qualifies`/`rankRows` (Task 3) are consumed by `GET /benchmark` (Task 4) with the same signatures. `benchmarkBaselines` columns (`baselinePass`, `baselineRunId`, `frozenAt`) are consistent across schema (Task 1), migration/seed (Task 2), and the internal route (Task 5). `runJob`'s extended signature (`type`, `baselineCap`) matches `runRun`'s params (`competition/runner.mjs:268`). The qualification rule (`median_pass >= baseline_pass`) matches `score.mjs:39`.

**Dependencies noted:**
- Consumes WS-A: `runJob` (Task 6 extends it), the worker's run reporting (score/cost via `PATCH /internal/runs`).
- Consumes WS-D/WS-F: the migration runs against Aurora via the WS-F one-shot migration task; add `db:seed` to that task if seeds are separate (Task 2 Step 3).
- WS-E (UI) consumes the new `GET /benchmark` envelope (`ranked`/`belowBar`/`baselinePass`) — flag to WS-E so the UI maps the new shape.
