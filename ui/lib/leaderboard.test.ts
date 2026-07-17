// Run: node --import tsx --test lib/leaderboard.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeLeaderboard, type RunLike } from "./leaderboard";

const runs: RunLike[] = [
  { run_type: "baseline", author: "_baseline", run_id: "b1", median_pass_count: 40, median_billed_usd: 8 },
  { run_type: "full", author: "alice", entry_name: "a1", run_id: "r1", median_pass_count: 42, median_billed_usd: 6 },
  { run_type: "full", author: "alice", entry_name: "a2", run_id: "r2", median_pass_count: 42, median_billed_usd: 5 }, // cheaper → wins for alice
  { run_type: "full", author: "bob", entry_name: "b", run_id: "r3", median_pass_count: 41, median_billed_usd: 3 }, // cheapest overall
  { run_type: "full", author: "carol", entry_name: "c", run_id: "r4", median_pass_count: 30, median_billed_usd: 1 }, // below bar
  { run_type: "full", author: "eve", entry_name: "e", run_id: "r5", median_pass_count: 99, median_billed_usd: 2, voided: true }, // excluded
];

test("derives ranked/below-bar/baseline like the pipeline", () => {
  const lb = computeLeaderboard(runs, 40);
  assert.equal(lb.baseline?.pass, 40);
  assert.deepEqual(lb.ranked.map((e) => e.participant), ["bob", "alice"]); // 3 < 5
  assert.equal(lb.ranked[0].rank, 1);
  assert.equal(lb.ranked.find((e) => e.participant === "alice")?.cost_usd, 5); // cheaper alice run
  assert.deepEqual(lb.below_bar.map((e) => e.participant), ["carol"]);
});

test("unfrozen bar (-1) → everyone qualifies; void excluded", () => {
  const lb = computeLeaderboard(runs, -1);
  assert.ok(!lb.ranked.some((e) => e.participant === "eve")); // voided out
  assert.equal(lb.below_bar.length, 0); // bar -1 → all qualify
});

test("per-benchmark board: HB runs excluded from the default (TB) board", () => {
  const mixed: RunLike[] = [
    ...runs, // all TB (benchmark absent → terminal_bench)
    { run_type: "full", benchmark: "harness_bench", author: "carol", run_id: "pr9-hb-full-a1", median_pass_count: 90, median_billed_usd: 0.5 },
    { run_type: "baseline", benchmark: "harness_bench", author: "_baseline", run_id: "pr0-hb-baseline-a1", median_pass_count: 70, median_billed_usd: 4 },
  ];
  // Default board is terminal_bench: carol's cheap HB run must not undercut it.
  const tb = computeLeaderboard(mixed, 40);
  assert.equal(tb.baseline?.pass, 40); // TB baseline, not the HB one
  assert.deepEqual(tb.ranked.map((e) => e.participant), ["bob", "alice"]);
  // HB board sees only HB runs.
  const hb = computeLeaderboard(mixed, 60, "harness_bench");
  assert.equal(hb.baseline?.pass, 70);
  assert.deepEqual(hb.ranked.map((e) => e.participant), ["carol"]);
});
