import { runRun, liveDeps } from "../../competition/runner.mjs";

// Run a single worker job through the shared DI orchestrator. `type` defaults to
// "full" (the ranked scored protocol) for a submission run; the maintainer
// baseline probe passes type:"baseline" + an optional baselineCap override,
// reusing this same runRun core rather than duplicating the run path (WS-B Task
// 6). `runDeps` defaults to the live seams (Task 6): the same
// real Harbor subprocess + OpenRouter mint/ledger that the CLI run path uses,
// so the worker's live run is identical (DRY). Tests inject `runDeps` to bypass
// Harbor/OpenRouter entirely.
//
// `pr: null` is passed explicitly (controller amendment A3): there is no PR in
// the new CLI/queue flow, and runRun's buildRunResult records `pr`, so the
// sentinel must be an explicit null rather than an omitted (undefined) field.
export async function runJob({ config, submissionDir, model, outRoot, runDeps, type = "full", baselineCap }) {
  const baseDeps = runDeps ?? {
    ...liveDeps({
      mgmt: process.env.OPENROUTER_MANAGEMENT_KEY,
      outRoot,
      concurrency: config.full.concurrency,
      agentTimeoutMultiplier: config.full.agent_timeout_multiplier,
      wallTimeoutMs: config.full.wall_timeout_seconds * 1000,
    }),
    startedAt: new Date().toISOString(),
    priorRuns: [],
  };

  // Capture the capped inference key runRun mints via deps.mint so the worker can add
  // it to the trace-redaction secret set (secret-egress FU-1). runRun's contract and
  // liveDeps are untouched: we only wrap the injected mint seam here and expose the
  // last-minted key on the returned run-result under a NON-persisted `__cappedKey` field
  // (report.toRunPatch never reads it, so it is never sent to the API / DB / logs).
  let cappedKey;
  const deps = {
    ...baseDeps,
    mint: async (name, cap) => {
      const minted = await baseDeps.mint(name, cap);
      cappedKey = minted?.key;
      return minted;
    },
  };

  const runResult = await runRun({
    config,
    type,
    pr: null,
    // Baseline is a maintainer calibration probe (vanilla pi + baseline model);
    // a submission run is attributed to the submission, not a PR author.
    author: type === "baseline" ? "_baseline" : "_arena",
    submission: submissionDir,
    model,
    attempt: 1,
    baselineCap,
    deps,
  });
  return { ...runResult, __cappedKey: cappedKey };
}
