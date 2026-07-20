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
