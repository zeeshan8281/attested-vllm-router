import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp, fakeOverlays, fakeQueue } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import { createApiKey } from "../src/auth/apiKeys";
import { benchmarkSubmissions, benchmarkSubmissionModels, benchmarkSubmissionTasks, harnessConfigs } from "../src/db";
import { eq } from "drizzle-orm";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let token: string;
let overlays: ReturnType<typeof fakeOverlays>;
let queue: ReturnType<typeof fakeQueue>;

beforeAll(async () => {
  overlays = fakeOverlays();
  queue = fakeQueue();
  t = await makeTestApp({ overlays, queue });
});
afterAll(async () => { await t.pool.end(); });

beforeEach(async () => {
  await t.reset();
  const seeded = await seedCatalog(t.deps.db); // user, benchmark, variant w/ 2 tasks, pi + opencode harnesses, 2 provider_models
  token = (await createApiKey(t.deps.db, seeded.userId, "seed")).token;
});

const OPENCODE_REVIEWER = `---
mode: subagent
model: anthropic/claude-haiku-4
---
Review code.`;

describe("POST /benchmark", () => {
  it("creates a submission, materializes tasks, uploads overlay, enqueues a job, records the primary model", async () => {
    const res = await t.app.request("/benchmark", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        benchmark: "terminal_bench",
        model: "claude-sonnet",
        harness: "pi",
        variant: "full",
        instruction: "# be good",
        skills: { greet: "say hi" },
        agents: {},
      }),
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as any;

    const subs = await t.deps.db.select().from(benchmarkSubmissions).where(eq(benchmarkSubmissions.id, id));
    expect(subs.length).toBe(1);
    const tasks = await t.deps.db.select().from(benchmarkSubmissionTasks).where(eq(benchmarkSubmissionTasks.submissionId, id));
    expect(tasks.length).toBe(2);
    const cfgs = await t.deps.db.select().from(harnessConfigs);
    expect(cfgs.length).toBe(1);
    expect(overlays.calls.length).toBe(1);
    expect(queue.jobs[0].benchmark).toBe("terminal_bench");
    expect(queue.jobs[0].job.submissionId).toBe(id);

    // exactly the primary model row (pi has no agent-model parser)
    const models = await t.deps.db.select().from(benchmarkSubmissionModels).where(eq(benchmarkSubmissionModels.submissionId, id));
    expect(models.length).toBe(1);
    expect(models[0].role).toBe("primary");
  });

  it("derives a second model from an opencode agent definition", async () => {
    const res = await t.app.request("/benchmark", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        benchmark: "terminal_bench",
        model: "claude-sonnet",
        harness: "opencode",
        variant: "full",
        instruction: "x",
        skills: {},
        agents: { reviewer: OPENCODE_REVIEWER },
      }),
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as any;
    const models = await t.deps.db.select().from(benchmarkSubmissionModels).where(eq(benchmarkSubmissionModels.submissionId, id));
    const byRole = Object.fromEntries(models.map((m) => [m.role, m.providerModelId]));
    expect(Object.keys(byRole).sort()).toEqual(["primary", "reviewer"]);
    expect(byRole.primary).not.toBe(byRole.reviewer);
  });

  it("400 when an agent definition pins an unknown model", async () => {
    const res = await t.app.request("/benchmark", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        benchmark: "terminal_bench", model: "claude-sonnet", harness: "opencode", variant: "full",
        instruction: "x", skills: {},
        agents: { reviewer: "---\nmodel: acme/does-not-exist\n---\nbody" },
      }),
    });
    expect(res.status).toBe(400);
  });

  it("uses latest versioned harness when harness_version omitted", async () => {
    const res = await t.app.request("/benchmark", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ benchmark: "terminal_bench", model: "claude-sonnet", harness: "pi", variant: "full", instruction: "x", skills: {}, agents: {} }),
    });
    expect(res.status).toBe(201);
  });

  it("400 on unknown benchmark", async () => {
    const res = await t.app.request("/benchmark", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ benchmark: "nope", model: "claude-sonnet", harness: "pi", variant: "full", instruction: "x", skills: {}, agents: {} }),
    });
    expect(res.status).toBe(400);
  });

  it("reuses an identical harness_config (same content_hash)", async () => {
    const body = JSON.stringify({ benchmark: "terminal_bench", model: "claude-sonnet", harness: "pi", variant: "full", instruction: "same", skills: { a: "1" }, agents: {} });
    const h = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    await t.app.request("/benchmark", { method: "POST", headers: h, body });
    await t.app.request("/benchmark", { method: "POST", headers: h, body });
    const cfgs = await t.deps.db.select().from(harnessConfigs);
    expect(cfgs.length).toBe(1);
  });
});
