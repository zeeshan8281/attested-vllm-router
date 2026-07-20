import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../../src/db/schema";
import * as s from "../../src/db";

// Idempotent within a single test run: the catalog rows (user, models, harnesses,
// benchmark, variant, tasks) all carry unique names, so a second call reuses the
// existing rows rather than violating a unique constraint. This lets a test seed
// several submissions against one shared catalog (see the leaderboard test).
export async function seedCatalog(db: NodePgDatabase<typeof schema>) {
  const [existingUser] = await db.select().from(s.users).where(eq(s.users.username, "ada")).limit(1);
  if (existingUser) {
    const [pm] = await db.select().from(s.providerModels).where(eq(s.providerModels.name, "claude-sonnet")).limit(1);
    const [pmHaiku] = await db.select().from(s.providerModels).where(eq(s.providerModels.name, "anthropic/claude-haiku-4")).limit(1);
    const [harness] = await db.select().from(s.harnesses).where(eq(s.harnesses.name, "pi")).limit(1);
    const [vhOld] = await db.select().from(s.versionedHarnesses).where(and(eq(s.versionedHarnesses.harnessId, harness.id), eq(s.versionedHarnesses.version, "0.79.0"))).limit(1);
    const [vhLatest] = await db.select().from(s.versionedHarnesses).where(and(eq(s.versionedHarnesses.harnessId, harness.id), eq(s.versionedHarnesses.version, "0.80.9"))).limit(1);
    const [opencode] = await db.select().from(s.harnesses).where(eq(s.harnesses.name, "opencode")).limit(1);
    const [vhOpencode] = await db.select().from(s.versionedHarnesses).where(and(eq(s.versionedHarnesses.harnessId, opencode.id), eq(s.versionedHarnesses.version, "1.0.0"))).limit(1);
    const [benchmark] = await db.select().from(s.benchmarks).where(eq(s.benchmarks.name, "terminal_bench")).limit(1);
    const [variant] = await db.select().from(s.benchmarkVariants).where(and(eq(s.benchmarkVariants.benchmarkId, benchmark.id), eq(s.benchmarkVariants.name, "full"))).limit(1);
    const [t1] = await db.select().from(s.benchmarkTasks).where(and(eq(s.benchmarkTasks.benchmarkId, benchmark.id), eq(s.benchmarkTasks.name, "task-1"))).limit(1);
    const [t2] = await db.select().from(s.benchmarkTasks).where(and(eq(s.benchmarkTasks.benchmarkId, benchmark.id), eq(s.benchmarkTasks.name, "task-2"))).limit(1);
    return {
      userId: existingUser.id, benchmarkId: benchmark.id,
      providerModelId: pm.id, providerModelHaikuId: pmHaiku.id,
      harnessId: harness.id, variantId: variant.id, vhOld, vhLatest, vhOpencode,
      tasks: [t1, t2],
    };
  }

  const [user] = await db.insert(s.users).values({ name: "Ada", username: "ada" }).returning();
  const [creator] = await db.insert(s.modelCreators).values({ name: "Anthropic" }).returning();
  const [sonnet] = await db.insert(s.models).values({ name: "claude-sonnet", creatorId: creator.id }).returning();
  const [haiku] = await db.insert(s.models).values({ name: "claude-haiku", creatorId: creator.id }).returning();
  const [provider] = await db.insert(s.providers).values({ name: "anthropic" }).returning();
  // provider_model.name is the string agent definitions reference (e.g. "anthropic/claude-haiku-4").
  const [pm] = await db.insert(s.providerModels).values({ providerId: provider.id, modelId: sonnet.id, name: "claude-sonnet" }).returning();
  const [pmHaiku] = await db.insert(s.providerModels).values({ providerId: provider.id, modelId: haiku.id, name: "anthropic/claude-haiku-4" }).returning();
  // "pi" has no agent-model parser; "opencode" does (Task 6.5).
  const [harness] = await db.insert(s.harnesses).values({ name: "pi" }).returning();
  const [vhOld] = await db.insert(s.versionedHarnesses).values({ harnessId: harness.id, version: "0.79.0", latest: false }).returning();
  const [vhLatest] = await db.insert(s.versionedHarnesses).values({ harnessId: harness.id, version: "0.80.9", latest: true }).returning();
  const [opencode] = await db.insert(s.harnesses).values({ name: "opencode" }).returning();
  const [vhOpencode] = await db.insert(s.versionedHarnesses).values({ harnessId: opencode.id, version: "1.0.0", latest: true }).returning();
  const [benchmark] = await db.insert(s.benchmarks).values({ name: "terminal_bench" }).returning();
  const [t1] = await db.insert(s.benchmarkTasks).values({ benchmarkId: benchmark.id, name: "task-1" }).returning();
  const [t2] = await db.insert(s.benchmarkTasks).values({ benchmarkId: benchmark.id, name: "task-2" }).returning();
  const [variant] = await db.insert(s.benchmarkVariants).values({ benchmarkId: benchmark.id, name: "full", isRanked: true }).returning();
  await db.insert(s.benchmarkVariantTasks).values([{ variantId: variant.id, taskId: t1.id }, { variantId: variant.id, taskId: t2.id }]);
  return {
    userId: user.id, benchmarkId: benchmark.id,
    providerModelId: pm.id, providerModelHaikuId: pmHaiku.id,
    harnessId: harness.id, variantId: variant.id, vhOld, vhLatest, vhOpencode,
    tasks: [t1, t2],
  };
}
