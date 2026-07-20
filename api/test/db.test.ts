import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { withTestDb } from "./helpers/db";
import { users } from "../src/db";

let ctx: Awaited<ReturnType<typeof withTestDb>>;

beforeAll(async () => {
  ctx = await withTestDb();
});
afterAll(async () => {
  await ctx.pool.end();
});

describe("db client", () => {
  it("inserts and reads a user", async () => {
    await ctx.reset();
    const [row] = await ctx.db
      .insert(users)
      .values({ name: "Ada", username: "ada" })
      .returning();
    expect(row.username).toBe("ada");
    expect(row.deleted).toBe(false);
  });
});
