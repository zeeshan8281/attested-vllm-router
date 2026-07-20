// Drizzle schema for the derived read model. The committed results/runs/<id>.json stay
// source-of-truth; scripts/sync-runs.ts mirrors each run in here and the leaderboard is
// DERIVED from runs (lib/leaderboard.ts) — one source of truth, analytics query the same
// tables.
//
// Data model (parent → child):
//
//   submissions ─1:N─ runs ─1:N─ trials ─1:N─ task_results
//
//   submissions  one row per PR entry (id = "pr<n>"). A submission can be run MANY
//                times — smoke + one-or-more full attempts (pr<n>-full-a1, -a2, …) —
//                and each is a child `runs` row. Denials (static/judge/budget) never
//                produce a run, so they are a submission with zero child runs. The
//                latest_* columns summarize the newest pipeline outcome for cheap
//                filtering/leaderboard queries.
//   runs         one row per results/runs/<id>.json (spec §7.1); trials kept as a jsonb
//                blob for the app read path.
//   trials       normalized per-trial rows (cost/tokens/generation ids).
//   task_results exploded pass_vector, one row per (run, trial, task).
import {
  pgTable,
  pgEnum,
  text,
  integer,
  bigint,
  real,
  jsonb,
  timestamp,
  boolean,
  primaryKey,
  foreignKey,
  index,
} from "drizzle-orm/pg-core";

// ── submissions (parent) ─────────────────────────────────────────────────────
// One row per PR entry. `latest_*` reflect the furthest/most-recent pipeline
// outcome for the submission; the per-run detail lives in child `runs` rows.
//
//   latest_stage:   static | judge | budget | smoke | integrity | scored
//   latest_outcome: denied (blocked pre-run) | voided (ran, no score) | scored | error
//   latest_reason:  machine reason from the owning module — e.g. tripwire,
//                   manifest-author-mismatch, monthly-budget-exhausted, byok,
//                   off-allowlist, violation. null when scored.
export const submissionStage = pgEnum("submission_stage", [
  "static",
  "judge",
  "budget",
  "smoke",
  "integrity",
  "scored",
]);

export const submissionOutcome = pgEnum("submission_outcome", [
  "denied",
  "voided",
  "scored",
  "error",
]);

export const submissions = pgTable(
  "submissions",
  {
    id: text("id").primaryKey(), // "pr<n>" (or "pr<n>-<author>" when pr is null)
    pr: integer("pr"),
    author: text("author").notNull(),
    entry_name: text("entry_name"),
    head_sha: text("head_sha"), // latest observed PR head (denials carry it; runs may not)
    submission_sha: text("submission_sha"),
    latest_stage: submissionStage("latest_stage").notNull(),
    latest_outcome: submissionOutcome("latest_outcome").notNull(),
    latest_reason: text("latest_reason"),
    latest_detail: text("latest_detail"),
    latest_run_at: timestamp("latest_run_at", { withTimezone: true }), // started_at of the run behind latest_*
    findings: jsonb("findings"), // denial/void evidence for the latest outcome
    created_at: timestamp("created_at", { withTimezone: true }),
    updated_at: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => ({
    byAuthor: index("submissions_author_idx").on(t.author),
    byOutcome: index("submissions_outcome_idx").on(t.latest_outcome),
    byReason: index("submissions_reason_idx").on(t.latest_reason),
  }),
);

// ── runs (child of submissions) ──────────────────────────────────────────────
// One row per results/runs/<id>.json. A submission's smoke + full attempts are all
// separate runs; run_id encodes the attempt (pr<n>-<type>-a<attempt>), so re-runs
// never collide.
export const runs = pgTable("runs", {
  run_id: text("run_id").primaryKey(),
  submission_id: text("submission_id").references(() => submissions.id, {
    onDelete: "cascade",
  }),
  run_type: text("run_type").notNull(), // 'smoke' | 'full' | 'baseline'
  // Which benchmark produced this run. Absent in pre-HB run files; defaults to
  // terminal_bench so historical rows and the TB leaderboard are unchanged.
  benchmark: text("benchmark").notNull().default("terminal_bench"),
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

// ── normalized projections (children of runs) ────────────────────────────────
// The `runs.trials` jsonb keeps the app read path simple. These tables explode the
// same data for analytics (per-trial cost/tokens, per-task pass rates) that a jsonb
// blob can't index. Populated by scripts/sync-runs.ts in the same upsert.

// one row per trial within a run
export const trials = pgTable(
  "trials",
  {
    run_id: text("run_id")
      .notNull()
      .references(() => runs.run_id, { onDelete: "cascade" }),
    trial_index: integer("trial_index").notNull(),
    pass_count: integer("pass_count").notNull(),
    n_errors: integer("n_errors"),
    billed_usd: real("billed_usd").notNull(),
    input_tokens: bigint("input_tokens", { mode: "number" }),
    output_tokens: bigint("output_tokens", { mode: "number" }),
    cache_read_tokens: bigint("cache_read_tokens", { mode: "number" }),
    generation_ids: text("generation_ids").array(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.run_id, t.trial_index] }),
  }),
);

// exploded pass_vector: one row per (run, trial, task)
export const taskResults = pgTable(
  "task_results",
  {
    run_id: text("run_id").notNull(),
    trial_index: integer("trial_index").notNull(),
    task_id: text("task_id").notNull(),
    passed: boolean("passed").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.run_id, t.trial_index, t.task_id] }),
    trialFk: foreignKey({
      columns: [t.run_id, t.trial_index],
      foreignColumns: [trials.run_id, trials.trial_index],
      name: "task_results_trial_fk",
    }).onDelete("cascade"),
    byTask: index("task_results_task_idx").on(t.task_id),
  }),
);

export type SubmissionRow = typeof submissions.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type TrialRow = typeof trials.$inferSelect;
export type TaskResultRow = typeof taskResults.$inferSelect;

// ── referrals ────────────────────────────────────────────────────────────────
// One row per attributed (referrer → referee) pair. A referee can be referred once
// (first-touch). Pays out when the referee lands their first eligible submission.
export const referralStatus = pgEnum("referral_status", ["pending", "qualified", "reversed"]);

export const referrals = pgTable(
  "referrals",
  {
    referrer: text("referrer").notNull(),           // github login
    referee: text("referee").notNull().primaryKey(), // github login — unique
    status: referralStatus("status").notNull().default("pending"),
    qualifying_run_id: text("qualifying_run_id"),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    qualified_at: timestamp("qualified_at", { withTimezone: true }),
  },
  (t) => ({ byReferrer: index("referrals_referrer_idx").on(t.referrer) }),
);

// ── budget grants (append-only ledger) ───────────────────────────────────────
// Effective budget = sum of non-expired grants per user. Clawbacks are negative grants.
export const grantSource = pgEnum("grant_source", ["base", "referral", "admin", "clawback"]);

export const budgetGrants = pgTable(
  "budget_grants",
  {
    id: text("id").primaryKey(),
    user_login: text("user_login").notNull(),
    source: grantSource("source").notNull(),
    smoke_runs: integer("smoke_runs").notNull().default(0),
    full_credits: integer("full_credits").notNull().default(0),
    reason: text("reason"),
    expires_at: timestamp("expires_at", { withTimezone: true }),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ byUser: index("budget_grants_user_idx").on(t.user_login) }),
);

export type ReferralRow = typeof referrals.$inferSelect;
export type BudgetGrantRow = typeof budgetGrants.$inferSelect;
