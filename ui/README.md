# Harness Arena UI

Static React UI for the harness-efficiency leaderboard and run-detail views.
It reads committed JSON from `results/` and has no application backend.

## Run locally

```bash
npm ci
npm run dev
```

The production default is:

```text
https://raw.githubusercontent.com/mcclurejt/harness-arena/main
```

Override `VITE_RESULTS_BASE` to use fixtures or a different result host.

## Deploy

Connect Vercel to `mcclurejt/harness-arena`, select `main`, and use `ui` as the
project root. The production build command is `npm run build`.

## Stack

Vite, React 19, and TypeScript. Brand tokens and assets are local, so the build
does not require a private package registry.
