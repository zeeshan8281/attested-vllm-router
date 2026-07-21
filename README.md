# Harness Arena — harness-efficiency competition

This repository is the home of the harness-efficiency competition. The former
attested multi-stage routing grader is preserved under [`legacy/`](./legacy).

## The pivot

Make an AI coding agent **as cheap as possible without making it dumber.**

- **Same harness for everyone:** a vanilla [`pi`](https://github.com/earendil-works/pi)
  CLI on OpenRouter. You may add plugins, skills, agent profiles, config — anything
  *except* modifying pi's source.
- **Benchmark:** a fixed [32-task ranked subset](./docs/ranked-subset.md) of the
  84-task modality-neutral Terminal-Bench 2.1 pool, run under [Harbor](https://www.harborframework.com).
- **Baseline:** vanilla pi + `z-ai/glm-5.2`. Match/beat its pass count, then
  **lowest inference spend wins.**
- **Score = the ledger.** Actual billed dollars from OpenRouter's generation records —
  caching and every secondary effect included. No modeling, no self-reporting.

```
install arena CLI → arena login → arena clone (template repo)
        │  iterate locally (own key, arena run --local)
        ▼
arena submit  → API: relaxed judge + tripwire gate → enqueue (SQS)
        ▼
EC2 worker pool → run terminal_bench (harbor + vendored pi) → OpenRouter ledger
        │  score = pass-count; cost = billed dollars; results → Aurora
        ▼
leaderboard (GET /benchmark, baseline-qualified, cheapest-first) → web UI
```

## Where the design lives

- **[`docs/superpowers/specs/2026-07-21-readiness-checklist-design.md`](./docs/superpowers/specs/2026-07-21-readiness-checklist-design.md)**
  — current readiness design; companion WS-* plans track the CLI/API/infra build-out
  under [`docs/superpowers/specs/`](./docs/superpowers/specs).
- **[`docs/implementation-spec.md`](./docs/implementation-spec.md)** — original build
  spec: decision ledger (D1–D23), repo layout, work packages.
- Companions: [`benchmark-cost-survey.md`](./docs/benchmark-cost-survey.md),
  [`smoke-subset.md`](./docs/smoke-subset.md), [`ranked-subset.md`](./docs/ranked-subset.md),
  [`ci-anti-abuse.md`](./docs/ci-anti-abuse.md).
- **[`competition/`](./competition)** — anti-abuse (tripwire + judge), scoring,
  ledger integration, and the benchmark runner (`runner.mjs`, reused by the EC2 worker).
- **[`cli/`](./cli)** — the `arena` CLI (`login` / `clone` / `run` / `submit`).
- **[`api/`](./api)** — the Bun/Hono API (submission gate, SQS enqueue, leaderboard).
- **[`terraform/`](./terraform)** — AWS infra (ECS Fargate API, EC2 worker pool,
  Aurora, SQS, ECR, OIDC).

## Build status

The shipped flow is CLI → API → Aurora → SQS → worker → leaderboard. Summary:

| Area | State |
|---|---|
| **`cli/`** — `arena` CLI: `login` / `clone` / `run --local` / `submit` | ✅ built + tested; `run --local` needs the user's OpenRouter key + harbor on PATH |
| **`api/`** — Bun/Hono on ECS Fargate; `POST /benchmark` gate → SQS, `GET /benchmark` leaderboard | ✅ built + tested; judge → Anthropic (relaxed); tripwire strings curated |
| **`competition/`** — anti-abuse, scoring, ledger, `runner.mjs` | ✅ built + tested; the EC2 worker reuses `runner.mjs` |
| **`ui/`** — React SPA leaderboard, reads the API (`GET /benchmark`) | ✅ DB-driven leaderboard + run detail; no pre-rendered result files |
| **`terraform/`** + **`.github/workflows/deploy.yml`** — ECS API, EC2 worker pool, Aurora, SQS via GitHub OIDC + ECR | 🟡 written; apply needs AWS credentials/secrets |
| Baseline probe → freeze gate numbers | ⛔ needs an OpenRouter key |

Removed in the pivot: the old `submissions`, `kit`, `web`, and `results` trees —
the leaderboard is now DB-driven (Aurora), not a checked-in file. The former v1
grader is preserved under [`legacy/`](./legacy).

## Get started

Install the `arena` CLI:

```bash
curl -fsSL https://raw.githubusercontent.com/mcclurejt/harness-arena/main/install/install.sh | sh
```

Then authenticate, clone the template, iterate, and submit:

```bash
arena login                 # device-code GitHub auth
arena clone                 # clones the entry template (github.com/mcclurejt/harness-arena-template)
cd harness-arena-template   # edit AGENTS.md / skills / agents to tune your harness
arena run --local           # run the benchmark locally (needs OPENROUTER_API_KEY + harbor on PATH)
arena submit                # send the entry to the API for scoring
```

`arena run --local` shells out to `harbor` with the vendored `pi` harness and bills
against your own OpenRouter key; nothing is uploaded until you `arena submit`. On
submit the API screens the entry (tripwire + relaxed judge, blocking only malicious,
obfuscated, or eval-targeting entries), enqueues it to SQS, and the EC2 worker pool
runs it and records the ledger to Aurora. Results surface on the leaderboard via
`GET /benchmark` (baseline-qualified entries ranked cheapest-first).
