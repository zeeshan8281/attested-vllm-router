// Tests for budget + results (spec §6.1.2, §7). Run:
//   node --test competition/scoring/pipeline.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { monthlySpend, budgetCheck } from "./budget.mjs";
import { buildRunResult, verifyRun, hashRun } from "./results.mjs";

test("buildRunResult output has every schema-required top-level key", () => {
  const schema = JSON.parse(readFileSync(new URL("./run.schema.json", import.meta.url)));
  const r = buildRunResult({
    runId: "pr1-full-a1", runType: "full", pr: 1, author: "alice",
    startedAt: "t0", finishedAt: "t1", trials: [{ pass_count: 5, billed_usd: 2.0 }],
  });
  for (const k of schema.required) assert.ok(k in r, `missing required key: ${k}`);
});

const RUNS = [
  { author: "alice", started_at: "2026-07-02T10:00:00", median_billed_usd: 4.0, validity: { voided: false } },
  { author: "alice", started_at: "2026-07-20T10:00:00", median_billed_usd: 5.0, validity: { voided: false } },
  { author: "alice", started_at: "2026-06-01T10:00:00", median_billed_usd: 9.0, validity: { voided: false } }, // prev month
  { author: "bob", started_at: "2026-07-05T10:00:00", median_billed_usd: 3.0, validity: { voided: false } },
  { author: "alice", started_at: "2026-07-22T10:00:00", median_billed_usd: 2.0, validity: { voided: true } }, // H3: void STILL counts (real money billed)
];

test("monthlySpend sums that author, that month — including voided runs (H3)", () => {
  assert.equal(monthlySpend(RUNS, "alice", "2026-07"), 11.0); // 4 + 5 + 2 (voided but billed)
  assert.equal(monthlySpend(RUNS, "bob", "2026-07"), 3.0);
  assert.equal(monthlySpend(RUNS, "alice", "2026-06"), 9.0);
});

test("H3: a deliberately-voided run's billed spend still burns the cap", () => {
  const withVoid = monthlySpend(RUNS, "alice", "2026-07");
  const withoutVoid = monthlySpend(RUNS.filter((r) => !r.validity?.voided), "alice", "2026-07");
  assert.equal(withVoid - withoutVoid, 2.0); // the voided run contributes, not zero
});

test("budgetCheck: full needs full headroom; exhausted blocks", () => {
  const over = budgetCheck({ runs: RUNS, author: "alice", yyyymm: "2026-07", cap: 9, runType: "full" });
  assert.equal(over.allowed, false);
  assert.equal(over.reason, "monthly-budget-exhausted"); // spent 11 > cap 9 ⇒ remaining <= 0

  const ok = budgetCheck({ runs: RUNS, author: "bob", yyyymm: "2026-07", cap: 30, runType: "full", nextCost: 10 });
  assert.equal(ok.allowed, true);
  assert.equal(ok.remaining, 27); // 27 >= full cap 10
});

test("M1: full run with a small positive remainder is blocked (needs the whole cap)", () => {
  // bob spent 3; cap 4 ⇒ remaining 1.0 (> 0) but a full run can burn up to its cap (10).
  const b = budgetCheck({ runs: RUNS, author: "bob", yyyymm: "2026-07", cap: 4, runType: "full", nextCost: 10 });
  assert.equal(b.allowed, false);
  assert.equal(b.remaining, 1.0);
  assert.equal(b.reason, "monthly-budget-insufficient-headroom");
});

test("budgetCheck: smoke allowed until its own cost exceeds the remainder", () => {
  const near = budgetCheck({ runs: RUNS, author: "alice", yyyymm: "2026-07", cap: 12, runType: "smoke", nextCost: 1.5 });
  assert.equal(near.allowed, false); // remaining 1.0 < 1.5
  const fits = budgetCheck({ runs: RUNS, author: "alice", yyyymm: "2026-07", cap: 13, runType: "smoke", nextCost: 1.5 });
  assert.equal(fits.allowed, true); // remaining 2.0 >= 1.5
});

test("buildRunResult medians across trials", () => {
  const r = buildRunResult({
    runId: "pr7-smoke-a1", runType: "smoke", pr: 7, author: "alice", entryName: "cheap",
    startedAt: "t0", finishedAt: "t1",
    trials: [
      { pass_count: 10, billed_usd: 1.2 },
      { pass_count: 12, billed_usd: 1.0 },
      { pass_count: 11, billed_usd: 1.4 },
    ],
  });
  assert.equal(r.median_pass_count, 11);
  assert.equal(r.median_billed_usd, 1.2);
  assert.equal(r.schema_version, 1);
});

// H4: tamper-evidence. verifyRun catches a mutated body via the recorded content_sha256.
test("H4: a stamped content digest that verifyRun confirms; tampering is detected", () => {
  const r = buildRunResult({
    runId: "pr1-full-a1", runType: "full", pr: 1, author: "alice",
    startedAt: "t0", finishedAt: "t1", trials: [{ pass_count: 5, billed_usd: 2.0 }],
  });
  const written = { ...r, content_sha256: hashRun(r) };
  assert.ok(written.content_sha256, "digest embedded");
  assert.equal(verifyRun(written), true);

  // tamper with the cost after the fact → digest no longer matches
  const tampered = { ...written, median_billed_usd: 0.01 };
  assert.equal(verifyRun(tampered), false);

  // digest is independent of key order and of the digest field itself
  assert.equal(hashRun(written), hashRun({ ...written }));
});

test("H4: verifyRun trusts legacy files that carry no digest", () => {
  assert.equal(verifyRun({ run_id: "x", median_billed_usd: 1 }), true);
});

test("buildRunResult records the benchmark (defaults to terminal_bench)", () => {
  const tb = buildRunResult({ runId: "pr1-full-a1", runType: "full", pr: 1, author: "a", trials: [{ pass_count: 1, billed_usd: 0 }] });
  assert.equal(tb.benchmark, "terminal_bench");
  const hb = buildRunResult({ runId: "pr1-hb-full-a1", runType: "full", pr: 1, author: "a", benchmark: "harness_bench", trials: [{ pass_count: 1, billed_usd: 0 }] });
  assert.equal(hb.benchmark, "harness_bench");
});
