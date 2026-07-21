import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc as ascFn, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema";
import { requireAuth } from "../auth/middleware";
import { contentHash } from "@harness-arena/shared";
import { getAgentModelParser } from "../harness/agentModels";
import { rankRows } from "../lib/leaderboard";
import { screenSubmission } from "../antiabuse/gate";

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
  app.get("/benchmark/catalog", async (c) => {
    const { db, env } = c.get("deps");
    const benches = await db.select({ id: schema.benchmarks.id, name: schema.benchmarks.name }).from(schema.benchmarks);
    const variantRows = await db
      .select({ benchmark: schema.benchmarks.name, variant: schema.benchmarkVariants.name })
      .from(schema.benchmarkVariants)
      .innerJoin(schema.benchmarks, eq(schema.benchmarks.id, schema.benchmarkVariants.benchmarkId));
    const modelRows = await db.select({ name: schema.providerModels.name }).from(schema.providerModels);
    const harnessRows = await db.select({ name: schema.harnesses.name }).from(schema.harnesses);
    const latestRows = await db
      .select({ harness: schema.harnesses.name, version: schema.versionedHarnesses.version })
      .from(schema.versionedHarnesses)
      .innerJoin(schema.harnesses, eq(schema.harnesses.id, schema.versionedHarnesses.harnessId))
      .where(eq(schema.versionedHarnesses.latest, true));

    const variants: Record<string, string[]> = {};
    for (const r of variantRows) (variants[r.benchmark] ??= []).push(r.variant);
    const latest_harness_version: Record<string, string> = {};
    for (const r of latestRows) latest_harness_version[r.harness] = r.version;

    return c.json({
      benchmarks: benches.map((b) => b.name),
      variants,
      models: modelRows.map((m) => m.name),
      harnesses: harnessRows.map((h) => h.name),
      latest_harness_version,
      template_revision: env.TEMPLATE_REVISION ?? "unknown",
    });
  });

  app.post("/benchmark", requireAuth(), async (c) => {
    const { db, overlays, queue } = c.get("deps");
    const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const body = parsed.data;

    // Anti-abuse gate: screen synchronously before any persist/enqueue. A block
    // returns 422 with the reason and stores nothing.
    const screening = await screenSubmission(
      { instruction: body.instruction, skills: body.skills, agents: body.agents },
      { apiKey: c.get("deps").env.ANTHROPIC_API_KEY, judge: c.get("deps").judge },
    );
    if (!screening.allowed) {
      return c.json({ error: "submission blocked", reason: screening.reason }, 422);
    }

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
      .values({ userId: c.get("userId"), benchmarkId: benchmark.id, primaryProviderModelId: primaryModel.id, harnessConfigId: config.id, variantId: variant.id, screening })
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

    // Include the provider model NAME (the OpenRouter slug) alongside role + the UUID id.
    // The worker's cost aggregation keys per-model costs by slug (providerModels.name) but
    // the API's benchmark_result_model_cost.provider_model_id is a UUID FK — the worker uses
    // this name→providerModelId mapping to translate slugs to real UUIDs before PATCHing.
    const models = await db
      .select({
        role: schema.benchmarkSubmissionModels.role,
        providerModelId: schema.benchmarkSubmissionModels.providerModelId,
        name: schema.providerModels.name,
      })
      .from(schema.benchmarkSubmissionModels)
      .innerJoin(schema.providerModels, eq(schema.providerModels.id, schema.benchmarkSubmissionModels.providerModelId))
      .where(eq(schema.benchmarkSubmissionModels.submissionId, id));

    const [primaryModel] = await db
      .select({ name: schema.providerModels.name })
      .from(schema.providerModels)
      .where(eq(schema.providerModels.id, submission.primaryProviderModelId))
      .limit(1);

    const tasks = await db
      .select({ id: schema.benchmarkTasks.id, name: schema.benchmarkTasks.name })
      .from(schema.benchmarkSubmissionTasks)
      .innerJoin(schema.benchmarkTasks, eq(schema.benchmarkTasks.id, schema.benchmarkSubmissionTasks.taskId))
      .where(eq(schema.benchmarkSubmissionTasks.submissionId, id));
    const tasksTotal = tasks.length;

    const [cfg] = await db
      .select({ contentHash: schema.harnessConfigs.contentHash })
      .from(schema.harnessConfigs)
      .where(eq(schema.harnessConfigs.id, submission.harnessConfigId))
      .limit(1);

    const [benchmarkRow] = await db
      .select({ name: schema.benchmarks.name })
      .from(schema.benchmarks)
      .where(eq(schema.benchmarks.id, submission.benchmarkId))
      .limit(1);

    const primaryModelName = primaryModel?.name ?? null;
    const configContentHash = cfg?.contentHash ?? null;
    const benchmarkName = benchmarkRow?.name ?? null;

    const runs = await db.select().from(schema.benchmarkRuns)
      .where(eq(schema.benchmarkRuns.submissionId, id))
      .orderBy(schema.benchmarkRuns.completedAt);
    const latest = runs.at(-1);

    if (!latest) {
      return c.json({ id, state: "queued", tasksDone: 0, tasksTotal, models, primaryModelName, tasks, contentHash: configContentHash, benchmark: benchmarkName, result: null, modelCosts: [], taskResults: [], artifacts: {} });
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
      primaryModelName,
      tasks,
      contentHash: configContentHash,
      benchmark: benchmarkName,
      result: result
        ? { score: result.score, durationMs: result.durationMs, costUsd: result.costUsd, error: result.error }
        : null,
      modelCosts,
      taskResults,
      artifacts: { aggregate: result?.artifact ?? null },
    });
  });

  app.get("/benchmark/:id/config", async (c) => {
    const { db } = c.get("deps");
    const [row] = await db
      .select({
        instruction: schema.harnessConfigs.instruction,
        skills: schema.harnessConfigs.skills,
        agents: schema.harnessConfigs.agents,
        harnessVersion: schema.versionedHarnesses.version,
      })
      .from(schema.benchmarkSubmissions)
      .innerJoin(schema.harnessConfigs, eq(schema.harnessConfigs.id, schema.benchmarkSubmissions.harnessConfigId))
      .innerJoin(schema.versionedHarnesses, eq(schema.versionedHarnesses.id, schema.harnessConfigs.versionedHarnessId))
      .where(eq(schema.benchmarkSubmissions.id, c.req.param("id")))
      .limit(1);
    if (!row) return c.json({ error: "not found" }, 404);
    return c.json({
      instruction: row.instruction,
      skills: row.skills,
      agents: row.agents,
      harness_version: row.harnessVersion,
    });
  });

  app.get("/benchmark", async (c) => {
    const { db } = c.get("deps");
    const q = c.req.query();
    const orderBy = (q.order_by ?? "score") as "score" | "time" | "cost";
    const ascending = q.asc === "true";
    const limit = Math.min(Number(q.limit ?? 50) || 50, 200);
    const offset = Number(q.offset ?? 0) || 0;

    const col = {
      score: schema.benchmarkResults.score,
      time: schema.benchmarkResults.durationMs,
      cost: schema.benchmarkResults.costUsd,
    }[orderBy];

    const filters = [eq(schema.benchmarkVariants.isRanked, true)];
    if (q.username) filters.push(eq(schema.users.username, q.username));
    if (q.model) filters.push(eq(schema.providerModels.name, q.model));
    if (q.harness) filters.push(eq(schema.harnesses.name, q.harness));
    if (q.harness_version) filters.push(eq(schema.versionedHarnesses.version, q.harness_version));
    if (q.variant) filters.push(eq(schema.benchmarkVariants.name, q.variant));
    if (q.benchmark) filters.push(eq(schema.benchmarks.name, q.benchmark));
    if (q.instruction) filters.push(eq(schema.harnessConfigs.instruction, q.instruction));
    if (q.agents) filters.push(sql`${schema.harnessConfigs.agents}::text = ${q.agents}`);
    if (q.uses_model) {
      // any-role match: the submission used a provider_model whose name = uses_model
      filters.push(sql`EXISTS (
        SELECT 1 FROM benchmark_submission_model bsm
        JOIN provider_model pm ON pm.id = bsm.provider_model_id
        WHERE bsm.submission_id = ${schema.benchmarkSubmissions.id} AND pm.name = ${q.uses_model}
      )`);
    }

    // Join the result of each submission's latest completed run via a correlated
    // condition expressed as raw SQL in the ON clause (Drizzle passes it through).
    // `providerModels` is joined on the PRIMARY model, so `?model=` matches primary.
    const rows = await db
      .select({
        submissionId: schema.benchmarkSubmissions.id,
        username: schema.users.username,
        model: schema.providerModels.name,
        harness: schema.harnesses.name,
        harnessVersion: schema.versionedHarnesses.version,
        variant: schema.benchmarkVariants.name,
        benchmark: schema.benchmarks.name,
        score: schema.benchmarkResults.score,
        durationMs: schema.benchmarkResults.durationMs,
        costUsd: schema.benchmarkResults.costUsd,
      })
      .from(schema.benchmarkSubmissions)
      .innerJoin(schema.users, eq(schema.users.id, schema.benchmarkSubmissions.userId))
      .innerJoin(schema.providerModels, eq(schema.providerModels.id, schema.benchmarkSubmissions.primaryProviderModelId))
      .innerJoin(schema.benchmarkVariants, eq(schema.benchmarkVariants.id, schema.benchmarkSubmissions.variantId))
      .innerJoin(schema.benchmarks, eq(schema.benchmarks.id, schema.benchmarkVariants.benchmarkId))
      .innerJoin(schema.harnessConfigs, eq(schema.harnessConfigs.id, schema.benchmarkSubmissions.harnessConfigId))
      .innerJoin(schema.versionedHarnesses, eq(schema.versionedHarnesses.id, schema.harnessConfigs.versionedHarnessId))
      .innerJoin(schema.harnesses, eq(schema.harnesses.id, schema.versionedHarnesses.harnessId))
      .innerJoin(
        schema.benchmarkResults,
        sql`${schema.benchmarkResults.runId} = (
          SELECT br.id FROM benchmark_run br
          WHERE br.submission_id = ${schema.benchmarkSubmissions.id}
          ORDER BY br.completed_at DESC NULLS LAST
          LIMIT 1
        )`,
      )
      .where(and(...filters))
      .orderBy(ascending ? ascFn(col) : desc(col))
      .limit(limit)
      .offset(offset);

    // Frozen baseline for the ranked variant of the benchmark in scope. Scope order:
    // explicit ?benchmark, else the benchmark of the returned rows (they share one
    // unless the caller mixes benchmarks with no filter), else the sole ranked
    // variant (fresh/empty leaderboard).
    const benchmarkScope = q.benchmark ?? rows[0]?.benchmark;
    const baselineFilters = [eq(schema.benchmarkVariants.isRanked, true)];
    if (benchmarkScope) baselineFilters.push(eq(schema.benchmarks.name, benchmarkScope));
    const [baselineRow] = await db
      .select({ baselinePass: schema.benchmarkBaselines.baselinePass })
      .from(schema.benchmarkBaselines)
      .innerJoin(schema.benchmarkVariants, eq(schema.benchmarkVariants.id, schema.benchmarkBaselines.variantId))
      .innerJoin(schema.benchmarks, eq(schema.benchmarks.id, schema.benchmarkBaselines.benchmarkId))
      .where(and(...baselineFilters))
      .limit(1);
    const baselinePass = baselineRow ? Number(baselineRow.baselinePass) : -1;

    const scored = rows.map((r) => ({ ...r, score: Number(r.score) }));
    const { ranked, belowBar } = rankRows(scored, baselinePass);
    return c.json({ rows: ranked, ranked, belowBar, baselinePass, limit, offset });
  });
}
