// Drizzle schema. The `runs` table mirrors results/runs/<id>.json (spec §7.1); the
// committed JSON stays source-of-truth and the pipeline syncs each run in here (see
// scripts/sync-runs.ts). The leaderboard is DERIVED from runs (lib/leaderboard.ts), not
// stored — one source of truth, and analytics query the same table.
import { pgTable, text, integer, real, jsonb, timestamp, boolean } from "drizzle-orm/pg-core";

export const runs = pgTable("runs", {
  run_id: text("run_id").primaryKey(),
  run_type: text("run_type").notNull(), // 'smoke' | 'full' | 'baseline'
  pr: integer("pr"),
  author: text("author").notNull(),
  entry_name: text("entry_name"),
  submission_sha: text("submission_sha"),
  pi_version: text("pi_version"),
  config_sha: text("config_sha"),
  started_at: text("started_at"),
  finished_at: text("finished_at"),
  trials: jsonb("trials").$type<Trial[]>().notNull().default([]),
  median_pass_count: real("median_pass_count").notNull(),
  median_billed_usd: real("median_billed_usd").notNull(),
  openrouter_key_name: text("openrouter_key_name"),
  validity: jsonb("validity").$type<Validity>(),
  anomaly_flags: jsonb("anomaly_flags").$type<unknown[]>().default([]),
  voided: boolean("voided").notNull().default(false), // denormalized from validity for cheap filtering
  created_at: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export type Trial = {
  pass_vector?: Record<string, boolean>;
  pass_count: number;
  billed_usd: number;
  generation_ids?: string[];
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
};

export type Validity = {
  byok_zero?: boolean;
  models_allowlisted?: boolean;
  post_teardown_records?: boolean;
  voided?: boolean;
  void_reason?: unknown;
};

export type RunRow = typeof runs.$inferSelect;
