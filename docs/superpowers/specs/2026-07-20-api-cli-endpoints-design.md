# API additions for the CLI — device-code auth + 4 endpoints — Design

> Companion to `2026-07-17-api-infra-design.md` and `2026-07-18-cli-template-design.md`.
> The api (`api/`) and CLI Phase 1 (`cli/`) are both merged to `main`. This spec
> defines the five api-side additions the CLI's Phase 2 depends on, all of which
> the merged api either stubbed (device-code → 501) or never defined (catalog,
> config-fetch, trace upload, consent-set).

## 1. Goal

Add to the merged Hono/Drizzle api:

1. **Device-code auth** — replace the two `501` stubs (`POST /auth/device`,
   `POST /auth/device/token`) with a working GitHub-native device flow that issues
   the CLI an **API key** (reusing the existing credential type — no JWT/session).
2. **`GET /benchmark/catalog`** — public allowed-values catalog the CLI validates
   manifests against.
3. **`GET /benchmark/:id/config`** — public fetch of a submission's overlay bodies
   (the CLI's `fork` source).
4. **`POST /traces`** — authenticated, consent-gated upload of local-run traces to
   the raw-traces bucket.
5. **`PATCH /auth/consent`** — authenticated toggle of the caller's training
   consent (columns already exist on `user`).

**Principle:** reuse existing primitives. Only one new service (`TraceStore`) is
introduced. No new DB tables, no migration, no JWT machinery. Everything is
testable against the existing real-Postgres + fakes harness.

## 2. Current state (merged api, as built)

- **Auth is API-key only.** `requireAuth()` (`api/src/auth/middleware.ts`) resolves
  `Authorization: Bearer <token>` via `resolveApiKey` (sha256 → `api_key` row). No
  JWT/session issuance exists.
- **API keys:** `createApiKey(db, userId, name)` returns `{ token, id, prefix }`
  (`api/src/auth/apiKeys.ts`).
- **GitHub OAuth web flow:** `buildAuthorizeUrl` / `exchangeCode(env, code)` /
  `upsertUserFromGithub(db, profile)` (`api/src/auth/github.ts`); `exchangeCode`
  already uses `fetch` and is the pattern to mirror.
- **Device stubs:** `api/src/routes/auth.ts:52-53` return `501 { error: "not_implemented" }`.
- **`user` table** already has `trainingConsentVersion` + `trainingConsentAt`
  (nullable) columns — no migration needed for consent.
- **`harness_config`** stores `instruction` (text), `skills` (jsonb), `agents`
  (jsonb) **verbatim in the row** (plus mirrored to S3) — config-fetch reads the row.
- **`OverlayStore`** (`api/src/services/s3.ts`) is injectable via `Deps`; the test
  harness (`api/test/helpers/app.ts`) provides `fakeOverlays()` / `fakeQueue()` and
  `makeTestApp(overrides)`. `env.TRACES_RAW_BUCKET` already exists.
- **Routes** are grouped one-file-per-group and mounted in `buildApp`
  (`mountAuthRoutes`, `mountBenchmarkRoutes`, `mountInternalRoutes`).

## 3. Device-code auth (replaces the two 501 stubs)

GitHub-native OAuth Device Flow; on success mint an **ApiKey**.

### 3.1 New helpers — `api/src/auth/github.ts` (injected `fetch`, mirrors `exchangeCode`)

```ts
export interface DeviceAuthorization {
  device_code: string; user_code: string; verification_uri: string;
  interval: number; expires_in: number;
}
export function startDeviceAuthorization(env: Env, f?: typeof fetch): Promise<DeviceAuthorization>;

export type DevicePoll =
  | { status: "ok"; accessToken: string }
  | { status: "pending" }
  | { status: "error"; code: string };
export function pollDeviceToken(env: Env, deviceCode: string, f?: typeof fetch): Promise<DevicePoll>;
```

- `startDeviceAuthorization` POSTs `https://github.com/login/device/code`
  (`client_id`, `scope=read:user`), `accept: application/json`.
- `pollDeviceToken` POSTs `https://github.com/login/oauth/access_token`
  (`client_id`, `client_secret`, `device_code`,
  `grant_type=urn:ietf:params:oauth:grant-type:device_code`). GitHub returns
  **HTTP 200 with a JSON `error` field** for non-success states (not a non-2xx
  status), so the helper parses the JSON body regardless of status. Maps:
  `access_token` present → `ok`; `error` in `{authorization_pending, slow_down}`
  → `pending`; any other `error` (`expired_token`/`token_expired`,
  `access_denied`, `device_flow_disabled`, …) → `{ status: "error", code }`.

### 3.2 Routes — `api/src/routes/auth.ts` (replace lines 52–53)

- `POST /auth/device` → `startDeviceAuthorization(env)` →
  `200 { device_code, user_code, verification_uri, interval, expires_in }`.
- `POST /auth/device/token` (body `{ device_code }`, Zod-validated):
  - `pending` → `200 { pending: true }`
  - `error` → `400 { error: <code> }`
  - `ok` → fetch the GitHub profile (reuse the `exchangeCode` profile-fetch
    pattern: `GET https://api.github.com/user` with the access token) →
    `upsertUserFromGithub(db, profile)` → `createApiKey(db, userId, "device-code login")`
    → `200 { token, id, prefix }`.

The CLI stores the returned `token` exactly like a pasted API key; all subsequent
calls use the existing `requireAuth` path. **No new state table** (GitHub holds the
pending device authorization). **Production requirement (ops, not code):** the
GitHub OAuth app must have **Device Flow enabled**.

## 4. `GET /benchmark/catalog` (public)

New public route in `api/src/routes/benchmark.ts` (no `requireAuth`). MUST be
registered **before** `/benchmark/:id` so `catalog` is not captured as `:id`.

Response:
```jsonc
{
  "benchmarks": ["terminal_bench"],
  "variants": { "terminal_bench": ["full", "text_only"] },
  "models": ["claude-sonnet", "anthropic/claude-haiku-4"],
  "harnesses": ["pi", "opencode"],
  "latest_harness_version": { "pi": "0.80.9", "opencode": "1.0.0" }
}
```

Sourcing (existing tables): `benchmark.name`; `benchmark_variant.name` grouped by
its benchmark; `provider_model.name`; `harness.name`; `versioned_harness.version`
where `latest = true` joined to its harness. No `template_revision` (added in
Phase 3 when the template repo exists). Matches the CLI's Phase 1 `Catalog` type
(`{ benchmarks, variants, models, harnesses }`) — the extra
`latest_harness_version` is additive and ignored by `validateAgainstCatalog`.

## 5. `GET /benchmark/:id/config` (public)

New public route. Joins `benchmark_submission → harness_config → versioned_harness`
for the given submission id and returns the overlay bodies verbatim from the
`harness_config` row:

```jsonc
{
  "instruction": "...",
  "skills": { "name": "body" },
  "agents": { "name": "body" },
  "harness_version": "0.80.9"
}
```

- `404 { error: "not found" }` if the submission id does not exist.
- No S3 round-trip (bodies live in the DB row). No new `OverlayStore.getOverlay`.
- Fork round-trip parity: the returned bodies are byte-identical to what was
  submitted, so the CLI's re-assembled `contentHash` equals the original.

## 6. `POST /traces` (authenticated, consent-gated)

### 6.1 New service — `api/src/services/trace.ts`

```ts
export interface TraceStore {
  putTrace(userId: string, contentHash: string, name: string, body: Buffer): Promise<void>;
}
export function makeS3TraceStore(client: S3Client, bucket: string): TraceStore;
// S3 key: traces-raw/cli/<userId>/<contentHash>/<name>; Bucket: TRACES_RAW_BUCKET
```

Added to `Deps` (`api/src/deps.ts`) as `traces: TraceStore`. Real deps construct
`makeS3TraceStore(s3Client, env.TRACES_RAW_BUCKET)` where deps are assembled. Test
harness adds `fakeTraces()` (records `{ userId, contentHash, name, body }` calls) to
`makeTestApp` defaults.

### 6.2 Route — `api/src/routes/traces.ts`, mounted via a new `mountTraceRoutes(app)`

`POST /traces` (`requireAuth`):
1. Load the caller's `user`; if `trainingConsentAt` is `null` →
   `403 { error: "consent required" }`.
2. Body (Zod): `{ content_hash: string, benchmark: string, variant: string,
   files: [{ name: string, content_base64: string }] }`. Invalid → `400 { error, issues }`.
3. For each file: `traces.putTrace(userId, content_hash, name,
   Buffer.from(content_base64, "base64"))`.
4. `200 { accepted: files.length }`.

Ingestion/redaction/corpus pipeline stays **out of scope** (raw staging only),
matching the api spec's source-agnostic ingestion note.

## 7. `PATCH /auth/consent` (authenticated)

New route in `mountAuthRoutes`. A `CONSENT_VERSION = "1"` constant lives in
`api/src/auth/consent.ts`.

`PATCH /auth/consent` (`requireAuth`), body `{ share: boolean }` (Zod):
- `share = true` → set `trainingConsentAt = now()`, `trainingConsentVersion = CONSENT_VERSION`.
- `share = false` → set `trainingConsentAt = null`, `trainingConsentVersion = null`.
- `200 { share, consentVersion, consentAt }` (the resulting values).

No migration (columns exist).

## 8. Wiring & error handling

- `Deps` gains `traces: TraceStore`. `buildApp` unchanged except `mountTraceRoutes`
  is added; real-deps assembly constructs the S3 trace store.
- Route groups stay one-file-per-group: device-token + consent extend
  `routes/auth.ts`; catalog + config extend `routes/benchmark.ts`; traces is a new
  `routes/traces.ts`.
- Error taxonomy (matches existing routes): `401` from `requireAuth`; `403` for
  missing consent on `/traces`; `400 { error, issues? }` for invalid bodies (Zod
  `safeParse`) and device terminal errors (`{ error: <github_code> }`); `404` for
  unknown submission on `/config`; `200 { pending: true }` for device pending.
- Secrets (GitHub client secret, access tokens, API-key tokens) are never logged.

## 9. Testing

`bun test` + real test Postgres (`makeTestApp` / `withTestDb`) + injected fakes.

- **`github.ts` device helpers** — unit tests with an injected fake `fetch`:
  `startDeviceAuthorization` returns GitHub's device/code shape; `pollDeviceToken`
  maps `authorization_pending` → `pending`, `access_token` → `ok`,
  `expired_token`/`access_denied` → `error` with the code.
- **Device routes** — `POST /auth/device` returns the user code; a
  pending-then-token progression on `/auth/device/token` yields
  `{ pending: true }` then `{ token }`, the token `resolveApiKey`-resolves, and the
  user is upserted (idempotent on repeat).
- **`GET /benchmark/catalog`** — seed catalog, assert each group and
  `latest_harness_version`.
- **`GET /benchmark/:id/config`** — create a submission (reuse the benchmark-create
  test pattern), assert `instruction`/`skills`/`agents`/`harness_version`; random id → `404`.
- **`POST /traces`** — consented user → `200 { accepted: n }` and `fakeTraces`
  recorded the expected keys; unconsented → `403` and nothing recorded; malformed
  body → `400`.
- **`PATCH /auth/consent`** — `share:true` sets the columns (verified by a
  subsequent `/traces` succeeding); `share:false` clears them (subsequent `/traces`
  → `403`).
- Production note: the OAuth app must have Device Flow enabled (ops config, not
  covered by tests).

## 10. Out of scope

- Trace redaction / consent-gated corpus / Parquet pipeline (raw staging only).
- Web OAuth session/JWT (device-code issues an ApiKey instead).
- Live Terraform apply.
- `template_revision` in the catalog (Phase 3, when the template repo exists).

## 11. CLI-side follow-ups (not this spec, tracked for Phase 2)

The merged `GET /benchmark` returns `{ rows, limit, offset }` (envelope) with
camelCase row keys (`submissionId`, `harnessVersion`, `durationMs`, `costUsd`) and
uses `limit`/`offset` + `asc="true"`. The CLI's Phase 2 client must match this
(the CLI plan's Coordination section already records these overrides). This spec
does not change `GET /benchmark`.
