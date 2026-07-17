// #2 plumbing — mirror committed results/runs/*.json into the DB (idempotent upsert by
// run_id). The committed JSON stays source-of-truth; this just indexes it for
// queries/analytics. CI runs it after a new run lands; safe to re-run any time.
//
// Populates, per run, in one transaction:
//   submissions   — the PARENT PR entry (id = "pr<n>"); latest_* summarize the newest
//                   pipeline outcome. A submission has MANY runs (smoke + full attempts).
//   runs          — the §7.1 child row the app reads (trials kept as a jsonb blob)
//   trials        — normalized per-trial rows (cost/tokens/generation ids)
//   task_results  — exploded pass_vector, one row per (run, trial, task)
//
// Each run's content_sha256 tamper-evidence digest is re-verified (verifyRun from the
// trusted competition core) before it is ingested — an edited/tampered file is refused.
//
//   DATABASE_URL_UNPOOLED=... npx tsx scripts/sync-runs.ts              # all runs
//   DATABASE_URL_UNPOOLED=... npx tsx scripts/sync-runs.ts --file <f>   # one run
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { sql } from "drizzle-orm";
import { runs, trials, taskResults, submissions } from "../lib/db/schema";
import { submissionId } from "./submission-id";
// Trusted tamper-evidence check from the competition core (JS module).
import { verifyRun } from "../../competition/scoring/results.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RUNS_DIR = join(REPO_ROOT, "results", "runs");

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("set DATABASE_URL_UNPOOLED (or DATABASE_URL) to sync");
const db = drizzle(neon(url), { schema: { runs, trials, taskResults, submissions } });

type Json = Record<string, unknown>;
const num = (v: unknown): number | null =>
  v == null || Number.isNaN(Number(v)) ? null : Number(v);

function runRow(j: any) {
  return {
    run_id: j.run_id,
    submission_id: submissionId({ pr: j.pr, author: j.author }),
    run_type: j.run_type,
    benchmark: j.benchmark ?? "terminal_bench",
    pr: j.pr == null ? null : Number.isNaN(Number(j.pr)) ? null : Number(j.pr),
    author: j.author,
    entry_name: j.entry_name ?? null,
    submission_sha: j.submission_sha ?? null,
    pi_version: j.pi_version ?? null,
    config_sha: j.config_sha ?? null,
    started_at: j.started_at ?? null,
    finished_at: j.finished_at ?? null,
    trials: j.trials ?? [],
    median_pass_count: j.median_pass_count,
    median_billed_usd: j.median_billed_usd,
    openrouter_key_name: j.openrouter_key_name ?? null,
    validity: j.validity ?? null,
    anomaly_flags: j.anomaly_flags ?? [],
    voided: Boolean(j.validity?.voided),
  };
}

function trialRows(j: any) {
  return (j.trials ?? []).map((t: any, i: number) => ({
    run_id: j.run_id,
    trial_index: i,
    pass_count: t.pass_count ?? 0,
    n_errors: t.n_errors ?? null,
    billed_usd: Number(t.billed_usd ?? 0),
    input_tokens: num(t.input_tokens),
    output_tokens: num(t.output_tokens),
    cache_read_tokens: num(t.cache_read_tokens),
    generation_ids: Array.isArray(t.generation_ids) ? t.generation_ids : null,
  }));
}

function taskRows(j: any) {
  const rows: { run_id: string; trial_index: number; task_id: string; passed: boolean }[] = [];
  (j.trials ?? []).forEach((t: any, i: number) => {
    for (const [task_id, passed] of Object.entries(t.pass_vector ?? {})) {
      rows.push({ run_id: j.run_id, trial_index: i, task_id, passed: Boolean(passed) });
    }
  });
  return rows;
}

// The PARENT submission row derived from this run: id = "pr<n>", latest_* = this
// run's outcome. On conflict we only ADVANCE latest_* when this run is at least as
// recent as what's recorded (so re-syncing an old smoke can't clobber a newer full).
function parentSubmission(j: any) {
  const v = j.validity ?? { voided: false };
  const voided = Boolean(v.voided);
  let reason: string | null = null;
  let findings: unknown = null;
  if (voided) {
    if (Array.isArray(v.void_reason)) {
      reason =
        v.void_reason.find((f: any) => f.severity === "void")?.type ??
        v.void_reason[0]?.type ??
        "voided";
      findings = v.void_reason;
    } else if (typeof v.void_reason === "string") {
      reason = v.void_reason;
    } else {
      reason = "voided";
    }
  }
  // Stage reflects how far the attempt got. A voided run stopped at integrity; a
  // clean smoke advanced through the smoke gate; a clean full/baseline is scored.
  const stage: "smoke" | "integrity" | "scored" = voided
    ? "integrity"
    : j.run_type === "smoke"
      ? "smoke"
      : "scored";
  return {
    id: submissionId({ pr: j.pr, author: j.author }),
    pr: j.pr == null ? null : Number.isNaN(Number(j.pr)) ? null : Number(j.pr),
    author: j.author,
    entry_name: j.entry_name ?? null,
    head_sha: null,
    submission_sha: j.submission_sha ?? null,
    latest_stage: stage,
    latest_outcome: (voided ? "voided" : "scored") as "voided" | "scored",
    latest_reason: reason,
    latest_detail: typeof v.void_reason === "string" ? v.void_reason : null,
    latest_run_at: j.started_at ? new Date(j.started_at) : null,
    findings,
    created_at: j.started_at ? new Date(j.started_at) : null,
  };
}

async function upsertRun(j: any) {
  const rRow = runRow(j);
  const tRows = trialRows(j);
  const kRows = taskRows(j);
  const sRow = parentSubmission(j);

  await db.transaction(async (tx) => {
    // Parent submission first (FK target). Advance latest_* only when this run is
    // newer-or-equal than the run currently behind latest_* (compare started_at vs
    // latest_run_at); keep the earliest created_at. A NULL incoming timestamp always
    // advances (best-effort ordering when a run lacks started_at). Params are cast to
    // timestamptz so Postgres can infer their type in the bare null-checks.
    const inRunAt = sql`${sRow.latest_run_at ? sRow.latest_run_at.toISOString() : null}::timestamptz`;
    const inCreated = sql`${sRow.created_at ? sRow.created_at.toISOString() : null}::timestamptz`;
    const newer = sql`(${submissions.latest_run_at} is null or ${inRunAt} is null or ${inRunAt} >= ${submissions.latest_run_at})`;
    await tx
      .insert(submissions)
      .values(sRow)
      .onConflictDoUpdate({
        target: submissions.id,
        set: {
          entry_name: sql`coalesce(${sRow.entry_name}, ${submissions.entry_name})`,
          submission_sha: sql`coalesce(${sRow.submission_sha}, ${submissions.submission_sha})`,
          latest_stage: sql`case when ${newer} then ${sRow.latest_stage} else ${submissions.latest_stage} end`,
          latest_outcome: sql`case when ${newer} then ${sRow.latest_outcome} else ${submissions.latest_outcome} end`,
          latest_reason: sql`case when ${newer} then ${sRow.latest_reason} else ${submissions.latest_reason} end`,
          latest_detail: sql`case when ${newer} then ${sRow.latest_detail} else ${submissions.latest_detail} end`,
          latest_run_at: sql`case when ${newer} then ${inRunAt} else ${submissions.latest_run_at} end`,
          findings: sql`case when ${newer} then ${sRow.findings ? JSON.stringify(sRow.findings) : null}::jsonb else ${submissions.findings} end`,
          created_at: sql`least(${submissions.created_at}, ${inCreated})`,
          updated_at: sql`now()`,
        },
      });

    // Child run: upsert by run_id (replay-safe).
    await tx
      .insert(runs)
      .values(rRow)
      .onConflictDoUpdate({ target: runs.run_id, set: rRow });

    // Grandchildren: delete-then-reinsert so a re-sync never leaves stale rows.
    await tx.delete(taskResults).where(sql`${taskResults.run_id} = ${j.run_id}`);
    await tx.delete(trials).where(sql`${trials.run_id} = ${j.run_id}`);
    if (tRows.length) await tx.insert(trials).values(tRows);
    if (kRows.length) await tx.insert(taskResults).values(kRows);
  });
}

function load(path: string): Json {
  const j = JSON.parse(readFileSync(path, "utf8"));
  if (!verifyRun(j)) {
    throw new Error(`content_sha256 mismatch for ${path} — refusing to ingest a tampered/edited run`);
  }
  return j;
}

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf("--file");
  const files =
    fileIdx >= 0
      ? [args[fileIdx + 1]]
      : readdirSync(RUNS_DIR)
          .filter((f) => f.endsWith(".json"))
          .map((f) => join(RUNS_DIR, f));

  let n = 0;
  for (const f of files) {
    let j: any;
    try {
      j = load(f);
    } catch (e) {
      console.warn(`skipping ${f}: ${(e as Error).message}`);
      continue;
    }
    if (!j?.run_id) {
      console.warn(`skipping ${f}: no run_id`);
      continue;
    }
    await upsertRun(j);
    n++;
    console.log(`synced ${j.run_id} (${j.trials?.length ?? 0} trials)`);
  }
  console.log(`synced ${n} run(s) into the DB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
