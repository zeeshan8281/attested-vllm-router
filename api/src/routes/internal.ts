import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema";
import { requireWorker } from "../auth/middleware";

const numish = z.union([z.number(), z.string()]).optional();
const Body = z.object({
  started: z.boolean().optional(),
  completed: z.boolean().optional(),
  taskRuns: z.array(z.object({ taskId: z.string(), startedAt: z.string().optional(), completedAt: z.string().optional(), artifact: z.string().optional() })).optional(),
  result: z.object({ score: numish, durationMs: z.number().optional(), costUsd: numish, error: z.string().optional(), artifact: z.string().optional() }).optional(),
  taskResults: z.array(z.object({ taskId: z.string(), score: numish, durationMs: z.number().optional(), costUsd: numish, error: z.string().optional(), artifact: z.string().optional() })).optional(),
  modelCosts: z.array(z.object({ providerModelId: z.string(), costUsd: numish, inputTokens: z.number().optional(), outputTokens: z.number().optional(), cacheReadTokens: z.number().optional() })).optional(),
});

const toNumeric = (v: number | string | undefined) => (v === undefined ? undefined : String(v));

export function mountInternalRoutes(app: OpenAPIHono, secret: string) {
  app.patch("/internal/runs/:id", requireWorker(secret), async (c) => {
    const { db } = c.get("deps");
    const runId = c.req.param("id");
    const parsed = Body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const body = parsed.data;

    const [run] = await db.select().from(schema.benchmarkRuns).where(eq(schema.benchmarkRuns.id, runId)).limit(1);
    if (!run) return c.json({ error: "not found" }, 404);

    if (body.started && !run.startedAt) {
      await db.update(schema.benchmarkRuns).set({ startedAt: new Date() }).where(eq(schema.benchmarkRuns.id, runId));
    }
    if (body.completed && !run.completedAt) {
      await db.update(schema.benchmarkRuns).set({ completedAt: new Date() }).where(eq(schema.benchmarkRuns.id, runId));
    }

    for (const tr of body.taskRuns ?? []) {
      const [existing] = await db.select({ id: schema.benchmarkTaskRuns.id }).from(schema.benchmarkTaskRuns)
        .where(and(eq(schema.benchmarkTaskRuns.runId, runId), eq(schema.benchmarkTaskRuns.taskId, tr.taskId))).limit(1);
      const values = {
        startedAt: tr.startedAt ? new Date(tr.startedAt) : undefined,
        completedAt: tr.completedAt ? new Date(tr.completedAt) : undefined,
        artifact: tr.artifact,
      };
      if (existing) await db.update(schema.benchmarkTaskRuns).set(values).where(eq(schema.benchmarkTaskRuns.id, existing.id));
      else await db.insert(schema.benchmarkTaskRuns).values({ runId, taskId: tr.taskId, ...values });
    }

    let resultId: string | undefined;
    if (body.result) {
      const [existing] = await db.select().from(schema.benchmarkResults).where(eq(schema.benchmarkResults.runId, runId)).limit(1);
      const values = {
        score: toNumeric(body.result.score),
        durationMs: body.result.durationMs,
        costUsd: toNumeric(body.result.costUsd),
        error: body.result.error,
        artifact: body.result.artifact,
      };
      if (existing) { await db.update(schema.benchmarkResults).set(values).where(eq(schema.benchmarkResults.id, existing.id)); resultId = existing.id; }
      else { const [r] = await db.insert(schema.benchmarkResults).values({ runId, ...values }).returning({ id: schema.benchmarkResults.id }); resultId = r.id; }
    } else {
      const [existing] = await db.select({ id: schema.benchmarkResults.id }).from(schema.benchmarkResults).where(eq(schema.benchmarkResults.runId, runId)).limit(1);
      resultId = existing?.id;
    }

    if (body.taskResults && resultId) {
      for (const tr of body.taskResults) {
        const [existing] = await db.select({ id: schema.benchmarkTaskResults.id }).from(schema.benchmarkTaskResults)
          .where(and(eq(schema.benchmarkTaskResults.resultId, resultId), eq(schema.benchmarkTaskResults.taskId, tr.taskId))).limit(1);
        const values = { score: toNumeric(tr.score), durationMs: tr.durationMs, costUsd: toNumeric(tr.costUsd), error: tr.error, artifact: tr.artifact };
        if (existing) await db.update(schema.benchmarkTaskResults).set(values).where(eq(schema.benchmarkTaskResults.id, existing.id));
        else await db.insert(schema.benchmarkTaskResults).values({ resultId, taskId: tr.taskId, ...values });
      }
    }

    if (body.modelCosts && resultId) {
      for (const mc of body.modelCosts) {
        const [existing] = await db.select({ id: schema.benchmarkResultModelCosts.id }).from(schema.benchmarkResultModelCosts)
          .where(and(eq(schema.benchmarkResultModelCosts.resultId, resultId), eq(schema.benchmarkResultModelCosts.providerModelId, mc.providerModelId))).limit(1);
        const values = { costUsd: toNumeric(mc.costUsd), inputTokens: mc.inputTokens, outputTokens: mc.outputTokens, cacheReadTokens: mc.cacheReadTokens };
        if (existing) await db.update(schema.benchmarkResultModelCosts).set(values).where(eq(schema.benchmarkResultModelCosts.id, existing.id));
        else await db.insert(schema.benchmarkResultModelCosts).values({ resultId, providerModelId: mc.providerModelId, ...values });
      }
    }

    return c.json({ ok: true });
  });

  const BaselineBody = z.object({
    baselinePass: z.number(),
    baselineRunId: z.string().uuid().optional(),
  });

  app.patch("/internal/baselines/:benchmark/:variant", requireWorker(secret), async (c) => {
    const { db } = c.get("deps");
    const parsed = BaselineBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);

    const [benchmark] = await db.select().from(schema.benchmarks)
      .where(eq(schema.benchmarks.name, c.req.param("benchmark"))).limit(1);
    if (!benchmark) return c.json({ error: "unknown benchmark" }, 404);
    const [variant] = await db.select().from(schema.benchmarkVariants)
      .where(and(eq(schema.benchmarkVariants.benchmarkId, benchmark.id), eq(schema.benchmarkVariants.name, c.req.param("variant")))).limit(1);
    if (!variant) return c.json({ error: "unknown variant" }, 404);

    const values = {
      benchmarkId: benchmark.id,
      variantId: variant.id,
      baselinePass: String(parsed.data.baselinePass),
      baselineRunId: parsed.data.baselineRunId,
      frozenAt: new Date(),
    };
    const [existing] = await db.select({ id: schema.benchmarkBaselines.id }).from(schema.benchmarkBaselines)
      .where(and(eq(schema.benchmarkBaselines.benchmarkId, benchmark.id), eq(schema.benchmarkBaselines.variantId, variant.id))).limit(1);
    if (existing) await db.update(schema.benchmarkBaselines).set(values).where(eq(schema.benchmarkBaselines.id, existing.id));
    else await db.insert(schema.benchmarkBaselines).values(values);

    return c.json({ ok: true, baselinePass: parsed.data.baselinePass });
  });
}
