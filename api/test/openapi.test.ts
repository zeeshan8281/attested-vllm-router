import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });

describe("openapi", () => {
  it("serves an openapi document", async () => {
    const res = await t.app.request("/openapi.json");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as any;
    expect(doc.openapi).toBeDefined();
    expect(doc.info.title).toContain("Harness Arena");
  });
});
