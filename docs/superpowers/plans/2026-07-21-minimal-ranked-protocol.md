# Minimal Ranked Protocol (32→4) + Variant-Swap Revisions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shrink the terminal_bench ranked `full` protocol to 4 tasks and add a reusable variant-swap revision mechanism that preserves leaderboard history.

**Architecture:** competition.toml stays the execution source of truth (the worker runs `[full].tasks`); the DB variant must match it (submission task snapshots map names→IDs). Protocol revisions never mutate a ranked variant: a transaction renames the old `full` → `full-rN` (unranked) and inserts a fresh `full` + `-1` baseline. The leaderboard's baseline lookup gets scoped by benchmark so future benchmarks each rank against their own baseline.

**Tech Stack:** Node (`node --test`) for competition/, Bun + Hono + Drizzle/pg for api/, Postgres via `docker-compose.test.yml` for api tests.

**Spec:** `docs/superpowers/specs/2026-07-21-minimal-ranked-protocol-design.md`

## Global Constraints

- The minimal ranked set is EXACTLY these 4 tasks: `fix-git`, `query-optimize`, `custom-memory-heap-crash`, `llm-inference-batching-scheduler`. smoke = canary = full = this same set.
- The live ranked variant is always named `full`; ≤1 `is_ranked = true` variant per benchmark; archives are named `full-rN`.
- Unfrozen sentinel is `-1` (`smoke.gate`, `full.eligibility_bar` in competition.toml; `baseline_pass` in DB). Do NOT invent frozen values.
- Do NOT change `[full].concurrency = 16`, `agent_timeout_multiplier = 0.6`, `wall_timeout_seconds = 3600`, or any `cap_usd`.
- api tests require Postgres: `ARENA_PG_HOST_PORT=5433 docker compose -f api/docker-compose.test.yml up -d` from repo root (5432 is taken by a host Postgres), then run `bun test` from `api/` with `TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena`. A fresh worktree needs repo-root `bun install` first (workspace symlinks).
- Run competition tests with `node --test <file>` from repo root.

---

### Task 1: Shrink the protocol in competition.toml + config constants

**Files:**
- Modify: `competition.toml` (sections `[smoke]`, `[full]`)
- Modify: `competition/scoring/config.mjs:142-165` (`assertRankedProtocol`)
- Test: `competition/scoring/config.test.mjs`

**Interfaces:**
- Produces: exported constants `RANKED_TASK_COUNT = 4` and `CANARY_TASK_COUNT = 4` from `competition/scoring/config.mjs`; `loadConfig()` returns `full.tasks`/`smoke.tasks`/`full.canary_tasks` each = the 4-task set.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Update the tests to the 4-task protocol (they must fail first)**

In `competition/scoring/config.test.mjs`, add the constants to the import on line 6:

```js
import { parseToml, loadConfig, pendingTbd, assertRunnable, assertAllowlistConsistent, activeBenchmark, assertActiveBenchmark, benchmarkSections, assertRankedProtocol, RANKED_TASK_COUNT, CANARY_TASK_COUNT } from "./config.mjs";
```

Replace the size assertions in the `"real competition.toml round-trips"` test (current lines 15-16 and 28):

```js
  assert.equal(RANKED_TASK_COUNT, 4);
  assert.equal(CANARY_TASK_COUNT, 4);
  assert.equal(c.full.tasks.length, RANKED_TASK_COUNT);
  assert.equal(new Set(c.full.tasks).size, RANKED_TASK_COUNT);
```

and

```js
  assert.equal(c.smoke.tasks.length, 4);
```

Replace the `"ranked protocol is fixed..."` test body (current lines 35-45) with:

```js
test("ranked protocol is fixed, contains smoke, and canary is a ranked subset", () => {
  const c = loadConfig();
  assert.equal(assertRankedProtocol(c), true);
  assert.deepEqual(c.full.tasks, [
    "fix-git", "query-optimize", "custom-memory-heap-crash", "llm-inference-batching-scheduler",
  ]);
  assert.deepEqual(c.smoke.tasks, c.full.tasks);
  assert.deepEqual(c.full.canary_tasks, c.full.tasks);
  assert.deepEqual(c.smoke.tasks.filter((task) => !c.full.tasks.includes(task)), []);
  const duplicate = structuredClone(c);
  duplicate.full.tasks[RANKED_TASK_COUNT - 1] = duplicate.full.tasks[0];
  assert.throws(() => assertRankedProtocol(duplicate), /4 unique/);
  const invalidCanary = structuredClone(c);
  invalidCanary.full.canary_tasks[CANARY_TASK_COUNT - 1] = "not-a-ranked-task";
  assert.throws(() => assertRankedProtocol(invalidCanary), /must be ranked tasks/);
});
```

(Note: with canary == full, duplicating a canary entry would ALSO be caught as `/4 unique/`; the test above uses an unknown task to exercise the subset check instead.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test competition/scoring/config.test.mjs`
Expected: FAIL — `RANKED_TASK_COUNT` is not exported, and `c.full.tasks.length` is 32.

- [ ] **Step 3: Edit competition.toml**

Replace the `[smoke]` `tasks` array (current lines 29-33) with:

```toml
tasks = ["fix-git", "query-optimize", "custom-memory-heap-crash",
  "llm-inference-batching-scheduler"]
```

Replace the `[full]` header comment + `tasks` + `canary_tasks` (current lines 40-57) with:

```toml
# Minimal ranked set while iterating (spec: docs/superpowers/specs/
# 2026-07-21-minimal-ranked-protocol-design.md). The DB ranked variant `full`
# must carry the SAME set (scripts: api/scripts/revise-ranked-variant.ts) — the
# worker executes this list; the DB snapshot only maps task names→IDs. The
# 84-task audit pool remains in anti-abuse/task-ids.txt.
tasks = ["fix-git", "query-optimize", "custom-memory-heap-crash",
  "llm-inference-batching-scheduler"]
# At this scale the paid preflight degenerates to the full set (accepted).
canary_tasks = ["fix-git", "query-optimize", "custom-memory-heap-crash",
  "llm-inference-batching-scheduler"]
```

`smoke.gate` and `full.eligibility_bar` are already `-1` — leave them. Leave `trials`, `cap_usd`, `runs_per_pr_per_day`, `org_concurrency`, `concurrency`, `agent_timeout_multiplier`, `wall_timeout_seconds` untouched.

- [ ] **Step 4: Add constants to config.mjs and use them in assertRankedProtocol**

In `competition/scoring/config.mjs`, directly above `assertRankedProtocol` (current line 142), add:

```js
/** Frozen ranked-protocol sizes. Changing these IS a protocol revision: update
 *  competition.toml, config.test.mjs, api/drizzle/seed.sql, run
 *  api/scripts/revise-ranked-variant.ts against the deployed DB, then re-freeze
 *  smoke.gate / full.eligibility_bar / the DB baseline (see deploy runbook). */
export const RANKED_TASK_COUNT = 4;
export const CANARY_TASK_COUNT = 4;
```

In `assertRankedProtocol`, replace the two count checks:

```js
  if (tasks.length !== RANKED_TASK_COUNT || new Set(tasks).size !== RANKED_TASK_COUNT) {
    throw new Error(`full.tasks must contain exactly ${RANKED_TASK_COUNT} unique task IDs (got ${tasks.length}/${new Set(tasks).size})`);
  }
```

and

```js
  if (canary.length !== CANARY_TASK_COUNT || new Set(canary).size !== CANARY_TASK_COUNT) {
    throw new Error(`full.canary_tasks must contain exactly ${CANARY_TASK_COUNT} unique task IDs (got ${canary.length}/${new Set(canary).size})`);
  }
```

All other checks (smoke ⊆ full, canary ⊆ full, concurrency 16, multiplier 0.6, wall bound) stay exactly as they are.

- [ ] **Step 5: Run the competition test suite**

Run: `node --test competition/scoring/config.test.mjs && node --test competition/scoring/scoring.test.mjs && node --test competition/runner.test.mjs`
Expected: PASS (runner.test.mjs uses `c.full.tasks` generically; all 4 tasks are in the 84-task pool).

- [ ] **Step 6: Commit**

```bash
git add competition.toml competition/scoring/config.mjs competition/scoring/config.test.mjs
git commit -m "feat(protocol): shrink ranked full set 32→4 (canary tasks); size constants in assertRankedProtocol"
```

---

### Task 2: 4-task fresh-bootstrap seed

**Files:**
- Modify: `api/drizzle/seed.sql`

**Interfaces:**
- Consumes: the 4-task list (Global Constraints).
- Produces: a fresh DB seeded with `terminal_bench` / ranked `full` / 4 tasks / `-1` baseline.

- [ ] **Step 1: Rewrite the task sections of seed.sql**

Replace section 3 (current lines 41-60) with:

```sql
-- 3. Ranked task rows (the 4 scored tasks; must match competition.toml [full].tasks)
INSERT INTO benchmark_task (benchmark_id, name)
SELECT b.id, t.name
FROM benchmark b
CROSS JOIN (
  VALUES
    ('fix-git'), ('query-optimize'), ('custom-memory-heap-crash'),
    ('llm-inference-batching-scheduler')
) AS t(name)
WHERE b.name = 'terminal_bench'
ON CONFLICT (benchmark_id, name) DO NOTHING;
```

Replace section 4 (current lines 62-69) with a join scoped to the listed names (the old join attached EVERY terminal_bench task to `full`, which breaks once archived variants leave extra task rows behind):

```sql
-- 4. Ranked variant -> task join (scoped to the ranked names: archived
--    variants may leave other benchmark_task rows behind)
INSERT INTO benchmark_variant_task (variant_id, task_id)
SELECT v.id, tk.id
FROM benchmark b
JOIN benchmark_variant v ON v.benchmark_id = b.id AND v.name = 'full'
JOIN benchmark_task tk ON tk.benchmark_id = b.id
  AND tk.name IN ('fix-git', 'query-optimize', 'custom-memory-heap-crash',
                  'llm-inference-batching-scheduler')
WHERE b.name = 'terminal_bench'
ON CONFLICT (variant_id, task_id) DO NOTHING;
```

Update the header comment (lines 7 and 21-23): change "the 32 scored ranked task rows" → "the 4 scored ranked task rows", and the trailing paragraph to:

```sql
-- Task source of truth: competition.toml [full].tasks (the bounded 4-task
-- minimal ranked protocol; spec docs/superpowers/specs/
-- 2026-07-21-minimal-ranked-protocol-design.md). The 84-task audit pool lives
-- in competition/anti-abuse/task-ids.txt. Protocol REVISIONS on an existing DB
-- use api/scripts/revise-ranked-variant.ts, not this seed.
```

- [ ] **Step 2: Verify against the test Postgres**

```bash
ARENA_PG_HOST_PORT=5433 docker compose -f api/docker-compose.test.yml up -d
cd api
DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun run db:migrate
DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun run db:seed
DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun run db:seed   # idempotency
```

Then check counts:

```bash
DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun -e '
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const { rows } = await pool.query(`
  SELECT (SELECT count(*) FROM benchmark_variant WHERE is_ranked) ranked,
         (SELECT count(*) FROM benchmark_variant_task) joins,
         (SELECT baseline_pass FROM benchmark_baseline LIMIT 1) baseline`);
console.log(rows[0]);
await pool.end();'
```

Expected: `{ ranked: "1", joins: "4", baseline: "-1" }`

(If this scratch DB is also used by `bun test` later, that's fine — the test harness truncates/migrates itself.)

- [ ] **Step 3: Commit**

```bash
git add api/drizzle/seed.sql
git commit -m "feat(seed): 4-task ranked full variant; scope variant->task join to the ranked names"
```

---

### Task 3: reviseRankedVariant — the variant-swap revision mechanism

**Files:**
- Create: `api/src/lib/reviseRankedVariant.ts`
- Create: `api/scripts/revise-ranked-variant.ts`
- Test: `api/test/revise-variant.test.ts`

**Interfaces:**
- Consumes: Drizzle schema exports from `api/src/db` (`benchmarks`, `benchmarkVariants`, `benchmarkTasks`, `benchmarkVariantTasks`, `benchmarkBaselines`), `createDb(url)` from `api/src/db`.
- Produces: `reviseRankedVariant(db, { benchmark: string, tasks: string[] }): Promise<ReviseResult>` where `ReviseResult = { changed: false; variantId: string } | { changed: true; variantId: string; archived: { id: string; name: string }[] }`. Task 4's tests reuse this to build the archived-variant scenario.

- [ ] **Step 1: Write failing tests**

Create `api/test/revise-variant.test.ts`:

```ts
import { afterAll, beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import * as s from "../src/db";
import { reviseRankedVariant } from "../src/lib/reviseRankedVariant";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import { seedScoredSubmission } from "./helpers/benchmark";

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeEach(async () => {
  t ??= await makeTestApp();
  await t.reset();
});
afterAll(async () => { await t?.pool.end(); });

const NEW_TASKS = ["alpha", "beta", "gamma", "delta"];

test("revision archives the old ranked variant and creates a fresh full", async () => {
  const seeded = await seedCatalog(t.deps.db);
  const oldSub = await seedScoredSubmission(t.deps.db, seeded, { key: "old", score: "2", costUsd: "1.0" });

  const result = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  expect(result.changed).toBe(true);
  if (!result.changed) throw new Error("unreachable");
  expect(result.archived).toEqual([{ id: seeded.variantId, name: "full-r1" }]);

  // Old variant renamed + demoted; old submission still points at it.
  const [oldVariant] = await t.deps.db.select().from(s.benchmarkVariants).where(eq(s.benchmarkVariants.id, seeded.variantId));
  expect(oldVariant.name).toBe("full-r1");
  expect(oldVariant.isRanked).toBe(false);
  const [sub] = await t.deps.db.select().from(s.benchmarkSubmissions).where(eq(s.benchmarkSubmissions.id, oldSub));
  expect(sub.variantId).toBe(seeded.variantId);

  // New variant: named full, ranked, carries exactly NEW_TASKS, baseline -1.
  const [fresh] = await t.deps.db.select().from(s.benchmarkVariants)
    .where(and(eq(s.benchmarkVariants.benchmarkId, seeded.benchmarkId), eq(s.benchmarkVariants.name, "full")));
  expect(fresh.isRanked).toBe(true);
  const joined = await t.deps.db.select({ name: s.benchmarkTasks.name })
    .from(s.benchmarkVariantTasks)
    .innerJoin(s.benchmarkTasks, eq(s.benchmarkTasks.id, s.benchmarkVariantTasks.taskId))
    .where(eq(s.benchmarkVariantTasks.variantId, fresh.id));
  expect(joined.map((r) => r.name).sort()).toEqual([...NEW_TASKS].sort());
  const [baseline] = await t.deps.db.select().from(s.benchmarkBaselines)
    .where(eq(s.benchmarkBaselines.variantId, fresh.id));
  expect(Number(baseline.baselinePass)).toBe(-1);
});

test("re-running with the same task set is a no-op", async () => {
  await seedCatalog(t.deps.db);
  const first = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  const second = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  expect(second).toEqual({ changed: false, variantId: first.variantId });
  const variants = await t.deps.db.select().from(s.benchmarkVariants);
  expect(variants.length).toBe(2); // full-r1 + full, nothing extra
});

test("archive numbers increment across revisions", async () => {
  await seedCatalog(t.deps.db);
  await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  const r2 = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: ["epsilon", "zeta"] });
  expect(r2.changed).toBe(true);
  if (!r2.changed) throw new Error("unreachable");
  expect(r2.archived[0].name).toBe("full-r2");
});

test("benchmark with no ranked variant just gets a fresh full", async () => {
  const [bench] = await t.deps.db.insert(s.benchmarks).values({ name: "harness_bench" }).returning();
  const result = await reviseRankedVariant(t.deps.db, { benchmark: "harness_bench", tasks: ["hb-1"] });
  expect(result.changed).toBe(true);
  if (!result.changed) throw new Error("unreachable");
  expect(result.archived).toEqual([]);
  const [v] = await t.deps.db.select().from(s.benchmarkVariants).where(eq(s.benchmarkVariants.benchmarkId, bench.id));
  expect(v.name).toBe("full");
  expect(v.isRanked).toBe(true);
});

test("rejects unknown benchmark and empty/duplicate task lists", async () => {
  await seedCatalog(t.deps.db);
  expect(reviseRankedVariant(t.deps.db, { benchmark: "nope", tasks: ["a"] })).rejects.toThrow(/unknown benchmark/);
  expect(reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: [] })).rejects.toThrow(/non-empty unique/);
  expect(reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: ["a", "a"] })).rejects.toThrow(/non-empty unique/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
ARENA_PG_HOST_PORT=5433 docker compose -f api/docker-compose.test.yml up -d   # if not already running
cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test test/revise-variant.test.ts
```

Expected: FAIL — `Cannot find module '../src/lib/reviseRankedVariant'`.

- [ ] **Step 3: Implement the library**

Create `api/src/lib/reviseRankedVariant.ts`:

```ts
// Variant-swap protocol revision (spec: docs/superpowers/specs/
// 2026-07-21-minimal-ranked-protocol-design.md §1). Never mutates a ranked
// variant's task set: one transaction renames every currently-ranked variant
// for the benchmark to `full-rN` (is_ranked = false, submissions/history keep
// their FK) and inserts a fresh ranked `full` with the new task set plus an
// unfrozen baseline row (baseline_pass = -1). Idempotent: re-running with the
// task set the live `full` already carries is a no-op.
import { and, eq, like } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as s from "../db";
import type * as schema from "../db/schema";

export type ReviseResult =
  | { changed: false; variantId: string }
  | { changed: true; variantId: string; archived: { id: string; name: string }[] };

export async function reviseRankedVariant(
  db: NodePgDatabase<typeof schema>,
  opts: { benchmark: string; tasks: string[] },
): Promise<ReviseResult> {
  const names = [...new Set(opts.tasks)];
  if (names.length === 0 || names.length !== opts.tasks.length) {
    throw new Error("tasks must be a non-empty unique list");
  }

  return db.transaction(async (tx) => {
    const [bench] = await tx.select().from(s.benchmarks).where(eq(s.benchmarks.name, opts.benchmark)).limit(1);
    if (!bench) throw new Error(`unknown benchmark: ${opts.benchmark}`);

    const ranked = await tx.select().from(s.benchmarkVariants)
      .where(and(eq(s.benchmarkVariants.benchmarkId, bench.id), eq(s.benchmarkVariants.isRanked, true)));

    // Idempotency: the live `full` already carries exactly this task set.
    if (ranked.length === 1 && ranked[0].name === "full") {
      const current = await tx.select({ name: s.benchmarkTasks.name })
        .from(s.benchmarkVariantTasks)
        .innerJoin(s.benchmarkTasks, eq(s.benchmarkTasks.id, s.benchmarkVariantTasks.taskId))
        .where(eq(s.benchmarkVariantTasks.variantId, ranked[0].id));
      const cur = current.map((r) => r.name).sort();
      if (JSON.stringify(cur) === JSON.stringify([...names].sort())) {
        return { changed: false, variantId: ranked[0].id };
      }
    }

    // Next archive number: 1 + the highest existing full-rN suffix.
    const archives = await tx.select({ name: s.benchmarkVariants.name }).from(s.benchmarkVariants)
      .where(and(eq(s.benchmarkVariants.benchmarkId, bench.id), like(s.benchmarkVariants.name, "full-r%")));
    let next = 1 + archives.reduce((max, { name }) => {
      const n = Number(name.slice("full-r".length));
      return Number.isInteger(n) && n > max ? n : max;
    }, 0);

    const archived: { id: string; name: string }[] = [];
    for (const v of ranked) {
      const archiveName = `full-r${next++}`;
      await tx.update(s.benchmarkVariants)
        .set({ name: archiveName, isRanked: false })
        .where(eq(s.benchmarkVariants.id, v.id));
      archived.push({ id: v.id, name: archiveName });
    }

    const [variant] = await tx.insert(s.benchmarkVariants)
      .values({ benchmarkId: bench.id, name: "full", isRanked: true })
      .returning();

    for (const name of names) {
      let [task] = await tx.select().from(s.benchmarkTasks)
        .where(and(eq(s.benchmarkTasks.benchmarkId, bench.id), eq(s.benchmarkTasks.name, name))).limit(1);
      if (!task) {
        [task] = await tx.insert(s.benchmarkTasks).values({ benchmarkId: bench.id, name }).returning();
      }
      await tx.insert(s.benchmarkVariantTasks).values({ variantId: variant.id, taskId: task.id });
    }

    await tx.insert(s.benchmarkBaselines)
      .values({ benchmarkId: bench.id, variantId: variant.id, baselinePass: "-1" });

    return { changed: true, variantId: variant.id, archived };
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test test/revise-variant.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Add the CLI wrapper**

Create `api/scripts/revise-ranked-variant.ts`:

```ts
// Ops entrypoint for a ranked-protocol revision against a live DB.
//   DATABASE_URL=postgres://... bun run scripts/revise-ranked-variant.ts \
//     --benchmark terminal_bench \
//     --tasks fix-git,query-optimize,custom-memory-heap-crash,llm-inference-batching-scheduler
// The --tasks list MUST match competition.toml [full].tasks (the worker executes
// the toml list; the DB variant maps names→IDs). After running: re-freeze
// smoke.gate / full.eligibility_bar in competition.toml and the DB baseline via
// scripts/freeze-baseline.mjs (see docs/deploy-runbook.md).
import { createDb } from "../src/db";
import { reviseRankedVariant } from "../src/lib/reviseRankedVariant";

const args = process.argv.slice(2);
const get = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const benchmark = get("--benchmark") ?? "terminal_bench";
const tasksCsv = get("--tasks");
const url = process.env.DATABASE_URL;
if (!tasksCsv || !url) {
  console.error("need --tasks a,b,c and DATABASE_URL");
  process.exit(2);
}

const { db, pool } = createDb(url);
try {
  const result = await reviseRankedVariant(db, {
    benchmark,
    tasks: tasksCsv.split(",").map((t) => t.trim()).filter(Boolean),
  });
  console.log(JSON.stringify(result));
} finally {
  await pool.end();
}
```

- [ ] **Step 6: Smoke the wrapper against the scratch DB**

Using the DB migrated + seeded in Task 2 (re-run those commands if the compose stack was recreated):

```bash
cd api
DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun run scripts/revise-ranked-variant.ts \
  --tasks fix-git,query-optimize,custom-memory-heap-crash,llm-inference-batching-scheduler
```

Expected: `{"changed":false,"variantId":"..."}` (seed already matches — idempotent no-op).

- [ ] **Step 7: Full api typecheck/tests, then commit**

Run: `cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test`
Expected: PASS (no regressions).

```bash
git add api/src/lib/reviseRankedVariant.ts api/scripts/revise-ranked-variant.ts api/test/revise-variant.test.ts
git commit -m "feat(api): variant-swap ranked protocol revisions (reviseRankedVariant + ops script)"
```

---

### Task 4: Benchmark-scoped leaderboard baseline + `?benchmark=` filter

**Files:**
- Modify: `api/src/routes/benchmark.ts:248-329` (`GET /benchmark`)
- Modify: `api/test/helpers/benchmark.ts:74-92` (`seedScoredSubmission` gains optional `variantId`)
- Test: `api/test/benchmark-leaderboard.test.ts`

**Interfaces:**
- Consumes: `reviseRankedVariant` from Task 3 (test scenario only).
- Produces: `GET /benchmark` rows gain a `benchmark` field (benchmark name); new optional `?benchmark=` query filter; `baselinePass` resolved from the ranked variant of the benchmark in scope instead of a global `LIMIT 1`.

- [ ] **Step 1: Write failing tests**

In `api/test/helpers/benchmark.ts`, extend `seedScoredSubmission`'s opts with an optional variant override — change the signature and the one line that uses it:

```ts
export async function seedScoredSubmission(
  db: Db,
  seeded: Seeded,
  opts: { key: string; score: string; costUsd: string; durationMs?: number; variantId?: string },
) {
```

and in the submission insert, replace `variantId: seeded.variantId` with:

```ts
    .values({ userId: seeded.userId, benchmarkId: seeded.benchmarkId, primaryProviderModelId: seeded.providerModelId, harnessConfigId: cfg.id, variantId: opts.variantId ?? seeded.variantId })
```

Append to `api/test/benchmark-leaderboard.test.ts`:

```ts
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test test/benchmark-leaderboard.test.ts`
Expected: FAIL — `rows[0].benchmark` undefined; `?benchmark=harness_bench` still returns the terminal_bench row and possibly the wrong baseline.

- [ ] **Step 3: Implement the route changes**

In `api/src/routes/benchmark.ts`, inside `app.get("/benchmark", ...)`:

(a) Add the benchmark filter after the existing `q.variant` filter (line 267):

```ts
    if (q.benchmark) filters.push(eq(schema.benchmarks.name, q.benchmark));
```

(b) Add `benchmark: schema.benchmarks.name,` to the selected columns (after `variant:`, line 289), and add the join (after the `benchmarkVariants` join, line 297):

```ts
      .innerJoin(schema.benchmarks, eq(schema.benchmarks.id, schema.benchmarkVariants.benchmarkId))
```

(c) Replace the baseline lookup (lines 315-324) with:

```ts
    // Frozen baseline for the ranked variant of the benchmark in scope. Scope order:
    // explicit ?benchmark, else the benchmark of the returned rows (they share one
    // unless the caller mixes benchmarks with no filter), else the sole ranked
    // variant (fresh/empty leaderboard).
    const benchmarkScope = q.benchmark ?? rows[0]?.benchmark;
    const baselineFilters = [eq(schema.benchmarkVariants.isRanked, true)];
    if (benchmarkScope) baselineFilters.push(eq(schema.benchmarks.name, benchmarkScope));
    const [baselineRow] = await db
      .select({ baselinePass: schema.benchmarkBaselines.baselinePass })
      .from(schema.benchmarkBaselines)
      .innerJoin(schema.benchmarkVariants, eq(schema.benchmarkVariants.id, schema.benchmarkBaselines.variantId))
      .innerJoin(schema.benchmarks, eq(schema.benchmarks.id, schema.benchmarkBaselines.benchmarkId))
      .where(and(...baselineFilters))
      .limit(1);
    const baselinePass = baselineRow ? Number(baselineRow.baselinePass) : -1;
```

- [ ] **Step 4: Run the leaderboard tests, then the full api suite**

Run: `cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test test/benchmark-leaderboard.test.ts test/leaderboard.test.ts`
Expected: PASS.

Run: `cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test`
Expected: PASS — if `openapi.test.ts` or a CLI-shape test asserts the exact leaderboard row keys, update it to include the new `benchmark` field (additive).

- [ ] **Step 5: Commit**

```bash
git add api/src/routes/benchmark.ts api/test/helpers/benchmark.ts api/test/benchmark-leaderboard.test.ts
git commit -m "feat(api): scope leaderboard baseline by benchmark; add ?benchmark filter + row field"
```

---

### Task 5: Revision runbook

**Files:**
- Modify: `docs/deploy-runbook.md` (append a section)

**Interfaces:**
- Consumes: script paths from Tasks 3 (`api/scripts/revise-ranked-variant.ts`) and the existing `scripts/freeze-baseline.mjs`.
- Produces: the ordered operator procedure referenced by the config.mjs constants comment (Task 1).

- [ ] **Step 1: Append the runbook section**

Append to `docs/deploy-runbook.md`:

```markdown
## Ranked-protocol revision (changing the `full` task set)

Spec: `docs/superpowers/specs/2026-07-21-minimal-ranked-protocol-design.md`.
Never mutate the ranked variant in place — official full runs are REFUSED
(`assertRunnable`) until step 4 completes.

1. **Code change (PR):** update `competition.toml` (`[full].tasks`,
   `[full].canary_tasks`, `[smoke].tasks`), the size constants
   `RANKED_TASK_COUNT` / `CANARY_TASK_COUNT` in
   `competition/scoring/config.mjs`, `competition/scoring/config.test.mjs`,
   and `api/drizzle/seed.sql`. Reset `smoke.gate` and `full.eligibility_bar`
   to `-1`. Deploy.
2. **DB revision:** run against the deployed DB (idempotent; archives the old
   variant as `full-rN`, keeping its submissions off the leaderboard but
   queryable via `?variant=full-rN`):

       DATABASE_URL=... bun run api/scripts/revise-ranked-variant.ts \
         --benchmark terminal_bench --tasks <comma-separated [full].tasks>

3. **Baseline run:** submit the calibration run (vanilla pi +
   `[models].baseline_model`, worker `type: "baseline"` — exempt from the
   sentinel guard). Note its median pass count and run id.
4. **Freeze:** commit the observed `smoke.gate` / `full.eligibility_bar`
   values into `competition.toml`, and freeze the DB baseline:

       ARENA_API_BASE=... INTERNAL_API_SECRET=... \
         node scripts/freeze-baseline.mjs --benchmark terminal_bench \
         --variant full --pass <N> [--run-id <uuid>]

5. Official full runs now pass `assertRunnable`; the leaderboard ranks only
   submissions on the new `full` against the new baseline.
```

- [ ] **Step 2: Commit**

```bash
git add docs/deploy-runbook.md
git commit -m "docs: ranked-protocol revision runbook"
```

---

## Post-plan verification (whole-branch)

- [ ] `node --test competition/scoring/config.test.mjs competition/scoring/scoring.test.mjs competition/runner.test.mjs` — PASS
- [ ] `cd api && TEST_DATABASE_URL=postgres://arena:arena@localhost:5433/arena bun test` — PASS
- [ ] `cd cli && bun test` — PASS (leaderboard row change is additive; browse tests use mock data)
- [ ] Confirm no frozen values were invented: `rg -n "gate = |eligibility_bar = " competition.toml` shows `-1` for both.
