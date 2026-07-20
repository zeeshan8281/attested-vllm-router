import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema";
import { requireAuth } from "../auth/middleware";
import { contentHash } from "../lib/hash";
import { getAgentModelParser } from "../harness/agentModels";

const CreateBody = z.object({
  benchmark: z.string(),
  model: z.string(),
  harness: z.string(),
  harness_version: z.string().optional(),
  variant: z.string(),
  instruction: z.string(),
  skills: z.record(z.string()).default({}),
  agents: z.record(z.string()).default({}),
});

export function mountBenchmarkRoutes(app: OpenAPIHono) {
  app.post("/benchmark", requireAuth(), async (c) => {
    const { db, overlays, queue } = c.get("deps");
    const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const body = parsed.data;

    const [benchmark] = await db.select().from(schema.benchmarks).where(eq(schema.benchmarks.name, body.benchmark)).limit(1);
    if (!benchmark) return c.json({ error: "unknown benchmark" }, 400);
    const [primaryModel] = await db.select().from(schema.providerModels).where(eq(schema.providerModels.name, body.model)).limit(1);
    if (!primaryModel) return c.json({ error: "unknown model" }, 400);
    const [harness] = await db.select().from(schema.harnesses).where(eq(schema.harnesses.name, body.harness)).limit(1);
    if (!harness) return c.json({ error: "unknown harness" }, 400);

    let versioned;
    if (body.harness_version) {
      [versioned] = await db.select().from(schema.versionedHarnesses)
        .where(and(eq(schema.versionedHarnesses.harnessId, harness.id), eq(schema.versionedHarnesses.version, body.harness_version))).limit(1);
    } else {
      [versioned] = await db.select().from(schema.versionedHarnesses)
        .where(and(eq(schema.versionedHarnesses.harnessId, harness.id), eq(schema.versionedHarnesses.latest, true))).limit(1);
    }
    if (!versioned) return c.json({ error: "unknown harness version" }, 400);

    const [variant] = await db.select().from(schema.benchmarkVariants)
      .where(and(eq(schema.benchmarkVariants.benchmarkId, benchmark.id), eq(schema.benchmarkVariants.name, body.variant))).limit(1);
    if (!variant) return c.json({ error: "unknown variant" }, 400);

    // Derive the model set from the agent definitions (pluggable per harness, Task 6.5).
    // role 'primary' -> the request's model; role <agentName> -> the model that definition pins.
    const derived = getAgentModelParser(harness.name)(body.agents);
    const modelRoles: { role: string; providerModelId: string }[] = [{ role: "primary", providerModelId: primaryModel.id }];
    for (const ref of derived) {
      const [pm] = await db.select().from(schema.providerModels).where(eq(schema.providerModels.name, ref.model)).limit(1);
      if (!pm) return c.json({ error: `unknown model for agent '${ref.agentName}': ${ref.model}` }, 400);
      modelRoles.push({ role: ref.agentName, providerModelId: pm.id });
    }

    const hash = contentHash(body.instruction, body.skills, body.agents);
    let [config] = await db.select().from(schema.harnessConfigs)
      .where(and(eq(schema.harnessConfigs.versionedHarnessId, versioned.id), eq(schema.harnessConfigs.contentHash, hash))).limit(1);
    if (!config) {
      [config] = await db.insert(schema.harnessConfigs)
        .values({ versionedHarnessId: versioned.id, instruction: body.instruction, skills: body.skills, agents: body.agents, contentHash: hash })
        .returning();
      await overlays.putOverlay(hash, body.instruction, body.skills, body.agents);
    }

    const variantTasks = await db.select({ taskId: schema.benchmarkVariantTasks.taskId })
      .from(schema.benchmarkVariantTasks).where(eq(schema.benchmarkVariantTasks.variantId, variant.id));

    const [submission] = await db.insert(schema.benchmarkSubmissions)
      .values({ userId: c.get("userId"), benchmarkId: benchmark.id, primaryProviderModelId: primaryModel.id, harnessConfigId: config.id, variantId: variant.id })
      .returning();

    await db.insert(schema.benchmarkSubmissionModels)
      .values(modelRoles.map((m) => ({ submissionId: submission.id, providerModelId: m.providerModelId, role: m.role })));

    if (variantTasks.length) {
      await db.insert(schema.benchmarkSubmissionTasks)
        .values(variantTasks.map((vt) => ({ submissionId: submission.id, taskId: vt.taskId })));
    }

    const [run] = await db.insert(schema.benchmarkRuns).values({ submissionId: submission.id }).returning();
    await queue.enqueue(benchmark.name, { submissionId: submission.id, runId: run.id });

    return c.json({ id: submission.id }, 201);
  });

  app.get("/benchmark/:id", async (c) => {
    const { db } = c.get("deps");
    const id = c.req.param("id");

    const [submission] = await db.select().from(schema.benchmarkSubmissions).where(eq(schema.benchmarkSubmissions.id, id)).limit(1);
    if (!submission) return c.json({ error: "not found" }, 404);

    const models = await db
      .select({ role: schema.benchmarkSubmissionModels.role, providerModelId: schema.benchmarkSubmissionModels.providerModelId })
      .from(schema.benchmarkSubmissionModels)
      .where(eq(schema.benchmarkSubmissionModels.submissionId, id));

    const submissionTasks = await db
      .select({ id: schema.benchmarkSubmissionTasks.id })
      .from(schema.benchmarkSubmissionTasks)
      .where(eq(schema.benchmarkSubmissionTasks.submissionId, id));
    const tasksTotal = submissionTasks.length;

    const runs = await db.select().from(schema.benchmarkRuns)
      .where(eq(schema.benchmarkRuns.submissionId, id))
      .orderBy(schema.benchmarkRuns.completedAt);
    const latest = runs.at(-1);

    if (!latest) {
      return c.json({ id, state: "queued", tasksDone: 0, tasksTotal, models, result: null, modelCosts: [], taskResults: [], artifacts: {} });
    }

    const [result] = await db.select().from(schema.benchmarkResults).where(eq(schema.benchmarkResults.runId, latest.id)).limit(1);
    const taskRuns = await db.select().from(schema.benchmarkTaskRuns).where(eq(schema.benchmarkTaskRuns.runId, latest.id));
    const tasksDone = taskRuns.filter((tr) => tr.completedAt !== null).length;

    let state: string;
    if (!latest.startedAt) state = "queued";
    else if (!latest.completedAt) state = "running";
    else state = result?.error ? "failed" : "completed";

    const taskResults = result
      ? await db.select().from(schema.benchmarkTaskResults).where(eq(schema.benchmarkTaskResults.resultId, result.id))
      : [];
    const modelCosts = result
      ? await db.select().from(schema.benchmarkResultModelCosts).where(eq(schema.benchmarkResultModelCosts.resultId, result.id))
      : [];

    return c.json({
      id,
      state,
      tasksDone,
      tasksTotal,
      models,
      result: result
        ? { score: result.score, durationMs: result.durationMs, costUsd: result.costUsd, error: result.error }
        : null,
      modelCosts,
      taskResults,
      artifacts: { aggregate: result?.artifact ?? null },
    });
  });
}
