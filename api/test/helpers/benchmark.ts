import { and, eq } from "drizzle-orm";
import * as s from "../../src/db";
import { contentHash } from "@harness-arena/shared";
import { makeTestApp, fakeQueue } from "./app";
import { seedCatalog } from "./seed";
import { createApiKey } from "../../src/auth/apiKeys";
import type { Deps } from "../../src/deps";

type Db = Awaited<ReturnType<typeof makeTestApp>>["deps"]["db"];
type Seeded = Awaited<ReturnType<typeof seedCatalog>>;

// Shared app for the leaderboard scenarios. makeTestApp migrates + hands back a
// reset() that truncates every table, so each scenario starts from a clean slate.
let t: Awaited<ReturnType<typeof makeTestApp>> | null = null;
export async function leaderboardApp() {
  if (!t) t = await makeTestApp();
  return t;
}
export async function closeLeaderboardApp() {
  if (t) { await t.pool.end(); t = null; }
}

// POST /benchmark harness for the anti-abuse gate tests. Builds a dedicated app
// with the given judge injected via deps and a fake queue to capture enqueues.
// Seeds the catalog (benchmark/model/harness/variant) and posts a submission.
// Returns the raw response and the captured enqueued jobs.
export async function postSubmission(
  body: { instruction: string; skills: Record<string, string>; agents: Record<string, string> },
  opts: { judge?: Deps["judge"] } = {},
): Promise<{ res: Response; enqueued: { benchmark: string; job: unknown }[]; screening: unknown | null; submissionCount: number }> {
  const queue = fakeQueue();
  const app = await makeTestApp({ queue, judge: opts.judge });
  try {
    await app.reset();
    const seeded = await seedCatalog(app.deps.db);
    const { token } = await createApiKey(app.deps.db, seeded.userId, "gate-test");
    const res = await app.app.request("/benchmark", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        benchmark: "terminal_bench",
        model: "claude-sonnet",
        harness: "pi",
        variant: "full",
        instruction: body.instruction,
        skills: body.skills,
        agents: body.agents,
      }),
    });
    // Read back the persisted screening verdict when a submission was created, so
    // the caller can assert the allow-path persists it.
    let screening: unknown | null = null;
    if (res.status === 201) {
      const cloned = res.clone();
      const { id } = (await cloned.json()) as { id: string };
      const [sub] = await app.deps.db.select().from(s.benchmarkSubmissions).where(eq(s.benchmarkSubmissions.id, id)).limit(1);
      screening = sub?.screening ?? null;
    }
    const allSubs = await app.deps.db.select().from(s.benchmarkSubmissions);
    return {
      res,
      enqueued: queue.jobs.map((j) => ({ benchmark: j.benchmark, job: j.job })),
      screening,
      submissionCount: allSubs.length,
    };
  } finally {
    await app.pool.end();
  }
}

// Insert one submission with a single completed run whose result carries the
// target pass-count `score` and `costUsd`. `key` disambiguates the config hash so
// each submission gets its own harness_config row (unique per contentHash).
export async function seedScoredSubmission(
  db: Db,
  seeded: Seeded,
  opts: { key: string; score: string; costUsd: string; durationMs?: number; variantId?: string },
) {
  const hash = contentHash("i", {}, {});
  const [cfg] = await db.insert(s.harnessConfigs)
    .values({ versionedHarnessId: seeded.vhLatest.id, instruction: "i", skills: {}, agents: {}, contentHash: hash + opts.key }).returning();
  const [sub] = await db.insert(s.benchmarkSubmissions)
    .values({ userId: seeded.userId, benchmarkId: seeded.benchmarkId, primaryProviderModelId: seeded.providerModelId, harnessConfigId: cfg.id, variantId: opts.variantId ?? seeded.variantId })
    .returning();
  await db.insert(s.benchmarkSubmissionModels).values([
    { submissionId: sub.id, providerModelId: seeded.providerModelId, role: "primary" },
    { submissionId: sub.id, providerModelId: seeded.providerModelHaikuId, role: "reviewer" },
  ]);
  const [run] = await db.insert(s.benchmarkRuns).values({ submissionId: sub.id, startedAt: new Date(), completedAt: new Date() }).returning();
  await db.insert(s.benchmarkResults).values({ runId: run.id, score: opts.score, durationMs: opts.durationMs ?? 100, costUsd: opts.costUsd });
  return sub.id;
}

// Freeze the baseline for the seeded ranked variant at `baselinePass`.
export async function seedBaseline(
  db: Db,
  seeded: Seeded,
  baselinePass: number,
) {
  await db.insert(s.benchmarkBaselines).values({
    benchmarkId: seeded.benchmarkId,
    variantId: seeded.variantId,
    baselinePass: String(baselinePass),
  });
}

// End-to-end scenario used by the baseline-gate tests: reset, seed catalog +
// frozen baseline + the given submissions.
export async function seedLeaderboardScenario(opts: {
  baselinePass: number;
  submissions: { key: string; pass: number; cost: string }[];
}) {
  const app = await leaderboardApp();
  await app.reset();
  const seeded = await seedCatalog(app.deps.db);
  await seedBaseline(app.deps.db, seeded, opts.baselinePass);
  for (const sub of opts.submissions) {
    await seedScoredSubmission(app.deps.db, seeded, { key: sub.key, score: String(sub.pass), costUsd: sub.cost });
  }
  return { seeded };
}

export async function getLeaderboard(query = ""): Promise<any> {
  const app = await leaderboardApp();
  const res = await app.app.request(`/benchmark${query}`);
  return res.json();
}

// --- Internal baseline route helpers -------------------------------------

// The secret the shared leaderboard app is configured with (makeTestApp default).
export const INTERNAL_TEST_SECRET = "test-internal";

// Reset + seed the catalog and return the benchmark/variant names the internal
// baseline route looks up (by name).
export async function seedBenchmarkVariant() {
  const app = await leaderboardApp();
  await app.reset();
  const seeded = await seedCatalog(app.deps.db);
  const [benchmark] = await app.deps.db.select().from(s.benchmarks).where(eq(s.benchmarks.id, seeded.benchmarkId)).limit(1);
  const [variant] = await app.deps.db.select().from(s.benchmarkVariants).where(eq(s.benchmarkVariants.id, seeded.variantId)).limit(1);
  return { benchmarkName: benchmark.name, variantName: variant.name, seeded };
}

// PATCH the internal baseline route with the given secret header.
export async function patchBaseline(
  benchmark: string,
  variant: string,
  body: { baselinePass: number; baselineRunId?: string },
  secret = INTERNAL_TEST_SECRET,
) {
  const app = await leaderboardApp();
  return app.app.request(`/internal/baselines/${benchmark}/${variant}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-internal-secret": secret },
    body: JSON.stringify(body),
  });
}

// Read the frozen baseline pass-count for the benchmark+variant (numeric), or
// null if no row exists.
export async function readBaseline(benchmark: string, variant: string): Promise<number | null> {
  const app = await leaderboardApp();
  const [b] = await app.deps.db.select().from(s.benchmarks).where(eq(s.benchmarks.name, benchmark)).limit(1);
  if (!b) return null;
  const [v] = await app.deps.db.select().from(s.benchmarkVariants)
    .where(and(eq(s.benchmarkVariants.benchmarkId, b.id), eq(s.benchmarkVariants.name, variant))).limit(1);
  if (!v) return null;
  const [row] = await app.deps.db.select().from(s.benchmarkBaselines)
    .where(and(eq(s.benchmarkBaselines.benchmarkId, b.id), eq(s.benchmarkBaselines.variantId, v.id))).limit(1);
  return row ? Number(row.baselinePass) : null;
}
