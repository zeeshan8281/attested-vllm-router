# Harness Arena — Readiness Checklist (design)

_Date: 2026-07-21_

This document enumerates everything required to take `harness-arena` (and its
companion template repo `mcclurejt/harness-arena-template`) from its current
half-pivoted state to "ready for usage." It is the source of truth that
downstream implementation plans are cut from. Each work item carries an ID,
priority, dependencies, affected files, and acceptance criteria.

**Delivery model:** each workstream gets its own `writing-plans` cycle, but all
the resulting work lands in a **single PR** off one feature branch/worktree.

## 1. Context & target architecture

### The pivot

The repo contains two coexisting architectures:

- **OLD (mostly complete):** participant opens a GitHub PR into
  `submissions/<login>/` → CI (`smoke.yml`, `full-run.yml`) runs on a
  self-hosted eval box → commits static JSON to `results/` → the Next.js `ui/`
  reads its own Neon DB that mirrors that committed JSON. Scoring and the
  baseline gate live in `competition/scoring/` + `competition.toml`.
- **NEW (partially built, PRs #70–75):** `arena` CLI → Hono/Drizzle **API** on
  Postgres → **SQS** queue → *(worker)* → `PATCH /internal/runs/:id` →
  leaderboard served from `GET /benchmark`. Terraform (`terraform/`) declares
  the AWS resource shells (VPC, S3, SQS, Aurora, ECS API service, EC2
  worker-pool ASG).

### Locked decisions (from brainstorming)

1. **Kill** OLD GitHub-PR submissions + static-JSON leaderboard. The NEW worker
   **reuses** the benchmark-agnostic `competition/` eval + scoring + ledger
   core rather than reimplementing it.
2. **Aurora** (Terraform-provisioned Postgres) is the single production DB.
   **Drop Neon** entirely. The **UI talks only to the API** (`GET /benchmark`
   plus new read routes as needed) — it no longer opens its own DB connection.
3. The SQS worker runs on the **EC2 worker-pool ASG** already declared in
   Terraform (`modules/worker-pool`), not the OLD self-hosted box and not ECS
   Fargate (Docker-in-Docker for harbor is cleaner on EC2).
4. A **server-side judge + tripwire gate** replaces the OLD PR-diff judge and is
   in scope.
5. **Scoring + baseline qualification** are wired into the worker path; the
   baseline gate numbers move from `competition.toml` into the DB; running the
   **funded baseline probe** to freeze those numbers is in scope.
6. The doc carries a **full secret inventory** with placement and injection
   wiring, and removes obsolete secrets.
7. The **full deploy pipeline** (API image → ECR, worker AMI, `terraform apply`
   via GitHub OIDC) is in scope.
8. **terminal_bench** is the launch target. The worker/queue/scoring stay
   benchmark-agnostic, but freezing and validating **harness_bench** is
   deferred (not a launch blocker).

### Target-state data flow

```
              arena CLI (login / clone / submit)
                        │  POST /benchmark (Bearer API key)
                        ▼
        Hono API (ECS Fargate)  ──writes──►  Aurora Postgres
          │  server-side judge + tripwire gate (pre-enqueue)
          │  enqueue {submissionId, runId}
          ▼
        SQS  arena-terminal_bench
          │  long-poll
          ▼
      EC2 worker-pool ASG (Docker + harbor + pi baked in AMI)
          │  reuse competition/ eval core: mint capped OpenRouter key →
          │  harbor run → OpenRouter ledger cost → pass-count → score
          │  traces → S3 (traces-raw)
          │  PATCH /internal/runs/:id  (x-internal-secret)
          ▼
        Aurora  ──read via──►  API GET /benchmark (+ run detail / analytics)
                                        ▲
                                        │  fetch (API base URL)
                                   Next.js UI (Vercel)
```

### Definition of "ready for usage" (exit bar)

A participant can: install the CLI, `arena login` (device code), `arena clone`
the template, iterate, `arena submit` → the API gates the submission (judge +
tripwire), enqueues it, an EC2 worker runs terminal_bench, computes ledger cost
and pass-count, applies the baseline qualification gate, and writes results to
Aurora → the submission appears on the UI leaderboard read from the API. All
required secrets are provisioned and injected; the deploy pipeline can ship the
API image, worker AMI, and Terraform; the OLD PR/static-JSON flow is removed;
docs describe only the new flow.

## 2. Readiness workstreams

Priority key: **P0** = launch blocker; **P1** = required for a clean/public
launch but not for first internal end-to-end; **P2** = nice-to-have / follow-up.

---

### WS-A — Runtime worker (P0)

The single largest gap: no SQS consumer exists. The API is producer-only
(`api/src/services/sqs.ts` sends only) and `PATCH /internal/runs/:id`
(`api/src/routes/internal.ts`) has no caller.

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| A1 | Build SQS consumer daemon: long-poll `arena-terminal_bench`, `ReceiveMessage` → process → `DeleteMessage`; honor redrive (maxReceiveCount 3 → DLQ). | P0 | queue exists (Terraform `modules/queue`) | Given a message `{submissionId, runId}`, the daemon claims it, processes exactly once on success, and leaves it for redelivery on crash. Integration test against localstack or a test queue. |
| A2 | Worker fetches the harness overlay from S3 (`OVERLAY_BUCKET`, keyed by `content_hash`) and reconstructs the run dir (instruction/skills/agents). | P0 | A1; overlay written by API (`overlays.putOverlay`) | Overlay for a known `content_hash` is materialized to a temp dir identical to what the CLI assembled. |
| A3 | Worker invokes the eval core reusing `competition/runner.mjs` + `competition/scoring/*` (mint capped OpenRouter key → `harbor run` → OpenRouter ledger → pass-count). Drop the PR/`--submission`/results-JSON surface; feed results to the API instead. | P0 | A2; WS-B | A single terminal_bench task runs end-to-end on a worker instance and produces `{score, costUsd, per-task results, per-model costs}`. |
| A4 | Worker reports progress + final result via `PATCH /internal/runs/:id` with `x-internal-secret` (started/completed, taskRuns, result, taskResults, modelCosts — shapes already defined in `internal.ts`). | P0 | A3; API internal route (exists) | After a run, `GET /benchmark/:id` shows `state: completed`, `tasksDone == tasksTotal`, and populated result/costs. |
| A5 | Worker uploads traces to S3 `traces-raw` (14-day lifecycle). Address deferred FU-1 (redact secrets before upload — the capped key must never be egressed in an artifact). | P0 | A3 | Traces land in `traces-raw`; a planted secret string does not appear in any uploaded artifact. |
| A6 | AMI bootstrap: bake Docker + harbor + pinned pi (respect the version-pin gotcha in `competition/LOCAL_SETUP.md`) + the worker daemon; wire `user_data` in `modules/worker-pool` launch template to start the daemon; fill `worker_ami_ids`. | P0 | A1–A5; WS-F | An ASG instance boots, the daemon starts under a supervisor, and drains the queue with zero manual steps. |
| A7 | Worker IAM already grants `sqs:Receive/Delete/GetQueueAttributes` + S3 `traces-raw` put (`modules/iam`). Add S3 `overlays` **get** to the worker role (currently only the API has overlay access). | P0 | — | Terraform plan shows the worker role can read `OVERLAY_BUCKET`. |

---

### WS-B — Scoring & baseline (P0)

Scoring/qualification exists only in OLD `competition/scoring/`. The API is a
passive sink; `GET /benchmark`'s only gate is the coarse `is_ranked` flag.
`competition.toml` gate numbers are still `-1` sentinels (never probed).

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| B1 | Compute OpenRouter ledger cost in the worker using `competition/scoring/openrouter.mjs` (fail-closed on missing money fields) and report as `result.costUsd` + per-model `modelCosts`. | P0 | WS-A | Reported `costUsd` reconciles to the OpenRouter generation records for the run. |
| B2 | Compute pass-count / score with `competition/scoring/score.mjs` and report `result.score` + `taskResults`. | P0 | WS-A | Pass-count for a fixture run matches the OLD runner's output for the same tasks. |
| B3 | Move baseline gate numbers out of `competition.toml` into an Aurora **baseline** table (per benchmark+variant: frozen `baseline_pass` / eligibility bar). Seed via migration + a maintainer-run freeze step. | P0 | WS-D | Baseline row exists for terminal_bench ranked variant; API reads it. |
| B4 | Enforce qualification at leaderboard read: `GET /benchmark` includes a submission only if `pass-count ≥ baseline_pass` (in addition to `is_ranked`); rank qualified entries cheapest-first. Reuse `leaderboardEntry`/`rankLeaderboard` semantics from `score.mjs`. | P0 | B3 | A submission below baseline is excluded from the ranked leaderboard; a qualifying cheaper submission ranks above a costlier one. |
| B5 | Run the funded baseline probe (vanilla pi + `z-ai/glm-5.2`, 1×32 ranked at concurrency 16 — see the FROZEN concurrency note) with a funded `OPENROUTER_MANAGEMENT_KEY`; write the frozen numbers to the DB baseline table. | P0 (go-live) | B3, WS-A, WS-G | Baseline `-1` sentinels are replaced by real frozen values; recorded with the probe run id. |

---

### WS-C — Anti-abuse (P0/P1)

OLD judge (Anthropic Sonnet) + tripwire + task-agnosticity ran on the PR diff.
New submissions are API-driven configs (instruction/skills/agents).

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| C1 | Port the tripwire + task-agnosticity string checks (`competition/anti-abuse/tripwire.mjs`, `task-ids`) to run server-side over the assembled config at `POST /benchmark`, before enqueue. | P0 | — | A config containing a tripwire string is rejected with a clear error and never enqueued. |
| C2 | Port the LLM judge (`competition/anti-abuse/judge.mjs` + `judge-prompt.md`, Anthropic Sonnet) to a **synchronous** gate at `POST /benchmark` over instruction/skills/agents. Run it **relaxed**: block only content that is malicious, intentionally obfuscated, or clearly targets specific evaluation questions/answers — not general aggressive prompting. Retune the judge prompt for this bar; block synchronously before enqueue and return the reason to the CLI. | P0 | C1; `ANTHROPIC_API_KEY` in API (WS-G) | A malicious/obfuscated/eval-targeting config is blocked at submit with a clear reason; an aggressive-but-legitimate config passes; the decision is persisted and visible on the submission. Submit latency includes one judge call. |
| C3 | Retire the PR-diff path-containment/manifest/size checks (`competition/anti-abuse/checks.mjs`); the API's `assemble`/manifest validation + size limits (≤200 files, ≤1 MB in `cli/src/assemble.ts`) replace them. | P1 | WS-H | No remaining code references the `submissions/` path-containment rule. |

---

### WS-D — Database consolidation (P0)

Terraform provisions **Aurora**; the UI + CI use **Neon**. Aurora wins; Neon is
removed.

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| D1 | Confirm the API + worker use Aurora via `DATABASE_URL` from Secrets Manager; wire the Aurora master-password secret (auto-managed by `manage_master_user_password`) into the API/worker env. | P0 | WS-F, WS-G | API container boots with a real `DATABASE_URL`; `loadEnv()` passes; `db:migrate` runs against Aurora. |
| D2 | Remove the UI's direct DB connection (`ui/lib/db/client.ts`, `ui/lib/arena.ts` `hasDb()` branch, `ui/scripts/sync-runs.ts`). | P0 | WS-E | UI has no Postgres/Neon driver dependency; leaderboard renders from the API. |
| D3 | Delete `neon-cleanup.yml` and all Neon secrets/vars (`NEON_API_KEY`, `NEON_PROJECT_ID`, `DATABASE_URL_UNPOOLED`, preview-branch tooling). | P0 | D2 | No workflow or code references Neon. |
| D4 | Ensure `benchmark_variant.is_ranked` + baseline seed data are applied to Aurora via migrations (Drizzle). | P0 | D1, B3 | Fresh Aurora bootstrap yields a queryable catalog + ranked variant + baseline row. |

---

### WS-E — UI ↔ API wiring (P0)

UI currently reads its own DB and has no API base URL. It also contains OLD
"open a PR" copy.

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| E1 | Add an API base-URL config to the UI (e.g. `NEXT_PUBLIC_ARENA_API_URL`) and a typed API client. | P0 | — | UI reads the base URL from env; missing value surfaces a clear build/runtime error. |
| E2 | Repoint the leaderboard (`ui/app/page.tsx` → `fetchLeaderboard`) to `GET /benchmark`; map the API envelope `{rows, limit, offset}` (camelCase: `submissionId`, `harnessVersion`, `durationMs`, `costUsd`). | P0 | E1, WS-B | Leaderboard renders live API data; qualification/order match B4. |
| E3 | Repoint run-detail (`ui/app/run/[id]/page.tsx`) to `GET /benchmark/:id` (state, `tasksDone/tasksTotal`, result, modelCosts, taskResults, artifacts). | P0 | E1 | Run-detail page renders from the API for a real submission id. |
| E4 | Add any API read routes the UI needs that don't exist yet: hardest-tasks, frontier/analytics axes/tokens, submission-detail (see `origin/analytics/*` and `origin/ui/*` branches for the UI's data expectations). Enumerate during planning; add server-side. | P0 | E1 | Each UI page has a backing API route returning the shape it needs; no UI page reads a DB. |
| E5 | Rewrite in-app OLD-flow copy: `ui/app/how-it-works`, `participate`, `docs/*`, and the "Submit via GitHub →" button — replace with the CLI/`arena submit` flow. | P1 | — | No UI page instructs users to "open a PR under submissions/<login>". |

---

### WS-F — Deploy pipeline (P0)

No API Docker image, no image build/push, worker AMI is a bootstrap-less
placeholder, several Terraform placeholders remain.

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| F1 | Add `api/Dockerfile` (Bun runtime, runs migrations + `Bun.serve`). | P0 | — | `docker build api/` produces a runnable image that boots with a valid env. |
| F2 | CI job: build + push the API image to ECR on merge/tag; set Terraform `api_image` to the pushed tag (replace the `nginx:latest` placeholder in `variables.tf`). | P0 | F1 | A merge produces an ECR image; ECS service can be pointed at it. |
| F3 | Worker AMI build (Packer or documented bake): Docker + harbor + pinned pi + worker daemon; publish the AMI id into `worker_ami_ids` (replace `ami-000…0` placeholder). | P0 | WS-A | `terraform plan` references a real AMI; a launched instance runs the daemon. |
| F4 | Fix Terraform placeholders: `QUEUE_URL_PREFIX` literal `PLACEHOLDER` account id (`modules/api/main.tf`), ALB listener plain-HTTP → HTTPS (ACM cert), inject `DATABASE_URL`/`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`/`INTERNAL_API_SECRET` from Secrets Manager into the ECS task. | P0 | WS-G | `terraform validate` clean; ECS task boots (no missing-env crash); ALB serves HTTPS. |
| F5 | `terraform apply` pipeline via GitHub OIDC → AWS (extend `terraform-ci.yml` beyond static validate, or a gated deploy workflow with a plan/apply approval). | P0 | F1–F4 | A gated workflow runs `plan` on PR and `apply` on merge with OIDC creds (no long-lived AWS keys). |
| F6 | Bootstrap the migration path: how `db:migrate` runs against Aurora on deploy (init container / one-shot ECS task / API startup). | P0 | F1, D1 | Fresh Aurora is migrated automatically on first deploy. |

---

### WS-G — Secrets & keys (P0)

Full inventory with placement and injection wiring.

**Required (NEW flow):**

| Secret | Purpose | Lives in | Injection |
|--------|---------|----------|-----------|
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | device-code auth (API) **and** UI Auth.js login | AWS Secrets Manager (API); Vercel env (UI) | ECS task env from Secrets Manager; Vercel project env |
| `INTERNAL_API_SECRET` | worker → `PATCH /internal/runs/:id` (`x-internal-secret`) | Secrets Manager | injected into both ECS API task and worker instances |
| `DATABASE_URL` | Aurora connection (API + worker) | Secrets Manager (built from the auto-managed Aurora master-password secret) | ECS task env + worker daemon env |
| `OPENROUTER_MANAGEMENT_KEY` | mint capped per-run keys + pull ledger (worker + baseline probe) | Secrets Manager (worker); GitHub Actions `eval-runner` env (probe, until probe moves) | worker daemon env |
| `ANTHROPIC_API_KEY` | server-side judge (WS-C, sync at submit) | Secrets Manager | ECS API task env |
| AWS deploy creds | ECR push + `terraform apply` | **GitHub OIDC role** (no static keys) | assumed-role in CI |
| `NEXT_PUBLIC_ARENA_API_URL` | UI → API base URL | Vercel env | build/runtime env |
| Aurora master password | DB admin | Secrets Manager (auto-managed by RDS) | referenced by `DATABASE_URL` assembly |

**Remove (OLD flow, obsolete):** `RESULTS_BOT_TOKEN` (no more `results/`
commits), `GH_RUNNER_TOKEN` / `EVAL_BOX_SSH` / `GH_REPO_URL` (no self-hosted
box), `NEON_API_KEY` / `NEON_PROJECT_ID` / `DATABASE_URL_UNPOOLED` (Neon
dropped), `RESULTS_BASE` (UI static fallback), `EVAL_RUNS_ON` var.

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| G1 | Provision the Secrets Manager entries above (Terraform-managed where possible) and wire them into ECS task + worker env. | P0 | WS-F | API + worker boot with all required env from Secrets Manager. |
| G2 | Create the GitHub OIDC role + trust policy for CI deploy (ECR + terraform). | P0 | WS-F | CI assumes the role; no long-lived AWS keys in GitHub secrets. |
| G3 | Set UI secrets in Vercel (`NEXT_PUBLIC_ARENA_API_URL`, `AUTH_*`, GitHub OAuth). | P0 | WS-E | UI deploys and authenticates. |
| G4 | Purge obsolete secrets from GitHub environments + docs; delete the `eval-runner`/`neon-*` environments once OLD workflows are removed. | P1 | WS-H | No obsolete secret is referenced by any workflow or doc. |

---

### WS-H — OLD-flow cleanup (P1)

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| H1 | Remove `submissions/` (incl. `_template/`) — participants no longer submit via PR. | P1 | WS-E, docs | Directory gone; no code/CI references it. |
| H2 | Remove `kit/` (the OLD `arena.mjs` CLI + skill) — superseded by `cli/`. Preserve any harborSpawn shape reference already captured in the new CLI. | P1 | — | `kit/` gone; new `cli/` is the only participant CLI. |
| H3 | Remove `web/` (static leaderboard/run HTML) — superseded by `ui/`. | P1 | WS-E | `web/` gone. |
| H4 | Remove `results/` static output dir and the results-JSON write/commit surface in `competition/scoring/results.mjs` (`leaderboard` subcommand, `writeRun`). Keep `verifyRun`/`buildRunResult` only if the worker still needs them; otherwise fold into the worker. | P1 | WS-A | No code writes `results/`; leaderboard is DB-only. |
| H5 | Retire OLD workflows: `smoke.yml`, `full-run.yml`, `leaderboard.yml`, `checks.yml`, `checks-report.yml`, `baseline-probe.yml`, `baseline-canary.yml`, `baseline-load-canary.yml`. Retire `hb-run.yml`/`hb-baseline-probe.yml` as PR-bound (harness_bench deferred; keep the eval logic reusable). | P1 | WS-A, WS-B | Only NEW workflows (`api-ci`, `cli-ci`, `cli-release`, `terraform-ci`, deploy) + retained validation remain. |
| H6 | Keep `competition/scoring/` core (ledger/integrity/score) and `competition/anti-abuse/` judge+tripwire — now consumed by the worker (WS-A/B) and API (WS-C); retire only their PR/JSON surfaces. `legacy/` stays quarantined (out of scope). | P1 | WS-A, WS-B, WS-C | Retained modules have a live consumer; PR-only surfaces removed. |
| H7 | Resolve the multi-branch backlog: dozens of `origin/mcclurejt/*`, `origin/ui/*`, `origin/analytics/*`, `origin/fix/*` branches. Triage which carry needed UI routes/analytics (feed WS-E4) vs OLD-flow fixes to abandon. | P2 | WS-E | A triage list exists; needed work is merged or captured as items; stale branches deleted. |

---

### WS-I — Docs (P1)

Every doc still describes the OLD PR/static-JSON flow.

| ID | Item | Pri | Deps | Acceptance criteria |
|----|------|-----|------|---------------------|
| I1 | Rewrite `README.md` (pivot diagram, build-status table, run instructions) to the CLI/API/DB flow. | P1 | flow stable | README describes `arena` CLI submit → API → worker → DB → UI; no `submissions/` PR diagram. |
| I2 | Rewrite `docs/USER_FLOW.md` to the CLI submission flow. | P1 | — | No "open a PR under submissions/<login>". |
| I3 | Rewrite `docs/SECRETS.md` to the WS-G inventory (Secrets Manager + OIDC + Vercel); drop `RESULTS_BOT_TOKEN`, Neon, self-hosted box. | P1 | WS-G | Secrets doc matches WS-G exactly. |
| I4 | Update `HANDOFF.md` go-live steps to the new flow (Aurora, ECS, worker AMI, baseline probe via worker). | P1 | — | Go-live steps are executable against the new architecture. |
| I5 | Update `docs/implementation-spec.md`, `docs/IMPLEMENTED.md`, `docs/ci-anti-abuse.md` to reflect D15 reversal (there IS a backend/DB now), server-side anti-abuse, and the new pipeline. | P1 | — | No decision ledger entry contradicts the shipped architecture. |
| I6 | Add a `CHANGELOG.md` pivot entry; update `competition/README.md`, `competition/LOCAL_SETUP.md`, template-repo docs, and `cli/src/skill/SKILL.md` for consistency. | P1 | — | Docs cross-reference the new flow only. |

## 3. Cross-cutting open questions / risks

- **harbor CLI flag surface is a guess.** `cli/src/local/spawn.ts` uses
  `harbor run --agent … -m …`, self-flagged as unvalidated; the maintainer
  reference (`competition/runner.mjs`) uses `--agent-import-path
  pi_agent:PiAgent`. The worker (WS-A3) must use the validated invocation.
  Validate `arena run --local` against a real harbor before relying on it.
- **Template repo is external.** `harness-arena-template` lives in a separate
  repo; `TEMPLATE_REVISION` is advisory (not enforced on submit). Decide whether
  to enforce revision on submit and how template updates are released.
- **harness_bench deferred.** The worker/queue/scoring must stay
  benchmark-agnostic, but hb baseline/validation is explicitly out of the launch
  bar; hb workflows are retired as PR-bound in H5.
- **Judge cost/latency at submit.** The judge runs synchronously at
  `POST /benchmark` (WS-C2), so submit latency includes one Anthropic call.
  Acceptable given the relaxed bar (only malicious/obfuscated/eval-targeting is
  blocked); revisit if submit latency becomes a problem.
- **Trace secret redaction (FU-1).** A5 must land before any real run — the
  capped key or provider creds must never be egressed in a trace artifact.
- **Concurrency is FROZEN in three coupled places** (`competition.toml`
  `[full].concurrency`, `assertRankedProtocol`, `config.test.mjs`). Any change to
  the scored protocol requires re-running the baseline probe to re-freeze
  thresholds — relevant to B5.

## 4. Suggested sequencing

Dependency-ordered path to the exit bar:

1. **DB (WS-D) + Deploy scaffolding (WS-F F1/F4/F6) + Secrets (WS-G G1/G2)** —
   get Aurora + a bootable API image + secret injection in place.
2. **Worker (WS-A) + Scoring (WS-B B1–B4)** — the runtime that actually
   executes runs and computes results, reusing `competition/` core.
3. **Anti-abuse (WS-C)** — gate submissions before they consume paid runs.
4. **Baseline freeze (WS-B B5)** — funded probe once the worker path is live.
5. **Deploy apply (WS-F F2/F3/F5) + worker AMI** — ship it.
6. **UI wiring (WS-E)** — repoint to the API; add missing read routes.
7. **Cleanup (WS-H)** — remove OLD flow now that NEW is proven.
8. **Docs (WS-I)** — rewrite to match the shipped system.

Each workstream is sized to become its own `writing-plans` cycle; WS-A/WS-B are
the critical path and should be planned first.
