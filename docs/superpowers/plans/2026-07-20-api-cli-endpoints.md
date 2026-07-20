# API Additions for the CLI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add device-code auth (replacing two 501 stubs) plus four endpoints (`GET /benchmark/catalog`, `GET /benchmark/:id/config`, `POST /traces`, `PATCH /auth/consent`) to the merged Hono/Drizzle api, per `docs/superpowers/specs/2026-07-20-api-cli-endpoints-design.md`.

**Architecture:** Reuse existing primitives. Device-code issues an ApiKey via GitHub's native device flow (injected-`fetch` helpers mirroring `exchangeCode`). Catalog and config-fetch are public DB reads. Consent toggles existing `user` columns. Only `POST /traces` adds a new injectable `TraceStore` service (parallel to `OverlayStore`). No new DB tables, no migration, no JWT.

**Tech Stack:** Bun 1.3+ (runtime, `bun test`), TypeScript 5.6 strict, Hono + `@hono/zod-openapi`, Drizzle ORM (PostgreSQL), Zod, `@aws-sdk/client-s3`. Tests run against real Postgres (`makeTestApp`/`withTestDb`) + injected fakes.

## Global Constraints

- **Work in `api/`** on branch `feat/api-cli-endpoints` (worktree off `main`). All code under `api/src/`, tests under `api/test/`.
- **Reuse, don't reinvent:** device-code issues an existing `ApiKey` (`createApiKey`); auth is the existing `requireAuth()` / `resolveApiKey`; GitHub calls mirror `exchangeCode` (injected `fetch`); no JWT/session.
- **No migration:** `user.trainingConsentVersion` + `user.trainingConsentAt` already exist. No schema changes.
- **Route grouping:** one file per route group. Device-token + consent extend `routes/auth.ts`; catalog + config extend `routes/benchmark.ts`; traces is a new `routes/traces.ts` mounted in `buildApp`.
- **Route ordering:** register `GET /benchmark/catalog` BEFORE `GET /benchmark/:id` (else "catalog" is captured as `:id`).
- **Error taxonomy (match existing routes):** `401` from `requireAuth`; `403 { error: "consent required" }` for missing consent on `/traces`; `400 { error, issues? }` for invalid bodies (Zod `safeParse`); `400 { error: <code> }` for device terminal errors; `404 { error: "not found" }` for unknown submission; `200 { pending: true }` for device pending.
- **Consent version:** `CONSENT_VERSION = "1"` constant in `api/src/auth/consent.ts`.
- **Secrets:** never log GitHub client secret, access tokens, or API-key tokens.
- **Verification:** `bun test` and `bun run typecheck` (exit 0) after each task. DB tests need Postgres — locally use the repo's `docker-compose.test.yml` (`ARENA_PG_HOST_PORT`), in CI the `postgres:16` service.
- **Commit after every task** with conventional-commit messages.

---

## File Structure

```
api/src/
  services/
    trace.ts              # NEW: TraceStore interface + makeS3TraceStore
  auth/
    github.ts             # MODIFY: + startDeviceAuthorization, pollDeviceToken (injected fetch)
    consent.ts            # NEW: CONSENT_VERSION constant
  deps.ts                 # MODIFY: Deps gains `traces: TraceStore`
  routes/
    auth.ts               # MODIFY: replace 501 stubs; + PATCH /auth/consent
    benchmark.ts          # MODIFY: + GET /benchmark/catalog, + GET /benchmark/:id/config
    traces.ts             # NEW: mountTraceRoutes + POST /traces
  app.ts                  # MODIFY: mountTraceRoutes(app)
  index.ts                # MODIFY: construct makeS3TraceStore in real deps
api/test/
  helpers/app.ts          # MODIFY: fakeTraces() + traces default in makeTestApp
  device-auth.test.ts     # NEW: github device helpers + device routes
  catalog.test.ts         # NEW: GET /benchmark/catalog
  config-fetch.test.ts    # NEW: GET /benchmark/:id/config
  traces.test.ts          # NEW: POST /traces (consent gate)
  consent.test.ts         # NEW: PATCH /auth/consent
```

**Responsibility boundaries:** `trace.ts` isolates S3 trace writes behind an interface (injectable/fakeable). `github.ts` device helpers are pure over an injected `fetch`. `consent.ts` holds only the version constant. Routes stay thin, one group per file.

---

## Task 1: `TraceStore` service + `Deps` wiring + test fake

**Files:**
- Create: `api/src/services/trace.ts`
- Modify: `api/src/deps.ts`, `api/test/helpers/app.ts`, `api/src/index.ts`
- Test: `api/test/services-trace.test.ts`

**Interfaces:**
- Consumes: `@aws-sdk/client-s3` `PutObjectCommand`/`S3Client` (as `services/s3.ts` does).
- Produces:
  - `interface TraceStore { putTrace(userId: string, contentHash: string, name: string, body: Buffer): Promise<void> }`.
  - `makeS3TraceStore(client: S3Client, bucket: string): TraceStore` — S3 key `traces-raw/cli/<userId>/<contentHash>/<name>`.
  - `Deps` gains `traces: TraceStore`.
  - `fakeTraces(): TraceStore & { calls: { userId: string; contentHash: string; name: string; body: Buffer }[] }` in `test/helpers/app.ts`, defaulted in `makeTestApp`.

- [ ] **Step 1: Write the failing test**

`api/test/services-trace.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { makeS3TraceStore } from "../src/services/trace";

describe("makeS3TraceStore", () => {
  it("puts each trace at traces-raw/cli/<userId>/<hash>/<name>", async () => {
    const sent: { Bucket: string; Key: string; Body: unknown }[] = [];
    const fakeClient = { send: async (cmd: any) => { sent.push(cmd.input); } } as any;
    const store = makeS3TraceStore(fakeClient, "arena-traces-raw");
    await store.putTrace("user-1", "hashA", "trial-0.json", Buffer.from("hello"));
    expect(sent).toHaveLength(1);
    expect(sent[0].Bucket).toBe("arena-traces-raw");
    expect(sent[0].Key).toBe("traces-raw/cli/user-1/hashA/trial-0.json");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && bun test test/services-trace.test.ts`
Expected: FAIL — cannot resolve `../src/services/trace`.

- [ ] **Step 3: Implement trace.ts**

`api/src/services/trace.ts`:
```ts
import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

export interface TraceStore {
  putTrace(userId: string, contentHash: string, name: string, body: Buffer): Promise<void>;
}

export function makeS3TraceStore(client: S3Client, bucket: string): TraceStore {
  return {
    async putTrace(userId, contentHash, name, body) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: `traces-raw/cli/${userId}/${contentHash}/${name}`,
          Body: body,
        }),
      );
    },
  };
}
```

- [ ] **Step 4: Add `traces` to `Deps`**

`api/src/deps.ts` — add the import and field:
```ts
import type { TraceStore } from "./services/trace";
// ... inside interface Deps:
  traces: TraceStore;
```
(Add `traces: TraceStore;` alongside `overlays`, `queue`, `env`.)

- [ ] **Step 5: Add the test fake + default**

`api/test/helpers/app.ts` — add:
```ts
import type { TraceStore } from "../../src/services/trace";

export function fakeTraces(): TraceStore & { calls: { userId: string; contentHash: string; name: string; body: Buffer }[] } {
  const calls: { userId: string; contentHash: string; name: string; body: Buffer }[] = [];
  return { calls, async putTrace(userId, contentHash, name, body) { calls.push({ userId, contentHash, name, body }); } };
}
```
And in `makeTestApp`, add to the `deps` object: `traces: overrides.traces ?? fakeTraces(),`.

- [ ] **Step 6: Construct the real store**

`api/src/index.ts` — where the real `Deps` is assembled (next to `makeS3OverlayStore`), add the import and the `traces` field to the `buildApp({...})` call:
```ts
import { makeS3TraceStore } from "./services/trace";
// ... inside buildApp({ ... }), alongside overlays/queue:
  traces: makeS3TraceStore(s3, env.TRACES_RAW_BUCKET),
```
(Reuse the existing `s3` client instance created for overlays; `env.TRACES_RAW_BUCKET` already exists.)

- [ ] **Step 7: Run test + typecheck**

Run: `cd api && bun test test/services-trace.test.ts && bun run typecheck`
Expected: `1 pass`; typecheck exit 0.

- [ ] **Step 8: Commit**

```bash
git add api/src/services/trace.ts api/src/deps.ts api/test/helpers/app.ts api/src/index.ts api/test/services-trace.test.ts
git commit -m "feat(api): injectable TraceStore service + deps wiring"
```

---

## Task 2: GitHub device-flow helpers (`github.ts`)

**Files:**
- Modify: `api/src/auth/github.ts`
- Test: `api/test/github-device.test.ts`

**Interfaces:**
- Consumes: `Env` (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`), injected `fetch`.
- Produces:
  - `interface DeviceAuthorization { device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number }`.
  - `startDeviceAuthorization(env: Env, f?: typeof fetch): Promise<DeviceAuthorization>`.
  - `type DevicePoll = { status: "ok"; accessToken: string } | { status: "pending" } | { status: "error"; code: string }`.
  - `pollDeviceToken(env: Env, deviceCode: string, f?: typeof fetch): Promise<DevicePoll>`.
  - `fetchGithubProfile(accessToken: string, f?: typeof fetch): Promise<{ login: string; name: string; avatar_url: string; html_url: string }>` (extracted from the pattern in `exchangeCode`, reused by the route).

- [ ] **Step 1: Write the failing test**

`api/test/github-device.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { startDeviceAuthorization, pollDeviceToken } from "../src/auth/github";

const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "secret" } as any;

function fakeFetch(body: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
}

describe("startDeviceAuthorization", () => {
  it("returns GitHub's device authorization shape", async () => {
    const f = fakeFetch({ device_code: "dc", user_code: "WXYZ-1234", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 });
    const res = await startDeviceAuthorization(env, f);
    expect(res.user_code).toBe("WXYZ-1234");
    expect(res.device_code).toBe("dc");
  });
});

describe("pollDeviceToken", () => {
  it("maps authorization_pending -> pending", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ error: "authorization_pending" }))).toEqual({ status: "pending" });
  });
  it("maps slow_down -> pending", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ error: "slow_down" }))).toEqual({ status: "pending" });
  });
  it("maps access_token -> ok", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ access_token: "gho_abc" }))).toEqual({ status: "ok", accessToken: "gho_abc" });
  });
  it("maps a terminal error -> error with code", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ error: "access_denied" }))).toEqual({ status: "error", code: "access_denied" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && bun test test/github-device.test.ts`
Expected: FAIL — `startDeviceAuthorization`/`pollDeviceToken` not exported.

- [ ] **Step 3: Implement the helpers**

Append to `api/src/auth/github.ts`:
```ts
export interface DeviceAuthorization {
  device_code: string;
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
}

export async function startDeviceAuthorization(env: Env, f: typeof fetch = fetch): Promise<DeviceAuthorization> {
  const res = await f("https://github.com/login/device/code", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, scope: "read:user" }),
  });
  return (await res.json()) as DeviceAuthorization;
}

export type DevicePoll =
  | { status: "ok"; accessToken: string }
  | { status: "pending" }
  | { status: "error"; code: string };

export async function pollDeviceToken(env: Env, deviceCode: string, f: typeof fetch = fetch): Promise<DevicePoll> {
  const res = await f("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });
  // GitHub returns HTTP 200 with a JSON `error` field for non-success states.
  const body = (await res.json()) as { access_token?: string; error?: string };
  if (body.access_token) return { status: "ok", accessToken: body.access_token };
  if (body.error === "authorization_pending" || body.error === "slow_down") return { status: "pending" };
  return { status: "error", code: body.error ?? "unknown" };
}

export async function fetchGithubProfile(
  accessToken: string,
  f: typeof fetch = fetch,
): Promise<{ login: string; name: string; avatar_url: string; html_url: string }> {
  const res = await f("https://api.github.com/user", {
    headers: { authorization: `Bearer ${accessToken}`, "user-agent": "harness-arena" },
  });
  return (await res.json()) as never;
}
```

- [ ] **Step 4: Run test + typecheck**

Run: `cd api && bun test test/github-device.test.ts && bun run typecheck`
Expected: `5 pass`; typecheck exit 0.

- [ ] **Step 5: Commit**

```bash
git add api/src/auth/github.ts api/test/github-device.test.ts
git commit -m "feat(api): github device-flow helpers (startDeviceAuthorization, pollDeviceToken)"
```

---

## Task 3: Device-code routes (replace the 501 stubs)

**Files:**
- Modify: `api/src/routes/auth.ts`
- Test: `api/test/device-routes.test.ts`

**Interfaces:**
- Consumes: `startDeviceAuthorization`, `pollDeviceToken`, `fetchGithubProfile` (Task 2); `upsertUserFromGithub`, `createApiKey`, `resolveApiKey`.
- Produces: `POST /auth/device` → `200 { device_code, user_code, verification_uri, interval, expires_in }`; `POST /auth/device/token` → `200 { pending: true }` | `400 { error }` | `200 { token, id, prefix }`.

The routes must accept an **injectable fetch** for testing. Add an optional `fetch` on `Deps`? No — keep `Deps` clean; instead the routes read a module-level default `fetch` but tests inject via a small seam: pass the fake through `deps`? The cleanest seam without touching `Deps` is to let the route helpers accept `fetch` from a `deps.githubFetch` optional. To avoid expanding `Deps`, inject through the existing `env`-adjacent path:

**Decision (keep it simple):** add an optional `githubFetch?: typeof fetch` to `Deps` (defaults to global `fetch` in real assembly; tests set it). This is the minimal, explicit seam and mirrors how `overlays`/`queue` are injected.

- [ ] **Step 1: Add `githubFetch` to `Deps` + test default**

`api/src/deps.ts` — add `githubFetch?: typeof fetch;` to `Deps`.
`api/test/helpers/app.ts` — `makeTestApp` already spreads `overrides`, so a test can pass `githubFetch`. No default needed (routes fall back to global `fetch`).

- [ ] **Step 2: Write the failing test**

`api/test/device-routes.test.ts`:
```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { resolveApiKey } from "../src/auth/apiKeys";

let t: Awaited<ReturnType<typeof makeTestApp>>;
afterAll(async () => { await t.pool.end(); });

// Fake GitHub: device/code then a pending poll, then a token; /user returns a profile.
function githubSeq(): typeof fetch {
  let polls = 0;
  return (async (url: string) => {
    const u = String(url);
    if (u.includes("/login/device/code")) {
      return new Response(JSON.stringify({ device_code: "dc", user_code: "WXYZ-1234", verification_uri: "https://github.com/login/device", interval: 0, expires_in: 900 }), { status: 200 });
    }
    if (u.includes("/login/oauth/access_token")) {
      polls += 1;
      return new Response(JSON.stringify(polls < 2 ? { error: "authorization_pending" } : { access_token: "gho_x" }), { status: 200 });
    }
    if (u.includes("api.github.com/user")) {
      return new Response(JSON.stringify({ login: "ada", name: "Ada", avatar_url: "a", html_url: "h" }), { status: 200 });
    }
    throw new Error(`unexpected url ${u}`);
  }) as unknown as typeof fetch;
}

describe("device-code routes", () => {
  beforeAll(async () => { t = await makeTestApp({ githubFetch: githubSeq() } as any); });
  beforeEach(async () => { await t.reset(); });

  it("POST /auth/device returns the user code", async () => {
    const res = await t.app.request("/auth/device", { method: "POST" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).user_code).toBe("WXYZ-1234");
  });

  it("POST /auth/device/token: pending then token that resolves + upserts the user", async () => {
    const pending = await t.app.request("/auth/device/token", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_code: "dc" }),
    });
    expect(((await pending.json()) as any).pending).toBe(true);

    const ok = await t.app.request("/auth/device/token", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_code: "dc" }),
    });
    expect(ok.status).toBe(200);
    const { token } = (await ok.json()) as any;
    expect(token).toContain("arena_");
    const userId = await resolveApiKey(t.deps.db, `Bearer ${token}`);
    expect(userId).toBeTruthy();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd api && bun test test/device-routes.test.ts`
Expected: FAIL — routes still return `501`.

- [ ] **Step 4: Replace the stubs**

`api/src/routes/auth.ts` — update the import and replace lines 52–53:
```ts
import { buildAuthorizeUrl, exchangeCode, upsertUserFromGithub, startDeviceAuthorization, pollDeviceToken, fetchGithubProfile } from "../auth/github";
```
```ts
  app.post("/auth/device", async (c) => {
    const { env, githubFetch } = c.get("deps");
    const auth = await startDeviceAuthorization(env, githubFetch);
    return c.json(auth, 200);
  });

  app.post("/auth/device/token", async (c) => {
    const { env, db, githubFetch } = c.get("deps");
    const body = await c.req.json<{ device_code?: string }>().catch(() => ({}) as { device_code?: string });
    if (!body.device_code) return c.json({ error: "missing device_code" }, 400);
    const poll = await pollDeviceToken(env, body.device_code, githubFetch);
    if (poll.status === "pending") return c.json({ pending: true }, 200);
    if (poll.status === "error") return c.json({ error: poll.code }, 400);
    const profile = await fetchGithubProfile(poll.accessToken, githubFetch);
    const userId = await upsertUserFromGithub(db, profile);
    const created = await createApiKey(db, userId, "device-code login");
    return c.json(created, 200);
  });
```

- [ ] **Step 5: Run test + typecheck**

Run: `cd api && bun test test/device-routes.test.ts && bun run typecheck`
Expected: `2 pass`; typecheck exit 0.

- [ ] **Step 6: Commit**

```bash
git add api/src/routes/auth.ts api/src/deps.ts api/test/device-routes.test.ts
git commit -m "feat(api): device-code auth flow issues an api key (replaces 501 stubs)"
```

---

## Task 4: `PATCH /auth/consent`

**Files:**
- Create: `api/src/auth/consent.ts`
- Modify: `api/src/routes/auth.ts`
- Test: `api/test/consent.test.ts`

**Interfaces:**
- Consumes: `requireAuth`, `schema.users`.
- Produces: `CONSENT_VERSION = "1"` (`api/src/auth/consent.ts`); `PATCH /auth/consent` (`requireAuth`) body `{ share: boolean }` → `200 { share, consentVersion, consentAt }`.

- [ ] **Step 1: Write the failing test**

`api/test/consent.test.ts`:
```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { createApiKey } from "../src/auth/apiKeys";
import { users } from "../src/db";
import { eq } from "drizzle-orm";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let token: string;
let userId: string;

beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => {
  await t.reset();
  const [u] = await t.deps.db.insert(users).values({ name: "Ada", username: "ada" }).returning();
  userId = u.id;
  ({ token } = await createApiKey(t.deps.db, u.id, "seed"));
});

const patch = (share: boolean) => t.app.request("/auth/consent", {
  method: "PATCH", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ share }),
});

describe("PATCH /auth/consent", () => {
  it("share:true sets consentAt + version", async () => {
    const res = await patch(true);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.share).toBe(true);
    expect(body.consentVersion).toBe("1");
    const [u] = await t.deps.db.select().from(users).where(eq(users.id, userId));
    expect(u.trainingConsentAt).not.toBeNull();
    expect(u.trainingConsentVersion).toBe("1");
  });

  it("share:false clears them", async () => {
    await patch(true);
    const res = await patch(false);
    expect(((await res.json()) as any).share).toBe(false);
    const [u] = await t.deps.db.select().from(users).where(eq(users.id, userId));
    expect(u.trainingConsentAt).toBeNull();
    expect(u.trainingConsentVersion).toBeNull();
  });

  it("rejects unauthenticated", async () => {
    const res = await t.app.request("/auth/consent", { method: "PATCH", body: JSON.stringify({ share: true }) });
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && bun test test/consent.test.ts`
Expected: FAIL — route not found (404) / module missing.

- [ ] **Step 3: Create the consent constant**

`api/src/auth/consent.ts`:
```ts
export const CONSENT_VERSION = "1";
```

- [ ] **Step 4: Add the route**

`api/src/routes/auth.ts` — add imports and the route inside `mountAuthRoutes`:
```ts
import { z } from "zod";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import { CONSENT_VERSION } from "../auth/consent";
```
(Note: `eq` and `schema` may already be imported — do not duplicate.)
```ts
  const ConsentBody = z.object({ share: z.boolean() });
  app.patch("/auth/consent", requireAuth(), async (c) => {
    const { db } = c.get("deps");
    const parsed = ConsentBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const share = parsed.data.share;
    const consentAt = share ? new Date() : null;
    const consentVersion = share ? CONSENT_VERSION : null;
    await db.update(schema.users)
      .set({ trainingConsentAt: consentAt, trainingConsentVersion: consentVersion })
      .where(eq(schema.users.id, c.get("userId")));
    return c.json({ share, consentVersion, consentAt });
  });
```

- [ ] **Step 5: Run test + typecheck**

Run: `cd api && bun test test/consent.test.ts && bun run typecheck`
Expected: `3 pass`; typecheck exit 0.

- [ ] **Step 6: Commit**

```bash
git add api/src/auth/consent.ts api/src/routes/auth.ts api/test/consent.test.ts
git commit -m "feat(api): PATCH /auth/consent toggles training consent"
```

---

## Task 5: `POST /traces` (consent-gated)

**Files:**
- Create: `api/src/routes/traces.ts`
- Modify: `api/src/app.ts`
- Test: `api/test/traces.test.ts`

**Interfaces:**
- Consumes: `requireAuth`, `Deps.traces` (Task 1), `schema.users`.
- Produces: `mountTraceRoutes(app: OpenAPIHono)`; `POST /traces` (`requireAuth`) body `{ content_hash, benchmark, variant, files: [{ name, content_base64 }] }` → `403` if no consent, `400` invalid, else `200 { accepted: n }`.

- [ ] **Step 1: Write the failing test**

`api/test/traces.test.ts`:
```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp, fakeTraces } from "./helpers/app";
import { createApiKey } from "../src/auth/apiKeys";
import { users } from "../src/db";
import { eq } from "drizzle-orm";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let traces: ReturnType<typeof fakeTraces>;
let token: string;
let userId: string;

beforeAll(async () => { traces = fakeTraces(); t = await makeTestApp({ traces }); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => {
  await t.reset();
  traces.calls.length = 0;
  const [u] = await t.deps.db.insert(users).values({ name: "Ada", username: "ada" }).returning();
  userId = u.id;
  ({ token } = await createApiKey(t.deps.db, u.id, "seed"));
});

const body = { content_hash: "hashA", benchmark: "terminal_bench", variant: "full", files: [{ name: "trial-0.json", content_base64: Buffer.from("hi").toString("base64") }] };
const post = () => t.app.request("/traces", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("POST /traces", () => {
  it("403 + no upload when the user has not consented", async () => {
    const res = await post();
    expect(res.status).toBe(403);
    expect(traces.calls).toHaveLength(0);
  });

  it("uploads when consented", async () => {
    await t.deps.db.update(users).set({ trainingConsentAt: new Date(), trainingConsentVersion: "1" }).where(eq(users.id, userId));
    const res = await post();
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).accepted).toBe(1);
    expect(traces.calls).toHaveLength(1);
    expect(traces.calls[0].name).toBe("trial-0.json");
    expect(traces.calls[0].body.toString()).toBe("hi");
  });

  it("400 on a malformed body", async () => {
    await t.deps.db.update(users).set({ trainingConsentAt: new Date(), trainingConsentVersion: "1" }).where(eq(users.id, userId));
    const res = await t.app.request("/traces", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ content_hash: "h" }) });
    expect(res.status).toBe(400);
  });

  it("rejects unauthenticated", async () => {
    const res = await t.app.request("/traces", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && bun test test/traces.test.ts`
Expected: FAIL — `/traces` not mounted.

- [ ] **Step 3: Implement the route**

`api/src/routes/traces.ts`:
```ts
import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema";
import { requireAuth } from "../auth/middleware";

const TraceBody = z.object({
  content_hash: z.string(),
  benchmark: z.string(),
  variant: z.string(),
  files: z.array(z.object({ name: z.string(), content_base64: z.string() })),
});

export function mountTraceRoutes(app: OpenAPIHono) {
  app.post("/traces", requireAuth(), async (c) => {
    const { db, traces } = c.get("deps");
    const [user] = await db.select({ consentAt: schema.users.trainingConsentAt })
      .from(schema.users).where(eq(schema.users.id, c.get("userId"))).limit(1);
    if (!user?.consentAt) return c.json({ error: "consent required" }, 403);

    const parsed = TraceBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const { content_hash, files } = parsed.data;

    for (const f of files) {
      await traces.putTrace(c.get("userId"), content_hash, f.name, Buffer.from(f.content_base64, "base64"));
    }
    return c.json({ accepted: files.length }, 200);
  });
}
```

- [ ] **Step 4: Mount it**

`api/src/app.ts` — import and mount:
```ts
import { mountTraceRoutes } from "./routes/traces";
// ... after mountBenchmarkRoutes(app):
  mountTraceRoutes(app);
```

- [ ] **Step 5: Run test + typecheck**

Run: `cd api && bun test test/traces.test.ts && bun run typecheck`
Expected: `4 pass`; typecheck exit 0.

- [ ] **Step 6: Commit**

```bash
git add api/src/routes/traces.ts api/src/app.ts api/test/traces.test.ts
git commit -m "feat(api): POST /traces consent-gated local-trace upload"
```

---

## Task 6: `GET /benchmark/catalog` (public)

**Files:**
- Modify: `api/src/routes/benchmark.ts`
- Test: `api/test/catalog.test.ts`

**Interfaces:**
- Consumes: `schema` catalog tables.
- Produces: public `GET /benchmark/catalog` → `{ benchmarks, variants, models, harnesses, latest_harness_version }`. MUST be registered before `GET /benchmark/:id`.

- [ ] **Step 1: Write the failing test**

`api/test/catalog.test.ts`:
```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => { await t.reset(); await seedCatalog(t.deps.db); });

describe("GET /benchmark/catalog", () => {
  it("returns allowed values from the catalog", async () => {
    const res = await t.app.request("/benchmark/catalog");
    expect(res.status).toBe(200);
    const c = (await res.json()) as any;
    expect(c.benchmarks).toContain("terminal_bench");
    expect(c.variants.terminal_bench).toContain("full");
    expect(c.models).toContain("claude-sonnet");
    expect(c.harnesses).toEqual(expect.arrayContaining(["pi", "opencode"]));
    expect(c.latest_harness_version.pi).toBe("0.80.9");
    expect(c.latest_harness_version.opencode).toBe("1.0.0");
  });

  it("is public (no auth required)", async () => {
    const res = await t.app.request("/benchmark/catalog");
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && bun test test/catalog.test.ts`
Expected: FAIL — `/benchmark/catalog` resolves as `:id` → likely `404` or wrong shape.

- [ ] **Step 3: Add the route BEFORE `/benchmark/:id`**

`api/src/routes/benchmark.ts` — inside `mountBenchmarkRoutes`, add this **before** the `app.get("/benchmark/:id", ...)` registration:
```ts
  app.get("/benchmark/catalog", async (c) => {
    const { db } = c.get("deps");
    const benches = await db.select({ id: schema.benchmarks.id, name: schema.benchmarks.name }).from(schema.benchmarks);
    const variantRows = await db
      .select({ benchmark: schema.benchmarks.name, variant: schema.benchmarkVariants.name })
      .from(schema.benchmarkVariants)
      .innerJoin(schema.benchmarks, eq(schema.benchmarks.id, schema.benchmarkVariants.benchmarkId));
    const modelRows = await db.select({ name: schema.providerModels.name }).from(schema.providerModels);
    const harnessRows = await db.select({ name: schema.harnesses.name }).from(schema.harnesses);
    const latestRows = await db
      .select({ harness: schema.harnesses.name, version: schema.versionedHarnesses.version })
      .from(schema.versionedHarnesses)
      .innerJoin(schema.harnesses, eq(schema.harnesses.id, schema.versionedHarnesses.harnessId))
      .where(eq(schema.versionedHarnesses.latest, true));

    const variants: Record<string, string[]> = {};
    for (const r of variantRows) (variants[r.benchmark] ??= []).push(r.variant);
    const latest_harness_version: Record<string, string> = {};
    for (const r of latestRows) latest_harness_version[r.harness] = r.version;

    return c.json({
      benchmarks: benches.map((b) => b.name),
      variants,
      models: modelRows.map((m) => m.name),
      harnesses: harnessRows.map((h) => h.name),
      latest_harness_version,
    });
  });
```

- [ ] **Step 4: Run test + typecheck**

Run: `cd api && bun test test/catalog.test.ts && bun run typecheck`
Expected: `2 pass`; typecheck exit 0.

- [ ] **Step 5: Commit**

```bash
git add api/src/routes/benchmark.ts api/test/catalog.test.ts
git commit -m "feat(api): GET /benchmark/catalog public allowed-values"
```

---

## Task 7: `GET /benchmark/:id/config` (public)

**Files:**
- Modify: `api/src/routes/benchmark.ts`
- Test: `api/test/config-fetch.test.ts`

**Interfaces:**
- Consumes: `schema.benchmarkSubmissions`, `schema.harnessConfigs`, `schema.versionedHarnesses`.
- Produces: public `GET /benchmark/:id/config` → `{ instruction, skills, agents, harness_version }` or `404`.

- [ ] **Step 1: Write the failing test**

`api/test/config-fetch.test.ts`:
```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import { createApiKey } from "../src/auth/apiKeys";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let token: string;

beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => {
  await t.reset();
  const seeded = await seedCatalog(t.deps.db);
  token = (await createApiKey(t.deps.db, seeded.userId, "seed")).token;
});

async function createSubmission() {
  const res = await t.app.request("/benchmark", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ benchmark: "terminal_bench", model: "claude-sonnet", harness: "pi", variant: "full", instruction: "# be good", skills: { greet: "say hi" }, agents: {} }),
  });
  return ((await res.json()) as any).id as string;
}

describe("GET /benchmark/:id/config", () => {
  it("returns the overlay bodies + harness_version", async () => {
    const id = await createSubmission();
    const res = await t.app.request(`/benchmark/${id}/config`);
    expect(res.status).toBe(200);
    const cfg = (await res.json()) as any;
    expect(cfg.instruction).toBe("# be good");
    expect(cfg.skills.greet).toBe("say hi");
    expect(cfg.agents).toEqual({});
    expect(cfg.harness_version).toBe("0.80.9");
  });

  it("404 for an unknown submission", async () => {
    const res = await t.app.request("/benchmark/00000000-0000-0000-0000-000000000000/config");
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && bun test test/config-fetch.test.ts`
Expected: FAIL — route not found (404 for the valid case too).

- [ ] **Step 3: Add the route**

`api/src/routes/benchmark.ts` — add inside `mountBenchmarkRoutes` (after `/benchmark/:id` is fine; `:id/config` is a distinct path):
```ts
  app.get("/benchmark/:id/config", async (c) => {
    const { db } = c.get("deps");
    const [row] = await db
      .select({
        instruction: schema.harnessConfigs.instruction,
        skills: schema.harnessConfigs.skills,
        agents: schema.harnessConfigs.agents,
        harnessVersion: schema.versionedHarnesses.version,
      })
      .from(schema.benchmarkSubmissions)
      .innerJoin(schema.harnessConfigs, eq(schema.harnessConfigs.id, schema.benchmarkSubmissions.harnessConfigId))
      .innerJoin(schema.versionedHarnesses, eq(schema.versionedHarnesses.id, schema.harnessConfigs.versionedHarnessId))
      .where(eq(schema.benchmarkSubmissions.id, c.req.param("id")))
      .limit(1);
    if (!row) return c.json({ error: "not found" }, 404);
    return c.json({
      instruction: row.instruction,
      skills: row.skills,
      agents: row.agents,
      harness_version: row.harnessVersion,
    });
  });
```

- [ ] **Step 4: Run test + typecheck**

Run: `cd api && bun test test/config-fetch.test.ts && bun run typecheck`
Expected: `2 pass`; typecheck exit 0.

- [ ] **Step 5: Commit**

```bash
git add api/src/routes/benchmark.ts api/test/config-fetch.test.ts
git commit -m "feat(api): GET /benchmark/:id/config public overlay fetch (fork source)"
```

---

## Task 8: Full-suite verification + OpenAPI/README touch-up

**Files:**
- Modify: `api/src/openapi.ts` (only if it enumerates routes — otherwise skip), `api/README.md` (route list, if present)
- Test: (whole suite)

**Interfaces:** none new.

- [ ] **Step 1: Run the full api suite**

Run: `cd api && bun test`
Expected: all prior tests + the ~18 new tests PASS, 0 fail.

- [ ] **Step 2: Typecheck**

Run: `cd api && bun run typecheck`
Expected: exit 0.

- [ ] **Step 3: Check OpenAPI doc registration**

Open `api/src/openapi.ts`. If it lists routes/paths explicitly, add the five new routes to match; if it auto-derives from the app, no change. Do NOT invent registration the file doesn't already do.

- [ ] **Step 4: Update `api/README.md` route list (if it has one)**

If `api/README.md` documents the route surface, add: `POST /auth/device`, `POST /auth/device/token`, `PATCH /auth/consent`, `GET /benchmark/catalog`, `GET /benchmark/:id/config`, `POST /traces`. If no route list exists, skip.

- [ ] **Step 5: Commit (only if files changed)**

```bash
git add api/src/openapi.ts api/README.md
git commit -m "docs(api): document CLI-facing routes (device, consent, catalog, config, traces)"
```

---

## Self-Review

**Spec coverage** (spec section → task):
- §3 device-code (helpers + routes, issues ApiKey) → Tasks 2 + 3. ✓
- §4 GET /benchmark/catalog (public, before :id, latest_harness_version) → Task 6. ✓
- §5 GET /benchmark/:id/config (public, DB row, 404) → Task 7. ✓
- §6 POST /traces (TraceStore, consent gate 403, key layout) → Tasks 1 + 5. ✓
- §7 PATCH /auth/consent (CONSENT_VERSION, toggle) → Task 4. ✓
- §8 wiring (Deps.traces, mountTraceRoutes, real store in index.ts) → Tasks 1 + 5. ✓
- §8 error taxonomy (401/403/400/404/pending) → covered across Tasks 3–7. ✓
- §9 testing (injected fake fetch, real PG + fakes) → every task is TDD; Task 2/3 use fake GitHub. ✓
- §10 out of scope (no pipeline/JWT/apply/template_revision) → honored (no such code added). ✓

**Placeholder scan:** No TBD/vague steps. Task 8 conditionally touches `openapi.ts`/`README.md` — explicitly "only if it already does this / skip otherwise," which is a factual check, not a placeholder.

**Type consistency:** `TraceStore.putTrace(userId, contentHash, name, body: Buffer)` defined in Task 1, consumed identically in Task 5. `DevicePoll`/`DeviceAuthorization` defined in Task 2, consumed in Task 3. `githubFetch?: typeof fetch` on `Deps` added in Task 3, used in Task 3 routes. `CONSENT_VERSION` defined in Task 4, used in Task 4. Catalog shape (`benchmarks/variants/models/harnesses/latest_harness_version`) matches the spec §4 and the CLI's Phase 1 `Catalog` type (extra field additive).

## Execution Handoff

Two execution options:

1. **Subagent-Driven (recommended)** — fresh subagent per task, review between tasks.
2. **Inline Execution** — execute tasks in this session with checkpoints.
