# WS-A — Runtime Worker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the SQS consumer/worker that turns the API's enqueued jobs into scored benchmark runs — poll the queue, reconstruct the submission overlay from S3, run terminal_bench via the existing `competition/` eval core, redact and upload traces, and report results back through `PATCH /internal/runs/:id`.

**Architecture:** A standalone Node worker (`worker/`) reuses the dependency-injected orchestrator `runRun()` from `competition/runner.mjs` (mint capped OpenRouter key → run Harbor N trials → pull billed ledger cost → integrity → run-result object). The worker adds only glue: an SQS long-poll loop, S3 overlay download → local submission dir (the `PI_SUBMISSION_DIR` Harbor mounts), a mapper from the `runRun` result object to the API's `PATCH /internal/runs/:id` body, trace redaction + upload to S3 `traces-raw`, and message delete/redrive. It runs on the EC2 worker-pool ASG; the AMI bakes Docker + Harbor + vendored pi + the `agent/` adapter + the worker daemon, launched by `user_data`.

**Tech Stack:** Node (ESM, matches `competition/*.mjs`), `@aws-sdk/client-sqs`, `@aws-sdk/client-s3`, `@aws-sdk/client-secrets-manager`, Docker + Harbor + `pi` (baked in AMI), Terraform (worker-pool module), reuse of `competition/scoring/*` + `competition/runner.mjs`.

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree. (spec Delivery model)
- Reuse the `competition/` eval + scoring + ledger core; do NOT reimplement scoring. (spec Locked decision 1; WS-A A3)
- The worker calls `PATCH /internal/runs/:id` with the `x-internal-secret` header = `INTERNAL_API_SECRET`. Body shapes are fixed by `api/src/routes/internal.ts`. (spec WS-A A4)
- Cost is the OpenRouter key's billed ledger — never self-reported; fail closed on missing money fields. (`competition/runner.mjs` runRun; spec WS-B B1)
- The management key (`OPENROUTER_MANAGEMENT_KEY`) must NEVER be inherited by Harbor or its child containers; only the capped per-run key is injected by name. (`competition/runner.mjs:424-425`)
- Traces uploaded to S3 must NOT contain the capped key, management key, or any provider credential (spec WS-A A5 / FU-1). Redact before upload.
- Ranked-protocol concurrency is FROZEN in three coupled places (`competition.toml [full].concurrency`, `assertRankedProtocol`, `config.test.mjs`). The worker reads it from config; do NOT hardcode. (project memory / spec risks)
- Worker IAM (SQS receive/delete, S3 traces-raw put, S3 overlay get, Secrets Manager read) is provisioned in WS-F Task 4; the worker AMI variable wiring is WS-F Task 11. This plan consumes those.
- Terraform: `required_version >= 1.9`, AWS provider `~> 5.0`; CI pins Terraform `1.14.9`.

## File Structure

- `worker/package.json` — worker package manifest (Node ESM), depends on the AWS SDK clients.
- `worker/src/index.mjs` — daemon entrypoint: load config/secrets, construct clients, run the poll loop.
- `worker/src/queue.mjs` — SQS long-poll receive/delete wrapper (the missing consumer).
- `worker/src/overlay.mjs` — download an overlay from S3 by `content_hash` → reconstruct a local submission dir.
- `worker/src/report.mjs` — map a `runRun` result object → `PATCH /internal/runs/:id` body; the authenticated PATCH call.
- `worker/src/traces.mjs` — collect run artifacts, redact secrets, upload to S3 `traces-raw`.
- `worker/src/evalCore.mjs` — thin adapter that wires `competition/runner.mjs` `runRun()` with live deps for a worker job (benchmark, submission dir, capped-key mint).
- `worker/test/*.test.mjs` — unit tests per module (pure functions + injected seams; no live AWS/Docker).
- `infra/worker/bootstrap.sh` — AMI/user_data bootstrap that installs and starts the daemon under a supervisor.
- `terraform/modules/worker-pool/main.tf` — add `user_data` to the launch template.

---

### Task 1: Scaffold the worker package

**Files:**
- Create: `worker/package.json`
- Create: `worker/src/index.mjs` (minimal entrypoint stub)
- Create: `worker/test/smoke.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: a runnable `node worker/src/index.mjs` that reads env and exits cleanly if unconfigured (for local test), and a test runner target.

- [ ] **Step 1: Write the failing test**

Create `worker/test/smoke.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { requiredEnv } from "../src/index.mjs";

test("requiredEnv lists the worker's mandatory env vars", () => {
  assert.deepEqual(
    requiredEnv(),
    ["ARENA_API_BASE", "INTERNAL_API_SECRET", "OPENROUTER_MANAGEMENT_KEY", "OVERLAY_BUCKET", "TRACES_RAW_BUCKET", "QUEUE_URL", "AWS_REGION"],
  );
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/smoke.test.mjs`
Expected: FAIL — cannot find module `../src/index.mjs` or `requiredEnv` is not exported.

- [ ] **Step 3: Write the package manifest and entrypoint stub**

Create `worker/package.json`:

```json
{
  "name": "@harness-arena/worker",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.mjs",
    "start": "node src/index.mjs"
  },
  "dependencies": {
    "@aws-sdk/client-s3": "^3.700.0",
    "@aws-sdk/client-sqs": "^3.700.0",
    "@aws-sdk/client-secrets-manager": "^3.700.0"
  }
}
```

Create `worker/src/index.mjs`:

```js
// Arena benchmark worker: SQS consumer that runs a submission via the competition/
// eval core and reports results to the API. Wired in later tasks.
export function requiredEnv() {
  return ["ARENA_API_BASE", "INTERNAL_API_SECRET", "OPENROUTER_MANAGEMENT_KEY", "OVERLAY_BUCKET", "TRACES_RAW_BUCKET", "QUEUE_URL", "AWS_REGION"];
}

export function loadWorkerEnv(source = process.env) {
  const missing = requiredEnv().filter((k) => !source[k]);
  if (missing.length) throw new Error(`worker missing env: ${missing.join(", ")}`);
  return Object.fromEntries(requiredEnv().map((k) => [k, source[k]]));
}

async function main() {
  const env = loadWorkerEnv();
  const { runLoop } = await import("./queue.mjs");
  await runLoop(env);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/smoke.test.mjs`
Expected: PASS.

- [ ] **Step 5: Add the worker to the root workspace**

Edit the repo-root `package.json` `workspaces` array to include `"worker"` (currently `["api","shared","cli"]`). Run `bun install` from the repo root.

Run: `grep -A5 '"workspaces"' package.json`
Expected: `worker` present in the array.

- [ ] **Step 6: Commit**

```bash
git add worker/package.json worker/src/index.mjs worker/test/smoke.test.mjs package.json bun.lock
git commit -m "feat(worker): scaffold worker package + env contract"
```

---

### Task 1b: Extend `GET /benchmark/:id` with the fields the worker needs (API prerequisite)

The worker (Tasks 8/9) needs the submission's **primary model name**, its **task {id, name} list**, and its **content_hash** to run the eval and map per-task results. `GET /benchmark/:id` (`api/src/routes/benchmark.ts:119-175`) currently returns `models: [{role, providerModelId}]` and no task names or hash. Add `primaryModelName`, `tasks: [{id, name}]`, and `contentHash` to the response so the worker is self-contained (no failing-closed placeholder). This is an additive, backward-compatible change.

**Files:**
- Modify: `api/src/routes/benchmark.ts` (the `GET /benchmark/:id` handler)
- Test: `api/test/benchmark-detail.test.ts` (add/extend a case asserting the new fields)

**Interfaces:**
- Consumes: existing schema — `benchmarkSubmissions.primaryProviderModelId` → `providerModels.name`; `benchmarkSubmissionTasks` → `benchmarkTasks.{id,name}`; `harnessConfigs.contentHash` via `benchmarkSubmissions.harnessConfigId`.
- Produces: `GET /benchmark/:id` response gains `primaryModelName: string`, `tasks: {id: string, name: string}[]`, `contentHash: string`. All existing fields unchanged.

- [ ] **Step 1: Write the failing test**

Add to `api/test/benchmark-detail.test.ts` (create if absent; follow the existing API test harness — check `api/test/` for the pattern that seeds a submission and calls the app, and reuse it):

```ts
import { expect, test } from "bun:test";
// Reuse the existing test harness that boots the app with a seeded submission.
// See the sibling benchmark route tests in api/test/ for `makeTestApp`/seed helpers.
import { seedSubmissionAndFetchDetail } from "./helpers/benchmark";

test("GET /benchmark/:id returns primaryModelName, tasks[{id,name}], contentHash", async () => {
  const { detail, seeded } = await seedSubmissionAndFetchDetail();
  expect(detail.primaryModelName).toBe(seeded.modelName);
  expect(Array.isArray(detail.tasks)).toBe(true);
  expect(detail.tasks[0]).toHaveProperty("id");
  expect(detail.tasks[0]).toHaveProperty("name");
  expect(typeof detail.contentHash).toBe("string");
  expect(detail.contentHash.length).toBeGreaterThan(0);
});
```

If no reusable helper exists, inline the seed using the same Drizzle inserts the existing `POST /benchmark` test path uses (a benchmark, provider model with a known `name`, harness+version, ranked variant with ≥1 task, then a submission + submission-tasks), then `GET /benchmark/:id` via `app.request`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `docker compose -f api/docker-compose.test.yml up -d && cd api && bun test test/benchmark-detail.test.ts`
Expected: FAIL — `primaryModelName`/`tasks`/`contentHash` are `undefined` on the response.

- [ ] **Step 3: Implement the added fields**

In `api/src/routes/benchmark.ts`, inside the `GET /benchmark/:id` handler, after loading `submission` (line 123), add queries and include the fields in the JSON response:

```ts
    const [primaryModel] = await db
      .select({ name: schema.providerModels.name })
      .from(schema.providerModels)
      .where(eq(schema.providerModels.id, submission.primaryProviderModelId))
      .limit(1);

    const taskRows = await db
      .select({ id: schema.benchmarkTasks.id, name: schema.benchmarkTasks.name })
      .from(schema.benchmarkSubmissionTasks)
      .innerJoin(schema.benchmarkTasks, eq(schema.benchmarkTasks.id, schema.benchmarkSubmissionTasks.taskId))
      .where(eq(schema.benchmarkSubmissionTasks.submissionId, id));

    const [cfg] = await db
      .select({ contentHash: schema.harnessConfigs.contentHash })
      .from(schema.harnessConfigs)
      .where(eq(schema.harnessConfigs.id, submission.harnessConfigId))
      .limit(1);
```

Then add `primaryModelName: primaryModel?.name ?? null`, `tasks: taskRows`, and `contentHash: cfg?.contentHash ?? null` to BOTH `c.json(...)` return objects in the handler (the early `!latest` return at line 143 and the final return at line 162), so the fields are always present regardless of run state.

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd api && bun test test/benchmark-detail.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full API suite (no regression)**

Run: `cd api && bun test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/routes/benchmark.ts api/test/benchmark-detail.test.ts
git commit -m "feat(api): expose primaryModelName, tasks[{id,name}], contentHash on GET /benchmark/:id (worker prerequisite)"
```

---

### Task 2: S3 overlay download → local submission dir

The API writes overlays to S3 under `overlays/<content_hash>/{instruction.md, skills/<n>.md, agents/<n>.md}` (`api/src/services/s3.ts`). The worker reconstructs a local dir that Harbor mounts as `PI_SUBMISSION_DIR`. The layout must match what the CLI assembles and what the pi agent expects (`AGENTS.md` = instruction, `skills/<n>/SKILL.md`, `agents/<n>.md`).

**Files:**
- Create: `worker/src/overlay.mjs`
- Create: `worker/test/overlay.test.mjs`

**Interfaces:**
- Consumes: an injected S3 "list+get" seam (so tests need no live S3).
- Produces: `reconstructOverlay({ s3get, s3list, bucket, contentHash, destDir }): Promise<{ dir: string, files: string[] }>` — writes `AGENTS.md`, `skills/<n>/SKILL.md`, `agents/<n>.md` under `destDir`.

- [ ] **Step 1: Write the failing test**

Create `worker/test/overlay.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconstructOverlay } from "../src/overlay.mjs";

test("reconstructOverlay writes AGENTS.md, skills/<n>/SKILL.md, agents/<n>.md", async () => {
  const keys = [
    "overlays/abc/instruction.md",
    "overlays/abc/skills/fast.md",
    "overlays/abc/agents/planner.md",
  ];
  const bodies = {
    "overlays/abc/instruction.md": "do the thing",
    "overlays/abc/skills/fast.md": "# fast skill",
    "overlays/abc/agents/planner.md": "planner agent",
  };
  const dest = mkdtempSync(join(tmpdir(), "ov-"));
  const out = await reconstructOverlay({
    s3list: async () => keys,
    s3get: async (k) => bodies[k],
    bucket: "b",
    contentHash: "abc",
    destDir: dest,
  });
  assert.equal(readFileSync(join(dest, "AGENTS.md"), "utf8"), "do the thing");
  assert.equal(readFileSync(join(dest, "skills/fast/SKILL.md"), "utf8"), "# fast skill");
  assert.equal(readFileSync(join(dest, "agents/planner.md"), "utf8"), "planner agent");
  assert.ok(out.files.includes(join(dest, "AGENTS.md")));
  assert.ok(existsSync(out.dir));
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/overlay.test.mjs`
Expected: FAIL — `../src/overlay.mjs` not found.

- [ ] **Step 3: Implement `reconstructOverlay`**

Create `worker/src/overlay.mjs`:

```js
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Rebuild the submission dir Harbor mounts (PI_SUBMISSION_DIR) from the S3 overlay
// the API wrote (api/src/services/s3.ts). instruction.md -> AGENTS.md;
// skills/<n>.md -> skills/<n>/SKILL.md; agents/<n>.md -> agents/<n>.md.
export async function reconstructOverlay({ s3list, s3get, bucket, contentHash, destDir }) {
  const prefix = `overlays/${contentHash}/`;
  const keys = await s3list(bucket, prefix);
  const files = [];
  const writeFile = (rel, body) => {
    const full = join(destDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
    files.push(full);
  };
  for (const key of keys) {
    const rel = key.slice(prefix.length);
    const body = await s3get(bucket, key);
    if (rel === "instruction.md") writeFile("AGENTS.md", body);
    else if (rel.startsWith("skills/") && rel.endsWith(".md")) {
      const name = rel.slice("skills/".length, -".md".length);
      writeFile(join("skills", name, "SKILL.md"), body);
    } else if (rel.startsWith("agents/") && rel.endsWith(".md")) {
      writeFile(join("agents", rel.slice("agents/".length)), body);
    }
  }
  return { dir: destDir, files: files.sort() };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/overlay.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add worker/src/overlay.mjs worker/test/overlay.test.mjs
git commit -m "feat(worker): reconstruct submission dir from S3 overlay"
```

---

### Task 3: Map a run-result to the `PATCH /internal/runs/:id` body + authenticated PATCH

`runRun()` returns the §7.1 run-result object (`competition/scoring/results.mjs:18` `buildRunResult`): `{ median_pass_count, median_billed_usd, trials:[{pass_vector, pass_count, billed_usd, generation_ids, input_tokens, output_tokens, cache_read_tokens}], validity:{voided, void_reason}, anomaly_flags }`. The API's `PATCH /internal/runs/:id` (`api/src/routes/internal.ts`) accepts `{ started?, completed?, taskRuns?, result?:{score,durationMs,costUsd,error,artifact}, taskResults?:[{taskId,score,...}], modelCosts?:[{providerModelId,costUsd,...}] }`.

**Files:**
- Create: `worker/src/report.mjs`
- Create: `worker/test/report.test.mjs`

**Interfaces:**
- Consumes: the run-result object from `runRun()`; a `taskId` resolver (task name → DB task id) — provided by the API config fetch (Task 5).
- Produces:
  - `toRunPatch(runResult, { taskIdByName }): object` — the PATCH body. `result.score` = `median_pass_count`; `result.costUsd` = `median_billed_usd`; `result.error` = void reason string when voided; `taskResults` derived from the median trial's `pass_vector` (score 1/0 per task); `completed: true`.
  - `patchRun({ apiBase, secret, runId, body, fetchImpl }): Promise<void>` — `PATCH ${apiBase}/internal/runs/${runId}` with header `x-internal-secret: <secret>`.

- [ ] **Step 1: Write the failing test**

Create `worker/test/report.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { toRunPatch, patchRun } from "../src/report.mjs";

const runResult = {
  median_pass_count: 2,
  median_billed_usd: 1.2345,
  trials: [{ pass_vector: { "task-a": true, "task-b": false }, pass_count: 1, billed_usd: 1.2345 }],
  validity: { voided: false },
  anomaly_flags: [],
};

test("toRunPatch maps score/cost/completion and per-task results", () => {
  const body = toRunPatch(runResult, { taskIdByName: { "task-a": "id-a", "task-b": "id-b" } });
  assert.equal(body.completed, true);
  assert.equal(body.result.score, 2);
  assert.equal(body.result.costUsd, "1.2345");
  assert.equal(body.result.error, undefined);
  const byId = Object.fromEntries(body.taskResults.map((t) => [t.taskId, t.score]));
  assert.equal(byId["id-a"], "1");
  assert.equal(byId["id-b"], "0");
});

test("toRunPatch surfaces the void reason as result.error", () => {
  const voided = { ...runResult, validity: { voided: true, void_reason: "run-failed" } };
  const body = toRunPatch(voided, { taskIdByName: {} });
  assert.equal(body.result.error, "run-failed");
});

test("patchRun sends the internal secret header", async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, status: 200 }; };
  await patchRun({ apiBase: "http://api", secret: "s3cr3t", runId: "r1", body: { completed: true }, fetchImpl });
  assert.equal(seen.url, "http://api/internal/runs/r1");
  assert.equal(seen.init.method, "PATCH");
  assert.equal(seen.init.headers["x-internal-secret"], "s3cr3t");
  assert.equal(seen.init.headers["content-type"], "application/json");
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/report.test.mjs`
Expected: FAIL — `../src/report.mjs` not found.

- [ ] **Step 3: Implement the mapper + PATCH**

Create `worker/src/report.mjs`:

```js
// Map the competition/ run-result object (buildRunResult, results.mjs) into the API's
// PATCH /internal/runs/:id body (api/src/routes/internal.ts) and send it.

// The median trial's pass_vector drives per-task results. For single-trial ranked
// runs (full/baseline, D14) trial[0] IS the run; pick trial[0] as the representative.
function representativeTrial(runResult) {
  return runResult.trials?.[0] ?? { pass_vector: {} };
}

export function toRunPatch(runResult, { taskIdByName }) {
  const voided = Boolean(runResult.validity?.voided);
  const reason = voided
    ? (typeof runResult.validity.void_reason === "string"
        ? runResult.validity.void_reason
        : JSON.stringify(runResult.validity.void_reason))
    : undefined;

  const trial = representativeTrial(runResult);
  const taskResults = [];
  for (const [name, passed] of Object.entries(trial.pass_vector ?? {})) {
    const taskId = taskIdByName[name];
    if (!taskId) continue; // unknown task name → skip (API rejects unknown taskIds)
    taskResults.push({ taskId, score: passed ? "1" : "0" });
  }

  return {
    completed: true,
    result: {
      score: runResult.median_pass_count,
      costUsd: String(runResult.median_billed_usd),
      error: reason,
    },
    taskResults,
  };
}

export async function patchRun({ apiBase, secret, runId, body, fetchImpl = fetch }) {
  const res = await fetchImpl(`${apiBase}/internal/runs/${runId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-internal-secret": secret },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PATCH /internal/runs/${runId} -> ${res.status}`);
}

export async function markStarted({ apiBase, secret, runId, fetchImpl = fetch }) {
  await patchRun({ apiBase, secret, runId, body: { started: true }, fetchImpl });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/report.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add worker/src/report.mjs worker/test/report.test.mjs
git commit -m "feat(worker): map run-result to internal PATCH body + authenticated report"
```

---

### Task 4: Trace redaction + S3 upload

Collect run artifacts and upload to S3 `traces-raw`, but redact any secret first (capped key, management key, provider creds) — spec WS-A A5 / deferred FU-1.

**Files:**
- Create: `worker/src/traces.mjs`
- Create: `worker/test/traces.test.mjs`

**Interfaces:**
- Consumes: a list of local file paths (from the run out dir); an injected S3 put seam; the set of secret values to redact.
- Produces:
  - `redact(text, secrets): string` — replaces every secret occurrence with `«REDACTED»`.
  - `uploadTraces({ s3put, bucket, contentHash, runId, files, secrets, readFileImpl }): Promise<string[]>` — uploads redacted file bodies under `traces-raw/<contentHash>/<runId>/<relpath>`; returns uploaded keys.

- [ ] **Step 1: Write the failing test**

Create `worker/test/traces.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, uploadTraces } from "../src/traces.mjs";

test("redact removes every secret occurrence", () => {
  const out = redact("key=sk-live-abc and again sk-live-abc end", ["sk-live-abc"]);
  assert.equal(out.includes("sk-live-abc"), false);
  assert.equal(out.match(/«REDACTED»/g).length, 2);
});

test("redact ignores empty/undefined secrets", () => {
  assert.equal(redact("hello", ["", undefined, null]), "hello");
});

test("uploadTraces redacts bodies and keys them under contentHash/runId", async () => {
  const puts = [];
  const keys = await uploadTraces({
    s3put: async (bucket, key, body) => { puts.push({ bucket, key, body }); },
    bucket: "traces-raw",
    contentHash: "abc",
    runId: "r1",
    files: ["/out/trial-0/result.json"],
    secrets: ["sk-live-secret"],
    readFileImpl: () => "cost with sk-live-secret inside",
  });
  assert.equal(puts.length, 1);
  assert.equal(puts[0].key, "traces-raw/abc/r1/trial-0/result.json");
  assert.equal(puts[0].body.includes("sk-live-secret"), false);
  assert.ok(keys[0].endsWith("trial-0/result.json"));
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/traces.test.mjs`
Expected: FAIL — `../src/traces.mjs` not found.

- [ ] **Step 3: Implement redaction + upload**

Create `worker/src/traces.mjs`:

```js
import { readFileSync } from "node:fs";

const MARKER = "«REDACTED»";

export function redact(text, secrets) {
  let out = text;
  for (const s of secrets) {
    if (!s || typeof s !== "string" || s.length < 4) continue; // skip empty/too-short
    out = out.split(s).join(MARKER);
  }
  return out;
}

// Key artifacts under traces-raw/<contentHash>/<runId>/<relpath-from-out-root>.
// The out root is inferred as the longest common leading path of `files`.
function relFrom(files, full) {
  // strip a leading "/out/<...>/" so the stored key is stable; use the path after
  // the trial marker if present, else the basename chain from the 2nd-last dir.
  const idx = full.indexOf("/trial-");
  if (idx >= 0) return full.slice(idx + 1); // "trial-0/result.json"
  return full.split("/").slice(-2).join("/");
}

export async function uploadTraces({ s3put, bucket, contentHash, runId, files, secrets, readFileImpl = (p) => readFileSync(p, "utf8") }) {
  const uploaded = [];
  for (const full of files) {
    const rel = relFrom(files, full);
    const key = `traces-raw/${contentHash}/${runId}/${rel}`;
    const body = redact(readFileImpl(full), secrets);
    await s3put(bucket, key, body);
    uploaded.push(key);
  }
  return uploaded;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/traces.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add worker/src/traces.mjs worker/test/traces.test.mjs
git commit -m "feat(worker): redact secrets from traces before S3 upload (FU-1)"
```

---

### Task 5: Eval-core adapter — wire `runRun()` for a worker job

Wrap `competition/runner.mjs` `runRun()` for the worker: build `config` via `loadConfig()`, run a `full` ranked terminal_bench job for the reconstructed submission dir, using the live OpenRouter mint/ledger deps. Fetch the submission's model/config + the benchmark task-id map from the API so `toRunPatch` (Task 3) can resolve task names → ids.

**Files:**
- Create: `worker/src/evalCore.mjs`
- Create: `worker/test/evalCore.test.mjs`

**Interfaces:**
- Consumes: `runRun`, `allTaskIds`, `liveDeps`-equivalent seams from `competition/runner.mjs`; `loadConfig` from `competition/scoring/config.mjs`; the reconstructed submission dir (Task 2).
- Produces: `runJob({ config, submissionDir, model, mgmtKey, outRoot, runDeps }): Promise<runResult>` — thin wrapper that calls `runRun({ config, type: "full", author: "_arena", submission: submissionDir, model, deps })` and returns the result object. `runDeps` is injectable for tests (defaults to the live Harbor/OpenRouter deps used by the CLI path).

- [ ] **Step 1: Write the failing test (injected deps, no Docker/key)**

Create `worker/test/evalCore.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { runJob } from "../src/evalCore.mjs";

// Minimal config stub matching the fields runRun/selectTasks/planFor read for a
// terminal_bench "full" run. Uses a tiny task set to keep the seam test fast.
const config = {
  benchmark: { active: "terminal_bench", dataset: "terminal-bench/terminal-bench-2-1", concurrency: 4 },
  models: { baseline_model: "z-ai/glm-5.2", allowlist: ["z-ai/glm-5.2"] },
  full: { tasks: ["task-a"], trials: 1, cap_usd: 10, concurrency: 16, agent_timeout_multiplier: 1, wall_timeout_seconds: 60, eligibility_bar: 1 },
  smoke: { tasks: ["task-a"], trials: 1, cap_usd: 1.5, gate: 1 },
  budget: { author_monthly_usd: 100 },
  pi: { version: "test", sha256: "x" },
};

test("runJob runs runRun with injected deps and returns a run-result", async () => {
  const runDeps = {
    now: () => "2026-07-21T00:00:00.000Z",
    startedAt: "2026-07-21T00:00:00.000Z",
    priorRuns: [],
    allTasks: ["task-a"],
    mint: async () => ({ key: "capped", hash: "h" }),
    del: async () => {},
    cost: async () => ({ usage: 1.5, byok_usage: 0 }),
    generations: async () => [{ id: "g1", model: "z-ai/glm-5.2", tokens_prompt: 10, tokens_completion: 5 }],
    runTrial: async () => ({ result: { results: [{ task_id: "task-a", passed: true }] }, generationIds: ["g1"] }),
  };
  const res = await runJob({ config, submissionDir: "/tmp/sub", model: "z-ai/glm-5.2", outRoot: "/tmp/out", runDeps });
  assert.equal(typeof res.median_pass_count, "number");
  assert.equal(res.run_type, "full");
});
```

Note: the exact `runTrial` return shape must satisfy `parseHarborResult` (`competition/scoring/harbor-results.mjs`). If the stub above does not parse, read `harbor-results.mjs` and adjust the stubbed `result` to the minimal shape `parseHarborResult` accepts (it returns `{passVector, passed, n_errors}`). Keep the stub minimal but valid.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/evalCore.test.mjs`
Expected: FAIL — `../src/evalCore.mjs` not found.

- [ ] **Step 3: Implement the adapter**

Create `worker/src/evalCore.mjs`:

```js
import { runRun } from "../../competition/runner.mjs";

// Run a single worker job through the shared orchestrator. `type` is always "full"
// (the ranked scored protocol) for a submission run; baseline is a separate WS-B path.
export async function runJob({ config, submissionDir, model, outRoot, runDeps }) {
  const deps = { ...runDeps };
  return runRun({
    config,
    type: "full",
    author: "_arena",         // worker runs are attributed to the submission, not a PR author
    submission: submissionDir,
    model,
    attempt: 1,
    deps,
  });
}
```

Note: the live (non-test) `runDeps` — real Harbor subprocess + OpenRouter mint/ledger — are constructed in Task 6 from the same building blocks `competition/runner.mjs` `liveDeps()` uses. `liveDeps` is not exported; Task 6 either (a) imports the individual seams (`mintKey`, `keyStatus`, `deleteKey`, `generationRecords` from `competition/scoring/openrouter.mjs`; `harborArgs`, `spawnWithTimeout`, `generationIdsFromHarborRun` from `competition/runner.mjs`) and composes them, or (b) adds an `export` to `liveDeps` in `runner.mjs`. Prefer (b): a one-line export keeps the worker DRY with the CLI path. See Task 6.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/evalCore.test.mjs`
Expected: PASS. If it fails on the `parseHarborResult` shape, fix the stub per the Step 1 note and re-run.

- [ ] **Step 5: Commit**

```bash
git add worker/src/evalCore.mjs worker/test/evalCore.test.mjs
git commit -m "feat(worker): eval-core adapter reusing competition/ runRun()"
```

---

### Task 6: Export and compose the live Harbor/OpenRouter deps for the worker

Make `liveDeps` reusable so the worker's live path is identical to the CLI's (DRY). Export it from `competition/runner.mjs` and have the worker build its `runDeps` from it, injecting the capped-key mint against the management key and pointing Harbor at the reconstructed submission dir.

**Files:**
- Modify: `competition/runner.mjs` (export `liveDeps`)
- Modify: `worker/src/evalCore.mjs` (default `runDeps` from `liveDeps` when not injected)
- Test: `competition/runner.test.mjs` (add an assertion that `liveDeps` is exported and shaped)

**Interfaces:**
- Consumes: `liveDeps({ mgmt, outRoot, concurrency, agentTimeoutMultiplier, wallTimeoutMs })` from `competition/runner.mjs`.
- Produces: `runJob` uses `liveDeps` when `runDeps` is absent, reading concurrency/timeout from `config.full`.

- [ ] **Step 1: Write the failing test**

Add to `competition/runner.test.mjs` (create the case; the file already tests runner internals):

```js
import { liveDeps } from "./runner.mjs";
test("liveDeps exposes the injectable run seams", () => {
  const d = liveDeps({ mgmt: "m", outRoot: "/tmp", concurrency: 16 });
  for (const k of ["now", "mint", "del", "cost", "generations", "runTrial"]) {
    assert.equal(typeof d[k], "function", `liveDeps.${k}`);
  }
});
```

Match the existing test file's import style (`node:test` / `node:assert`). If `competition/runner.test.mjs` does not exist under that exact name, create `competition/runner.livedeps.test.mjs` with the standard header.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test competition/runner.test.mjs` (or the new file)
Expected: FAIL — `liveDeps` is not exported.

- [ ] **Step 3: Export `liveDeps` and default it in the worker**

In `competition/runner.mjs`, change `function liveDeps(...)` (line 407) to `export function liveDeps(...)`. No other change.

In `worker/src/evalCore.mjs`, default `runDeps` from `liveDeps` when not injected:

```js
import { runRun, liveDeps } from "../../competition/runner.mjs";

export async function runJob({ config, submissionDir, model, outRoot, runDeps }) {
  const deps = runDeps ?? {
    ...liveDeps({
      mgmt: process.env.OPENROUTER_MANAGEMENT_KEY,
      outRoot,
      concurrency: config.full.concurrency,
      agentTimeoutMultiplier: config.full.agent_timeout_multiplier,
      wallTimeoutMs: config.full.wall_timeout_seconds * 1000,
    }),
    startedAt: new Date().toISOString(),
    priorRuns: [],
  };
  return runRun({ config, type: "full", author: "_arena", submission: submissionDir, model, attempt: 1, deps });
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test competition/runner.test.mjs worker/test/evalCore.test.mjs`
Expected: PASS (both the new export test and the injected-deps adapter test).

- [ ] **Step 5: Commit**

```bash
git add competition/runner.mjs worker/src/evalCore.mjs competition/runner.test.mjs
git commit -m "refactor(competition): export liveDeps so the worker reuses the CLI run path"
```

---

### Task 7: SQS consumer loop (the missing piece)

Long-poll the queue, process each `{submissionId, runId}` message end-to-end, delete on success, and let SQS redrive (maxReceiveCount 3 → DLQ) on failure. This is the daemon core.

**Files:**
- Create: `worker/src/queue.mjs`
- Create: `worker/test/queue.test.mjs`

**Interfaces:**
- Consumes: injected `receive`/`delete` seams (over `@aws-sdk/client-sqs`), and a `handleJob(job)` callback (the full pipeline, Task 8).
- Produces:
  - `pollOnce({ sqs, queueUrl, handle, deleteMessage, logger }): Promise<number>` — receive a batch, run `handle` per message, delete on success, return count processed.
  - `runLoop(env)` — construct clients + `handleJob`, loop `pollOnce` until `SIGTERM`.

- [ ] **Step 1: Write the failing test**

Create `worker/test/queue.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { pollOnce } from "../src/queue.mjs";

test("pollOnce handles then deletes a message on success", async () => {
  const deleted = [];
  const sqs = { receive: async () => [{ ReceiptHandle: "rh1", Body: JSON.stringify({ submissionId: "s1", runId: "r1" }) }] };
  const handled = [];
  const n = await pollOnce({
    sqs,
    queueUrl: "q",
    handle: async (job) => { handled.push(job); },
    deleteMessage: async (rh) => { deleted.push(rh); },
    logger: { info() {}, error() {} },
  });
  assert.equal(n, 1);
  assert.deepEqual(handled[0], { submissionId: "s1", runId: "r1" });
  assert.deepEqual(deleted, ["rh1"]);
});

test("pollOnce does NOT delete on handler failure (lets SQS redrive)", async () => {
  const deleted = [];
  const sqs = { receive: async () => [{ ReceiptHandle: "rh1", Body: JSON.stringify({ submissionId: "s1", runId: "r1" }) }] };
  const n = await pollOnce({
    sqs,
    queueUrl: "q",
    handle: async () => { throw new Error("boom"); },
    deleteMessage: async (rh) => { deleted.push(rh); },
    logger: { info() {}, error() {} },
  });
  assert.equal(n, 0);
  assert.deepEqual(deleted, []);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/queue.test.mjs`
Expected: FAIL — `../src/queue.mjs` not found.

- [ ] **Step 3: Implement the loop**

Create `worker/src/queue.mjs`:

```js
import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";

export async function pollOnce({ sqs, queueUrl, handle, deleteMessage, logger }) {
  const messages = await sqs.receive(queueUrl);
  let processed = 0;
  for (const m of messages) {
    let job;
    try {
      job = JSON.parse(m.Body);
    } catch (e) {
      logger.error(`skip unparseable message: ${e.message}`);
      await deleteMessage(m.ReceiptHandle); // poison JSON → drop, don't loop forever
      continue;
    }
    try {
      await handle(job);
      await deleteMessage(m.ReceiptHandle);
      processed += 1;
    } catch (e) {
      // Do NOT delete: SQS visibility timeout expires → redelivery → DLQ after maxReceiveCount.
      logger.error(`job ${job.runId} failed (will redrive): ${e.message}`);
    }
  }
  return processed;
}

function sdkSqs(region) {
  const client = new SQSClient({ region });
  return {
    async receive(queueUrl) {
      const out = await client.send(new ReceiveMessageCommand({
        QueueUrl: queueUrl, MaxNumberOfMessages: 1, WaitTimeSeconds: 20, VisibilityTimeout: 3600,
      }));
      return out.Messages ?? [];
    },
    async del(queueUrl, receiptHandle) {
      await client.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }));
    },
  };
}

export async function runLoop(env) {
  const client = sdkSqs(env.AWS_REGION);
  const { handleJob } = await import("./handle.mjs");
  const logger = { info: (m) => console.log(`[worker] ${m}`), error: (m) => console.error(`[worker] ${m}`) };
  let stop = false;
  process.on("SIGTERM", () => { stop = true; });
  process.on("SIGINT", () => { stop = true; });
  logger.info(`polling ${env.QUEUE_URL}`);
  while (!stop) {
    await pollOnce({
      sqs: { receive: (q) => client.receive(q) },
      queueUrl: env.QUEUE_URL,
      handle: (job) => handleJob(env, job),
      deleteMessage: (rh) => client.del(env.QUEUE_URL, rh),
      logger,
    });
  }
  logger.info("stopped");
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/queue.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add worker/src/queue.mjs worker/test/queue.test.mjs
git commit -m "feat(worker): SQS long-poll consumer loop (delete on success, redrive on failure)"
```

---

### Task 8: The end-to-end job handler

Compose the pieces: mark run started → fetch submission config + task-id map from the API → download overlay → run the eval core → upload redacted traces → report result. This is the `handleJob` invoked by the loop.

**Files:**
- Create: `worker/src/handle.mjs`
- Create: `worker/test/handle.test.mjs`

**Interfaces:**
- Consumes: `reconstructOverlay` (Task 2), `runJob` (Task 5/6), `toRunPatch`/`patchRun`/`markStarted` (Task 3), `uploadTraces` (Task 4); the API `GET /benchmark/:id` (submission model + tasksTotal) and `GET /benchmark/:id/config` (instruction/skills/agents/harness_version) — both public reads.
- Produces: `handleJob(env, job, seams?)` — runs the full pipeline for one `{submissionId, runId}`. `seams` injectable for tests.

- [ ] **Step 1: Write the failing test (fully injected)**

Create `worker/test/handle.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleJob } from "../src/handle.mjs";

test("handleJob runs the pipeline and reports a completed result", async () => {
  const calls = { started: 0, patched: null, uploaded: false, overlay: false, ran: false };
  const env = {
    ARENA_API_BASE: "http://api", INTERNAL_API_SECRET: "s", OPENROUTER_MANAGEMENT_KEY: "m",
    OVERLAY_BUCKET: "ov", TRACES_RAW_BUCKET: "tr", QUEUE_URL: "q", AWS_REGION: "us-east-1",
  };
  const seams = {
    getSubmission: async () => ({ model: "z-ai/glm-5.2", tasks: [{ id: "id-a", name: "task-a" }] }),
    markStarted: async () => { calls.started += 1; },
    reconstructOverlay: async () => { calls.overlay = true; return { dir: "/tmp/sub", files: ["/tmp/sub/AGENTS.md"] }; },
    loadConfig: () => ({ full: { concurrency: 16, agent_timeout_multiplier: 1, wall_timeout_seconds: 60 } }),
    runJob: async () => { calls.ran = true; return { median_pass_count: 1, median_billed_usd: 0.5, trials: [{ pass_vector: { "task-a": true } }], validity: { voided: false } }; },
    uploadTraces: async () => { calls.uploaded = true; return ["k"]; },
    patchRun: async ({ body }) => { calls.patched = body; },
    cappedKeyValue: () => "capped-key-value",
  };
  await handleJob(env, { submissionId: "s1", runId: "r1" }, seams);
  assert.equal(calls.started, 1);
  assert.ok(calls.overlay && calls.ran && calls.uploaded);
  assert.equal(calls.patched.completed, true);
  assert.equal(calls.patched.result.score, 1);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/handle.test.mjs`
Expected: FAIL — `../src/handle.mjs` not found.

- [ ] **Step 3: Implement the handler**

Create `worker/src/handle.mjs`:

```js
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconstructOverlay as defaultReconstruct } from "./overlay.mjs";
import { runJob as defaultRunJob } from "./evalCore.mjs";
import { markStarted as defaultMarkStarted, patchRun as defaultPatchRun, toRunPatch } from "./report.mjs";
import { uploadTraces as defaultUpload } from "./traces.mjs";

// Default seams reach the real API + AWS; tests inject fakes.
function defaultSeams(env) {
  return {
    getSubmission: async (id) => {
      // GET /benchmark/:id returns primaryModelName, tasks[{id,name}], contentHash
      // (added in Task 1b), so one fetch is sufficient.
      const meta = await fetch(`${env.ARENA_API_BASE}/benchmark/${id}`).then((r) => r.json());
      return { model: meta.primaryModelName, tasks: meta.tasks ?? [], contentHash: meta.contentHash };
    },
    markStarted: (args) => defaultMarkStarted(args),
    reconstructOverlay: defaultReconstruct,
    loadConfig: () => import("../../competition/scoring/config.mjs").then((m) => m.loadConfig()),
    runJob: defaultRunJob,
    uploadTraces: defaultUpload,
    patchRun: defaultPatchRun,
    cappedKeyValue: () => undefined, // set by runJob's mint; traces redact the mgmt key regardless
  };
}

export async function handleJob(env, job, seams) {
  const s = seams ?? defaultSeams(env);
  const { submissionId, runId } = job;

  await s.markStarted({ apiBase: env.ARENA_API_BASE, secret: env.INTERNAL_API_SECRET, runId });

  const sub = await s.getSubmission(submissionId);
  const taskIdByName = Object.fromEntries((sub.tasks ?? []).map((t) => [t.name, t.id]));

  const config = await s.loadConfig();
  const submissionDir = mkdtempSync(join(tmpdir(), `sub-${runId}-`));
  const outRoot = mkdtempSync(join(tmpdir(), `out-${runId}-`));

  // NOTE: content_hash for the overlay comes from the submission config; the API config
  // endpoint returns instruction/skills/agents — the hash is recomputed or returned.
  const contentHash = sub.contentHash ?? config.contentHash;
  const { files: overlayFiles } = await s.reconstructOverlay({
    bucket: env.OVERLAY_BUCKET, contentHash, destDir: submissionDir,
    s3list: env.__s3list, s3get: env.__s3get, // set by defaultSeams' S3 wiring (Task 9)
  });

  const runResult = await s.runJob({ config, submissionDir, model: sub.model, outRoot });

  const secrets = [env.OPENROUTER_MANAGEMENT_KEY, s.cappedKeyValue?.()].filter(Boolean);
  await s.uploadTraces({
    bucket: env.TRACES_RAW_BUCKET, contentHash, runId,
    files: [...overlayFiles, ...(runResult.__outFiles ?? [])], secrets,
    s3put: env.__s3put,
  });

  const body = toRunPatch(runResult, { taskIdByName });
  await s.patchRun({ apiBase: env.ARENA_API_BASE, secret: env.INTERNAL_API_SECRET, runId, body });
}
```

Note: the `env.__s3list/__s3get/__s3put` wiring and `getSubmission`'s exact field names are finalized in Task 9 (S3 client construction) and against the real API responses (`api/src/routes/benchmark.ts` `GET /benchmark/:id` returns `models` as `{role, providerModelId}`, not model names — Task 9 resolves names via the catalog or a small API addition tracked as a WS-E dependency). Keep the injected-seam test green; wire reals in Task 9.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test worker/test/handle.test.mjs`
Expected: PASS (fully injected).

- [ ] **Step 5: Commit**

```bash
git add worker/src/handle.mjs worker/test/handle.test.mjs
git commit -m "feat(worker): end-to-end job handler (overlay -> eval -> traces -> report)"
```

---

### Task 9: Wire real S3 clients + submission-model resolution

Replace the placeholder S3 seams in `handle.mjs` with real `@aws-sdk/client-s3` calls, and resolve the submission's primary model NAME (the API's `GET /benchmark/:id` returns `providerModelId`, not the name). Add the name resolution via the catalog or confirm the API returns it.

**Files:**
- Create: `worker/src/s3.mjs`
- Modify: `worker/src/handle.mjs` (use `worker/src/s3.mjs`; finalize `getSubmission`)
- Create: `worker/test/s3.test.mjs`

**Interfaces:**
- Consumes: `@aws-sdk/client-s3` (`ListObjectsV2Command`, `GetObjectCommand`, `PutObjectCommand`).
- Produces: `makeS3({ region })` → `{ list(bucket, prefix), get(bucket, key), put(bucket, key, body) }`.

- [ ] **Step 1: Write the failing test (mocked SDK send)**

Create `worker/test/s3.test.mjs`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeS3FromClient } from "../src/s3.mjs";

test("makeS3FromClient.list paginates keys", async () => {
  const pages = [
    { Contents: [{ Key: "a" }], IsTruncated: true, NextContinuationToken: "t" },
    { Contents: [{ Key: "b" }], IsTruncated: false },
  ];
  let i = 0;
  const client = { send: async () => pages[i++] };
  const s3 = makeS3FromClient(client);
  const keys = await s3.list("bucket", "overlays/abc/");
  assert.deepEqual(keys, ["a", "b"]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test worker/test/s3.test.mjs`
Expected: FAIL — `../src/s3.mjs` not found.

- [ ] **Step 3: Implement the S3 wrapper**

Create `worker/src/s3.mjs`:

```js
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

export function makeS3FromClient(client) {
  return {
    async list(bucket, prefix) {
      const keys = [];
      let token;
      do {
        const out = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of out.Contents ?? []) keys.push(o.Key);
        token = out.IsTruncated ? out.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    async get(bucket, key) {
      const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return await out.Body.transformToString();
    },
    async put(bucket, key, body) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
    },
  };
}

export function makeS3({ region }) {
  return makeS3FromClient(new S3Client({ region }));
}
```

- [ ] **Step 4: Finalize `handle.mjs` S3 + model wiring**

In `worker/src/handle.mjs`, construct `const s3 = makeS3({ region: env.AWS_REGION })` in `defaultSeams`, and pass `s3.list/s3.get` into `reconstructOverlay` and `s3.put` into `uploadTraces` (remove the `env.__s3*` placeholders). `getSubmission` reads `primaryModelName`, `tasks`, and `contentHash` directly from `GET /benchmark/:id` (added in Task 1b), so no id→name resolution or failing-closed path is needed. If `primaryModelName` is unexpectedly absent (e.g. an unmigrated API), throw a clear error so the job redrives rather than silently mis-scoring.

Concretely, set `getSubmission` to:

```js
getSubmission: async (id) => {
  const meta = await fetch(`${env.ARENA_API_BASE}/benchmark/${id}`).then((r) => r.json());
  if (!meta.primaryModelName) throw new Error(`submission ${id}: GET /benchmark/:id missing primaryModelName (API not migrated to Task 1b?)`);
  return { model: meta.primaryModelName, tasks: meta.tasks ?? [], contentHash: meta.contentHash };
},
```

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test worker/test/s3.test.mjs worker/test/handle.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add worker/src/s3.mjs worker/src/handle.mjs worker/test/s3.test.mjs
git commit -m "feat(worker): real S3 client wiring + submission model resolution"
```

---

### Task 10: AMI bootstrap + Terraform `user_data`

Bake the daemon into the worker AMI and start it via `user_data`. The AMI must contain Docker, Harbor, the vendored pi (`vendor/pi/pi.tgz`), the `agent/` adapter on `PYTHONPATH`, this repo's `competition/` + `worker/`, and Node. `user_data` fetches secrets from Secrets Manager, exports the env, and runs the daemon under systemd.

**Files:**
- Create: `infra/worker/bootstrap.sh`
- Create: `infra/worker/arena-worker.service` (systemd unit)
- Create: `infra/worker/README.md` (AMI bake steps)
- Modify: `terraform/modules/worker-pool/main.tf` (launch-template `user_data`)
- Modify: `terraform/modules/worker-pool/variables.tf` (add `queue_url`, `api_base`, `region`, secret arns)
- Modify: `terraform/environments/dev/main.tf` (pass them through)

**Interfaces:**
- Consumes: WS-F worker IAM (Secrets Manager read, SQS, S3); the AMI id via `worker_ami_ids`.
- Produces: an instance that, on boot, exports env from Secrets Manager and runs `node worker/src/index.mjs`.

- [ ] **Step 1: Write the systemd unit**

Create `infra/worker/arena-worker.service`:

```ini
[Unit]
Description=Arena benchmark worker
After=docker.service network-online.target
Requires=docker.service

[Service]
Type=simple
EnvironmentFile=/etc/arena-worker.env
WorkingDirectory=/opt/arena
ExecStart=/usr/bin/node worker/src/index.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

- [ ] **Step 2: Write the bootstrap (user_data) script**

Create `infra/worker/bootstrap.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
# Runs as EC2 user_data on a baked AMI (/opt/arena = this repo; docker/harbor/pi/node present).
REGION="__REGION__"
API_BASE="__API_BASE__"
QUEUE_URL="__QUEUE_URL__"
OVERLAY_BUCKET="__OVERLAY_BUCKET__"
TRACES_RAW_BUCKET="__TRACES_RAW_BUCKET__"
PREFIX="__SECRET_PREFIX__"   # e.g. harness-arena-dev

secret() {
  aws secretsmanager get-secret-value --region "$REGION" \
    --secret-id "${PREFIX}/$1" --query SecretString --output text
}

cat >/etc/arena-worker.env <<EOF
AWS_REGION=${REGION}
ARENA_API_BASE=${API_BASE}
QUEUE_URL=${QUEUE_URL}
OVERLAY_BUCKET=${OVERLAY_BUCKET}
TRACES_RAW_BUCKET=${TRACES_RAW_BUCKET}
INTERNAL_API_SECRET=$(secret INTERNAL_API_SECRET)
OPENROUTER_MANAGEMENT_KEY=$(secret OPENROUTER_MANAGEMENT_KEY)
EOF
chmod 600 /etc/arena-worker.env

systemctl daemon-reload
systemctl enable --now arena-worker.service
```

Note: `OPENROUTER_MANAGEMENT_KEY` must be added to the Secrets Manager set — extend WS-F Task 3's `app_secrets` list to include it (it is used by the worker only). Record this as a WS-F follow-up in the Self-Review.

- [ ] **Step 3: Write the AMI bake README**

Create `infra/worker/README.md` documenting the bake (Packer or manual): base Ubuntu → install Docker, Node 20+, Harbor, extract `vendor/pi/pi.tgz`, set `PYTHONPATH` to include `/opt/arena/agent`, copy the repo to `/opt/arena`, install `arena-worker.service`, `bun install`/`npm install` the worker deps. Output an AMI id → `worker_ami_ids.terminal_bench`.

- [ ] **Step 4: Add the launch-template `user_data` + variables**

In `terraform/modules/worker-pool/variables.tf`, add:

```hcl
variable "region" { type = string }
variable "api_base" { type = string }
variable "queue_url" { type = string }
variable "overlay_bucket" { type = string }
variable "traces_raw_bucket" { type = string }
variable "secret_prefix" { type = string }
```

In `terraform/modules/worker-pool/main.tf`, add to the `aws_launch_template` resource (after `vpc_security_group_ids`):

```hcl
  user_data = base64encode(replace(replace(replace(replace(replace(replace(
    file("${path.module}/../../../infra/worker/bootstrap.sh"),
    "__REGION__", var.region),
    "__API_BASE__", var.api_base),
    "__QUEUE_URL__", var.queue_url),
    "__OVERLAY_BUCKET__", var.overlay_bucket),
    "__TRACES_RAW_BUCKET__", var.traces_raw_bucket),
    "__SECRET_PREFIX__", var.secret_prefix))
```

- [ ] **Step 5: Wire the environment values**

In `terraform/environments/dev/main.tf`, extend the `worker_pool` module block:

```hcl
  region            = var.region
  api_base          = "http://${module.api.alb_dns_name}"
  queue_url         = "https://sqs.${var.region}.amazonaws.com/${data.aws_caller_identity.current.account_id}/${local.name_prefix}-${each.value}"
  overlay_bucket    = module.storage.overlay_bucket
  traces_raw_bucket = module.storage.traces_raw_bucket
  secret_prefix     = local.name_prefix
```

- [ ] **Step 6: Validate + format + lint**

Run:
```bash
terraform -chdir=terraform/environments/dev init -backend=false
terraform -chdir=terraform/environments/dev validate
terraform -chdir=terraform/environments/dev fmt -check -recursive ../..
cd terraform && tflint --recursive
```
Expected: valid, no fmt diff, no lint errors.

- [ ] **Step 7: Commit**

```bash
git add infra/worker terraform/modules/worker-pool terraform/environments/dev/main.tf
git commit -m "feat(worker/infra): AMI bootstrap + systemd unit + launch-template user_data"
```

---

### Task 11: Full worker verification sweep

**Files:** none modified. Verification only.

- [ ] **Step 1: Run the entire worker test suite**

Run: `cd worker && npm test`
Expected: all tests PASS (smoke, overlay, report, traces, evalCore, queue, handle, s3).

- [ ] **Step 2: Run the competition tests touched by the `liveDeps` export**

Run: `node --test competition/runner.test.mjs competition/scoring/*.test.mjs`
Expected: PASS (no regression from exporting `liveDeps`).

- [ ] **Step 3: Confirm the daemon boots and fails only on missing env (no AWS/Docker)**

Run: `node worker/src/index.mjs`
Expected: exits non-zero with `worker missing env: ...` (proves the entrypoint + env contract wire together). With a full fake env but no reachable AWS, it should attempt to poll and log a connection error — do not treat that as a plan failure.

- [ ] **Step 4: Terraform full-stack validate**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate`
Expected: valid.

- [ ] **Step 5: No commit (verification only)** unless a fix was required.

---

## Self-Review

**Spec coverage (WS-A A1–A7):**
- A1 (SQS consumer, receive→process→delete, redrive): Task 7. ✅
- A2 (fetch overlay from S3, reconstruct submission dir): Tasks 2 + 9. ✅
- A3 (invoke eval core reusing `runRun` + `scoring/*`, drop PR/results-JSON surface): Tasks 5 + 6 (reuse `runRun`/`liveDeps`; the worker never calls `writeRun` or touches `results/`). ✅
- A4 (report progress + final via `PATCH /internal/runs/:id` with `x-internal-secret`): Task 3 (mapper + auth) + Task 8 (`markStarted` + final `patchRun`). ✅
- A5 (upload traces to `traces-raw`, redact secrets — FU-1): Task 4 (redact) + Task 8 (upload). A planted secret is stripped (traces test asserts absence). ✅
- A6 (AMI bootstrap Docker+Harbor+pi + daemon, `user_data`, fill `worker_ami_ids`): Task 10 + WS-F Task 11 (AMI id wiring). ✅
- A7 (worker role overlay `s3:GetObject`): granted in WS-F Task 4 Step 3 (consumed here). ✅

**Placeholder scan:** The `env.__s3*` placeholders in Task 8 are explicitly finalized in Task 9 (documented), not left dangling. No "add error handling"/"write tests" placeholders — the handler fails closed (throws → redrive) on missing model, and redaction/void handling are implemented with tests.

**Type/name consistency:** `runResult` field names (`median_pass_count`, `median_billed_usd`, `trials[].pass_vector`, `validity.voided/void_reason`) match `competition/scoring/results.mjs:18-42`. PATCH body fields (`started`, `completed`, `result.{score,costUsd,error}`, `taskResults[].{taskId,score}`) match `api/src/routes/internal.ts:8-15`. `liveDeps` seam names (`now/mint/del/cost/generations/runTrial`) match `competition/runner.mjs:407-451`. Overlay layout (`AGENTS.md`, `skills/<n>/SKILL.md`, `agents/<n>.md`) matches `cli/src/assemble.ts` (per project memory) and the API overlay keys (`api/src/services/s3.ts`).

**Dependencies surfaced (must be reconciled in sibling workstreams):**
1. **API read-shape (RESOLVED in this plan):** `GET /benchmark/:id` is extended in **Task 1b** to return `primaryModelName`, `tasks:[{id,name}]`, and `contentHash`, so the worker is self-contained. No external dependency remains.
2. **`OPENROUTER_MANAGEMENT_KEY` in Secrets Manager (RESOLVED):** added to WS-F Task 3's `app_secrets` set (worker-only, not injected into the ECS API task), so the worker bootstrap (Task 10 Step 2) can read it. The worker role's Secrets Manager grant (WS-F Task 4) already covers all `secret_arns`.
3. **`content_hash` for overlay download (RESOLVED):** returned on `GET /benchmark/:id` via Task 1b.
4. **Baseline vs full**: this plan runs `type:"full"`. The baseline probe (WS-B B5) reuses `runJob` with a baseline type/cap — WS-B extends `runJob` rather than duplicating it.
