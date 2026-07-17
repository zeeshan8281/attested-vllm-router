// Run: node --import tsx --test lib/heatmap.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHeatmap } from "./heatmap";
import type { RunResult } from "./arena";

const run = (author: string, run_id: string, pv: Record<string, boolean>): RunResult => ({
  run_id, run_type: "full", author,
  median_pass_count: Object.values(pv).filter(Boolean).length, median_billed_usd: 1,
  trials: [{ pass_vector: pv, pass_count: 0, billed_usd: 1 }],
});

test("builds the matrix, pass rates, and sort order", () => {
  const hm = buildHeatmap([
    run("alice", "r1", { "easy": true, "hard": false, "mid": true }),
    run("bob", "r2", { "easy": true, "hard": false, "mid": false }),
    run("carol", "r3", { "easy": true, "hard": true, "mid": true }),
  ]);

  // pass rates: easy 3/3, mid 2/3, hard 1/3
  assert.equal(hm.taskPassRate["easy"], 1);
  assert.equal(hm.taskPassRate["hard"], 1 / 3);

  // tasks sorted hardest-first
  assert.deepEqual(hm.tasks, ["hard", "mid", "easy"]);

  // submissions sorted most-passed-first (carol 3, alice 2, bob 1)
  assert.deepEqual(hm.submissions.map((s) => s.participant), ["carol", "alice", "bob"]);

  // grid lookups
  assert.equal(hm.grid["r1"]["mid"], true);
  assert.equal(hm.grid["r2"]["mid"], false);
});

test("prefers task_results when present", () => {
  const hm = buildHeatmap([
    { run_id: "r1", run_type: "full", author: "a", median_pass_count: 1, median_billed_usd: 1,
      trials: [{ pass_count: 1, billed_usd: 1, task_results: [{ task: "x", passed: true }, { task: "y", passed: false }] }] },
  ]);
  assert.deepEqual(hm.tasks.sort(), ["x", "y"]);
  assert.equal(hm.grid["r1"]["x"], true);
});
