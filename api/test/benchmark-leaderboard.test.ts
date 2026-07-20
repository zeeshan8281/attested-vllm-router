import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import * as s from "../src/db";
import { contentHash } from "@harness-arena/shared";

let t: Awaited<ReturnType<typeof makeTestApp>>;

beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.pool.end(); });

async function seedScoredSubmission(score: string, durationMs: number, costUsd: string) {
  const seeded = await seedCatalog(t.deps.db);
  const hash = contentHash("i", {}, {});
  const [cfg] = await t.deps.db.insert(s.harnessConfigs)
    .values({ versionedHarnessId: seeded.vhLatest.id, instruction: "i", skills: {}, agents: {}, contentHash: hash + score }).returning();
  const [sub] = await t.deps.db.insert(s.benchmarkSubmissions)
    .values({ userId: seeded.userId, benchmarkId: seeded.benchmarkId, primaryProviderModelId: seeded.providerModelId, harnessConfigId: cfg.id, variantId: seeded.variantId })
    .returning();
  // primary + a second (haiku) model used in a 'reviewer' role, to exercise uses_model
  await t.deps.db.insert(s.benchmarkSubmissionModels).values([
    { submissionId: sub.id, providerModelId: seeded.providerModelId, role: "primary" },
    { submissionId: sub.id, providerModelId: seeded.providerModelHaikuId, role: "reviewer" },
  ]);
  const [run] = await t.deps.db.insert(s.benchmarkRuns).values({ submissionId: sub.id, startedAt: new Date(), completedAt: new Date() }).returning();
  await t.deps.db.insert(s.benchmarkResults).values({ runId: run.id, score, durationMs, costUsd });
  return sub.id;
}

describe("GET /benchmark", () => {
  beforeEach(async () => { await t.reset(); });

  it("orders by score descending by default", async () => {
    await seedScoredSubmission("0.50", 100, "1.0");
    await seedScoredSubmission("0.90", 200, "2.0");
    const res = await t.app.request("/benchmark");
    expect(res.status).toBe(200);
    const { rows } = (await res.json()) as any;
    expect(rows.length).toBe(2);
    expect(Number(rows[0].score)).toBe(0.9);
    expect(Number(rows[1].score)).toBe(0.5);
  });

  it("orders by time ascending when order_by=time&asc=true", async () => {
    await seedScoredSubmission("0.50", 300, "1.0");
    await seedScoredSubmission("0.90", 100, "2.0");
    const res = await t.app.request("/benchmark?order_by=time&asc=true");
    const { rows } = (await res.json()) as any;
    expect(rows[0].durationMs).toBe(100);
  });

  it("filters by username", async () => {
    await seedScoredSubmission("0.50", 100, "1.0");
    const res = await t.app.request("/benchmark?username=ada");
    expect(((await res.json()) as any).rows.length).toBe(1);
    const none = await t.app.request("/benchmark?username=nobody");
    expect(((await none.json()) as any).rows.length).toBe(0);
  });

  it("model filters by primary; uses_model matches any role", async () => {
    await seedScoredSubmission("0.50", 100, "1.0");
    // primary is claude-sonnet, reviewer is anthropic/claude-haiku-4
    const primary = await t.app.request("/benchmark?model=claude-sonnet");
    expect(((await primary.json()) as any).rows.length).toBe(1);
    const primaryHaiku = await t.app.request("/benchmark?model=anthropic/claude-haiku-4");
    expect(((await primaryHaiku.json()) as any).rows.length).toBe(0); // haiku is not the primary
    const usesHaiku = await t.app.request("/benchmark?uses_model=anthropic/claude-haiku-4");
    expect(((await usesHaiku.json()) as any).rows.length).toBe(1); // used in the reviewer role
  });
});
