# Harness Arena — API + Infrastructure Design

**Status:** Final — API + Infrastructure design complete (three implementation-time confirmations remain in §7)
**Branch:** `spec/api-infra` (targets `api`, eventually merges to `main`)
**Scope:** API and declarative infrastructure only. The UI is noted but not designed here.

> This is a greenfield pivot. Existing APIs, DB, and infrastructure in the repo (Next.js UI, Neon/Drizzle read model, SSM/self-hosted-runner CI, `competition/`, `web/`, `legacy/`) are **not** carried forward and impose **no backwards-compatibility constraints**. Each target component is developed fresh.

---

## 1. Product Overview

Harness Arena lets users iterate on **harness improvements**, then evaluate those improvements remotely by submitting them to a benchmark. A "harness improvement" is a user-authored overlay — a `CLAUDE.md`-style instruction plus a set of skills — applied on top of a pinned version of a bare coding agent (e.g. Claude Code, pi).

This document specifies two components:

- **API** — Hono/TypeScript server, OpenAPI-compatible, horizontally scalable. *(In scope.)*
- **Infrastructure** — Terraform on AWS, driven entirely by CI. *(In scope.)*

A **UI** consumes the API (§6). It is not designed in this document. Programmatic/automated clients also consume the API via the auth surface in §4.1; their own design is out of scope here.

This document defines the data model, routes, execution architecture, and AWS resources the API and Infrastructure depend on.

---

## 2. Architecture Overview

```
   UI / programmatic clients
      │  (GitHub OAuth session/JWT for UI; OAuth device-code OR API key for programmatic clients)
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

**Execution model:** queue + worker agents. The API is stateless and never blocks on benchmark execution. It persists a submission, uploads the config overlay, and enqueues a job. Per-benchmark EC2 pools poll their queue, run the benchmark, stream full-fidelity traces to S3 (which doubles as the training corpus, §3.6), and report metadata back **batched fire-and-forget** through an authenticated internal API route. The API owns all DB writes.

**Why queue + workers:** decouples a stateless, horizontally scalable API from long-running (minutes-to-hours) benchmark work; lets each benchmark's pool autoscale independently on demand; honors the hard constraint that instances cannot be shared across benchmarks (each pool has a benchmark-specific AMI with cached artifacts).

### Component boundaries

| Unit | Responsibility | Depends on |
|------|----------------|------------|
| Hono API | HTTP surface, auth, validation, DB writes, job enqueue, S3 config upload | Aurora, S3, SQS |
| Worker supervisor | poll queue, run benchmark, stream traces, report results | SQS, S3, internal API |
| Terraform IaC | provision & wire all AWS resources | AWS, CI |

---

## 3. Data Model (Aurora PostgreSQL, Drizzle ORM)

Relationships inferred from the draft schema and refined during design. The SQL DDL below is the authoritative model (PostgreSQL dialect); the Drizzle definitions written during implementation must match it. All ids are `uuid` primary keys defaulting to `gen_random_uuid()`; timestamps are `timestamptz`. Foreign keys use `RESTRICT` on delete for catalog references and `CASCADE` for owned child rows (noted per table).

### 3.1 Identity & catalog

```sql
CREATE TABLE "user" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL,
  username     text        NOT NULL UNIQUE,   -- GitHub login; the identity the leaderboard ranks by
  pfp          text,
  profile_url  text,
  attrs        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  training_consent_version text,              -- ToS version accepted (null = not yet consented)
  training_consent_at      timestamptz,       -- when consent was granted
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted      boolean     NOT NULL DEFAULT false
);

-- Programmatic auth. OAuth covers the UI; API keys + OAuth device-code cover programmatic/automated clients.
CREATE TABLE api_key (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name         text        NOT NULL,                    -- user-facing label
  hashed_key   text        NOT NULL,                    -- store only a hash (e.g. SHA-256) of the token
  prefix       text        NOT NULL UNIQUE,             -- short non-secret prefix for display/lookup
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked      boolean     NOT NULL DEFAULT false
);
CREATE INDEX api_key_user_id_idx ON api_key (user_id);

CREATE TABLE model_creator (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL,
  display_url  text
);

CREATE TABLE model (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL,
  creator_id   uuid        NOT NULL REFERENCES model_creator(id) ON DELETE RESTRICT
);
CREATE INDEX model_creator_id_idx ON model (creator_id);

CREATE TABLE provider (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL
);

CREATE TABLE provider_model (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id  uuid        NOT NULL REFERENCES provider(id) ON DELETE RESTRICT,
  model_id     uuid        NOT NULL REFERENCES model(id)    ON DELETE RESTRICT,
  name         text        NOT NULL,
  UNIQUE (provider_id, model_id)
);
CREATE INDEX provider_model_provider_id_idx ON provider_model (provider_id);
CREATE INDEX provider_model_model_id_idx    ON provider_model (model_id);

-- Cost schedule for a provider_model. `*_m` columns are cost per million tokens
-- expressed in the smallest unit of `currency` (see §7 open question on units/precision).
CREATE TABLE provider_model_api_cost (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_model_id uuid   NOT NULL REFERENCES provider_model(id) ON DELETE CASCADE,
  input_m           integer NOT NULL,
  output_m          integer NOT NULL,
  cache_read_m      integer NOT NULL,
  cache_write_m     integer NOT NULL,
  currency          text    NOT NULL
);
CREATE INDEX provider_model_api_cost_provider_model_id_idx ON provider_model_api_cost (provider_model_id);
```

### 3.2 Harness

A **Harness** is a bare coding-agent tool. A **VersionedHarness** is a pinned version of that tool (e.g. `pi@0.80.9`) with **no** user customization. The user's customization (`instruction` + `skills`) is a separate first-class **HarnessConfig** overlay applied on top of a specific versioned harness.

```sql
CREATE TABLE harness (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL UNIQUE,
  display_url  text
);

CREATE TABLE versioned_harness (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  harness_id   uuid        NOT NULL REFERENCES harness(id) ON DELETE CASCADE,
  version      text        NOT NULL,           -- pinned version label (e.g. "0.80.9")
  latest       boolean     NOT NULL DEFAULT false,
  UNIQUE (harness_id, version)
);
-- At most ONE row per harness_id may have latest = true:
CREATE UNIQUE INDEX versioned_harness_one_latest_idx
  ON versioned_harness (harness_id) WHERE latest = true;

-- User overlay applied on top of a specific versioned harness.
CREATE TABLE harness_config (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  versioned_harness_id uuid        NOT NULL REFERENCES versioned_harness(id) ON DELETE RESTRICT,
  instruction          text        NOT NULL,   -- CLAUDE.md/AGENTS.md-style content (also mirrored to S3 by content_hash)
  skills               jsonb       NOT NULL DEFAULT '{}'::jsonb, -- { skill_name: content } (mirrored to S3)
  agents               jsonb       NOT NULL DEFAULT '{}'::jsonb, -- { agent_name: raw_agent_definition_body } (mirrored to S3)
  content_hash         text        NOT NULL,   -- hash over (instruction + skills + agents); dedup + leaderboard filter key
  created_at           timestamptz NOT NULL DEFAULT now(),
  -- Identical overlays for the same versioned harness reuse one row:
  UNIQUE (versioned_harness_id, content_hash)
);
CREATE INDEX harness_config_content_hash_idx ON harness_config (content_hash);
CREATE INDEX harness_config_versioned_harness_id_idx ON harness_config (versioned_harness_id);
```

**Storage of overlay content:** the raw `instruction`, each skill body, and each **agent-definition** body are uploaded to S3, keyed by `content_hash` (`overlays/<hash>/instruction.md`, `overlays/<hash>/skills/<name>.md`, `overlays/<hash>/agents/<name>.md`). The DB row holds the content itself for query/display convenience *and* the hash used to dedup identical configs and to filter the leaderboard. Identical overlays (same `content_hash`) for the same `versioned_harness_id` reuse the existing row.

**Agent definitions (multi-agent overlays).** A harness such as **opencode** supports *agent definitions* — a primary agent that delegates to named subagents at runtime (opencode's Task tool). Each definition is an overlay file (`.opencode/agents/<name>.md`) with its own frontmatter (model, prompt, permissions, temperature, …), analogous to how a skill is a `SKILL.md` file. These are captured verbatim in the `agents` map — a **third overlay category** parallel to `skills`, not folded into it, because agent definitions carry distinct semantics (notably a per-agent `model`). The harness **tool + version is still singular** (`versioned_harness_id`); multi-agent behavior lives entirely in the overlay, so no change to the harness/versioned-harness model is needed. The models referenced across these definitions are what make a submission **multi-model** (see §3.4).

### 3.3 Benchmarks, variants, tasks

```sql
CREATE TABLE benchmark (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL UNIQUE,
  display_url  text,
  research_url text,
  github_url   text
);

CREATE TABLE benchmark_task_category (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text        NOT NULL
);

CREATE TABLE benchmark_task (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  benchmark_id uuid        NOT NULL REFERENCES benchmark(id) ON DELETE CASCADE,
  category_id  uuid        REFERENCES benchmark_task_category(id) ON DELETE SET NULL,
  name         text        NOT NULL,
  UNIQUE (benchmark_id, name)
);
CREATE INDEX benchmark_task_benchmark_id_idx ON benchmark_task (benchmark_id);
CREATE INDEX benchmark_task_category_id_idx  ON benchmark_task (category_id);

-- A named subset of a benchmark's tasks (e.g. "sm", "md", "full", "text_only").
-- `variant` replaces the earlier `size` concept: a named task subset, not a count-based scale.
CREATE TABLE benchmark_variant (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  benchmark_id uuid        NOT NULL REFERENCES benchmark(id) ON DELETE CASCADE,
  name         text        NOT NULL,           -- "sm" | "md" | "full" | "text_only" | ...
  is_ranked    boolean     NOT NULL DEFAULT false, -- only ranked variants count toward the ranked leaderboard
  UNIQUE (benchmark_id, name)
);
CREATE INDEX benchmark_variant_benchmark_id_idx ON benchmark_variant (benchmark_id);

-- Resolves a variant to its concrete task set (M:N between variant and task).
CREATE TABLE benchmark_variant_task (
  variant_id   uuid        NOT NULL REFERENCES benchmark_variant(id) ON DELETE CASCADE,
  task_id      uuid        NOT NULL REFERENCES benchmark_task(id)    ON DELETE CASCADE,
  PRIMARY KEY (variant_id, task_id)
);
CREATE INDEX benchmark_variant_task_task_id_idx ON benchmark_variant_task (task_id);
```

### 3.4 Submissions, runs, results

A **BenchmarkSubmission** is one evaluation of one harness config against one benchmark variant. It is the leaderboard unit. `versioned_harness_id` is **not** stored on the submission — it is reached via `harness_config_id -> versioned_harness_id` (single source of truth).

**Models are multi-valued.** A single submission can span **several provider-models** — a multi-agent overlay (§3.2) may pin a different model per agent definition (e.g. planner=haiku, builder=sonnet). The submission therefore carries:
- a scalar **`primary_provider_model_id`** (the primary agent's model) — indexed, and the value the leaderboard ranks/filters by (`?model=`);
- a **`benchmark_submission_model`** join listing **every** distinct model used, including the primary, each tagged with its `role` (`'primary'` or the agent name). This is derived by the API from the harness config's agent definitions at submission time (§4.2), not passed explicitly by the client.

```sql
CREATE TABLE benchmark_submission (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   uuid        NOT NULL REFERENCES "user"(id)            ON DELETE RESTRICT,
  benchmark_id              uuid        NOT NULL REFERENCES benchmark(id)         ON DELETE RESTRICT,
  primary_provider_model_id uuid        NOT NULL REFERENCES provider_model(id)    ON DELETE RESTRICT, -- primary agent's model; leaderboard ranking key
  harness_config_id         uuid        NOT NULL REFERENCES harness_config(id)    ON DELETE RESTRICT, -- versioned harness reached via this
  variant_id                uuid        NOT NULL REFERENCES benchmark_variant(id) ON DELETE RESTRICT,
  created_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX benchmark_submission_user_id_idx                   ON benchmark_submission (user_id);
CREATE INDEX benchmark_submission_benchmark_id_idx              ON benchmark_submission (benchmark_id);
CREATE INDEX benchmark_submission_primary_provider_model_id_idx ON benchmark_submission (primary_provider_model_id);
CREATE INDEX benchmark_submission_harness_config_id_idx         ON benchmark_submission (harness_config_id);
CREATE INDEX benchmark_submission_variant_id_idx                ON benchmark_submission (variant_id);

-- Every model used by a submission (primary + one per agent definition that pins a model).
-- Derived by the API from the harness config's agent definitions at submission time.
CREATE TABLE benchmark_submission_model (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id     uuid        NOT NULL REFERENCES benchmark_submission(id) ON DELETE CASCADE,
  provider_model_id uuid        NOT NULL REFERENCES provider_model(id)       ON DELETE RESTRICT,
  role              text        NOT NULL,   -- 'primary' or the agent-definition name (e.g. 'reviewer')
  UNIQUE (submission_id, provider_model_id, role)
);
CREATE INDEX benchmark_submission_model_submission_id_idx     ON benchmark_submission_model (submission_id);
CREATE INDEX benchmark_submission_model_provider_model_id_idx ON benchmark_submission_model (provider_model_id);

-- Which tasks are in scope for this submission (materialized from the variant's task set).
CREATE TABLE benchmark_submission_task (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid        NOT NULL REFERENCES benchmark_submission(id) ON DELETE CASCADE,
  task_id       uuid        NOT NULL REFERENCES benchmark_task(id)       ON DELETE RESTRICT,
  UNIQUE (submission_id, task_id)
);
CREATE INDEX benchmark_submission_task_submission_id_idx ON benchmark_submission_task (submission_id);

CREATE TABLE benchmark_run (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid        NOT NULL REFERENCES benchmark_submission(id) ON DELETE CASCADE,
  started_at    timestamptz,
  completed_at  timestamptz
  -- lifecycle state derived from timestamps + explicit status (see §4.2/§4.3)
);
CREATE INDEX benchmark_run_submission_id_idx ON benchmark_run (submission_id, completed_at);

CREATE TABLE benchmark_task_run (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid        NOT NULL REFERENCES benchmark_run(id)  ON DELETE CASCADE,
  task_id      uuid        NOT NULL REFERENCES benchmark_task(id) ON DELETE RESTRICT,
  started_at   timestamptz,
  completed_at timestamptz,
  artifact     text                                              -- S3 key/URL to the task trace
);
CREATE INDEX benchmark_task_run_run_id_idx ON benchmark_task_run (run_id);

-- Aggregate result for a single run. Retries produce new runs, hence new results;
-- the leaderboard picks the best/latest run's result per submission at query time.
CREATE TABLE benchmark_result (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        uuid          NOT NULL REFERENCES benchmark_run(id) ON DELETE CASCADE,
  score         numeric,                    -- aggregate score (e.g. median pass rate)
  duration_ms   bigint,                     -- denormalized run duration for order_by=time
  cost_usd      numeric(12,6),              -- denormalized total billed cost for order_by=cost
  error         text,
  artifact      text,                       -- S3 key/URL to the aggregate trace
  UNIQUE (run_id)                           -- one aggregate result per run
);
CREATE INDEX benchmark_result_score_idx        ON benchmark_result (score);
CREATE INDEX benchmark_result_duration_ms_idx  ON benchmark_result (duration_ms);
CREATE INDEX benchmark_result_cost_usd_idx     ON benchmark_result (cost_usd);

CREATE TABLE benchmark_task_result (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id    uuid        NOT NULL REFERENCES benchmark_result(id) ON DELETE CASCADE,
  task_id      uuid        NOT NULL REFERENCES benchmark_task(id)   ON DELETE RESTRICT,
  score        numeric,                     -- per-task score
  duration_ms  bigint,                      -- per-task duration
  cost_usd     numeric(12,6),               -- per-task billed cost
  error        text,
  artifact     text,                        -- S3 key/URL to per-task trace
  UNIQUE (result_id, task_id)
);
CREATE INDEX benchmark_task_result_result_id_idx ON benchmark_task_result (result_id);
CREATE INDEX benchmark_task_result_task_id_idx    ON benchmark_task_result (task_id);

-- Per-model cost/token breakdown for a run's aggregate result (multi-model runs).
-- benchmark_result.cost_usd remains the rolled-up total (used by order_by=cost);
-- this table decomposes that total across the models the run actually used.
CREATE TABLE benchmark_result_model_cost (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id         uuid        NOT NULL REFERENCES benchmark_result(id) ON DELETE CASCADE,
  provider_model_id uuid        NOT NULL REFERENCES provider_model(id)   ON DELETE RESTRICT,
  cost_usd          numeric(12,6),
  input_tokens      bigint,
  output_tokens     bigint,
  cache_read_tokens bigint,
  UNIQUE (result_id, provider_model_id)
);
CREATE INDEX benchmark_result_model_cost_result_id_idx        ON benchmark_result_model_cost (result_id);
CREATE INDEX benchmark_result_model_cost_provider_model_id_idx ON benchmark_result_model_cost (provider_model_id);
```

### 3.5 Indexing for the leaderboard

Indexes are declared inline in the DDL above. The ones that serve `GET /benchmark` (§4.2) filtering + ordering:

- `benchmark_result`: `(score)`, `(duration_ms)`, `(cost_usd)` — ordering by `order_by=score|time|cost`.
- `harness_config`: `(content_hash)` — instruction/skills/agents filtering.
- `benchmark_submission`: `(user_id)`, `(primary_provider_model_id)`, `(variant_id)`, `(harness_config_id)` — filter joins.
- `benchmark_submission_model`: `(submission_id)`, `(provider_model_id)` — the `?uses_model=` filter (any-role model match, §4.2).
- Join paths:
  - `?model=` filter (primary): `benchmark_submission.primary_provider_model_id -> provider_model`.
  - `?uses_model=` filter (any role): `benchmark_submission.id -> benchmark_submission_model.provider_model_id`.
  - `harness_version` filter: `benchmark_submission.harness_config_id -> harness_config.versioned_harness_id -> versioned_harness.version`.
  - result → submission → benchmark: `benchmark_result.run_id -> benchmark_run.submission_id -> benchmark_submission.benchmark_id`.
- Because a submission can have multiple runs (retries), the leaderboard selects the best/latest run's `benchmark_result` per submission before ordering (e.g. via a window function or a correlated subquery on `benchmark_run.completed_at`).

### 3.6 Storage sizing & throughput

Two stores scale very differently. **RDS row metadata is negligible; S3 traces are the cost driver.** Traces are also the **training corpus** (§5.1), so they are kept at full fidelity — no truncation/sampling of transcript content.

**Assumptions** (from `docs/benchmark-cost-survey.md`, traced runs): full coding-agent (pi/Claude-Code-style) ≈ **2M input tokens/task** across ~92 LLM calls; lean scaffold/HB harness ≈ 70–140K tokens/task; **up to 30× per-task token variance across runs**. Transcript on disk ≈ 6 bytes/token (JSON request/response bodies + tool I/O), gzip ~4× → **~1.5 bytes/token stored**. RDS ≈ per-task rows × ~700 B incl. index overhead (blobs are S3 pointers, not inline).

**Per-run outcome (by agent profile × variant):**

| Scenario | Tasks | Tokens/task | S3 raw/run | S3 stored/run | RDS/run |
|---|---|---|---|---|---|
| TB smoke, lean | 16 | ~110K | ~11 MB | **~3 MB** | ~20 KB |
| TB full, lean | 32 | ~110K | ~22 MB | **~5 MB** | ~50 KB |
| **TB full, full coding-agent** | 32 | ~2M | ~380 MB | **~95 MB** | ~50 KB |
| HB full, lean | 104 | ~110K | ~40 MB | **~10 MB** | ~150 KB |
| **HB full, full coding-agent** | 104 | ~2M | ~1.2 GB | **~300 MB** | ~150 KB |

Planning midpoint for a real (full-coding-agent) TB-full run: **~100 MB stored in S3, ~50 KB in RDS**.

**Aggregate throughput at the target of ~1,000 runs/day:**

| Store | Metric | Value |
|---|---|---|
| S3 | all-lean floor (~5 MB/run) | ~5 GB/day · ~150 GB/mo · ~1.8 TB/yr |
| S3 | **mixed midpoint (~100 MB/run)** | **~100 GB/day · ~3 TB/mo · ~36 TB/yr** |
| S3 | all-heavy ceiling (~300 MB/run) | ~300 GB/day · ~9 TB/mo · ~110 TB/yr |
| RDS | rows/day | ~70k–210k (per-task tables dominate) |
| RDS | storage | ~50–150 MB/day · ~20–55 GB/yr |

**Conclusions:**
- **RDS storage is a rounding error** (tens of GB/year). Size Aurora Serverless v2 ACUs for **leaderboard read/query concurrency**, not ingest volume.
- **S3 is the cost center:** ~3 TB/month midpoint, ~9 TB/month ceiling. Traces feed training, so they stay warm (Standard-IA, DuckDB/Athena-queryable) for a bounded window, then transition to Glacier Deep Archive (§3.7). At the midpoint, standing storage climbs ~$70/TB/mo of warm data — retention window is the dominant cost lever.
- The 30× token variance means per-run size is tail-dominated; provision against the ceiling, not the mean.

> **Action for implementation:** confirm these figures against a representative full-fidelity run (real token counts + stored Parquet bytes) before finalizing S3 lifecycle thresholds and the corpus partition layout. The prior committed run JSON (single-digit KB) is the *aggregate metadata* floor, not the trace figure.

### 3.7 Trace corpus layout (training data)

Traces are stored as the **training corpus**, laid out for both cheap selection queries and full-fidelity training loads.

- **Format — Parquet, one row per task-run.** Flat metadata columns (`run_id`, `task_id`, `submission_id`, `benchmark`, `variant`, `primary_provider_model`, `models_used` (list of `role:model`), `harness`, `harness_version`, `content_hash`, `score`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `duration_ms`, `cost_usd`, `started_at`, `completed_at`, `consent_version`) **plus a verbatim `trace_json` column** holding the complete (redacted) transcript (all LLM request/response bodies + tool I/O). `models_used` records the multi-model composition (§3.4) for corpus-level filtering; `content_hash` covers the full overlay including agent definitions. The transcript is stored **as-is in a single column** — *not* shredded into rigid nested columns — to preserve fidelity and tolerate trace-shape drift across agents/providers. `consent_version` stamps the ToS version under which the row was ingested, for row-level provenance. Parquet + zstd compression supersedes the earlier gzip assumption (sizing in §3.6 still holds as an upper bound).
- **Partitioning — Hive-style** `s3://<traces-bucket>/corpus/benchmark=<name>/date=<YYYY-MM-DD>/…parquet`. Enables partition pruning + column projection so a selection query scans only the partitions/columns it needs.
- **Query — DuckDB-first.** Query the Parquet directly from S3 via DuckDB `httpfs` (`read_parquet('s3://…/benchmark=terminal_bench/date=2026-*/**/*.parquet')`): filter on metadata columns cheaply (S3 GET cost only, no per-query engine fee), then read `trace_json` for the selected rows to train. **Glue Data Catalog + Athena are optional** — the identical Parquet files are Athena-queryable if managed shared SQL is later wanted — and are **not provisioned in v1 Terraform**.
- **Selection pattern:** query metadata columns → get matching rows (which already carry the `trace_json`, or a pointer if the transcript is offloaded to a sidecar object for very large traces) → feed to the training loader.

### 3.8 Trace ingestion, redaction & consent

A raw trace does not enter the corpus directly. It passes through an ingestion pipeline first:

1. **Worker → raw staging.** The worker streams the raw trace to a private `raw`/staging S3 prefix (not the queryable corpus).
2. **Secret scan + in-place redaction.** An automated scanner (regex + entropy, detect-secrets/gitleaks-style) runs over the raw trace. Matches (API keys, tokens, credentials, `.env` contents in terminal output) are **redacted in place** — replaced with a `[REDACTED:<type>]` token — and each redaction is logged for audit.
3. **Quarantine.** A trace with unremovable/structural secret leakage is **quarantined** for review, not corpus-ingested.
4. **Consent gate.** Ingestion checks the submitting `user` has `training_consent_version`/`training_consent_at` set. If not consented, the trace is retained **metadata-only** (RDS rows + raw staging under normal retention) and is **not** written to the training corpus.
5. **Corpus write.** Clean, consented, redacted traces are written as Parquet rows (§3.7) with `consent_version` stamped, into the partitioned corpus.

**Consent model:** users accept training use via **Terms of Service at signup / first submission** (required for API-key issuance). Acceptance records `training_consent_version` + `training_consent_at` on the `user` row; each corpus row is additionally stamped with `consent_version` for row-level provenance/auditability. Participation without consent is allowed but yields metadata-only retention (no corpus contribution).

**Capture scope — what "all traces" means:**

- **Benchmark-run traces (in scope, fully captured).** Every task-run on a worker produces a complete, verbatim transcript (all LLM request/response bodies + tool I/O), streamed to `traces-raw` and — after redaction + consent gating — written to the corpus one row per task-run. Nothing is truncated or sampled (§3.6, §3.7). Per-task S3 artifact keys are also recorded on `benchmark_task_run.artifact` / `benchmark_task_result.artifact`, so each task's trace is individually addressable.
- **Deliberate exception.** Traces from users **without** recorded consent are captured to staging but retained **metadata-only** and never written to the training corpus (step 4 above). So "capture all traces" means *capture all runs; keep-for-training only the consented, redacted ones.*
- **Ingestion is source-agnostic.** The pipeline (staging bucket → redaction → consent gate → corpus) does not assume traces originate only from benchmark workers; any authenticated producer can upload to `traces-raw` and traverse the same path. Additional trace sources are out of scope for this document.

---

## 4. API (Hono, TypeScript, OpenAPI)

Stateless Hono server using `@hono/zod-openapi` (Zod schemas double as request/response validation and the OpenAPI document). Deployed as containers on ECS Fargate behind an ALB; horizontally scalable.

### 4.1 Authentication

- **UI:** GitHub OAuth web flow. `POST /auth/github` (initiate) + callback establish a session/JWT carrying the verified GitHub identity, mapped to a `User` row.
- **Programmatic clients:** two options, both resolving to the same `User`:
  - **OAuth device-code flow** — a headless client obtains a short-lived JWT via GitHub device authorization.
  - **API key** — user-generated long-lived token (`ApiKey`), sent as `Authorization: Bearer <key>`. The API looks up by `prefix`, verifies against `hashed_key`, updates `last_used_at`, rejects if `revoked`.

Endpoints:

- `POST /auth/github` — initiate OAuth (web).
- `GET  /auth/github/callback` — OAuth callback → session/JWT.
- `POST /auth/device` — begin device-code flow (programmatic clients).
- `POST /auth/device/token` — poll/exchange device code for JWT (programmatic clients).
- `POST /auth/keys` — create an API key (authenticated). Returns the raw key **once**.
- `GET  /auth/keys` — list caller's API keys (metadata only).
- `DELETE /auth/keys/:id` — revoke an API key.

### 4.2 Benchmark routes

**`POST /benchmark`** — create and enqueue a benchmark run.

Request body:

```jsonc
{
  "benchmark": "benchmark_name",     // resolves -> Benchmark
  "model": "model_name",             // resolves -> ProviderModel; the PRIMARY agent's model
  "harness": "harness_name",         // resolves -> Harness
  "harness_version": "0.80.9",       // OPTIONAL; if unset, use the VersionedHarness with latest=true
  "variant": "full",                 // resolves -> BenchmarkVariant (was `size`)
  "instruction": "claude_md_content",
  "skills": { "skill_name": "skill_content" },
  "agents": { "reviewer": "raw_agent_definition_body" } // OPTIONAL; opencode-style agent definitions
}
```

Behavior:
1. Authenticate caller → `User`.
2. Resolve `benchmark`, `model` (→ the primary `ProviderModel`), `harness`. Resolve `harness_version` to a `VersionedHarness`; if absent, use the `latest=true` row for that harness.
3. Compute `content_hash` over `instruction + skills + agents`. Upsert `HarnessConfig` for `(versioned_harness_id, content_hash)`; upload raw overlay bodies (instruction, each skill, each agent definition) to S3 keyed by hash.
4. **Resolve the model set.** Parse each agent definition in `agents` for a pinned model reference; resolve each distinct referenced model to a `ProviderModel`. An agent definition that names an **unknown** model → `400`. The resulting set = the primary model (role `'primary'`) plus one entry per agent definition that pins a model (role = agent name).
5. Resolve `variant` → `BenchmarkVariant`; materialize `BenchmarkSubmissionTask` rows from `BenchmarkVariantTask`.
6. Create `BenchmarkSubmission` (with `primary_provider_model_id`) + the `BenchmarkSubmissionModel` rows from step 4 + a `BenchmarkRun` (state `queued`).
7. Enqueue a job onto the benchmark's SQS queue.
8. Return `{ id }` (the submission id) + `201`.

> Model derivation is by design (§3.4): the client sends only the primary `model`; every other model is discovered from the overlay's agent definitions so the recorded model set cannot drift from the config that actually ran.

**`GET /benchmark/:id`** — single submission detail (combined status + result).

Returns lifecycle `state` (`queued | provisioning | running | completed | failed`) and progress (`tasks_done`, `tasks_total`) for the submission's latest run, the aggregate `benchmark_result` (score, duration, total cost) of the best/latest run when available, the **per-model cost breakdown** (`benchmark_result_model_cost`) and the submission's **model set** (`benchmark_submission_model`, with roles), per-task `benchmark_task_result` summaries, and S3 artifact URLs. Because a submission can have multiple runs (retries), the response reflects the latest run; prior attempts remain queryable per `benchmark_run`. Result fields are `null`/omitted until a run completes.

**`GET /benchmark`** — the leaderboard collection (filterable + orderable + paginated). Replaces the separate `/leaderboard` route.

Query parameters:

| Param | Effect |
|-------|--------|
| `username` | filter by `User.username` |
| `model` | filter by the submission's **primary** model (`BenchmarkSubmission.primary_provider_model_id`) |
| `uses_model` | filter to submissions that used the model in **any** role (join `BenchmarkSubmissionModel`) |
| `harness` | filter by `Harness` |
| `harness_version` | filter by `VersionedHarness.version` (join via HarnessConfig) |
| `variant` | filter by `BenchmarkVariant.name` |
| `instruction` | filter by instruction content (via `HarnessConfig.content_hash`) |
| `skills` | filter by skills content (via `HarnessConfig.content_hash`) |
| `agents` | filter by agent-definition content (via `HarnessConfig.content_hash`) |
| `order_by` | `score` \| `time` \| `cost` (maps to `BenchmarkResult.{score, duration_ms, cost_usd}`) |
| `asc` | boolean; ascending when true, descending otherwise |
| `limit`, `offset` | pagination |

Ranking is computed on-read from Aurora using the denormalized `BenchmarkResult` columns and the indexes in §3.5. Only submissions whose variant `is_ranked = true` appear in the ranked ordering. No separate materialized leaderboard store initially.

### 4.3 Internal (worker) routes

Worker-only, scoped auth (IAM-derived or queue-scoped token; not user OAuth/API keys).

- `PATCH /internal/runs/:id` — report lifecycle transitions, per-task progress, per-task results (writes `BenchmarkTaskRun`/`BenchmarkTaskResult`), the final aggregate (`BenchmarkResult` incl. `duration_ms`, rolled-up `cost_usd`), the **per-model cost/token breakdown** (writes `BenchmarkResultModelCost`, one row per model the run used), plus S3 artifact keys.

**Write-back model:** workers stream full trace bytes to S3 directly (never through the API). Metadata updates are **batched and reported fire-and-forget** to this route so the benchmark loop never blocks on a DB commit; the worker retries transient failures with backoff. The API owns and validates all DB writes; workers never write the DB directly.

### 4.4 OpenAPI

All routes are described with `@hono/zod-openapi`; the server exposes `/openapi.json` and (optionally) a docs UI. Zod schemas are the single source for validation and the spec.

---

## 5. Infrastructure (Terraform, AWS, CI-driven)

All infrastructure is declarative Terraform, applied exclusively through CI (GitHub Actions). No manual console changes; no imperative SSM provisioning as the source of truth.

### 5.1 Resources

- **VPC** — public + private subnets across AZs, NAT gateway for private egress.
- **Aurora PostgreSQL Serverless v2** — cluster in private subnets; autoscaling ACUs; credentials in Secrets Manager; accessed only from the API and internal-route writers.
- **S3** —
  - `traces-raw` bucket: private staging for raw worker traces pre-redaction (short retention; not queryable, not corpus).
  - `traces` bucket: the redacted, consented **training corpus** as **Parquet** (one row per task-run, verbatim `trace_json` column + flat metadata, layout in §3.7). Queried **DuckDB-first** (`httpfs`) directly from S3. Lifecycle: **Standard-IA warm for ~12 months** (queryable/trainable) → **Glacier Deep Archive** for aged partitions (permanent cold retention, restorable for future training refreshes; **nothing deleted**).
  - `harness-config` bucket: raw `instruction`/`skills` overlay bodies keyed by `content_hash`.
- **Trace ingestion pipeline** — moves traces from `traces-raw` → `traces` via the secret-scan / in-place redaction / quarantine / consent-gate steps in §3.8 (e.g. a Lambda or worker step triggered on raw-object write). Only redacted, consented traces reach the corpus.
- **(Optional) Glue Data Catalog + Athena** — not provisioned in v1. The Parquet corpus is Athena-queryable on the identical files if managed/shared SQL is later wanted.
- **SQS** — one queue per benchmark (job dispatch); long-poll receives. Cost is negligible at target volume (see §7).
- **ECS Fargate + ALB** — the stateless Hono API; service autoscaling on CPU / request count; ALB terminates TLS.
- **Per-benchmark EC2 Auto Scaling Groups** — one ASG per benchmark, each with a benchmark-specific AMI/launch template holding cached artifacts. Target-tracking autoscaling on the benchmark's SQS queue depth. Runs the supervisor daemon that polls SQS, executes the benchmark in Docker, streams traces to S3, and reports metadata to the internal API. Enforces "no instance sharing across benchmarks."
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

## 6. Out of Scope

- **UI** — user submission views + global leaderboard. Not designed in this document. Note for the eventual UI work: the existing **Neon Postgres read model is decommissioned**; the new UI reads exclusively from this API (the `GET /benchmark` collection for the leaderboard, `GET /benchmark/:id` for detail), authenticated via the GitHub OAuth web flow in §4.1. No direct database access from the UI.
- **Other programmatic/automated clients** — consume the API through the device-code / API-key auth surface (§4.1) and the public benchmark routes (§4.2). Their design is out of scope here; the API and infrastructure make no assumptions about a specific client beyond the documented HTTP contract.

---

## 7. Open Questions / Discussion Topics

1. **Training-corpus storage cost review.** At ~1,000 runs/day the warm corpus grows ~3 TB/mo (midpoint) to ~9 TB/mo (ceiling) during the 12-month warm window before Glacier transition (§3.7). Standing warm-storage cost climbs accordingly (~$70/TB/mo of warm data) — needs a periodic cost review; the warm-window length is the tuning lever.
2. **Aurora ACU bounds & S3 lifecycle thresholds.** Confirm against a representative full-fidelity run (§3.6) before production sizing.
3. **Provider/model cost currency & scale.** `provider_model_api_cost` uses integer per-million fields; confirm units and precision (e.g. micro-dollars) during schema implementation.

**Resolved during design:**
- **SQS cost / queue mechanism:** keep per-benchmark SQS. At ~1,000 runs/day with long-poll receives, request cost is single-digit $/mo — negligible next to S3. No DB-backed/EventBridge alternative needed.
- **Result write-back:** workers stream traces to S3 directly and report metadata **batched, fire-and-forget** to the internal API (retry with backoff), so the benchmark loop never blocks on DB commits. No separate write-ingestion queue.
- **Trace fidelity / training corpus:** full-fidelity **Parquet** (one row/task-run, verbatim `trace_json` column + flat metadata; transcript not shredded), partitioned by `benchmark/date` (§3.7).
- **Query engine:** **DuckDB-first** over Parquet in S3 (`httpfs`; S3 GET cost only). Glue + Athena optional/add-later on the identical files; not provisioned in v1.
- **Retention:** warm in Standard-IA ~12 months, then aged partitions → Glacier Deep Archive; **nothing deleted**.
- **Trace redaction / secrets:** automated secret scan + **in-place `[REDACTED:<type>]`** on raw traces in staging; unremovable leakage → **quarantine** (not ingested); pipeline in §3.8.
- **Training-data consent:** ToS acceptance at signup/first submission; recorded as `training_consent_version`/`training_consent_at` on `user` and stamped per corpus row (`consent_version`). Non-consented submissions → metadata-only retention, no corpus contribution.
- **Data throughput:** RDS storage is negligible (~20–55 GB/yr) — size Aurora for read/query load, not ingest; S3 is the driver (§3.6 table).
- `score` is `numeric` on `benchmark_result` and `benchmark_task_result` (was string/text) so `order_by=score` sorts numerically. Confirm what it represents (pass rate 0–1, count, etc.) during implementation.
- `benchmark_result` attaches to `run_id` (one result per run), not the submission. Retries produce new runs and new results; the leaderboard picks the best/latest run's result per submission. `benchmark_result` no longer carries `submission_id`/`benchmark_id` (reached via `run_id`).
- `benchmark_task_run.task_id` was added (not in the draft) since a task run must identify its task.

---

## 8. Decisions Log (from brainstorming)

- Drop the `/submission` route; `/benchmark` is the single submission surface.
- `size` → `variant`: a **named task subset** (`sm`, `md`, `full`, `text_only`, …), modeled as `BenchmarkVariant` + `BenchmarkVariantTask`, with `is_ranked`.
- `Harness` = bare agent tool; `VersionedHarness` = pinned version (no customization) with a `latest` boolean (partial-unique per `harness_id`).
- User overlay (`instruction` + `skills`) is a first-class `HarnessConfig` referencing `versioned_harness_id`; raw bodies in S3, `content_hash` for dedup + leaderboard filtering.
- `BenchmarkSubmission` drops `versioned_harness_id` (reached via `harness_config_id`).
- **Multi-agent overlays:** `HarnessConfig` gains an `agents` category (opencode-style agent definitions, parallel to `skills`, verbatim bodies mirrored to S3); `content_hash` spans `instruction + skills + agents`. The harness tool+version stays singular.
- **Multi-model submissions:** a submission spans several models. `BenchmarkSubmission.provider_model_id` → **`primary_provider_model_id`** (leaderboard ranking key); new `BenchmarkSubmissionModel` join lists every model + `role`, **derived by the API from the agent definitions** at submission time. Leaderboard `?model=` matches primary, `?uses_model=` matches any role.
- **Per-model cost:** new `BenchmarkResultModelCost` (per result × model: cost + tokens); `BenchmarkResult.cost_usd` stays the rolled-up total. Workers report per-model costs in `PATCH /internal/runs/:id`.
- Merge `/status` + `/result` into `GET /benchmark/:id`.
- Remove `/leaderboard`; `GET /benchmark` (collection) is the filterable/orderable leaderboard, `GET /benchmark/:id` is detail.
- `GET /benchmark` supports `order_by (score|time|cost)`, `asc`, and `harness_version`; `score`/`duration_ms`/`cost_usd` are denormalized onto `BenchmarkResult` and per-task onto `BenchmarkTaskResult`.
- Execution: queue + worker agents; per-benchmark EC2 ASG scaling on SQS depth.
- Workers report via authenticated internal API; API owns all DB writes.
- Compute: Hono on ECS Fargate + ALB; Aurora PostgreSQL Serverless v2 + Drizzle; full IaC in Terraform driven by CI.
- Auth: GitHub OAuth for UI; API keys **and** OAuth device-code for programmatic clients.
- Keep per-benchmark SQS (cost negligible at ~1,000 runs/day); no DB-backed/EventBridge queue.
- Write-back: workers stream traces to S3 directly + report metadata batched fire-and-forget to the internal API; no separate write-ingestion queue.
- Trace corpus: full-fidelity **Parquet** (verbatim `trace_json` column + flat metadata, not shredded), partitioned by `benchmark/date`; **DuckDB-first** query over S3, Glue/Athena optional; warm Standard-IA ~12mo → Glacier Deep Archive, never deleted. RDS sized for query load; S3 is the storage driver (~3 TB/mo midpoint at 1,000 runs/day).