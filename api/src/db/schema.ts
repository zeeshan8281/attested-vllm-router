import { relations, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const pk = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("user", {
  id: pk(),
  name: text("name").notNull(),
  username: text("username").notNull().unique(),
  pfp: text("pfp"),
  profileUrl: text("profile_url"),
  attrs: jsonb("attrs").notNull().default(sql`'{}'::jsonb`),
  trainingConsentVersion: text("training_consent_version"),
  trainingConsentAt: ts("training_consent_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  deleted: boolean("deleted").notNull().default(false),
});

export const apiKeys = pgTable(
  "api_key",
  {
    id: pk(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hashedKey: text("hashed_key").notNull(),
    prefix: text("prefix").notNull().unique(),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastUsedAt: ts("last_used_at"),
    revoked: boolean("revoked").notNull().default(false),
  },
  (t) => [index("api_key_user_id_idx").on(t.userId)],
);

export const modelCreators = pgTable("model_creator", {
  id: pk(),
  name: text("name").notNull(),
  displayUrl: text("display_url"),
});

export const models = pgTable(
  "model",
  {
    id: pk(),
    name: text("name").notNull(),
    creatorId: uuid("creator_id").notNull().references(() => modelCreators.id, { onDelete: "restrict" }),
  },
  (t) => [index("model_creator_id_idx").on(t.creatorId)],
);

export const providers = pgTable("provider", {
  id: pk(),
  name: text("name").notNull(),
});

export const providerModels = pgTable(
  "provider_model",
  {
    id: pk(),
    providerId: uuid("provider_id").notNull().references(() => providers.id, { onDelete: "restrict" }),
    modelId: uuid("model_id").notNull().references(() => models.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("provider_model_provider_model_uq").on(t.providerId, t.modelId),
    index("provider_model_provider_id_idx").on(t.providerId),
    index("provider_model_model_id_idx").on(t.modelId),
  ],
);

export const providerModelApiCosts = pgTable(
  "provider_model_api_cost",
  {
    id: pk(),
    providerModelId: uuid("provider_model_id").notNull().references(() => providerModels.id, { onDelete: "cascade" }),
    inputM: bigint("input_m", { mode: "number" }).notNull(),
    outputM: bigint("output_m", { mode: "number" }).notNull(),
    cacheReadM: bigint("cache_read_m", { mode: "number" }).notNull(),
    cacheWriteM: bigint("cache_write_m", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
  },
  (t) => [index("provider_model_api_cost_provider_model_id_idx").on(t.providerModelId)],
);

export const harnesses = pgTable("harness", {
  id: pk(),
  name: text("name").notNull().unique(),
  displayUrl: text("display_url"),
});

export const versionedHarnesses = pgTable(
  "versioned_harness",
  {
    id: pk(),
    harnessId: uuid("harness_id").notNull().references(() => harnesses.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    latest: boolean("latest").notNull().default(false),
  },
  (t) => [
    uniqueIndex("versioned_harness_harness_version_uq").on(t.harnessId, t.version),
    uniqueIndex("versioned_harness_one_latest_idx").on(t.harnessId).where(sql`latest = true`),
  ],
);

export const harnessConfigs = pgTable(
  "harness_config",
  {
    id: pk(),
    versionedHarnessId: uuid("versioned_harness_id").notNull().references(() => versionedHarnesses.id, { onDelete: "restrict" }),
    instruction: text("instruction").notNull(),
    skills: jsonb("skills").notNull().default(sql`'{}'::jsonb`),
    agents: jsonb("agents").notNull().default(sql`'{}'::jsonb`),
    contentHash: text("content_hash").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("harness_config_versioned_hash_uq").on(t.versionedHarnessId, t.contentHash),
    index("harness_config_content_hash_idx").on(t.contentHash),
    index("harness_config_versioned_harness_id_idx").on(t.versionedHarnessId),
  ],
);

export const benchmarks = pgTable("benchmark", {
  id: pk(),
  name: text("name").notNull().unique(),
  displayUrl: text("display_url"),
  researchUrl: text("research_url"),
  githubUrl: text("github_url"),
});

export const benchmarkTaskCategories = pgTable("benchmark_task_category", {
  id: pk(),
  name: text("name").notNull(),
});

export const benchmarkTasks = pgTable(
  "benchmark_task",
  {
    id: pk(),
    benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => benchmarkTaskCategories.id, { onDelete: "set null" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("benchmark_task_benchmark_name_uq").on(t.benchmarkId, t.name),
    index("benchmark_task_benchmark_id_idx").on(t.benchmarkId),
    index("benchmark_task_category_id_idx").on(t.categoryId),
  ],
);

export const benchmarkVariants = pgTable(
  "benchmark_variant",
  {
    id: pk(),
    benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isRanked: boolean("is_ranked").notNull().default(false),
  },
  (t) => [
    uniqueIndex("benchmark_variant_benchmark_name_uq").on(t.benchmarkId, t.name),
    index("benchmark_variant_benchmark_id_idx").on(t.benchmarkId),
  ],
);

export const benchmarkVariantTasks = pgTable(
  "benchmark_variant_task",
  {
    variantId: uuid("variant_id").notNull().references(() => benchmarkVariants.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").notNull().references(() => benchmarkTasks.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.variantId, t.taskId] }),
    index("benchmark_variant_task_task_id_idx").on(t.taskId),
  ],
);

export const benchmarkSubmissions = pgTable(
  "benchmark_submission",
  {
    id: pk(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "restrict" }),
    primaryProviderModelId: uuid("primary_provider_model_id").notNull().references(() => providerModels.id, { onDelete: "restrict" }),
    harnessConfigId: uuid("harness_config_id").notNull().references(() => harnessConfigs.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id").notNull().references(() => benchmarkVariants.id, { onDelete: "restrict" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    screening: jsonb("screening").notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    index("benchmark_submission_user_id_idx").on(t.userId),
    index("benchmark_submission_benchmark_id_idx").on(t.benchmarkId),
    index("benchmark_submission_primary_provider_model_id_idx").on(t.primaryProviderModelId),
    index("benchmark_submission_harness_config_id_idx").on(t.harnessConfigId),
    index("benchmark_submission_variant_id_idx").on(t.variantId),
  ],
);

export const benchmarkSubmissionModels = pgTable(
  "benchmark_submission_model",
  {
    id: pk(),
    submissionId: uuid("submission_id").notNull().references(() => benchmarkSubmissions.id, { onDelete: "cascade" }),
    providerModelId: uuid("provider_model_id").notNull().references(() => providerModels.id, { onDelete: "restrict" }),
    role: text("role").notNull(),
  },
  (t) => [
    uniqueIndex("benchmark_submission_model_sub_model_role_uq").on(t.submissionId, t.providerModelId, t.role),
    index("benchmark_submission_model_submission_id_idx").on(t.submissionId),
    index("benchmark_submission_model_provider_model_id_idx").on(t.providerModelId),
  ],
);

export const benchmarkSubmissionTasks = pgTable(
  "benchmark_submission_task",
  {
    id: pk(),
    submissionId: uuid("submission_id").notNull().references(() => benchmarkSubmissions.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").notNull().references(() => benchmarkTasks.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("benchmark_submission_task_submission_task_uq").on(t.submissionId, t.taskId),
    index("benchmark_submission_task_submission_id_idx").on(t.submissionId),
  ],
);

export const benchmarkRuns = pgTable(
  "benchmark_run",
  {
    id: pk(),
    submissionId: uuid("submission_id").notNull().references(() => benchmarkSubmissions.id, { onDelete: "cascade" }),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
  },
  (t) => [index("benchmark_run_submission_id_idx").on(t.submissionId, t.completedAt)],
);

export const benchmarkBaselines = pgTable(
  "benchmark_baseline",
  {
    id: pk(),
    benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull().references(() => benchmarkVariants.id, { onDelete: "cascade" }),
    baselinePass: numeric("baseline_pass").notNull(),
    baselineRunId: uuid("baseline_run_id").references(() => benchmarkRuns.id, { onDelete: "set null" }),
    frozenAt: ts("frozen_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("benchmark_baseline_benchmark_variant_uq").on(t.benchmarkId, t.variantId),
    index("benchmark_baseline_variant_id_idx").on(t.variantId),
  ],
);

export const benchmarkTaskRuns = pgTable(
  "benchmark_task_run",
  {
    id: pk(),
    runId: uuid("run_id").notNull().references(() => benchmarkRuns.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").notNull().references(() => benchmarkTasks.id, { onDelete: "restrict" }),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    artifact: text("artifact"),
  },
  (t) => [index("benchmark_task_run_run_id_idx").on(t.runId)],
);

export const benchmarkResults = pgTable(
  "benchmark_result",
  {
    id: pk(),
    runId: uuid("run_id").notNull().references(() => benchmarkRuns.id, { onDelete: "cascade" }),
    score: numeric("score"),
    durationMs: bigint("duration_ms", { mode: "number" }),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }),
    error: text("error"),
    artifact: text("artifact"),
  },
  (t) => [
    uniqueIndex("benchmark_result_run_id_uq").on(t.runId),
    index("benchmark_result_score_idx").on(t.score),
    index("benchmark_result_duration_ms_idx").on(t.durationMs),
    index("benchmark_result_cost_usd_idx").on(t.costUsd),
  ],
);

export const benchmarkResultModelCosts = pgTable(
  "benchmark_result_model_cost",
  {
    id: pk(),
    resultId: uuid("result_id").notNull().references(() => benchmarkResults.id, { onDelete: "cascade" }),
    providerModelId: uuid("provider_model_id").notNull().references(() => providerModels.id, { onDelete: "restrict" }),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }),
    inputTokens: bigint("input_tokens", { mode: "number" }),
    outputTokens: bigint("output_tokens", { mode: "number" }),
    cacheReadTokens: bigint("cache_read_tokens", { mode: "number" }),
  },
  (t) => [
    uniqueIndex("benchmark_result_model_cost_result_model_uq").on(t.resultId, t.providerModelId),
    index("benchmark_result_model_cost_result_id_idx").on(t.resultId),
    index("benchmark_result_model_cost_provider_model_id_idx").on(t.providerModelId),
  ],
);

export const benchmarkTaskResults = pgTable(
  "benchmark_task_result",
  {
    id: pk(),
    resultId: uuid("result_id").notNull().references(() => benchmarkResults.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").notNull().references(() => benchmarkTasks.id, { onDelete: "restrict" }),
    score: numeric("score"),
    durationMs: bigint("duration_ms", { mode: "number" }),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }),
    error: text("error"),
    artifact: text("artifact"),
  },
  (t) => [
    uniqueIndex("benchmark_task_result_result_task_uq").on(t.resultId, t.taskId),
    index("benchmark_task_result_result_id_idx").on(t.resultId),
    index("benchmark_task_result_task_id_idx").on(t.taskId),
  ],
);
