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
