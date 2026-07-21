import { test } from "node:test";
import assert from "node:assert/strict";
import { mapLeaderboard, mapRun } from "./map";

test("mapLeaderboard maps ranked/below_bar and eligibility_bar", () => {
  const lb = mapLeaderboard({
    rows: [], baselinePass: 4, limit: 50, offset: 0,
    ranked: [{ submissionId: "s2", username: "bob", model: "m", harness: "pi", harnessVersion: "1", variant: "v", score: 5, durationMs: 1, costUsd: "1.00", rank: 1 }],
    belowBar: [{ submissionId: "s3", username: "eve", model: "m", harness: "pi", harnessVersion: "1", variant: "v", score: 2, durationMs: 1, costUsd: "0.10" }],
  });
  assert.equal(lb.eligibility_bar, 4);
  assert.equal(lb.baseline, null);
  assert.equal(lb.ranked[0].participant, "bob");
  assert.equal(lb.ranked[0].pass, 5);
  assert.equal(lb.ranked[0].cost_usd, 1);
  assert.equal(lb.ranked[0].run_id, "s2");
  assert.equal(lb.ranked[0].qualified, true);
  assert.equal(lb.below_bar[0].participant, "eve");
  assert.equal(lb.below_bar[0].qualified, false);
});

test("mapRun builds a trial with task_results from taskResults", () => {
  const run = mapRun({
    id: "s1", state: "completed", tasksDone: 2, tasksTotal: 2,
    primaryModelName: "z-ai/glm-5.2", tasks: [{ id: "id-a", name: "task-a" }, { id: "id-b", name: "task-b" }],
    result: { score: 1, durationMs: 100, costUsd: "0.50", error: null },
    modelCosts: [], artifacts: { aggregate: null },
    taskResults: [{ taskId: "id-a", score: "1" }, { taskId: "id-b", score: "0" }],
  } as any);
  assert.equal(run.run_id, "s1");
  assert.equal(run.run_type, "full");
  assert.equal(run.median_pass_count, 1);
  assert.equal(run.median_billed_usd, 0.5);
  const tr = run.trials[0].task_results!;
  assert.deepEqual(tr.find((t) => t.task === "task-a")!.passed, true);
  assert.deepEqual(tr.find((t) => t.task === "task-b")!.passed, false);
});

test("mapRun reads benchmark from api.benchmark (terminal_bench)", () => {
  const run = mapRun({
    id: "s1", state: "completed", tasksDone: 0, tasksTotal: 0,
    benchmark: "terminal_bench",
    result: { score: 0, durationMs: 0, costUsd: "0", error: null },
    modelCosts: [], artifacts: { aggregate: null }, taskResults: [], tasks: [],
  } as any);
  assert.equal(run.benchmark, "terminal_bench");
});

test("mapRun benchmark is not hardcoded (reads a different benchmark name)", () => {
  const run = mapRun({
    id: "s9", state: "completed", tasksDone: 0, tasksTotal: 0,
    benchmark: "swe_bench",
    result: { score: 0, durationMs: 0, costUsd: "0", error: null },
    modelCosts: [], artifacts: { aggregate: null }, taskResults: [], tasks: [],
  } as any);
  assert.equal(run.benchmark, "swe_bench");
});

test("mapRun falls back to DEFAULT_BENCHMARK when api omits benchmark (older API)", () => {
  const run = mapRun({
    id: "s0", state: "completed", tasksDone: 0, tasksTotal: 0,
    result: { score: 0, durationMs: 0, costUsd: "0", error: null },
    modelCosts: [], artifacts: { aggregate: null }, taskResults: [], tasks: [],
  } as any);
  assert.equal(run.benchmark, "terminal_bench");
});
