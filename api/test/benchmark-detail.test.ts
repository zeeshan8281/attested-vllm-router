import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import { createApiKey } from "../src/auth/apiKeys";
import * as s from "../src/db";
import { eq } from "drizzle-orm";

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
    body: JSON.stringify({ benchmark: "terminal_bench", model: "claude-sonnet", harness: "pi", variant: "full", instruction: "x", skills: {} }),
  });
  return ((await res.json()) as any).id as string;
}

describe("GET /benchmark/:id", () => {
  it("reports queued state right after creation", async () => {
    const id = await createSubmission();
    const res = await t.app.request(`/benchmark/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.state).toBe("queued");
    expect(body.tasksTotal).toBe(2);
    expect(body.result).toBeNull();
    expect(body.models.map((m: { role: string }) => m.role)).toEqual(["primary"]);
    expect(body.benchmark).toBe("terminal_bench");
  });

  it("exposes each model's name↔providerModelId mapping (worker slug→UUID prerequisite)", async () => {
    const id = await createSubmission();
    const [pm] = await t.deps.db.select().from(s.providerModels).where(eq(s.providerModels.name, "claude-sonnet"));
    const res = await t.app.request(`/benchmark/${id}`);
    const body = (await res.json()) as any;
    const primary = body.models.find((m: { role: string }) => m.role === "primary");
    expect(primary.name).toBe("claude-sonnet");
    // The name is the OpenRouter slug the worker sees in cost aggregation; providerModelId
    // is the UUID FK it must PATCH. Assert the mapping is the real seeded provider model id.
    expect(primary.providerModelId).toBe(pm.id);
    expect(primary.providerModelId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("reports completed with a result", async () => {
    const id = await createSubmission();
    const [run] = await t.deps.db.select().from(s.benchmarkRuns).where(eq(s.benchmarkRuns.submissionId, id));
    await t.deps.db.update(s.benchmarkRuns).set({ startedAt: new Date(), completedAt: new Date() }).where(eq(s.benchmarkRuns.id, run.id));
    await t.deps.db.insert(s.benchmarkResults).values({ runId: run.id, score: "0.75", durationMs: 1200, costUsd: "1.234567" });
    const res = await t.app.request(`/benchmark/${id}`);
    const body = (await res.json()) as any;
    expect(body.state).toBe("completed");
    expect(Number(body.result.score)).toBe(0.75);
    expect(body.result.durationMs).toBe(1200);
    expect(body.benchmark).toBe("terminal_bench");
  });

  it("404 for unknown submission", async () => {
    const res = await t.app.request(`/benchmark/00000000-0000-0000-0000-000000000000`);
    expect(res.status).toBe(404);
  });

  it("returns primaryModelName, tasks[{id,name}], contentHash (worker prerequisite)", async () => {
    const id = await createSubmission();
    const res = await t.app.request(`/benchmark/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.primaryModelName).toBe("claude-sonnet");
    expect(Array.isArray(body.tasks)).toBe(true);
    expect(body.tasks.length).toBe(2);
    expect(body.tasks[0]).toHaveProperty("id");
    expect(body.tasks[0]).toHaveProperty("name");
    expect(body.tasks.map((task: { name: string }) => task.name).sort()).toEqual(["task-1", "task-2"]);
    expect(typeof body.contentHash).toBe("string");
    expect(body.contentHash.length).toBeGreaterThan(0);
  });
});
