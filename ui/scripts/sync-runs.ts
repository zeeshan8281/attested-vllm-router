// #2 plumbing — mirror committed results/runs/*.json into the `runs` table (idempotent
// upsert by run_id). The committed JSON stays source-of-truth; this just indexes it for
// queries/analytics. CI runs it after a new run lands; safe to re-run any time.
//
//   DATABASE_URL_UNPOOLED=... npx tsx scripts/sync-runs.ts
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { runs } from "../lib/db/schema";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RUNS_DIR = join(REPO_ROOT, "results", "runs");

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("set DATABASE_URL_UNPOOLED (or DATABASE_URL) to sync");
const db = drizzle(neon(url), { schema: { runs } });

const files = readdirSync(RUNS_DIR).filter((f) => f.endsWith(".json"));
let n = 0;
for (const f of files) {
  const j = JSON.parse(readFileSync(join(RUNS_DIR, f), "utf8"));
  const row = {
    run_id: j.run_id,
    run_type: j.run_type,
    pr: j.pr ?? null,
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
  await db.insert(runs).values(row).onConflictDoUpdate({ target: runs.run_id, set: row });
  n++;
}
console.log(`synced ${n} run(s) into the DB`);
