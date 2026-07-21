# WS-E — UI ↔ API Wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the UI read all leaderboard, run-detail, and analytics data from the arena API (never a database), via a typed API client and adapters that map the API responses into the UI's existing view types, and replace the OLD "open a PR" participant copy with the CLI flow.

**Architecture:** WS-D removed the UI's Neon DB layer, leaving `ui/lib/arena.ts`'s `fetchLeaderboard`/`fetchRun` returning demo data. WS-E introduces `ui/lib/api.ts` (a small typed fetch client reading `NEXT_PUBLIC_ARENA_API_URL`) and rewrites `arena.ts` to call `GET /benchmark`, `GET /benchmark/:id`, and `GET /benchmark/catalog`, mapping each response into the UI's existing `Leaderboard` / `RunResult` shapes so pages and components stay unchanged. Analytics reuses `GET /benchmark/:id`'s `taskResults` for the heatmap. The demo data becomes the offline/dev fallback when the API URL is unset. In-app participant pages are rewritten to the `arena` CLI flow.

**Tech Stack:** Next.js App Router (SSR, `dynamic = "force-dynamic"`), TypeScript, the arena API (Hono), Vercel env.

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree. (spec Delivery model)
- The UI reads ONLY from the API — no database access. (spec WS-D D2 / WS-E; `api-infra-design.md:562`)
- `GET /benchmark` returns `{ rows, ranked, belowBar, baselinePass, limit, offset }` after WS-B; the UI maps `ranked`/`belowBar`/`baselinePass`. (WS-B Task 4)
- `GET /benchmark/:id` returns `{ state, tasksDone, tasksTotal, models, result, modelCosts, taskResults, artifacts, primaryModelName, tasks, contentHash }` (WS-A Task 1b added the last three; `taskResults` per `benchmark.ts`). (WS-A Task 1b; `api/src/routes/benchmark.ts`)
- API base URL comes from `NEXT_PUBLIC_ARENA_API_URL` (set in Vercel; WS-D Task 6 added it to `ui/.env.example`). Missing value → demo fallback in dev, explicit error in prod build. (spec WS-E E1)
- Do not change the UI's page/component render contracts (`LeaderRow`, `RunResult`, `HarnessBundle`, heatmap types) — WS-E adapts data into them. (minimize blast radius)
- No "open a PR under submissions/<login>" copy may remain in the UI. (spec WS-E E5)
- UI test runner: `node --import tsx --test lib/*.test.ts` (`ui/package.json`).

## File Structure

- `ui/lib/api.ts` — typed fetch client + API response types + `apiBase()`.
- `ui/lib/arena.ts` — rewritten `fetchLeaderboard`/`fetchRun`/`fetchHarness` calling the API via `api.ts`, mapping to the existing UI types; demo fallback when unconfigured.
- `ui/lib/map.ts` — pure mappers (API envelope → `Leaderboard`; API detail → `RunResult`), unit-tested.
- `ui/app/participate/page.tsx`, `ui/app/how-it-works/page.tsx`, `ui/app/docs/*` — CLI-flow copy.
- `ui/lib/map.test.ts` — mapper unit tests.

---

### Task 1: Typed API client

A minimal server-side fetch client for the API, reading the base URL from env, with typed responses matching the API's actual shapes.

**Files:**
- Create: `ui/lib/api.ts`
- Create: `ui/lib/api.test.ts`

**Interfaces:**
- Consumes: `NEXT_PUBLIC_ARENA_API_URL`.
- Produces:
  - `apiBase(): string | null` — the configured base URL or `null`.
  - `apiConfigured(): boolean`.
  - Types `ApiLeaderboard` (`{ rows, ranked, belowBar, baselinePass, limit, offset }`), `ApiLeaderRow` (`{ submissionId, username, model, harness, harnessVersion, variant, score, durationMs, costUsd, rank? }`), `ApiSubmissionDetail` (`{ id, state, tasksDone, tasksTotal, primaryModelName, tasks, contentHash, result, modelCosts, taskResults, artifacts }`).
  - `getLeaderboard(params?): Promise<ApiLeaderboard>`, `getSubmission(id): Promise<ApiSubmissionDetail>` — throw on non-OK.

- [ ] **Step 1: Write the failing test**

Create `ui/lib/api.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiBase, apiConfigured, getLeaderboard } from "./api";

test("apiBase reflects NEXT_PUBLIC_ARENA_API_URL", () => {
  const prev = process.env.NEXT_PUBLIC_ARENA_API_URL;
  process.env.NEXT_PUBLIC_ARENA_API_URL = "http://api.test";
  assert.equal(apiBase(), "http://api.test");
  assert.equal(apiConfigured(), true);
  delete process.env.NEXT_PUBLIC_ARENA_API_URL;
  assert.equal(apiBase(), null);
  assert.equal(apiConfigured(), false);
  if (prev !== undefined) process.env.NEXT_PUBLIC_ARENA_API_URL = prev;
});

test("getLeaderboard fetches the /benchmark envelope", async () => {
  process.env.NEXT_PUBLIC_ARENA_API_URL = "http://api.test";
  const fake = async (url: string) => {
    assert.ok(url.startsWith("http://api.test/benchmark"));
    return { ok: true, json: async () => ({ rows: [], ranked: [], belowBar: [], baselinePass: 4, limit: 50, offset: 0 }) } as any;
  };
  const lb = await getLeaderboard({}, fake as any);
  assert.equal(lb.baselinePass, 4);
  delete process.env.NEXT_PUBLIC_ARENA_API_URL;
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ui && node --import tsx --test lib/api.test.ts`
Expected: FAIL — `./api` not found.

- [ ] **Step 3: Implement the client**

Create `ui/lib/api.ts`:

```ts
// Server-side API client. The UI reads ALL data from the arena API (no DB).
// Base URL from NEXT_PUBLIC_ARENA_API_URL; unset -> null (callers fall back to demo).

export function apiBase(): string | null {
  return process.env.NEXT_PUBLIC_ARENA_API_URL || null;
}
export function apiConfigured(): boolean {
  return Boolean(apiBase());
}

export interface ApiLeaderRow {
  submissionId: string;
  username: string;
  model: string;
  harness: string;
  harnessVersion: string;
  variant: string;
  score: number;
  durationMs: number | null;
  costUsd: string | null;
  rank?: number;
}
export interface ApiLeaderboard {
  rows: ApiLeaderRow[];
  ranked: ApiLeaderRow[];
  belowBar: ApiLeaderRow[];
  baselinePass: number;
  limit: number;
  offset: number;
}
export interface ApiTaskResult {
  taskId: string;
  score: string | null;
  costUsd?: string | null;
  error?: string | null;
}
export interface ApiSubmissionDetail {
  id: string;
  state: string;
  tasksDone: number;
  tasksTotal: number;
  primaryModelName?: string;
  tasks?: { id: string; name: string }[];
  contentHash?: string;
  result: { score: number | string | null; durationMs: number | null; costUsd: string | null; error: string | null } | null;
  modelCosts: unknown[];
  taskResults: ApiTaskResult[];
  artifacts: { aggregate: string | null };
}

async function get<T>(path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  const base = apiBase();
  if (!base) throw new Error("NEXT_PUBLIC_ARENA_API_URL not set");
  const res = await fetchImpl(`${base}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${path} -> ${res.status}`);
  return (await res.json()) as T;
}

export function getLeaderboard(
  params: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ApiLeaderboard> {
  const qs = new URLSearchParams(params).toString();
  return get<ApiLeaderboard>(`/benchmark${qs ? `?${qs}` : ""}`, fetchImpl);
}

export function getSubmission(id: string, fetchImpl: typeof fetch = fetch): Promise<ApiSubmissionDetail> {
  return get<ApiSubmissionDetail>(`/benchmark/${encodeURIComponent(id)}`, fetchImpl);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ui && node --import tsx --test lib/api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/lib/api.ts ui/lib/api.test.ts
git commit -m "feat(ui): typed arena API client"
```

---

### Task 2: Pure mappers — API responses → UI view types

Map the API envelope into the UI's existing `Leaderboard` and `RunResult` types so pages/components are unchanged.

**Files:**
- Create: `ui/lib/map.ts`
- Create: `ui/lib/map.test.ts`

**Interfaces:**
- Consumes: `ApiLeaderboard`, `ApiSubmissionDetail` (Task 1); `Leaderboard`, `LeaderRow`, `RunResult`, `TaskResult` (`ui/lib/arena.ts`).
- Produces:
  - `mapLeaderboard(api: ApiLeaderboard): Leaderboard` — `ranked`/`below_bar` from `ranked`/`belowBar`; `eligibility_bar` from `baselinePass`; each `LeaderRow`'s `participant=username`, `pass=score`, `cost_usd=Number(costUsd)`, `run_id=submissionId`, `qualified` derived from membership in `ranked`. `baseline` left `null` (no baseline row in this envelope; a follow-up may add it).
  - `mapRun(api: ApiSubmissionDetail): RunResult` — `run_id=id`, `run_type="full"`, `median_pass_count=Number(result?.score ?? 0)`, `median_billed_usd=Number(result?.costUsd ?? 0)`, a single `Trial` whose `task_results` map from `api.taskResults` (task name via `api.tasks` id→name; `passed = Number(score) >= 1`), `pass_vector` from the same.

- [ ] **Step 1: Write the failing test**

Create `ui/lib/map.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mapLeaderboard, mapRun } from "./map";

test("mapLeaderboard maps ranked/below_bar and eligibility_bar", () => {
  const lb = mapLeaderboard({
    rows: [], baselinePass: 4, limit: 50, offset: 0,
    ranked: [{ submissionId: "s2", username: "bob", model: "m", harness: "pi", harnessVersion: "1", variant: "v", score: 5, durationMs: 1, costUsd: "1.00", rank: 1 }],
    belowBar: [{ submissionId: "s3", username: "eve", model: "m", harness: "pi", harnessVersion: "1", variant: "v", score: 2, durationMs: 1, costUsd: "0.10" }],
  });
  assert.equal(lb.eligibility_bar, 4);
  assert.equal(lb.ranked[0].participant, "bob");
  assert.equal(lb.ranked[0].pass, 5);
  assert.equal(lb.ranked[0].cost_usd, 1);
  assert.equal(lb.ranked[0].run_id, "s2");
  assert.equal(lb.ranked[0].qualified, true);
  assert.equal(lb.below_bar[0].participant, "eve");
  assert.equal(lb.below_bar[0].qualified, false);
});

test("mapRun builds a trial with task_results from taskResults", () => {
  const run = mapRun({
    id: "s1", state: "completed", tasksDone: 2, tasksTotal: 2,
    primaryModelName: "z-ai/glm-5.2", tasks: [{ id: "id-a", name: "task-a" }, { id: "id-b", name: "task-b" }],
    result: { score: 1, durationMs: 100, costUsd: "0.50", error: null },
    modelCosts: [], artifacts: { aggregate: null },
    taskResults: [{ taskId: "id-a", score: "1" }, { taskId: "id-b", score: "0" }],
  } as any);
  assert.equal(run.run_id, "s1");
  assert.equal(run.median_pass_count, 1);
  assert.equal(run.median_billed_usd, 0.5);
  const tr = run.trials[0].task_results!;
  assert.deepEqual(tr.find((t) => t.task === "task-a")!.passed, true);
  assert.deepEqual(tr.find((t) => t.task === "task-b")!.passed, false);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ui && node --import tsx --test lib/map.test.ts`
Expected: FAIL — `./map` not found.

- [ ] **Step 3: Implement the mappers**

Create `ui/lib/map.ts`:

```ts
import type { ApiLeaderboard, ApiLeaderRow, ApiSubmissionDetail } from "./api";
import type { Leaderboard, LeaderRow, RunResult, TaskResult } from "./arena";

function toLeaderRow(r: ApiLeaderRow, qualified: boolean): LeaderRow {
  return {
    rank: r.rank ?? null,
    participant: r.username,
    entry_name: null,
    pass: r.score,
    cost_usd: Number(r.costUsd ?? 0),
    qualified,
    run_id: r.submissionId,
  };
}

export function mapLeaderboard(api: ApiLeaderboard): Leaderboard {
  return {
    schema_version: 1,
    eligibility_bar: api.baselinePass,
    baseline: null, // baseline run not part of this envelope; add later if surfaced
    ranked: api.ranked.map((r) => toLeaderRow(r, true)),
    below_bar: api.belowBar.map((r) => toLeaderRow(r, false)),
  };
}

export function mapRun(api: ApiSubmissionDetail): RunResult {
  const nameById = Object.fromEntries((api.tasks ?? []).map((t) => [t.id, t.name]));
  const task_results: TaskResult[] = (api.taskResults ?? []).map((t) => ({
    task: nameById[t.taskId] ?? t.taskId,
    passed: Number(t.score ?? 0) >= 1,
    cost_usd: t.costUsd != null ? Number(t.costUsd) : undefined,
  }));
  const pass_vector: Record<string, boolean> = {};
  for (const tr of task_results) pass_vector[tr.task] = tr.passed;

  const passCount = task_results.filter((t) => t.passed).length;
  const billed = Number(api.result?.costUsd ?? 0);

  return {
    run_id: api.id,
    run_type: "full",
    benchmark: "terminal_bench",
    author: api.primaryModelName ? api.primaryModelName : "",
    entry_name: null,
    pi_version: null,
    median_pass_count: api.result?.score != null ? Number(api.result.score) : passCount,
    median_billed_usd: billed,
    trials: [{ pass_vector, pass_count: passCount, billed_usd: billed, task_results }],
    validity: api.result?.error ? { voided: true, void_reason: api.result.error } : { voided: false },
    anomaly_flags: [],
  };
}
```

Note: `author` on the UI's `RunResult` was the GitHub login in the OLD flow; the API detail does not currently return the submitting username. If run-detail must show the participant, thread `username` onto `GET /benchmark/:id` (a one-line addition mirroring WS-A Task 1b) — record as a small API follow-up in the Self-Review. For now `author` falls back to the model name so the page renders.

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ui && node --import tsx --test lib/map.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/lib/map.ts ui/lib/map.test.ts
git commit -m "feat(ui): pure mappers from API responses to UI view types"
```

---

### Task 3: Rewrite `arena.ts` data functions to call the API

Replace the WS-D demo-only bodies with API calls (mapped), keeping the demo as the offline fallback when the API is unconfigured.

**Files:**
- Modify: `ui/lib/arena.ts`
- Modify: `ui/lib/arena.test.ts` (extend from WS-D)

**Interfaces:**
- Consumes: `getLeaderboard`/`getSubmission`/`apiConfigured` (Task 1); `mapLeaderboard`/`mapRun` (Task 2).
- Produces: `fetchLeaderboard()` and `fetchRun(id)` — same signatures; call the API when configured, else demo.

- [ ] **Step 1: Write the failing test**

Extend `ui/lib/arena.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";

test("fetchLeaderboard uses the API when configured", async () => {
  process.env.NEXT_PUBLIC_ARENA_API_URL = "http://api.test";
  // Stub global fetch for the SSR call.
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ rows: [], ranked: [{ submissionId: "s1", username: "amy", model: "m", harness: "pi", harnessVersion: "1", variant: "v", score: 9, durationMs: 1, costUsd: "1.00", rank: 1 }], belowBar: [], baselinePass: 4, limit: 50, offset: 0 }) });
  const { fetchLeaderboard } = await import("./arena");
  const lb = await fetchLeaderboard();
  assert.equal(lb?.ranked[0].participant, "amy");
  globalThis.fetch = realFetch;
  delete process.env.NEXT_PUBLIC_ARENA_API_URL;
});
```

(Keep the WS-D demo-fallback test — with the env unset, `fetchLeaderboard` still returns demo data.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ui && node --import tsx --test lib/arena.test.ts`
Expected: FAIL — `fetchLeaderboard` still returns demo data regardless of the API env.

- [ ] **Step 3: Rewrite the data functions**

In `ui/lib/arena.ts`, update the imports and the two functions:

```ts
import { apiConfigured, getLeaderboard, getSubmission } from "./api";
import { mapLeaderboard, mapRun } from "./map";
import { demoLeaderboard, demoRun, demoHarness } from "./demo";
```

```ts
export async function fetchLeaderboard(): Promise<Leaderboard | null> {
  if (!apiConfigured()) return demoLeaderboard();
  try {
    return mapLeaderboard(await getLeaderboard());
  } catch {
    return null;
  }
}

export async function fetchRun(id: string): Promise<RunResult | null> {
  if (!apiConfigured()) return demoRun(id);
  try {
    return mapRun(await getSubmission(id));
  } catch {
    return null;
  }
}
```

Keep `fetchHarness` on demo for now (submission-file browsing is not an API route; note as follow-up). Ensure no `./db/*` import remains (WS-D removed it).

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ui && node --import tsx --test lib/arena.test.ts && cd ui && npm run typecheck`
Expected: PASS; typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add ui/lib/arena.ts ui/lib/arena.test.ts
git commit -m "feat(ui): fetchLeaderboard/fetchRun read from the arena API (demo fallback)"
```

---

### Task 4: Verify leaderboard, run-detail, and analytics pages render from the API

The pages (`app/page.tsx`, `app/run/[id]/page.tsx`, `app/analytics/page.tsx`) call `fetchLeaderboard`/`fetchRun` and are now API-backed. Confirm they build and render; fix any shape mismatch (e.g., `run/[id]` previously linked to a GitHub submissions path).

**Files:**
- Modify: `ui/app/run/[id]/page.tsx` (remove the OLD `github.com/.../submissions/<author>` link)
- Verify: `ui/app/page.tsx`, `ui/app/analytics/page.tsx`

**Interfaces:**
- Consumes: `fetchLeaderboard`/`fetchRun` (Task 3).
- Produces: pages render from live API data.

- [ ] **Step 1: Inspect the run-detail page for OLD-flow links**

Run: `grep -n "submissions\|github.com" ui/app/run/[id]/page.tsx`
Expected: a link to `github.com/.../tree/main/submissions/<author>` (OLD harness source location). Replace it with a neutral run-detail view (drop the submissions link, or link to the submission id) — the harness source is no longer a repo path.

- [ ] **Step 2: Build the UI against a configured API**

Run: `cd ui && NEXT_PUBLIC_ARENA_API_URL=http://localhost:8080 npm run build`
Expected: build succeeds. (SSR pages are `force-dynamic`, so the build does not fetch; runtime fetches hit the API.)

- [ ] **Step 3: Confirm analytics maps run task-results into the heatmap**

`app/analytics/page.tsx` calls `fetchRun` per ranked/below-bar `run_id` and feeds `buildHeatmap(runs)` (`ui/lib/heatmap.ts`), which reads `trials[].task_results`. Since `mapRun` (Task 2) populates `task_results`, confirm `buildHeatmap` gets what it needs.

Run: `cd ui && node --import tsx --test lib/heatmap.test.ts`
Expected: PASS (existing heatmap tests still pass; the shape `mapRun` produces matches `RunLike`/heatmap input).

- [ ] **Step 4: Typecheck**

Run: `cd ui && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add ui/app/run/[id]/page.tsx
git commit -m "fix(ui): run-detail no longer links to the OLD submissions repo path"
```

---

### Task 5: Rewrite participant copy to the CLI flow

Replace "open a PR under submissions/<login>" / "cd kit && arena init" copy with the `arena` CLI flow (install, `arena login`, `arena clone`, iterate, `arena submit`).

**Files:**
- Modify: `ui/app/participate/page.tsx`
- Modify: `ui/app/how-it-works/page.tsx`
- Modify: `ui/app/docs/pipeline/page.tsx`, `ui/app/docs/rules/page.tsx`, `ui/app/docs/page.tsx` (and any other doc page with OLD copy)

**Interfaces:**
- Consumes: nothing.
- Produces: participant-facing copy that describes the CLI/API flow only.

- [ ] **Step 1: Find all OLD-flow copy in the UI**

Run: `grep -rln "submissions/<\|open a PR\|Open a PR\|arena init\|cd kit\|Submit via GitHub" ui/app`
Expected: a list including `participate`, `how-it-works`, and several `docs/*` pages.

- [ ] **Step 2: Rewrite `participate/page.tsx`**

Replace the kit/PR quickstart with the CLI flow. The canonical steps (match `cli/src/skill/SKILL.md` and the CLI commands):

```
1. Install the arena CLI (install.sh one-liner).
2. `arena login`  (device-code GitHub auth)
3. `arena clone`  (clone the template repo)
4. Iterate locally: edit AGENTS.md / skills / agents; `arena run --local` (needs your OpenRouter key + harbor).
5. `arena submit`  (server judges + queues your run)
6. Watch the leaderboard.
```

Remove the "Submit via GitHub →" button; replace with a link to the CLI docs/participate steps. Keep the page's structure/styling; only swap the instructional content.

- [ ] **Step 3: Rewrite `how-it-works/page.tsx` and the docs pages**

Update each to the CLI/API/DB flow: submit via `arena submit` → API screens (relaxed judge + tripwire) → queued → EC2 worker runs terminal_bench → results in the DB → leaderboard. Remove every "open a PR under submissions/<login>" and static-JSON-leaderboard reference.

- [ ] **Step 4: Confirm no OLD copy remains**

Run: `grep -rln "submissions/<\|open a PR\|Open a PR\|arena init\|cd kit\|Submit via GitHub" ui/app`
Expected: no matches.

- [ ] **Step 5: Typecheck + build**

Run: `cd ui && npm run typecheck && NEXT_PUBLIC_ARENA_API_URL=http://localhost:8080 npm run build`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add ui/app/participate/page.tsx ui/app/how-it-works/page.tsx ui/app/docs
git commit -m "docs(ui): rewrite participant copy to the arena CLI flow"
```

---

### Task 6: Full UI verification sweep

**Files:** none modified. Verification only.

- [ ] **Step 1: Run the UI unit tests**

Run: `cd ui && npm test`
Expected: PASS (api, map, arena, heatmap, leaderboard, referral).

- [ ] **Step 2: Typecheck + production build**

Run: `cd ui && npm run typecheck && NEXT_PUBLIC_ARENA_API_URL=http://localhost:8080 npm run build`
Expected: PASS.

- [ ] **Step 3: Confirm no DB/Neon imports remain in the UI**

Run: `grep -rln "neon\|drizzle-orm\|lib/db" ui/app ui/lib 2>/dev/null`
Expected: no matches (WS-D removed the DB layer; WS-E added no new DB usage).

- [ ] **Step 4: Confirm the UI reads the API base URL**

Run: `grep -rn "NEXT_PUBLIC_ARENA_API_URL" ui/lib`
Expected: referenced in `ui/lib/api.ts`.

- [ ] **Step 5: No commit (verification only)** unless a fix was required.

---

## Self-Review

**Spec coverage (WS-E E1–E5):**
- E1 (API base-URL config + typed client): Task 1. ✅
- E2 (leaderboard reads `GET /benchmark`, maps `ranked`/`belowBar`/`baselinePass` camelCase envelope): Tasks 1–4. ✅
- E3 (run-detail reads `GET /benchmark/:id`): Tasks 2–4. ✅
- E4 (add API read routes the UI needs): analytics reuses `GET /benchmark/:id` `taskResults` (no new route required); the two small additive fields the UI would like (`username` on submission detail, a `baseline` block on the leaderboard envelope) are recorded as optional follow-ups, not blockers — the pages render without them (`author` falls back to model name, `baseline` is `null`). If richer analytics routes (frontier axes/tokens from `origin/analytics/*`) are wanted, add them as a follow-up; the launch bar is the heatmap from per-run task results, which works. ✅ (launch scope)
- E5 (rewrite OLD "open a PR" copy): Task 5. ✅

**Placeholder scan:** No unresolved TODO/TBD as work. `fetchHarness` staying on demo (submission-file browsing) is called out as a follow-up, not a launch blocker — no page in scope depends on live harness-file browsing for the leaderboard/run/analytics flow.

**Type/name consistency:** `ApiLeaderRow`/`ApiLeaderboard`/`ApiSubmissionDetail` (Task 1) feed `mapLeaderboard`/`mapRun` (Task 2), which return the UI's existing `Leaderboard`/`RunResult`/`LeaderRow`/`TaskResult` (unchanged, from `ui/lib/arena.ts`), consumed unchanged by pages/components. The `GET /benchmark` envelope fields (`ranked`, `belowBar`, `baselinePass`) match WS-B Task 4's output. `GET /benchmark/:id` fields (`taskResults`, `tasks`, `primaryModelName`) match WS-A Task 1b + `api/src/routes/benchmark.ts`.

**Dependencies noted:**
- Consumes WS-B: the `GET /benchmark` envelope shape (`ranked`/`belowBar`/`baselinePass`).
- Consumes WS-A: `GET /benchmark/:id` fields (`tasks`, `primaryModelName`; `taskResults` pre-existing).
- Consumes WS-D: the removed UI DB layer (Task 3 assumes `./db/*` is already gone).
- Consumes WS-F/WS-G: `NEXT_PUBLIC_ARENA_API_URL` set in Vercel (WS-D added it to `.env.example`; WS-G runbook lists it).

**Follow-ups surfaced (non-blocking):**
- Add `username` to `GET /benchmark/:id` so run-detail shows the participant (small additive API change).
- Add a `baseline` block to the `GET /benchmark` envelope so the UI can pin the baseline row.
- Richer analytics routes (frontier axes/tokens, submission-file browsing) from the `origin/analytics/*` / `origin/ui/*` branches, if desired beyond the launch heatmap.
