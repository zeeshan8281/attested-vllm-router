import { test } from "node:test";
import assert from "node:assert/strict";
import { runJob } from "../src/evalCore.mjs";

// Minimal config stub matching the fields runRun/selectTasks/planFor read for a
// terminal_bench "full" run. Uses a tiny task set to keep the seam test fast.
const config = {
  benchmark: { active: "terminal_bench", dataset: "terminal-bench/terminal-bench-2-1", concurrency: 4 },
  models: { baseline_model: "z-ai/glm-5.2", allowlist: ["z-ai/glm-5.2"] },
  full: { tasks: ["task-a"], trials: 1, cap_usd: 10, concurrency: 16, agent_timeout_multiplier: 1, wall_timeout_seconds: 60, eligibility_bar: 1 },
  smoke: { tasks: ["task-a"], trials: 1, cap_usd: 1.5, gate: 1 },
  budget: { author_monthly_usd: 100 },
  pi: { version: "test", sha256: "x" },
};

// A Harbor result.json object with a given pass/fail per task. parseHarborResult
// reads stats.evals.<eval>.reward_stats.reward.<rewardStr> = [ "<task>__<suffix>" ],
// mapping reward >= 1.0 → solved. This is the shape the parser actually accepts
// (the brief's { results: [...] } shape does NOT parse); see harbor-results.mjs.
function harborResult(passByTask) {
  const reward = {};
  for (const [task, pass] of Object.entries(passByTask)) {
    const k = pass ? "1.0" : "0.0";
    (reward[k] ??= []).push(`${task}__x`);
  }
  return { n_total_trials: 1, stats: { n_trials: 1, n_errors: 0, evals: { e: { reward_stats: { reward } } } } };
}

test("runJob runs runRun with injected deps and returns a run-result", async () => {
  const runDeps = {
    now: () => "2026-07-21T00:00:00.000Z",
    startedAt: "2026-07-21T00:00:00.000Z",
    priorRuns: [],
    allTasks: ["task-a"],
    mint: async () => ({ key: "capped", hash: "h" }),
    del: async () => {},
    cost: async () => ({ usage: 1.5, byok_usage: 0 }),
    // integrity is fail-closed on zero records — supply one allowlisted record.
    generations: async () => [{ id: "g1", model: "z-ai/glm-5.2", tokens_prompt: 10, tokens_completion: 5 }],
    runTrial: async () => ({ result: harborResult({ "task-a": true }), generationIds: ["g1"] }),
  };
  const res = await runJob({ config, submissionDir: "/tmp/sub", model: "z-ai/glm-5.2", outRoot: "/tmp/out", runDeps });
  assert.equal(typeof res.median_pass_count, "number");
  assert.equal(res.run_type, "full");
  // Proves runRun ran end-to-end with a valid parsed trial (not a void).
  assert.equal(res.median_pass_count, 1);
  assert.equal(res.validity.voided, false);
  // The capped inference key runRun minted is surfaced (non-persisted) so the worker can
  // add it to the trace-redaction secret set. mint returned {key:"capped"} above.
  assert.equal(res.__cappedKey, "capped");
});

test("runJob passes baseline type + cap through to runRun", async () => {
  let sawCap;
  const runDeps = {
    now: () => "2026-07-21T00:00:00.000Z",
    startedAt: "2026-07-21T00:00:00.000Z",
    priorRuns: [],
    allTasks: ["task-a"],
    // planFor(config, "baseline", 50).cap === (baselineCap ?? full.cap_usd) === 50,
    // and runRun calls deps.mint(runId, cap) — so the injected mint's 2nd arg is 50.
    mint: async (_n, cap) => { sawCap = cap; return { key: "capped", hash: "h" }; },
    del: async () => {},
    cost: async () => ({ usage: 1.5, byok_usage: 0 }),
    generations: async () => [{ id: "g1", model: "z-ai/glm-5.2", tokens_prompt: 10, tokens_completion: 5 }],
    runTrial: async () => ({ result: harborResult({ "task-a": true }), generationIds: ["g1"] }),
  };
  const res = await runJob({ config, submissionDir: "/tmp/s", model: "z-ai/glm-5.2", outRoot: "/tmp/o", runDeps, type: "baseline", baselineCap: 50 });
  assert.equal(res.run_type, "baseline");
  assert.equal(sawCap, 50); // baseline cap override reached mint
});
