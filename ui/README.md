# Harness Arena UI

Next.js (App Router) UI for the harness-efficiency leaderboard and run-detail views.
Pages are **Server Components** — data is fetched server-side, so DB credentials never
reach the browser. Today it reads the committed `results/` JSON (spec §7.3); the DB
(Drizzle + Neon) drops into `lib/arena.ts` without touching the pages.

## Routes
- `/` — leaderboard (baseline pin, ranked, below-the-bar)
- `/run/[id]` — run detail (per-task pass grid, cost, validity)

## Run locally
```bash
npm install
npm run dev            # http://localhost:3000
```
Data source: `RESULTS_BASE` (server env). Defaults to
`https://raw.githubusercontent.com/mcclurejt/harness-arena/main`; point it at another
host or a deploy that bundles `results/`.

## Deploy
Vercel auto-detects Next.js. Project root = `ui`, build = `npm run build`. The old SPA
rewrite in `vercel.json` is gone (App Router handles routing).

## Stack
Next.js 15 (App Router), React 19, TypeScript. Brand tokens/assets are local.
Next step (gameplan #2/#3): add `drizzle-orm` + `@neondatabase/serverless`, swap the two
`fetch` bodies in `lib/arena.ts` for DB queries.

## Database (derived read model)
The committed `results/runs/*.json` stay source-of-truth; the DB is a rebuildable
projection (`lib/db/schema.ts`). Parent → child:

```
submissions ─1:N─ runs ─1:N─ trials ─1:N─ task_results
```

- `submissions` — **parent**, one row per PR entry (`id = "pr<n>"`). A submission is
  run MANY times — smoke + one-or-more full attempts (`pr<n>-full-a1`, `-a2`, …) — each
  a child `runs` row. `latest_*` columns summarize the newest pipeline outcome (stage /
  outcome / reason) for cheap filtering; DENIED attempts (static/judge/budget) are a
  submission with **zero** child runs.
- `runs` — one row per run JSON (`submission_id` FK → `submissions`; trials as a jsonb
  blob for the app read path).
- `trials` — normalized per-trial rows (cost/tokens/generation ids).
- `task_results` — exploded `pass_vector`, one row per (run, trial, task).

`latest_stage` ∈ `static | judge | budget | smoke | integrity | scored`;
`latest_outcome` ∈ `denied | voided | scored | error`. Re-syncing an older run never
regresses a submission's `latest_*` (guarded by `latest_run_at`).

Sync (idempotent, re-verifies each run's `content_sha256`):
```bash
DATABASE_URL_UNPOOLED=... npm run db:push        # apply schema
DATABASE_URL_UNPOOLED=... npm run db:sync         # all committed runs
DATABASE_URL_UNPOOLED=... npm run db:sync -- --file ../results/runs/<id>.json
```

CI writes to the DB from a dedicated `neon-write` GitHub environment
(`secrets.DATABASE_URL` / `DATABASE_URL_UNPOOLED`), never sharing a trust boundary
with the inference key or results-write PAT:
- `full-run.yml` → `sync-neon` job syncs each committed full run (upserts the parent
  submission + child run/trials/tasks).
- `smoke.yml` → `sync-smoke` job uploads the smoke result artifact and syncs it (smoke
  performance is queryable; the smoke JSON is NOT committed to git).
- `checks.yml` uploads static/judge outcome artifacts → `checks-report.yml` records
  pre-run **denials** (which never produce a run file) via `scripts/record-submission.ts`.
