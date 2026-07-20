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
