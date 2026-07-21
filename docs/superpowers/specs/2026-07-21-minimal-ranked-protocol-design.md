# Minimal Ranked Protocol + Variant-Swap Revisions — Design

Date: 2026-07-21
Status: approved (brainstorm), pending implementation plan

## Problem

The ranked `full` protocol for terminal_bench is 32 tasks (~1h wall, $10 cap), too slow
and expensive for rapid iteration. We want to shrink it to a minimal 4-task set now and
grow it again later — without corrupting leaderboard comparability.

Why in-place mutation corrupts the leaderboard:

- Task sets are snapshotted per submission (`benchmark_submission_tasks`,
  api/src/routes/benchmark.ts), but `GET /benchmark` ranks everything on the
  `is_ranked = true` variant together — old 32-task and new 4-task submissions would mix.
- Scores are absolute median pass counts (worker/src/report.mjs), qualified against a
  single frozen `benchmark_baseline.baseline_pass`. Different task-set sizes make both
  the scores and the bar incomparable; ranked rows sort cheapest-first, so smaller-set
  runs are structurally advantaged.
- The worker executes `config.full.tasks` from competition.toml (competition/runner.mjs);
  the DB variant's task list is used only to map task names→IDs for reporting
  (worker/src/handle.mjs). The two must change together or task results silently fail
  to map.

Current deployed data is disposable (pre-launch, baseline may be unfrozen), but the
mechanism must preserve history for future revisions. Future seasons will have multiple
benchmarks, each with its own leaderboard; for now only terminal_bench is ranked.

## Decision

Approach A: variant-swap protocol revisions. Never mutate a ranked variant's task set.

### 1. Protocol convention (durable rule)

- The live ranked variant for a benchmark is always named `full` and is the ONLY
  `is_ranked = true` variant for that benchmark (invariant: ≤1 ranked variant per
  benchmark).
- A protocol revision is one transaction:
  1. Rename current `full` → `full-rN` (N = next archive number), set `is_ranked = false`.
  2. Insert a new `full` variant (ranked) with the new task set
     (`benchmark_variant_task` rows).
  3. Insert a fresh `benchmark_baseline` row for the new variant with
     `baseline_pass = -1`.
- Old submissions stay FK'd to the renamed variant: excluded from the ranked
  leaderboard automatically, still queryable via `?variant=full-r1`. No wipes, ever.

### 2. competition.toml (this revision)

- `[full].tasks` = the 4 current canary tasks: `fix-git`, `query-optimize`,
  `custom-memory-heap-crash`, `llm-inference-batching-scheduler`.
- `[full].canary_tasks` = same 4 (preflight degenerates to the full set at this scale —
  accepted).
- `[smoke].tasks` = same 4 (smoke ⊆ full stays enforced).
- `smoke.gate = -1`, `full.eligibility_bar = -1` (unfrozen until the probe re-runs).
- Unchanged: `concurrency = 16`, `agent_timeout_multiplier = 0.6`,
  `wall_timeout_seconds = 3600`, cost caps. 4 tasks under 16 slots runs 4-wide; caps
  become generous rather than wrong.

### 3. config.mjs / tests

- `assertRankedProtocol` magic numbers become named constants at the top of
  competition/scoring/config.mjs: `RANKED_TASK_COUNT = 4`, `CANARY_TASK_COUNT = 4`.
  The protocol stays fail-closed and frozen; growing later is a deliberate constant +
  test edit + re-freeze.
- Structural checks unchanged: unique task IDs, smoke ⊆ full, canary ⊆ full,
  `concurrency === 16`, `agent_timeout_multiplier === 0.6`, wall-timeout bounds.
- Update competition/scoring/config.test.mjs expectations (count assertions derive from
  the constants instead of the literal 32).

### 4. DB: seed + revision script

- `api/drizzle/seed.sql`: fresh seeds create the 4-task `full` directly.
- New idempotent ops script (`scripts/revise-ranked-variant.mjs` or SQL migration)
  implementing the section-1 transaction against a deployed DB. This script IS the
  reusable future-preservation mechanism. First run archives the current junk data as
  `full-r1`.

### 5. API: benchmark-scoped leaderboard fix

`GET /benchmark` (api/src/routes/benchmark.ts):

- Scope the frozen-baseline lookup to the benchmark of the variant actually being
  ranked (join through rows' variant → benchmark) instead of the global
  `is_ranked = true LIMIT 1`, which silently picks an arbitrary benchmark's baseline
  once a second benchmark goes ranked.
- Add an optional `?benchmark=` filter (by benchmark name). When absent, behavior is
  unchanged: all ranked variants are included (today exactly one, terminal_bench's
  `full`), with the baseline resolved per the scoped lookup above.
- Full per-benchmark leaderboard UX remains future work.

### 6. Re-freeze runbook (ordered; official full runs are refused until done)

1. Deploy config + code; run the revision script against the deployed DB.
2. Run the baseline submission (vanilla pi + `z-ai/glm-5.2`, `type: "baseline"` — exempt
   from the TBD sentinel via `assertRunnable`).
3. Freeze: commit `smoke.gate` / `full.eligibility_bar` values into competition.toml;
   PATCH the DB baseline via
   `node scripts/freeze-baseline.mjs --benchmark terminal_bench --variant full`.
4. Only then do official full runs pass `assertRunnable`.

## Alternatives rejected

- In-place mutation + wipe: smallest diff today, but destructive, leaves no revision
  trail, and rebuilds nothing reusable for the next change.
- First-class revision column / task-set-hash machinery: cleaner data model but YAGNI
  pre-launch; the variant-swap convention gives ~90% of it.

## Testing

- config.test.mjs: new counts via constants, structural invariants, sentinel behavior.
- Revision script: against the docker-compose test Postgres
  (docker-compose.test.yml, port 5433) — archive rename, single-ranked-variant
  invariant, baseline reset to -1, old submissions still resolvable via the archived
  variant name, idempotency.
- Leaderboard: submissions on an archived variant are excluded from ranked rows;
  baseline comes from the correct benchmark's ranked variant.

## Out of scope / follow-ups

- Per-benchmark leaderboard UX (routes/UI) beyond the baseline-scoping fix.
- Re-expanding the ranked set (uses this same mechanism when needed).
- Canary semantics at larger set sizes (revisit when growing past 4 tasks).
