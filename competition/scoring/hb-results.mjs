// Parse Qihoo360 harness-bench per-task result JSON into the { passed, passVector }
// shape the scoring code (score.mjs aggregate()) consumes — the HB analogue of
// harbor-results.mjs. Cost is NOT here — billed dollars come from the OpenRouter ledger
// (openrouter.mjs), keyed by the per-run capped key (D1).
//
// Unlike Harbor (one aggregated result.json per run), HB's CLI writes ONE result JSON per
// task under results_dir. A trial is therefore an ARRAY of per-task result objects, which
// this module reduces to a single pass vector.
//
// Scoring is oracle-only (D5): the run sets HARNESSBENCH_SKIP_PROCESS_GRADE=1 so
// process_effective and security_score default to 1.0 and combined_score collapses to the
// oracle outcome_score. HB oracles return a WEIGHTED, CONTINUOUS outcome_score in [0,1] (some
// tasks are binary `1.0 if ok else 0.0`, others sum weighted checks). A task counts as PASSED
// only when fully solved — outcome_score == 1.0 — mirroring TB's all-or-nothing pass. A small
// epsilon absorbs float rounding in tasks that sum decimal weights to 1.0.

/** Full-solve threshold. HB weighted oracles reach exactly 1.0 when every check passes;
 *  `round(total, 4)` can leave 0.9999, so accept >= 1 - EPS as a pass. Nothing below a full
 *  solve counts (partial credit is not a pass under D5). */
export const PASS_EPSILON = 1e-4;

/** True iff the oracle outcome represents a full solve. */
export function isOraclePass(outcomeScore) {
  return typeof outcomeScore === "number" && Number.isFinite(outcomeScore)
    && outcomeScore >= 1 - PASS_EPSILON;
}

/** The authoritative per-task oracle outcome. Prefer the scoring block's oracle_outcome_score
 *  (post oracle-quality merge), fall back to oracle_result.outcome_score, then scoring.outcome_score.
 *  Returns null when absent so the caller can treat an un-scored task as a hard error, not a 0. */
export function oracleOutcomeOf(taskResult) {
  const scoring = taskResult?.scoring ?? {};
  const candidates = [
    scoring.oracle_outcome_score,
    taskResult?.oracle_result?.outcome_score,
    scoring.outcome_score,
  ];
  for (const c of candidates) {
    if (typeof c === "number" && Number.isFinite(c)) return c;
  }
  return null;
}

/** HB result file name / task field → bare task id. HB writes `<results>/<model>/<slug>/<task_id>.json`
 *  and stamps `task_id` in the body, so we read the body's task_id directly. */
export function taskIdOf(taskResult) {
  return taskResult?.task_id ?? taskResult?.oracle_result?.task ?? null;
}

/**
 * Reduce an array of HB per-task result objects (one trial) to the common trial shape.
 * Returns { n_trials: 1, n_errors, passVector: {task: bool}, passed: <int> }.
 *
 * FAIL CLOSED: a task whose oracle outcome is absent/non-numeric (e.g. the adapter crashed
 * before the oracle ran) is counted as NOT passed AND as an error — never silently dropped
 * or treated as a 0-that-looks-scored. An unknown/missing task_id is likewise an error.
 */
export function parseHbResult(taskResults) {
  const results = Array.isArray(taskResults) ? taskResults : [taskResults];
  const passVector = {};
  let n_errors = 0;

  for (const tr of results) {
    const task = taskIdOf(tr);
    if (!task) {
      n_errors += 1;
      continue;
    }
    const outcome = oracleOutcomeOf(tr);
    if (outcome === null) {
      // Unscorable task result → error, and not a pass.
      n_errors += 1;
      passVector[task] = passVector[task] ?? false;
      continue;
    }
    const solved = isOraclePass(outcome);
    // If a task appears more than once (retries), any full solve counts as a pass.
    passVector[task] = (passVector[task] ?? false) || solved;
  }

  const passed = Object.values(passVector).filter(Boolean).length;
  return { n_trials: 1, n_errors, passVector, passed };
}

/** Extract OpenRouter response IDs pi logged, for ledger reconciliation (openrouter.mjs).
 *  Under D8 pi routes through HB's usage-proxy → OpenRouter; pi still records the response id
 *  on each completed assistant message in its own transcript, exactly as in the Harbor path.
 *  The HB backend retains pi's session/output transcript alongside the task result; this reads
 *  the same `responseId` field harbor-results.mjs does. Shares the parser to avoid drift. */
export { generationIdsFromPiOutput, generationIdsFromPiOutputFile } from "./harbor-results.mjs";
