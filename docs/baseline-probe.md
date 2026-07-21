# Baseline probe & config freeze

The ranked leaderboard is gated on a **frozen baseline pass-count**: vanilla pi +
the baseline model (GLM 5.2) must actually run the bench once before real
submissions can be ranked. Until a baseline is frozen for a variant, `GET /benchmark`
reports `baselinePass = -1` and nothing qualifies.

This baseline is **DB-driven**: the freeze lives in the `benchmark_baselines` table
and is set via the authenticated internal route `PATCH /internal/baselines/:benchmark/:variant`.
This runbook is the go-live procedure that fills it. It **spends real money**, so it is a
maintainer-operated step, not automated CI.

The seeded ranked variant is named `full` (see Task 2 seed). All examples below use
`--benchmark terminal_bench --variant full`.

## Prerequisites

1. The **worker is deployed** and polling its SQS queue.
2. The funded `OPENROUTER_MANAGEMENT_KEY` secret is set for the worker. Baseline runs
   mint an explicitly capped OpenRouter key from this management key; the cap is
   enforced server-side by OpenRouter, so a run can never exceed the selected amount.

## 1. Enqueue a baseline run

Enqueue a maintainer-triggered `baseline` job for the `full` variant with a
maintainer-selected hard cap of **$25**, **$50**, or **$100**. Pick the smallest amount
you expect will let the full GLM 5.2 run finish; a cap exhaustion is preserved as
evidence but cannot safely freeze the threshold.

The enqueue mechanism is a **maintainer choice** — either:

- a one-off SQS `SendMessage` of the baseline job payload (the worker consumes JSON
  jobs from `QUEUE_URL`, see `worker/src/queue.mjs`), or
- a temporary internal enqueue endpoint.

Whichever is used, the job must be a `baseline`-type run for `terminal_bench` / `full`
carrying the selected cap. Record the resulting `runId` — you need it for the freeze
(`--run-id`) so the baseline row points at its evidence.

## 2. Read the median pass-count

When the run completes, read the baseline submission's median pass-count from
`GET /benchmark/:id` — it is the run result's `score` field:

```bash
curl -s "$ARENA_API_BASE/benchmark/<runId>" | node -e \
  'process.stdin.on("data",d=>{const j=JSON.parse(d);console.log(j.state, j.result?.score)})'
# → completed <N>
```

Call that value `N`.

## 3. Freeze the pass-count

Freeze `N` into the DB via the internal route using the freeze script. The script
reads `ARENA_API_BASE` and `INTERNAL_API_SECRET` from the environment (the secret is
sent as the `x-internal-secret` header and is **never logged**):

```bash
ARENA_API_BASE=… INTERNAL_API_SECRET=… \
  node scripts/freeze-baseline.mjs \
    --benchmark terminal_bench --variant full \
    --pass <N> --run-id <runId>
# → 200 {"ok":true,"baselinePass":<N>}
```

The script exits `0` on success, `1` on a non-OK HTTP response, and `2` if
`--variant`/`--pass` or the required env vars are missing.

## 4. Verify it worked

`GET /benchmark` should now report the frozen baseline and rank qualifying submissions:

```bash
curl -s "$ARENA_API_BASE/benchmark?benchmark=terminal_bench&variant=full" | node -e \
  'process.stdin.on("data",d=>{const j=JSON.parse(d);console.log("baselinePass",j.baselinePass,"ranked",j.ranked.length,"belowBar",j.belowBar.length)})'
# → baselinePass <N> ranked … belowBar …
```

Submissions scoring at or above `baselinePass = N` are ranked; those below fall into
`belowBar`.

## 5. Re-freeze on protocol changes

Re-run this procedure whenever the **scored protocol changes** — i.e. the ranked
concurrency or the task set changes. The old baseline no longer describes the same
bench, so it must be recalibrated with a fresh baseline run and re-frozen via
`scripts/freeze-baseline.mjs`.
