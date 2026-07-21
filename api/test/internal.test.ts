import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import * as s from "../src/db";
import { eq } from "drizzle-orm";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let runId: string;
let taskId: string;
let primaryModelId: string;

beforeAll(async () => { t = await makeTestApp({ env: { INTERNAL_API_SECRET: "sekret" } as never }); });
afterAll(async () => { await t.pool.end(); });
beforeEach(async () => {
  await t.reset();
  const seeded = await seedCatalog(t.deps.db);
  taskId = seeded.tasks[0].id;
  primaryModelId = seeded.providerModelId;
  const [cfg] = await t.deps.db.insert(s.harnessConfigs).values({ versionedHarnessId: seeded.vhLatest.id, instruction: "i", skills: {}, agents: {}, contentHash: "h" }).returning();
  const [sub] = await t.deps.db.insert(s.benchmarkSubmissions)
    .values({ userId: seeded.userId, benchmarkId: seeded.benchmarkId, primaryProviderModelId: seeded.providerModelId, harnessConfigId: cfg.id, variantId: seeded.variantId })
    .returning();
  await t.deps.db.insert(s.benchmarkSubmissionModels).values({ submissionId: sub.id, providerModelId: seeded.providerModelId, role: "primary" });
  const [run] = await t.deps.db.insert(s.benchmarkRuns).values({ submissionId: sub.id }).returning();
  runId = run.id;
});

const hdr = { "content-type": "application/json", "x-internal-secret": "sekret" };

describe("PATCH /internal/runs/:id", () => {
  it("rejects without the worker secret", async () => {
    const res = await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
  });

  it("marks started and completed, records result", async () => {
    await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: hdr, body: JSON.stringify({ started: true }) });
    let [run] = await t.deps.db.select().from(s.benchmarkRuns).where(eq(s.benchmarkRuns.id, runId));
    expect(run.startedAt).not.toBeNull();

    await t.app.request(`/internal/runs/${runId}`, {
      method: "PATCH", headers: hdr,
      body: JSON.stringify({ completed: true, result: { score: 0.8, durationMs: 500, costUsd: 1.5 }, taskResults: [{ taskId, score: 1, durationMs: 250, costUsd: 0.75 }] }),
    });
    [run] = await t.deps.db.select().from(s.benchmarkRuns).where(eq(s.benchmarkRuns.id, runId));
    expect(run.completedAt).not.toBeNull();
    const results = await t.deps.db.select().from(s.benchmarkResults).where(eq(s.benchmarkResults.runId, runId));
    expect(results.length).toBe(1);
    const trs = await t.deps.db.select().from(s.benchmarkTaskResults).where(eq(s.benchmarkTaskResults.resultId, results[0].id));
    expect(trs.length).toBe(1);
  });

  it("is idempotent on repeated result reports", async () => {
    const body = JSON.stringify({ completed: true, result: { score: 0.8, durationMs: 500, costUsd: 1.5 } });
    await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: hdr, body });
    await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: hdr, body });
    const results = await t.deps.db.select().from(s.benchmarkResults).where(eq(s.benchmarkResults.runId, runId));
    expect(results.length).toBe(1);
  });

  it("records per-model cost rows and is idempotent", async () => {
    const body = JSON.stringify({
      completed: true,
      result: { score: 0.8, durationMs: 500, costUsd: 1.5 },
      modelCosts: [{ providerModelId: primaryModelId, costUsd: 1.5, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0 }],
    });
    await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: hdr, body });
    await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: hdr, body });
    const results = await t.deps.db.select().from(s.benchmarkResults).where(eq(s.benchmarkResults.runId, runId));
    const mc = await t.deps.db.select().from(s.benchmarkResultModelCosts).where(eq(s.benchmarkResultModelCosts.resultId, results[0].id));
    expect(mc.length).toBe(1);
    expect(mc[0].inputTokens).toBe(1000);
  });

  it("404 for unknown run", async () => {
    const res = await t.app.request(`/internal/runs/00000000-0000-0000-0000-000000000000`, { method: "PATCH", headers: hdr, body: JSON.stringify({ started: true }) });
    expect(res.status).toBe(404);
  });

  // REGRESSION (CRITICAL-1): a worker toRunPatch-style body whose modelCosts[].providerModelId
  // is a REAL provider_model.id UUID PATCHes through cleanly (200) and writes the cost row.
  // Before the fix, the worker sent an OpenRouter slug here → FK violation → 500 → SQS DLQ →
  // paid runs never recorded. This proves the worker↔API contract the unit tests can't.
  it("accepts a worker toRunPatch body with a real provider_model UUID and writes the cost row", async () => {
    const workerBody = {
      completed: true,
      result: { score: 2, costUsd: "1.2345", error: undefined },
      taskResults: [{ taskId, score: "1" }],
      modelCosts: [
        { providerModelId: primaryModelId, costUsd: "1.2345", inputTokens: 150, outputTokens: 60, cacheReadTokens: 15 },
      ],
    };
    const res = await t.app.request(`/internal/runs/${runId}`, { method: "PATCH", headers: hdr, body: JSON.stringify(workerBody) });
    expect(res.status).toBe(200);
    const results = await t.deps.db.select().from(s.benchmarkResults).where(eq(s.benchmarkResults.runId, runId));
    expect(results.length).toBe(1);
    const mc = await t.deps.db.select().from(s.benchmarkResultModelCosts).where(eq(s.benchmarkResultModelCosts.resultId, results[0].id));
    expect(mc.length).toBe(1);
    expect(mc[0].providerModelId).toBe(primaryModelId);
    expect(mc[0].inputTokens).toBe(150);
  });
});
