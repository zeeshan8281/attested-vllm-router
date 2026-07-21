// Variant-swap protocol revision (spec: docs/superpowers/specs/
// 2026-07-21-minimal-ranked-protocol-design.md §1). Never mutates a ranked
// variant's task set: one transaction renames every currently-ranked variant
// for the benchmark to `full-rN` (is_ranked = false, submissions/history keep
// their FK) and inserts a fresh ranked `full` with the new task set plus an
// unfrozen baseline row (baseline_pass = -1). Idempotent: re-running with the
// task set the live `full` already carries is a no-op.
import { and, eq, like } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as s from "../db";
import type * as schema from "../db/schema";

export type ReviseResult =
  | { changed: false; variantId: string }
  | { changed: true; variantId: string; archived: { id: string; name: string }[] };

export async function reviseRankedVariant(
  db: NodePgDatabase<typeof schema>,
  opts: { benchmark: string; tasks: string[] },
): Promise<ReviseResult> {
  const names = [...new Set(opts.tasks)];
  if (names.length === 0 || names.length !== opts.tasks.length) {
    throw new Error("tasks must be a non-empty unique list");
  }

  return db.transaction(async (tx) => {
    const [bench] = await tx.select().from(s.benchmarks).where(eq(s.benchmarks.name, opts.benchmark)).limit(1);
    if (!bench) throw new Error(`unknown benchmark: ${opts.benchmark}`);

    const ranked = await tx.select().from(s.benchmarkVariants)
      .where(and(eq(s.benchmarkVariants.benchmarkId, bench.id), eq(s.benchmarkVariants.isRanked, true)));

    // Idempotency: the live `full` already carries exactly this task set.
    if (ranked.length === 1 && ranked[0].name === "full") {
      const current = await tx.select({ name: s.benchmarkTasks.name })
        .from(s.benchmarkVariantTasks)
        .innerJoin(s.benchmarkTasks, eq(s.benchmarkTasks.id, s.benchmarkVariantTasks.taskId))
        .where(eq(s.benchmarkVariantTasks.variantId, ranked[0].id));
      const cur = current.map((r) => r.name).sort();
      if (JSON.stringify(cur) === JSON.stringify([...names].sort())) {
        return { changed: false, variantId: ranked[0].id };
      }
    }

    // Next archive number: 1 + the highest existing full-rN suffix.
    const archives = await tx.select({ name: s.benchmarkVariants.name }).from(s.benchmarkVariants)
      .where(and(eq(s.benchmarkVariants.benchmarkId, bench.id), like(s.benchmarkVariants.name, "full-r%")));
    let next = 1 + archives.reduce((max, { name }) => {
      const n = Number(name.slice("full-r".length));
      return Number.isInteger(n) && n > max ? n : max;
    }, 0);

    const archived: { id: string; name: string }[] = [];
    for (const v of ranked) {
      const archiveName = `full-r${next++}`;
      await tx.update(s.benchmarkVariants)
        .set({ name: archiveName, isRanked: false })
        .where(eq(s.benchmarkVariants.id, v.id));
      archived.push({ id: v.id, name: archiveName });
    }

    const [variant] = await tx.insert(s.benchmarkVariants)
      .values({ benchmarkId: bench.id, name: "full", isRanked: true })
      .returning();

    for (const name of names) {
      let [task] = await tx.select().from(s.benchmarkTasks)
        .where(and(eq(s.benchmarkTasks.benchmarkId, bench.id), eq(s.benchmarkTasks.name, name))).limit(1);
      if (!task) {
        [task] = await tx.insert(s.benchmarkTasks).values({ benchmarkId: bench.id, name }).returning();
      }
      await tx.insert(s.benchmarkVariantTasks).values({ variantId: variant.id, taskId: task.id });
    }

    await tx.insert(s.benchmarkBaselines)
      .values({ benchmarkId: bench.id, variantId: variant.id, baselinePass: "-1" });

    return { changed: true, variantId: variant.id, archived };
  });
}
