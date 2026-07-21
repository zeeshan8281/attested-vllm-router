# Harness Arena — harness-efficiency competition

Make an AI coding agent as cheap as possible without making it dumber.

- Everyone runs the same vendored `pi` CLI through OpenRouter.
- Submissions may add plugins, skills, profiles, and configuration, but may not
  modify `pi` or contain task-specific solutions.
- TerminalBench 2.1 supplies the 84 scored tasks after excluding five tasks
  that require direct multimodal input.
- Entries must meet the frozen vanilla-pi baseline pass count.
- Qualifying entries rank by actual billed OpenRouter ledger spend.

## What this directory is

`competition/` is the **eval + scoring + ledger core** — the code that actually
runs a submission and turns Harbor trials into a scored, integrity-checked
run-result. It is **not** a standalone CLI or a PR-based tool. It is imported by
the EC2 `worker/`, which is what the API dispatches submissions to.

- `worker/` imports `runner.mjs` `runRun` (and `liveDeps`) to execute an eval, plus
  `scoring/*` (config, ledger, integrity, score) to gate, cost, and score it.
- The API anti-abuse gate (`api/src/antiabuse/*`) mirrors
  `anti-abuse/{tripwire,judge}.mjs` and the curated lists here; those files remain
  the source of truth that the server-side gate is ported from.

## Evaluation flow

1. A participant submits via the `arena` CLI to the API.
2. The API runs the anti-abuse gate (static tripwire + LLM judge) and enqueues onto
   SQS.
3. The EC2 worker calls `runRun`: mint capped key → Harbor trials → parse results →
   ledger cost deltas → integrity → aggregate into a §7.1 run-result object.
4. The worker persists the run-result to the database; the leaderboard is served from
   `GET /benchmark`. Nothing is written to a `results/` tree.

## Implementation

- `runner.mjs` `runRun` orchestrates capped keys, Harbor trials, ledger reads,
  integrity checks, and aggregation into the run-result object it **returns** (the
  worker persists it). The `main()` entry point is a **local dev tool**: it prints
  the run-result JSON to stdout and never writes `results/`.
- `anti-abuse/` contains the tripwire and judge tooling (and lists) that the API gate
  is ported from.
- `scoring/` contains configuration, budget, OpenRouter, integrity, score, and
  result logic.

See `../docs/implementation-spec.md` for the design, `../docs/IMPLEMENTED.md`
for current status, and `LOCAL_SETUP.md` for local Harbor setup.

## Not live yet

Official smoke and full runs remain blocked until the OpenRouter wire format is
verified, the baseline probe freezes the `-1` thresholds in `competition.toml`,
and the AWS environment (API, SQS, worker, Aurora) is configured.

Persisted run results deliberately include per-task pass vectors. This improves
auditability but exposes task names and per-entry outcomes; changing that
tradeoff later requires coordinated schema and API changes.
