# Harness Arena API

Hono + Drizzle API. See `docs/superpowers/specs/2026-07-17-api-infra-design.md`.

## Develop
- `bun install` (from repo root)
- `docker compose -f api/docker-compose.test.yml up -d` — local Postgres
- `cd api && bun run db:migrate` — apply migrations
- `cd api && bun run dev` — hot-reload server on :8080

## Test
- `docker compose -f api/docker-compose.test.yml up -d`
- `cd api && bun test`

## Env
Copy `.env.example` and fill in values.
