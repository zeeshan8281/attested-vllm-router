import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { createApiKey, resolveApiKey, revokeApiKey } from "../src/auth/apiKeys";
import { users } from "../src/db";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let userId: string;

beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => {
  await t.reset();
  const [u] = await t.deps.db.insert(users).values({ name: "Ada", username: "ada" }).returning();
  userId = u.id;
});

describe("api keys", () => {
  it("creates a key that resolves back to the user", async () => {
    const { token } = await createApiKey(t.deps.db, userId, "laptop");
    const resolved = await resolveApiKey(t.deps.db, `Bearer ${token}`);
    expect(resolved).toBe(userId);
  });

  it("rejects a revoked key", async () => {
    const { token, id } = await createApiKey(t.deps.db, userId, "laptop");
    expect(await revokeApiKey(t.deps.db, userId, id)).toBe(true);
    expect(await resolveApiKey(t.deps.db, `Bearer ${token}`)).toBeNull();
  });

  it("rejects a garbage token", async () => {
    expect(await resolveApiKey(t.deps.db, "Bearer nope")).toBeNull();
    expect(await resolveApiKey(t.deps.db, undefined)).toBeNull();
  });
});
