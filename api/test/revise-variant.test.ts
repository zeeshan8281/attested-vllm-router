import { afterAll, beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import * as s from "../src/db";
import { reviseRankedVariant } from "../src/lib/reviseRankedVariant";
import { makeTestApp } from "./helpers/app";
import { seedCatalog } from "./helpers/seed";
import { seedScoredSubmission } from "./helpers/benchmark";

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeEach(async () => {
  t ??= await makeTestApp();
  await t.reset();
});
afterAll(async () => { await t?.pool.end(); });

const NEW_TASKS = ["alpha", "beta", "gamma", "delta"];

test("revision archives the old ranked variant and creates a fresh full", async () => {
  const seeded = await seedCatalog(t.deps.db);
  const oldSub = await seedScoredSubmission(t.deps.db, seeded, { key: "old", score: "2", costUsd: "1.0" });

  const result = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  expect(result.changed).toBe(true);
  if (!result.changed) throw new Error("unreachable");
  expect(result.archived).toEqual([{ id: seeded.variantId, name: "full-r1" }]);

  // Old variant renamed + demoted; old submission still points at it.
  const [oldVariant] = await t.deps.db.select().from(s.benchmarkVariants).where(eq(s.benchmarkVariants.id, seeded.variantId));
  expect(oldVariant.name).toBe("full-r1");
  expect(oldVariant.isRanked).toBe(false);
  const [sub] = await t.deps.db.select().from(s.benchmarkSubmissions).where(eq(s.benchmarkSubmissions.id, oldSub));
  expect(sub.variantId).toBe(seeded.variantId);

  // New variant: named full, ranked, carries exactly NEW_TASKS, baseline -1.
  const [fresh] = await t.deps.db.select().from(s.benchmarkVariants)
    .where(and(eq(s.benchmarkVariants.benchmarkId, seeded.benchmarkId), eq(s.benchmarkVariants.name, "full")));
  expect(fresh.isRanked).toBe(true);
  const joined = await t.deps.db.select({ name: s.benchmarkTasks.name })
    .from(s.benchmarkVariantTasks)
    .innerJoin(s.benchmarkTasks, eq(s.benchmarkTasks.id, s.benchmarkVariantTasks.taskId))
    .where(eq(s.benchmarkVariantTasks.variantId, fresh.id));
  expect(joined.map((r) => r.name).sort()).toEqual([...NEW_TASKS].sort());
  const [baseline] = await t.deps.db.select().from(s.benchmarkBaselines)
    .where(eq(s.benchmarkBaselines.variantId, fresh.id));
  expect(Number(baseline.baselinePass)).toBe(-1);
});

test("re-running with the same task set is a no-op", async () => {
  await seedCatalog(t.deps.db);
  const first = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  const second = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  expect(second).toEqual({ changed: false, variantId: first.variantId });
  const variants = await t.deps.db.select().from(s.benchmarkVariants);
  expect(variants.length).toBe(2); // full-r1 + full, nothing extra
});

test("archive numbers increment across revisions", async () => {
  await seedCatalog(t.deps.db);
  await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: NEW_TASKS });
  const r2 = await reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: ["epsilon", "zeta"] });
  expect(r2.changed).toBe(true);
  if (!r2.changed) throw new Error("unreachable");
  expect(r2.archived[0].name).toBe("full-r2");
});

test("benchmark with no ranked variant just gets a fresh full", async () => {
  const [bench] = await t.deps.db.insert(s.benchmarks).values({ name: "harness_bench" }).returning();
  const result = await reviseRankedVariant(t.deps.db, { benchmark: "harness_bench", tasks: ["hb-1"] });
  expect(result.changed).toBe(true);
  if (!result.changed) throw new Error("unreachable");
  expect(result.archived).toEqual([]);
  const [v] = await t.deps.db.select().from(s.benchmarkVariants).where(eq(s.benchmarkVariants.benchmarkId, bench.id));
  expect(v.name).toBe("full");
  expect(v.isRanked).toBe(true);
});

test("rejects unknown benchmark and empty/duplicate task lists", async () => {
  await seedCatalog(t.deps.db);
  expect(reviseRankedVariant(t.deps.db, { benchmark: "nope", tasks: ["a"] })).rejects.toThrow(/unknown benchmark/);
  expect(reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: [] })).rejects.toThrow(/non-empty unique/);
  expect(reviseRankedVariant(t.deps.db, { benchmark: "terminal_bench", tasks: ["a", "a"] })).rejects.toThrow(/non-empty unique/);
});
