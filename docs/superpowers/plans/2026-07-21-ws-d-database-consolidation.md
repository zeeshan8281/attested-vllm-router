# WS-D — Database Consolidation (Aurora sole DB, drop Neon) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Aurora Postgres the single production database for `harness-arena`, and remove Neon from the UI, CI, dependencies, and docs so nothing but the API touches a database.

**Architecture:** The API already connects via `node-postgres` (`pg.Pool`) using `DATABASE_URL`, which is Aurora-compatible with no code change. This workstream (a) confirms/hardens that path, (b) removes the UI's own Neon connection and mirror scripts so the UI holds no DB driver, and (c) deletes the Neon preview-branch CI workflow and Neon secrets/env. The UI's leaderboard/run pages are rebuilt to read the API in WS-E; this plan removes the Neon data path and leaves the UI on its committed-JSON/demo fallback in the interim (acceptable because all workstreams land in one PR before merge).

**Tech Stack:** Bun, Hono, Drizzle ORM, `node-postgres` (`pg`), Next.js (UI), GitHub Actions, Terraform (Aurora already declared in `terraform/modules/database`).

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree; each workstream is planned and executed separately but merged together. (spec Delivery model)
- Aurora (Terraform-provisioned Postgres) is the single production DB; Neon is removed entirely. (spec Locked decision 2, WS-D)
- The UI talks only to the API — no direct database access from the UI. (spec WS-D D2, `docs/superpowers/specs/2026-07-17-api-infra-design.md:562`)
- The API connects with `node-postgres` via `DATABASE_URL`; do not introduce a Neon/serverless driver in the API. (`api/src/db/client.ts`)
- Bun version pin for API/CLI tooling: `1.3.13` (`.github/workflows/api-ci.yml:32`).
- The OLD workflows' Neon sync jobs (`sync-neon` in `full-run.yml`/`smoke.yml`/`hb-run.yml`, the DB write in `checks-report.yml`) are removed wholesale in **WS-H** when those workflows are deleted — do NOT partially edit them here. This plan owns only `neon-cleanup.yml`, the UI, deps, and docs/env. (WS-H H5)

---

### Task 1: Confirm the API's Aurora connection path (no code change) + add a regression test

The API uses `pg.Pool` via `DATABASE_URL` (`api/src/db/client.ts:5-8`). Aurora Postgres speaks the standard wire protocol, so this already works against Aurora. Lock this in with a test that asserts the client is built from `node-postgres` (not a serverless/Neon driver), so a future edit can't silently reintroduce Neon into the API.

**Files:**
- Modify: `api/src/db/client.ts` (no behavior change; only if needed to expose driver name — see Step 3)
- Test: `api/test/db-client.test.ts` (create)

**Interfaces:**
- Consumes: `createDb(url: string): { db: NodePgDatabase<typeof schema>; pool: pg.Pool }` from `api/src/db/client.ts`.
- Produces: nothing new; this task only guards the existing contract.

- [ ] **Step 1: Write the failing test**

Create `api/test/db-client.test.ts`:

```ts
import { expect, test } from "bun:test";
import pg from "pg";
import { createDb } from "../src/db/client";

test("createDb builds a node-postgres pool (Aurora-compatible, not Neon)", () => {
  const { pool } = createDb("postgres://arena:arena@localhost:5432/arena");
  expect(pool).toBeInstanceOf(pg.Pool);
  // Guard against a serverless/Neon driver being reintroduced into the API.
  expect(pool.constructor.name).toBe("BoundPool");
  void pool.end();
});
```

- [ ] **Step 2: Run test to verify it passes (already-correct path)**

Run: `cd api && bun test test/db-client.test.ts`
Expected: PASS. (No Postgres server needed — `new pg.Pool()` does not connect until first query; `pool.end()` on an idle pool resolves cleanly.)

If it FAILS because the constructor name differs across `pg` versions, replace the `BoundPool` assertion with:

```ts
  expect(pool).toBeInstanceOf(pg.Pool);
  expect(typeof pool.connect).toBe("function");
```

- [ ] **Step 3: No implementation change required**

`api/src/db/client.ts` already uses `drizzle-orm/node-postgres`. Do not modify it. This step exists only to confirm no edit is needed.

- [ ] **Step 4: Commit**

```bash
git add api/test/db-client.test.ts
git commit -m "test(api): guard node-postgres (Aurora) db client against Neon reintroduction"
```

---

### Task 2: Remove the UI's Neon DB client and switch the data layer to demo-only fallback

The UI's data layer (`ui/lib/arena.ts`) branches on `hasDb()` and queries Neon (`ui/lib/db/client.ts`). WS-E will replace the data layer with API calls. Here we delete the Neon connection so the UI holds no DB driver; the data layer falls back to the committed/demo JSON until WS-E wires the API.

**Files:**
- Delete: `ui/lib/db/client.ts`
- Modify: `ui/lib/arena.ts:1-8` (imports/header), `ui/lib/arena.ts:100-122` (`fetchLeaderboard`, `fetchRun`)
- Test: `ui/lib/arena.test.ts` (create if absent; otherwise add cases)

**Interfaces:**
- Consumes: `demoLeaderboard()`, `demoRun(id)`, `demoHarness(author)` from `ui/lib/demo` (unchanged); `Leaderboard`, `RunResult` types (unchanged, exported from `ui/lib/arena.ts`).
- Produces: `fetchLeaderboard(): Promise<Leaderboard | null>` and `fetchRun(id: string): Promise<RunResult | null>` — same signatures, now returning demo data unconditionally (WS-E replaces bodies with API calls).

- [ ] **Step 1: Write the failing test**

Create `ui/lib/arena.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { fetchLeaderboard, fetchRun } from "./arena";

describe("UI data layer (no direct DB)", () => {
  it("fetchLeaderboard returns demo data without a DB connection", async () => {
    const lb = await fetchLeaderboard();
    expect(lb).not.toBeNull();
    expect(lb!.ranked).toBeInstanceOf(Array);
  });

  it("fetchRun returns demo data without a DB connection", async () => {
    const run = await fetchRun("demo-run");
    // demoRun may return null for unknown ids; assert it does not throw and is null|object
    expect(run === null || typeof run === "object").toBe(true);
  });
});
```

If the UI uses a different test runner, match it. Check `ui/package.json` `scripts.test` for the runner (`vitest`/`jest`/`bun test`) and adjust the import (`vitest` → `bun:test`/`@jest/globals`) and the run command accordingly.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd ui && npm test -- arena.test.ts` (or the runner from `ui/package.json`)
Expected: FAIL — `fetchLeaderboard`/`arena.ts` still imports `./db/client`, which imports `@neondatabase/serverless`; the test either fails to resolve the module after Step 3's deletion or (before deletion) exercises the `hasDb()` branch. If it currently PASSES because `DATABASE_URL` is unset in test env, proceed — Step 3 makes the removal explicit and the test remains the regression guard.

- [ ] **Step 3: Delete the Neon client and simplify the data layer**

Delete the file `ui/lib/db/client.ts`.

Edit `ui/lib/arena.ts`. Replace the header comment and imports (lines 1-8):

```ts
// UI data layer. Reads via the arena API (WS-E). Until the API client lands, returns
// the bundled demo data so the app renders. The UI holds NO database driver — Aurora
// is reached only through the API (spec WS-D / api-infra-design §562).
import { demoLeaderboard, demoRun, demoHarness } from "./demo";
```

Remove the now-unused imports (`eq` from `drizzle-orm`, `db`/`hasDb` from `./db/client`, `runs`/`RunRow` from `./db/schema`, `computeLeaderboard` from `./leaderboard`) and the `eligibilityBar`/`rowToRun` helpers if nothing else uses them. Then replace `fetchLeaderboard` and `fetchRun` bodies (lines 100-122):

```ts
export async function fetchLeaderboard(): Promise<Leaderboard | null> {
  // TODO(WS-E): call GET /benchmark via the API client.
  return demoLeaderboard();
}

export async function fetchRun(id: string): Promise<RunResult | null> {
  // TODO(WS-E): call GET /benchmark/:id via the API client.
  return demoRun(id);
}
```

Keep the `Leaderboard`, `LeaderRow`, `RunResult`, `Trial`, `TaskResult`, `HarnessBundle` type exports and `fetchHarness`, `githubUrl`, `githubAvatar`, `usd` unchanged — pages still import them.

- [ ] **Step 4: Run tests + typecheck to verify pass**

Run: `cd ui && npm test -- arena.test.ts && npm run typecheck`
Expected: PASS. Typecheck must report no unused-import or missing-module errors. If `computeLeaderboard`/`rowToRun`/`RunRow` are referenced elsewhere, leave them; if not, their removal must not break typecheck.

- [ ] **Step 5: Commit**

```bash
git add ui/lib/arena.ts ui/lib/arena.test.ts
git rm ui/lib/db/client.ts
git commit -m "refactor(ui): remove Neon DB client; data layer falls back to demo pending WS-E API wiring"
```

---

### Task 3: Delete the UI's Neon mirror scripts and DB schema (OLD static-JSON sync)

`ui/scripts/sync-runs.ts` and `ui/scripts/record-submission.ts` mirror committed `results/` JSON / submissions into Neon — pure OLD-flow. `ui/lib/db/schema.ts` is the UI's own read-model schema (separate from `api/src/db/schema.ts`), now unused after Task 2.

**Files:**
- Delete: `ui/scripts/sync-runs.ts`, `ui/scripts/record-submission.ts`
- Delete: `ui/lib/db/schema.ts` (and the now-empty `ui/lib/db/` directory)
- Modify: `ui/package.json` (remove any `scripts` entry invoking the deleted scripts)

**Interfaces:**
- Consumes: nothing downstream depends on these after Task 2.
- Produces: nothing.

- [ ] **Step 1: Find references to the scripts before deleting**

Run: `cd ui && grep -rn "sync-runs\|record-submission\|lib/db/schema\|lib/db/client" package.json app lib scripts 2>/dev/null`
Expected: the only remaining references are `package.json` script entries and internal imports within the files being deleted. If a page/route imports `lib/db/schema`, note it and update that import in this task (it should read from `lib/arena.ts` types instead).

- [ ] **Step 2: Delete the files and remove package.json script entries**

Delete `ui/scripts/sync-runs.ts`, `ui/scripts/record-submission.ts`, `ui/lib/db/schema.ts`.

Edit `ui/package.json`: remove any `scripts` key whose command runs `sync-runs` or `record-submission` (e.g. a `"sync": "tsx scripts/sync-runs.ts"` entry). Leave `dev`/`build`/`typecheck`/`test`/`lint` untouched.

- [ ] **Step 3: Verify build + typecheck pass**

Run: `cd ui && npm run typecheck && npm run build`
Expected: PASS with no unresolved imports referencing `lib/db/*` or the deleted scripts.

- [ ] **Step 4: Commit**

```bash
git rm ui/scripts/sync-runs.ts ui/scripts/record-submission.ts ui/lib/db/schema.ts
git add ui/package.json
git commit -m "chore(ui): delete Neon mirror scripts + UI read-model schema (OLD static-JSON sync)"
```

---

### Task 4: Remove the Neon dependency from the UI package

With the client, scripts, and schema gone, `@neondatabase/serverless` is unused.

**Files:**
- Modify: `ui/package.json` (remove `@neondatabase/serverless` dependency)
- Modify: `ui/package-lock.json` (regenerated by `npm install`)

**Interfaces:**
- Consumes: nothing.
- Produces: nothing.

- [ ] **Step 1: Confirm no remaining imports of the package**

Run: `cd ui && grep -rn "@neondatabase/serverless\|drizzle-orm/neon-http" app lib scripts 2>/dev/null`
Expected: no matches. If any remain, resolve them (they should have been removed in Tasks 2–3) before proceeding.

- [ ] **Step 2: Remove the dependency and reinstall**

Edit `ui/package.json`: delete the `"@neondatabase/serverless": "^1.1.0",` line from `dependencies` (`ui/package.json:17`). Decide on `drizzle-orm`: if nothing in the UI still imports `drizzle-orm` after Tasks 2–3 (check with `grep -rn "drizzle-orm" ui/app ui/lib`), remove it too; otherwise keep it.

Run: `cd ui && npm install`
Expected: `package-lock.json` updates; `@neondatabase/serverless` no longer appears.

- [ ] **Step 3: Verify build + typecheck pass**

Run: `cd ui && npm run typecheck && npm run build`
Expected: PASS.

Also confirm removal from the lockfile:
Run: `grep -c "@neondatabase/serverless" ui/package-lock.json`
Expected: `0`.

- [ ] **Step 4: Commit**

```bash
git add ui/package.json ui/package-lock.json
git commit -m "chore(ui): drop @neondatabase/serverless dependency"
```

---

### Task 5: Delete the `neon-cleanup.yml` workflow

`neon-cleanup.yml` deletes the Vercel-managed Neon preview branch on PR close — obsolete once Neon is gone.

**Files:**
- Delete: `.github/workflows/neon-cleanup.yml`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing.

- [ ] **Step 1: Confirm the workflow is Neon-only**

Run: `cat .github/workflows/neon-cleanup.yml`
Expected: it only runs `neondatabase/delete-branch-action` in the `neon-cleanup` environment. Confirm no other job in the file does unrelated work. (Verified: it is a single-purpose file.)

- [ ] **Step 2: Delete the file**

Delete `.github/workflows/neon-cleanup.yml`.

- [ ] **Step 3: Verify no workflow references it**

Run: `grep -rn "neon-cleanup" .github/`
Expected: no matches.

- [ ] **Step 4: Commit**

```bash
git rm .github/workflows/neon-cleanup.yml
git commit -m "ci: remove neon-cleanup workflow (Neon decommissioned)"
```

---

### Task 6: Remove Neon from UI env template and docs

`ui/.env.example`, `ui/README.md`, and the API README describe Neon. Update them to Aurora/API-only. (Broader docs drift is WS-I; this task covers only the DB-config surface that would mislead a developer setting up locally right now.)

**Files:**
- Modify: `ui/.env.example`
- Modify: `ui/README.md`
- Modify: `api/README.md`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing.

- [ ] **Step 1: Update `ui/.env.example`**

Remove the Neon/`DATABASE_URL` line(s) (`ui/.env.example:6` and any `DATABASE_URL`/`DATABASE_URL_UNPOOLED`). Add the API base URL the UI will use (WS-E):

```
# The UI reads all leaderboard/run data from the arena API. No database access from the UI.
NEXT_PUBLIC_ARENA_API_URL=http://localhost:8080
```

Keep the existing `AUTH_*` / GitHub OAuth entries (still used by Auth.js).

- [ ] **Step 2: Update `ui/README.md`**

Replace the "add drizzle-orm + @neondatabase/serverless / swap in Neon / neon-write CI" guidance (`ui/README.md:6,27,59,62`) with a short statement: the UI reads from the arena API via `NEXT_PUBLIC_ARENA_API_URL`; there is no database in the UI; CI does not write to any DB from the UI.

- [ ] **Step 3: Update `api/README.md`**

`api/README.md:6-9` tells developers to use `docker-compose.test.yml` for local Postgres and `bun run db:migrate` — this is correct for Aurora-compatible Postgres and needs no DB-vendor change. Add one line clarifying production uses Aurora via `DATABASE_URL` (from Secrets Manager, wired in WS-F/WS-G). No functional change.

- [ ] **Step 4: Verify no Neon references remain in these files**

Run: `grep -rin "neon" ui/.env.example ui/README.md api/README.md`
Expected: no matches.

- [ ] **Step 5: Commit**

```bash
git add ui/.env.example ui/README.md api/README.md
git commit -m "docs: point UI env/README at the arena API; drop Neon setup guidance"
```

---

### Task 7: Verify the full DB-consolidation boundary

A final sweep confirming the only remaining Neon references are in files owned by other workstreams (OLD workflows → WS-H; historical design/status docs → WS-I), and that the API test path is intact.

**Files:**
- None modified. Verification only.

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a documented list of intentionally-deferred Neon references.

- [ ] **Step 1: Enumerate remaining Neon references**

Run: `grep -rln -i "neon" . --exclude-dir=node_modules --exclude-dir=.worktrees --exclude-dir=.git 2>/dev/null`
Expected: matches remain ONLY in:
- `.github/workflows/full-run.yml`, `smoke.yml`, `hb-run.yml`, `checks.yml`, `checks-report.yml` (OLD workflows — removed in WS-H)
- `bun.lock` (transitive optional peer of `drizzle-orm`; not a direct dep — leave it)
- `docs/IMPLEMENTED.md`, `CHANGELOG.md`, `docs/superpowers/specs/2026-07-17-api-infra-design.md` (historical/status docs — WS-I)

If Neon appears in any `api/**`, `ui/**` (other than none), or a NEW workflow, that is a bug in this workstream — fix it before finishing.

- [ ] **Step 2: Run the API test suite against Postgres to confirm the Aurora-compatible path**

Run:
```bash
docker compose -f api/docker-compose.test.yml up -d
cd api && bun run db:migrate && bun test
```
Expected: migrations apply cleanly to vanilla Postgres 16 and all API tests PASS (this is the same wire protocol Aurora serves).

- [ ] **Step 3: Run the UI build to confirm it is DB-driver-free**

Run: `cd ui && npm run typecheck && npm run build`
Expected: PASS; no `@neondatabase/serverless` / `drizzle-orm/neon-http` in the bundle.

- [ ] **Step 4: Commit (verification note, if any deferred list is worth recording)**

No file changes expected. If Step 1 surfaced a stray reference you fixed, commit that fix:

```bash
git add -A
git commit -m "chore: remove stray Neon reference found in WS-D boundary sweep"
```

Otherwise, this task produces no commit.

---

## Self-Review

**Spec coverage (WS-D D1–D4):**
- D1 (API + worker use Aurora via `DATABASE_URL` from Secrets Manager): the API code path is confirmed Aurora-compatible here (Task 1); Secrets Manager *injection* is WS-F/WS-G (correctly out of scope, noted in Task 6 Step 3). ✅ (code side)
- D2 (remove UI's direct DB connection: `ui/lib/db/client.ts`, `ui/lib/arena.ts` `hasDb()` branch, `ui/scripts/sync-runs.ts`): Tasks 2–3. ✅
- D3 (delete `neon-cleanup.yml` + Neon secrets/vars): Task 5 (workflow) + Task 6 (env). Secret *removal from GitHub environments* is operational and shared with WS-G G4/WS-H — the file/env references are removed here; the GitHub-side secret deletion is a manual op tracked in WS-G. Noted.
- D4 (`is_ranked` + baseline seed applied to Aurora via migrations): baseline seed migration is authored in **WS-B B3** (depends on WS-D DB being settled); this plan intentionally does not create it. The existing migration `api/drizzle/0000_*.sql` already establishes the schema incl. `benchmark_variant.is_ranked`. ✅ (schema present; seed deferred to WS-B by design)

**Placeholder scan:** No TBD/TODO left as work — the two `TODO(WS-E)` markers in Task 2 are deliberate handoffs to WS-E, matching the one-PR delivery model, and each has a defined interim behavior (return demo data). No "add error handling"/"write tests"-style placeholders.

**Type consistency:** `fetchLeaderboard`/`fetchRun` keep their exact signatures (`Promise<Leaderboard | null>` / `Promise<RunResult | null>`) across Task 2 so WS-E can swap bodies without touching callers. `createDb` signature unchanged (Task 1).

**Note on ordering vs WS-E:** Removing the Neon data path (Task 2) before WS-E wires the API leaves the UI on demo data. This is intentional and safe under the single-PR delivery model — the branch is not merged until WS-E restores live data.
