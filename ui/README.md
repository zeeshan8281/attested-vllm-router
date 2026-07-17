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
