import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });

describe("app deps", () => {
  it("health still works with deps wired", async () => {
    const res = await t.app.request("/health");
    expect(res.status).toBe(200);
  });
});
