# Harness Arena — API + Infrastructure Design

**Status:** Draft for iteration
**Branch:** `spec/api-infra` (targets `api`, eventually merges to `main`)
**Scope:** API and declarative infrastructure only. CLI and UI are deliberately stubbed.

> This is a greenfield pivot. Existing APIs, DB, and infrastructure in the repo (Next.js UI, Neon/Drizzle read model, SSM/self-hosted-runner CI, `competition/`, `web/`, `legacy/`) are **not** carried forward and impose **no backwards-compatibility constraints**. Each of the four target components (CLI, UI, API, Infrastructure) is developed fresh.

---

## 1. Product Overview

Harness Arena lets users iterate on **harness improvements** through a local agent loop, then evaluate those improvements remotely by submitting them to a benchmark. A "harness improvement" is a user-authored overlay — a `CLAUDE.md`-style instruction plus a set of skills — applied on top of a pinned version of a bare coding agent (e.g. Claude Code, pi).

The full target system has four components:

- **CLI** — local agent loop; submits benchmark runs to the API. *(Out of scope this branch.)*
- **UI** — shows a user's own submissions/performance and a global leaderboard. *(Out of scope this branch.)*
- **API** — Hono/TypeScript server, OpenAPI-compatible, horizontally scalable. *(In scope.)*
- **Infrastructure** — Terraform on AWS, driven entirely by CI. *(In scope.)*

This document specifies the **API** and **Infrastructure** only. It defines the data model, routes, execution architecture, and AWS resources they depend on.

---

## 2. Architecture Overview

```
   CLI / UI
      │  (GitHub OAuth session/JWT for UI; OAuth device-code OR API key for CLI)
      ▼
 ┌─────────────────────────────┐
 │  Hono API (ECS Fargate)     │  stateless, horizontally scaled behind an ALB
 │  - OpenAPI (zod-openapi)    │
 └─────────────────────────────┘
      │            │                    │
      │ writes     │ upload overlay     │ enqueue job
      ▼            ▼                    ▼
 Aurora PG    S3 (config blobs)   SQS (per-benchmark queue)
 (Drizzle)                              │
                                        ▼  target-tracking on queue depth
                          ┌───────────────────────────────┐
                          │  per-benchmark EC2 ASG         │  own AMI + cached artifacts
                          │  supervisor daemon polls SQS   │
                          │  runs benchmark in Docker      │
                          └───────────────────────────────┘
                                   │                │
                        stream traces to S3    report progress/results
                                   ▼                ▼
                               S3 (traces)   internal API route → Aurora PG
```

**Execution model:** queue + worker agents. The API is stateless and never blocks on benchmark execution. It persists a submission, uploads the config overlay, and enqueues a job. Per-benchmark EC2 pools poll their queue, run the benchmark, stream traces to S3, and report results back through an authenticated internal API route. The API owns all DB writes.

**Why queue + workers:** decouples a stateless, horizontally scalable API from long-running (minutes-to-hours) benchmark work; lets each benchmark's pool autoscale independently on demand; honors the hard constraint that instances cannot be shared across benchmarks (each pool has a benchmark-specific AMI with cached artifacts).

### Component boundaries

| Unit | Responsibility | Depends on |
|------|----------------|------------|
| Hono API | HTTP surface, auth, validation, DB writes, job enqueue, S3 config upload | Aurora, S3, SQS |
| Worker supervisor | poll queue, run benchmark, stream traces, report results | SQS, S3, internal API |
| Terraform IaC | provision & wire all AWS resources | AWS, CI |

---

## 3. Data Model (Aurora PostgreSQL, Drizzle ORM)

Relationships inferred from the draft schema, refined during design. TypeScript-style types below are illustrative; the authoritative schema is the Drizzle definition to be written during implementation.

### 3.1 Identity & catalog

```ts
type User = {
  id: string;
  name: string;
  username: string;      // GitHub login — the identity the leaderboard ranks by
  pfp: string;
  profile_url: string;
  attrs: jsonb;
  created_at: timestamp;
  deleted: boolean;
};

// CLI programmatic auth. OAuth covers the UI; API keys + OAuth device-code cover the CLI.
type ApiKey = {
  id: string;
  user_id: string;       // FK -> User
  name: string;          // user-facing label
  hashed_key: string;    // store only a hash (e.g. SHA-256) of the token
  prefix: string;        // short non-secret prefix for display/lookup
  created_at: timestamp;
  last_used_at: timestamp | null;
  revoked: boolean;
};

type ModelCreator = { id: string; name: string; display_url: string };
type Model = { id: string; name: string; creator: string /* FK -> ModelCreator */ };
type Provider = { id: string; name: string };
type ProviderModel = {
  id: string;
  provider_id: string;   // FK -> Provider
  model_id: string;      // FK -> Model
  name: string;
};
type ProviderModelApiCost = {
  id: string;
  provider_model_id: string; // FK -> ProviderModel (inferred)
  input_m: int;              // cost per million input tokens
  output_m: int;
  cache_read_m: int;
  cache_write_m: int;
  currency: string;
};
```

### 3.2 Harness

A **Harness** is a bare coding-agent tool. A **VersionedHarness** is a pinned version of that tool (e.g. `pi@0.80.9`) with **no** user customization. The user's customization (`instruction` + `skills`) is a separate first-class **HarnessConfig** overlay applied on top of a specific versioned harness.

```ts
type Harness = { id: string; name: string; display_url: string };

type VersionedHarness = {
  id: string;
  harness_id: string;    // FK -> Harness
  version: string;       // pinned version label (e.g. "0.80.9")
  latest: boolean;       // at most ONE row per harness_id may have latest=true
};
// Enforced by a PARTIAL UNIQUE INDEX:
//   CREATE UNIQUE INDEX ON versioned_harness (harness_id) WHERE latest = true;

// User overlay applied on top of a specific versioned harness.
type HarnessConfig = {
  id: string;
  versioned_harness_id: string; // FK -> VersionedHarness (the pinned agent this overlay targets)
  instruction: string;          // CLAUDE.md-style content (also mirrored to S3 by content_hash)
  skills: jsonb;                // { skill_name: content } (also mirrored to S3 by content_hash)
  content_hash: string;         // hash over (instruction + skills); dedup + leaderboard filter key
  created_at: timestamp;
};
```

**Storage of overlay content:** the raw `instruction` and each skill body are uploaded to S3, keyed by `content_hash`. The DB row holds the content itself for query/display convenience *and* the hash used to dedup identical configs and to filter the leaderboard by `instruction`/`skills`. Identical overlays (same `content_hash`) for the same `versioned_harness_id` reuse the existing row.

### 3.3 Benchmarks, variants, tasks

```ts
type Benchmark = {
  id: string;
  name: string;
  display_url: string;
  research_url: string;
  github_url: string;
};

type BenchmarkTaskCategory = { id: string; name: string };

type BenchmarkTask = {
  id: string;
  benchmark_id: string;   // FK -> Benchmark
  category_id: string;    // FK -> BenchmarkTaskCategory
  name: string;
};

// A named subset of a benchmark's tasks (e.g. "sm", "md", "full", "text_only").
// `variant` replaces the earlier `size` concept: it is a named task subset,
// not strictly a count-based scale.
type BenchmarkVariant = {
  id: string;
  benchmark_id: string;   // FK -> Benchmark
  name: string;           // "sm" | "md" | "full" | "text_only" | ...
  is_ranked: boolean;     // only ranked variants count toward the ranked leaderboard
};

// Resolves a variant to its concrete task set.
type BenchmarkVariantTask = {
  variant_id: string;     // FK -> BenchmarkVariant
  task_id: string;        // FK -> BenchmarkTask
  // PK (variant_id, task_id)
};
```

### 3.4 Submissions, runs, results

A **BenchmarkSubmission** is one evaluation of one harness config against one benchmark variant with one provider-model. It is the leaderboard unit. `versioned_harness_id` is **not** stored on the submission — it is reached via `harness_config_id -> versioned_harness_id` (single source of truth).

```ts
type BenchmarkSubmission = {
  id: string;
  user_id: string;            // FK -> User
  benchmark_id: string;       // FK -> Benchmark
  provider_model_id: string;  // FK -> ProviderModel
  harness_config_id: string;  // FK -> HarnessConfig  (versioned harness reached via this)
  variant_id: string;         // FK -> BenchmarkVariant
  created_at: timestamp;
};

// Which tasks are in scope for this submission (materialized from the variant's task set).
type BenchmarkSubmissionTask = {
  id: string;
  submission_id: string;      // FK -> BenchmarkSubmission
  task_id: string;            // FK -> BenchmarkTask
};

type BenchmarkRun = {
  id: string;
  submission_id: string;      // FK -> BenchmarkSubmission
  started_at: timestamp | null;
  completed_at: timestamp | null;
  // lifecycle state derived from timestamps + explicit status (see §4.3)
};

type BenchmarkTaskRun = {
  id: string;
  run_id: string;             // FK -> BenchmarkRun
  started_at: timestamp | null;
  completed_at: timestamp | null;
  artifact: string;           // S3 key/URL to the task trace
};

// Aggregate result for a submission. Carries denormalized ordering columns.
type BenchmarkResult = {
  id: string;
  benchmark_id: string;       // FK -> Benchmark
  submission_id: string;      // FK -> BenchmarkSubmission
  score: string;              // aggregate score (e.g. median pass rate)
  duration_ms: int;           // denormalized run duration for order_by=time
  cost_usd: numeric;          // denormalized total billed cost for order_by=cost
  error: string | null;
  artifact: string;           // S3 key/URL to the aggregate trace
};

type BenchmarkTaskResult = {
  id: string;
  result_id: string;          // FK -> BenchmarkResult
  task_id: string;            // FK -> BenchmarkTask
  score: string;              // per-task score
  duration_ms: int;           // per-task duration
  cost_usd: numeric;          // per-task billed cost
  error: string | null;
  artifact: string;           // S3 key/URL to per-task trace
};
```

### 3.5 Indexing for the leaderboard

To support filtering + ordering on `GET /benchmark` (see §4.2):

- `BenchmarkResult`: indexes on `(score)`, `(duration_ms)`, `(cost_usd)`, and `(benchmark_id)`.
- `HarnessConfig`: index on `(content_hash)` for instruction/skills filtering.
- `BenchmarkSubmission`: indexes on `(user_id)`, `(provider_model_id)`, `(variant_id)`, `(harness_config_id)`.
- Join path for `harness_version` filter: `BenchmarkSubmission.harness_config_id -> HarnessConfig.versioned_harness_id -> VersionedHarness.version`.

### 3.6 Storage sizing heuristic

Row-level run metadata is small (single-digit KB per run at the aggregate level; per-task rows add tens of KB for a full variant). The bulk of storage is **full traces in S3**, not RDS rows.

Sizing method (to be filled with measured numbers during implementation):

```
rds_bytes_per_run   ≈ (result rows + task_result rows + run/task_run rows) × avg_row_bytes
s3_bytes_per_run    ≈ Σ per-task trace sizes + aggregate trace
daily_ingest_rds    ≈ runs_per_day × rds_bytes_per_run
daily_ingest_s3     ≈ runs_per_day × s3_bytes_per_run
```

- **Aurora**: Serverless v2 storage autoscales; size ACU floor/ceiling to `daily_ingest_rds × retention` plus read load headroom.
- **S3**: apply lifecycle policies (e.g. transition traces to Infrequent Access / Glacier after N days) sized against `daily_ingest_s3`.

> **Action for implementation:** measure real per-run RDS row bytes and per-run S3 trace bytes from a representative run before setting Aurora ACU bounds and S3 lifecycle thresholds. Prior committed run JSON (single-digit KB) is a floor, not the full-trace figure.

---

## 4. API (Hono, TypeScript, OpenAPI)

Stateless Hono server using `@hono/zod-openapi` (Zod schemas double as request/response validation and the OpenAPI document). Deployed as containers on ECS Fargate behind an ALB; horizontally scalable.

### 4.1 Authentication

- **UI:** GitHub OAuth web flow. `POST /auth/github` (initiate) + callback establish a session/JWT carrying the verified GitHub identity, mapped to a `User` row.
- **CLI:** two options, both resolving to the same `User`:
  - **OAuth device-code flow** — CLI obtains a short-lived JWT via GitHub device authorization.
  - **API key** — user-generated long-lived token (`ApiKey`), sent as `Authorization: Bearer <key>`. The API looks up by `prefix`, verifies against `hashed_key`, updates `last_used_at`, rejects if `revoked`.

Endpoints:

- `POST /auth/github` — initiate OAuth (web).
- `GET  /auth/github/callback` — OAuth callback → session/JWT.
- `POST /auth/device` — begin device-code flow (CLI).
- `POST /auth/device/token` — poll/exchange device code for JWT (CLI).
- `POST /auth/keys` — create an API key (authenticated). Returns the raw key **once**.
- `GET  /auth/keys` — list caller's API keys (metadata only).
- `DELETE /auth/keys/:id` — revoke an API key.

### 4.2 Benchmark routes

**`POST /benchmark`** — create and enqueue a benchmark run.

Request body:

```jsonc
{
  "benchmark": "benchmark_name",     // resolves -> Benchmark
  "model": "model_name",             // resolves -> ProviderModel
  "harness": "harness_name",         // resolves -> Harness
  "harness_version": "0.80.9",       // OPTIONAL; if unset, use the VersionedHarness with latest=true
  "variant": "full",                 // resolves -> BenchmarkVariant (was `size`)
  "instruction": "claude_md_content",
  "skills": { "skill_name": "skill_content" }
}
```

Behavior:
1. Authenticate caller → `User`.
2. Resolve `benchmark`, `model`, `harness`. Resolve `harness_version` to a `VersionedHarness`; if absent, use the `latest=true` row for that harness.
3. Compute `content_hash` over `instruction + skills`. Upsert `HarnessConfig` for `(versioned_harness_id, content_hash)`; upload raw overlay bodies to S3 keyed by hash.
4. Resolve `variant` → `BenchmarkVariant`; materialize `BenchmarkSubmissionTask` rows from `BenchmarkVariantTask`.
5. Create `BenchmarkSubmission` + `BenchmarkRun` (state `queued`).
6. Enqueue a job onto the benchmark's SQS queue.
7. Return `{ id }` (the submission id) + `201`.

**`GET /benchmark/:id`** — single submission detail (combined status + result).

Returns lifecycle `state` (`queued | provisioning | running | completed | failed`), progress (`tasks_done`, `tasks_total`), aggregate `BenchmarkResult` (score, duration, cost) when available, per-task `BenchmarkTaskResult` summaries, and S3 artifact URLs. Result fields are `null`/omitted until the run completes.

**`GET /benchmark`** — the leaderboard collection (filterable + orderable + paginated). Replaces the separate `/leaderboard` route.

Query parameters:

| Param | Effect |
|-------|--------|
| `username` | filter by `User.username` |
| `model` | filter by `ProviderModel` |
| `harness` | filter by `Harness` |
| `harness_version` | filter by `VersionedHarness.version` (join via HarnessConfig) |
| `variant` | filter by `BenchmarkVariant.name` |
| `instruction` | filter by instruction content (via `HarnessConfig.content_hash`) |
| `skills` | filter by skills content (via `HarnessConfig.content_hash`) |
| `order_by` | `score` \| `time` \| `cost` (maps to `BenchmarkResult.{score, duration_ms, cost_usd}`) |
| `asc` | boolean; ascending when true, descending otherwise |
| `limit`, `offset` | pagination |

Ranking is computed on-read from Aurora using the denormalized `BenchmarkResult` columns and the indexes in §3.5. Only submissions whose variant `is_ranked = true` appear in the ranked ordering. No separate materialized leaderboard store initially.

### 4.3 Internal (worker) routes

Worker-only, scoped auth (IAM-derived or queue-scoped token; not user OAuth/API keys).

- `PATCH /internal/runs/:id` — report lifecycle transitions, per-task progress, per-task results (writes `BenchmarkTaskRun`/`BenchmarkTaskResult`), and final aggregate (`BenchmarkResult` incl. `duration_ms`, `cost_usd`), plus S3 artifact keys.

The API owns and validates all DB writes; workers never write the DB directly.

### 4.4 OpenAPI

All routes are described with `@hono/zod-openapi`; the server exposes `/openapi.json` and (optionally) a docs UI. Zod schemas are the single source for validation and the spec.

---

## 5. Infrastructure (Terraform, AWS, CI-driven)

All infrastructure is declarative Terraform, applied exclusively through CI (GitHub Actions). No manual console changes; no imperative SSM provisioning as the source of truth.

### 5.1 Resources

- **VPC** — public + private subnets across AZs, NAT gateway for private egress.
- **Aurora PostgreSQL Serverless v2** — cluster in private subnets; autoscaling ACUs; credentials in Secrets Manager; accessed only from the API and internal-route writers.
- **S3** —
  - `traces` bucket: full benchmark run + local iteration-loop trace logs (artifact columns reference these).
  - `harness-config` bucket: raw `instruction`/`skills` overlay bodies keyed by `content_hash`.
  - Lifecycle policies per §3.6.
- **SQS** — one queue per benchmark (job dispatch). *(Cost flagged — see §7.)*
- **ECS Fargate + ALB** — the stateless Hono API; service autoscaling on CPU / request count; ALB terminates TLS.
- **Per-benchmark EC2 Auto Scaling Groups** — one ASG per benchmark, each with a benchmark-specific AMI/launch template holding cached artifacts. Target-tracking autoscaling on the benchmark's SQS queue depth. Runs the supervisor daemon that polls SQS, executes the benchmark in Docker, streams traces to S3, and calls the internal API. Enforces "no instance sharing across benchmarks."
- **IAM** — least-privilege roles: API task role (Aurora connect, S3 config read/write, SQS send), worker instance role (SQS receive/delete, S3 traces write, internal API auth), CI deploy role.
- **Secrets Manager** — GitHub OAuth client id/secret, DB credentials, internal API signing secret.
- **CloudWatch** — logs and metrics for API, workers; alarms feed scaling and ops visibility.

### 5.2 Terraform layout

```
infra/terraform/
  modules/
    network/          # VPC, subnets, NAT
    database/         # Aurora Serverless v2
    storage/          # S3 buckets + lifecycle
    queue/            # SQS per-benchmark queues
    api/              # ECS Fargate service + ALB
    worker-pool/      # per-benchmark EC2 ASG + launch template (parameterized by benchmark)
    iam/              # roles/policies
  environments/
    <env>/            # root module composing the above per environment
```

Remote state in S3 with DynamoDB state locking.

### 5.3 CI-driven deployment

GitHub Actions:
- On PR: `terraform fmt -check`, `terraform validate`, `terraform plan` (posted for review).
- On merge to the target branch: `terraform apply` using the CI deploy role.
- API image build/push and ECS service update on API code changes.
- Per-benchmark AMI build pipeline (packer or equivalent) feeding the `worker-pool` launch templates.

---

## 6. Out of Scope (stubbed)

- **CLI** — local agent iteration loop; auth via device-code or API key; `POST /benchmark` submission; trace upload. *To be specified separately.*
- **UI** — user submission views + global leaderboard, consuming the API. *To be specified separately.*

---

## 7. Open Questions / Discussion Topics

1. **SQS cost.** Per-benchmark SQS queues may be more expensive than desired at scale. Alternatives to evaluate: a DB-backed job queue (poll Aurora), EventBridge, or SNS fan-out. Decision deferred.
2. **Result write-back latency.** Synchronous internal-API writes may slow benchmarks that wait on DB acknowledgement. Consider async/queued write-back (worker fire-and-forget into a write buffer/queue drained by the API or an ingestion consumer) so execution never blocks on persistence. Decision deferred.
3. **Aurora ACU bounds & S3 lifecycle thresholds.** Must be set from measured per-run RDS row bytes and S3 trace bytes (§3.6) before production sizing.
4. **Provider/model cost currency & scale.** `ProviderModelApiCost` uses integer per-million fields; confirm units and precision (e.g. micro-dollars) during schema implementation.

---

## 8. Decisions Log (from brainstorming)

- Drop the `/submission` route; `/benchmark` is the single submission surface.
- `size` → `variant`: a **named task subset** (`sm`, `md`, `full`, `text_only`, …), modeled as `BenchmarkVariant` + `BenchmarkVariantTask`, with `is_ranked`.
- `Harness` = bare agent tool; `VersionedHarness` = pinned version (no customization) with a `latest` boolean (partial-unique per `harness_id`).
- User overlay (`instruction` + `skills`) is a first-class `HarnessConfig` referencing `versioned_harness_id`; raw bodies in S3, `content_hash` for dedup + leaderboard filtering.
- `BenchmarkSubmission` drops `versioned_harness_id` (reached via `harness_config_id`).
- Merge `/status` + `/result` into `GET /benchmark/:id`.
- Remove `/leaderboard`; `GET /benchmark` (collection) is the filterable/orderable leaderboard, `GET /benchmark/:id` is detail.
- `GET /benchmark` supports `order_by (score|time|cost)`, `asc`, and `harness_version`; `score`/`duration_ms`/`cost_usd` are denormalized onto `BenchmarkResult` and per-task onto `BenchmarkTaskResult`.
- Execution: queue + worker agents; per-benchmark EC2 ASG scaling on SQS depth.
- Workers report via authenticated internal API; API owns all DB writes.
- Compute: Hono on ECS Fargate + ALB; Aurora PostgreSQL Serverless v2 + Drizzle; full IaC in Terraform driven by CI.
- Auth: GitHub OAuth for UI; API keys **and** OAuth device-code for CLI.
