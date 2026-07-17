// record-submission.ts — record a submission DENIAL into the DB (submissions parent
// table). This is the sink for attempts DENIED before any billed run (static checks,
// judge, budget) — they never produce a results/runs/<id>.json, so sync-runs.ts (which
// walks committed run files) would never see them. Scored/voided runs are recorded by
// sync-runs.ts, which also upserts the parent submission; this covers everything
// upstream of a run. A denied submission is simply a parent row with zero child runs.
//
// Reason vocabulary (owning module → reasons):
//   static (competition/anti-abuse/checks.mjs):
//     no-single-submission-author | path-outside-submission | vendored-pi-modification |
//     manifest-unparseable | manifest-author-mismatch | too-many-files |
//     submission-too-large | tripwire
//   judge (competition/anti-abuse/judge.mjs): suspicious | violation | mixed-changes
//   budget (competition/scoring/budget.mjs):
//     monthly-budget-exhausted | monthly-budget-insufficient-headroom
//
//   DATABASE_URL_UNPOOLED=... npx tsx scripts/record-submission.ts \
//     --pr 12 --author alice --head-sha <sha> \
//     --stage static --outcome denied --reason tripwire \
//     [--detail "..."] [--findings-file findings.json] [--entry-name "cheap-harness"]
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { sql } from "drizzle-orm";
import { submissions } from "../lib/db/schema";
import { submissionId } from "./submission-id";

const STAGES = ["static", "judge", "budget", "smoke", "integrity", "scored"] as const;
const OUTCOMES = ["denied", "voided", "scored", "error"] as const;
type Stage = (typeof STAGES)[number];
type Outcome = (typeof OUTCOMES)[number];

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

function main() {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) throw new Error("set DATABASE_URL_UNPOOLED (or DATABASE_URL) to record");

  const author = arg("--author");
  const stage = arg("--stage") as Stage | null;
  const outcome = arg("--outcome") as Outcome | null;
  if (!author) throw new Error("--author is required");
  if (!stage || !STAGES.includes(stage)) throw new Error(`--stage must be one of ${STAGES.join(", ")}`);
  if (!outcome || !OUTCOMES.includes(outcome)) throw new Error(`--outcome must be one of ${OUTCOMES.join(", ")}`);

  const prRaw = arg("--pr");
  const pr = prRaw == null || Number.isNaN(Number(prRaw)) ? null : Number(prRaw);
  const headSha = arg("--head-sha");
  const findingsFile = arg("--findings-file");
  const findings = findingsFile ? JSON.parse(readFileSync(findingsFile, "utf8")) : null;
  const now = new Date();

  const id = submissionId({ pr, author });
  const insertRow = {
    id,
    pr,
    author,
    entry_name: arg("--entry-name"),
    head_sha: headSha,
    submission_sha: arg("--submission-sha"),
    latest_stage: stage,
    latest_outcome: outcome,
    latest_reason: arg("--reason"),
    latest_detail: arg("--detail"),
    latest_run_at: null, // a denial has no run
    findings,
    created_at: now,
  };

  // A denial reflects the CURRENT PR revision. It always advances latest_* (it is the
  // newest pipeline signal for this submission) but must not clobber the run history —
  // it only touches the parent's latest_* summary, never child runs. We keep the
  // earliest created_at. entry_name/head_sha are refreshed when provided.
  const db = drizzle(neon(url), { schema: { submissions } });
  return db
    .insert(submissions)
    .values(insertRow)
    .onConflictDoUpdate({
      target: submissions.id,
      set: {
        head_sha: sql`coalesce(${insertRow.head_sha}, ${submissions.head_sha})`,
        entry_name: sql`coalesce(${insertRow.entry_name}, ${submissions.entry_name})`,
        submission_sha: sql`coalesce(${insertRow.submission_sha}, ${submissions.submission_sha})`,
        latest_stage: insertRow.latest_stage,
        latest_outcome: insertRow.latest_outcome,
        latest_reason: insertRow.latest_reason,
        latest_detail: insertRow.latest_detail,
        latest_run_at: null,
        findings: sql`${findings ? JSON.stringify(findings) : null}::jsonb`,
        updated_at: sql`now()`,
      },
    })
    .then(() => {
      console.log(`recorded ${id} → ${stage}/${outcome}${insertRow.latest_reason ? ` (${insertRow.latest_reason})` : ""}`);
    });
}

Promise.resolve()
  .then(main)
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
