import { test } from "node:test";
import assert from "node:assert/strict";
import { toRunPatch, patchRun } from "../src/report.mjs";

const runResult = {
  median_pass_count: 2,
  median_billed_usd: 1.2345,
  trials: [{ pass_vector: { "task-a": true, "task-b": false }, pass_count: 1, billed_usd: 1.2345 }],
  validity: { voided: false },
  anomaly_flags: [],
};

test("toRunPatch maps score/cost/completion and per-task results", () => {
  const body = toRunPatch(runResult, { taskIdByName: { "task-a": "id-a", "task-b": "id-b" } });
  assert.equal(body.completed, true);
  assert.equal(body.result.score, 2);
  assert.equal(body.result.costUsd, "1.2345");
  assert.equal(body.result.error, undefined);
  const byId = Object.fromEntries(body.taskResults.map((t) => [t.taskId, t.score]));
  assert.equal(byId["id-a"], "1");
  assert.equal(byId["id-b"], "0");
});

test("toRunPatch surfaces the void reason as result.error", () => {
  const voided = { ...runResult, validity: { voided: true, void_reason: "run-failed" } };
  const body = toRunPatch(voided, { taskIdByName: {} });
  assert.equal(body.result.error, "run-failed");
});

test("toRunPatch maps model_costs slugs to provider_model UUIDs and skips unknown slugs", () => {
  const withCosts = {
    ...runResult,
    model_costs: [
      { provider_model_id: "z-ai/glm-5.2", cost_usd: 1.2345, input_tokens: 150, output_tokens: 60, cache_read_tokens: 15 },
      { provider_model_id: "unknown/slug", cost_usd: 0, input_tokens: 20, output_tokens: 5, cache_read_tokens: 0 },
    ],
  };
  const body = toRunPatch(withCosts, {
    taskIdByName: {},
    modelIdByName: { "z-ai/glm-5.2": "11111111-1111-1111-1111-111111111111" },
  });
  // Known slug → its UUID; unknown slug omitted (would FK-violate → 500 → DLQ).
  assert.deepEqual(body.modelCosts, [
    { providerModelId: "11111111-1111-1111-1111-111111111111", costUsd: "1.2345", inputTokens: 150, outputTokens: 60, cacheReadTokens: 15 },
  ]);
});

test("toRunPatch omits modelCosts entirely when model_costs is empty/absent or fully unmappable", () => {
  const empty = toRunPatch({ ...runResult, model_costs: [] }, { taskIdByName: {}, modelIdByName: {} });
  assert.ok(!("modelCosts" in empty));
  const absent = toRunPatch(runResult, { taskIdByName: {}, modelIdByName: {} });
  assert.ok(!("modelCosts" in absent));
  const unmappable = toRunPatch(
    { ...runResult, model_costs: [{ provider_model_id: "z-ai/glm-5.2", cost_usd: 1 }] },
    { taskIdByName: {}, modelIdByName: {} },
  );
  assert.ok(!("modelCosts" in unmappable));
});

test("patchRun sends the internal secret header", async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, status: 200 }; };
  await patchRun({ apiBase: "http://api", secret: "s3cr3t", runId: "r1", body: { completed: true }, fetchImpl });
  assert.equal(seen.url, "http://api/internal/runs/r1");
  assert.equal(seen.init.method, "PATCH");
  assert.equal(seen.init.headers["x-internal-secret"], "s3cr3t");
  assert.equal(seen.init.headers["content-type"], "application/json");
});
