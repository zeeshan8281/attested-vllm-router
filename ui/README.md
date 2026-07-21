# Harness Arena UI

Next.js (App Router) UI for the harness-efficiency leaderboard and run-detail views.
Pages are **Server Components** — data is fetched server-side. The UI reads all
leaderboard/run data from the arena API via `NEXT_PUBLIC_ARENA_API_URL`; there is no
database in the UI, and CI does not write to any DB from the UI.

## Routes
- `/` — leaderboard (baseline pin, ranked, below-the-bar)
- `/run/[id]` — run detail (per-task pass grid, cost, validity)

## Run locally
```bash
npm install
npm run dev            # http://localhost:3000
```
Data source: the UI reads all leaderboard/run data from the arena API via
`NEXT_PUBLIC_ARENA_API_URL`. When it is unset, the UI falls back to bundled demo data.

## Deploy
Vercel auto-detects Next.js. Project root = `ui`, build = `npm run build`. The old SPA
rewrite in `vercel.json` is gone (App Router handles routing).

## Stack
Next.js 15 (App Router), React 19, TypeScript. Brand tokens/assets are local.
The UI reads all leaderboard/run data from the arena API via `NEXT_PUBLIC_ARENA_API_URL`;
there is no database in the UI, and CI does not write to any DB from the UI.
