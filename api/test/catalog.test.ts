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
