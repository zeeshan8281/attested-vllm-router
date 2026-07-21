// buildRunResult per-model cost/token carry (WS-A 3b). Run:
//   node --test competition/scoring/results.modelcosts.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRunResult } from "./results.mjs";

const base = {
  runId: "pr1-full-a1", runType: "full", pr: 1, author: "alice",
  benchmark: "terminal_bench", entryName: "e", submissionSha: "s", piVersion: "p",
  configSha: "c", startedAt: "2026-07-17T00:00:00Z", finishedAt: "2026-07-17T01:00:00Z",
  trials: [{ pass_vector: {}, pass_count: 3, billed_usd: 0.5, generation_ids: [] }],
};

test("buildRunResult carries the given model_costs verbatim (pure assembler)", () => {
  const modelCosts = [
    { provider_model_id: "z-ai/glm-5.2", cost_usd: 0.5, input_tokens: 100, output_tokens: 40, cache_read_tokens: 10 },
    { provider_model_id: "anthropic/claude", cost_usd: 0, input_tokens: 20, output_tokens: 5, cache_read_tokens: 0 },
  ];
  const r = buildRunResult({ ...base, modelCosts });
  assert.deepEqual(r.model_costs, modelCosts);
  // full run cost sits on the primary model; sum equals the run's billed total
  const sum = r.model_costs.reduce((s, m) => s + m.cost_usd, 0);
  assert.equal(sum, 0.5);
});

test("buildRunResult defaults model_costs to [] when not given", () => {
  const r = buildRunResult({ ...base });
  assert.deepEqual(r.model_costs, []);
});
