import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { createApiKey } from "../src/auth/apiKeys";
import { users } from "../src/db";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let token: string;

beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => {
  await t.reset();
  const [u] = await t.deps.db.insert(users).values({ name: "Ada", username: "ada" }).returning();
  ({ token } = await createApiKey(t.deps.db, u.id, "seed"));
});

const auth = () => ({ authorization: `Bearer ${token}` });

describe("auth routes", () => {
  it("creates, lists, then revokes a key", async () => {
    const create = await t.app.request("/auth/keys", {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ name: "ci" }),
    });
    expect(create.status).toBe(201);
    const created = (await create.json()) as any;
    expect(created.token).toContain("arena_");

    const list = await t.app.request("/auth/keys", { headers: auth() });
    expect(list.status).toBe(200);
    expect(((await list.json()) as any).keys.length).toBe(2);

    const del = await t.app.request(`/auth/keys/${created.id}`, { method: "DELETE", headers: auth() });
    expect(del.status).toBe(204);
  });

  it("rejects unauthenticated key creation", async () => {
    const res = await t.app.request("/auth/keys", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});
