// Per-run result builders (spec §7.1). A run result is the authoritative record: billed
// dollars (from the OpenRouter ledger), pass vector, generation IDs, validity. These are
// pure assemblers reused by the worker path; the leaderboard is served from GET /benchmark.
import { createHash } from "node:crypto";

/** Assemble a §7.1 run result. `trials`: [{ pass_vector, pass_count, billed_usd, generation_ids, ... }]. */
export function buildRunResult({ runId, runType, pr, author, benchmark, entryName, submissionSha, piVersion, configSha, startedAt, finishedAt, trials, validity, anomalyFlags = [], modelCosts = [] }) {
  const passCounts = trials.map((t) => t.pass_count);
  const costs = trials.map((t) => t.billed_usd);
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
  return {
    schema_version: 1,
    run_id: runId,
    run_type: runType,
    // Which benchmark produced this run. Absent in pre-HB run files; default to
    // terminal_bench so historical TB runs (and their leaderboard) are unchanged.
    benchmark: benchmark ?? "terminal_bench",
    pr, author,
    entry_name: entryName,
    submission_sha: submissionSha,
    pi_version: piVersion,
    config_sha: configSha,
    started_at: startedAt,
    finished_at: finishedAt,
    trials,
    median_pass_count: median(passCounts),
    median_billed_usd: Number(median(costs).toFixed(4)),
    openrouter_key_name: runId, // key name == run id (§6.1.3 / §7.1)
    validity: validity ?? { voided: false },
    anomaly_flags: anomalyFlags,
    // Per-model token breakdown + aggregate billed cost (WS-A 3b). Carried verbatim
    // from runRun's aggregateModelCosts; buildRunResult stays a pure assembler.
    model_costs: modelCosts,
  };
}

// ---- H4: results integrity ----
// The run records feeding the leaderboard are trusted as-is — there is no cryptographic
// verification of authorship. The guarantee that a PR cannot forge a favorable run is
// enforced OUT
// OF BAND: branch protection + CI must reject any PR that writes under results/runs/
// (path containment, owned by the CI agent). Only the trusted CI job may commit run files.
//
// As cheap in-band tamper-evidence we embed a `content_sha256` over the run's own body:
// verifyRun() recomputes it and flags a file whose body no longer matches its recorded
// digest (catches accidental/naive edits — NOT a forgery defense on its own, since an
// attacker who can rewrite the body can recompute the digest; that's what the CI path
// gate is for).

/** sha256 over the run body with `content_sha256` excluded (stable, key-order independent). */
export function hashRun(result) {
  const { content_sha256, ...body } = result;
  const canonical = JSON.stringify(body, Object.keys(body).sort());
  return createHash("sha256").update(canonical).digest("hex");
}

/** Tamper-evidence check: true if the run has no digest (legacy) or its body still matches
 *  the recorded content_sha256. Returns false only when a digest is present but stale. */
export function verifyRun(result) {
  if (!result || !result.content_sha256) return true; // no digest to verify against
  return hashRun(result) === result.content_sha256;
}
