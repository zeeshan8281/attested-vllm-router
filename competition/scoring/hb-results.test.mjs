// Offline tests for the harness-bench → scoring parser. Fixtures are REAL HB per-task
// result JSONs from the demo runner (001-file solved → outcome 1.0; 020-archive-checksum
// partial → outcome 0.1429). Run:
//   node --test competition/scoring/hb-results.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHbResult, isOraclePass, oracleOutcomeOf, taskIdOf } from "./hb-results.mjs";

const pass = JSON.parse(readFileSync(new URL("./fixtures/hb-result-pass.json", import.meta.url)));
const partial = JSON.parse(readFileSync(new URL("./fixtures/hb-result-partial.json", import.meta.url)));

test("taskIdOf reads the body task_id, falling back to oracle_result.task", () => {
  assert.equal(taskIdOf(pass), "001-file");
  assert.equal(taskIdOf({ oracle_result: { task: "020-archive-checksum" } }), "020-archive-checksum");
  assert.equal(taskIdOf({}), null);
});

test("oracleOutcomeOf prefers scoring.oracle_outcome_score, then oracle_result, then scoring.outcome_score", () => {
  assert.equal(oracleOutcomeOf(pass), 1.0);
  assert.equal(oracleOutcomeOf(partial), 0.14285714285714285); // scoring.oracle_outcome_score (unrounded)
  assert.equal(oracleOutcomeOf({ oracle_result: { outcome_score: 0.5 } }), 0.5);
  assert.equal(oracleOutcomeOf({ scoring: { outcome_score: 0.7 } }), 0.7);
  assert.equal(oracleOutcomeOf({}), null);
});

test("isOraclePass is full-solve only, with epsilon for float rounding", () => {
  assert.equal(isOraclePass(1.0), true);
  assert.equal(isOraclePass(0.9999), true);   // within EPS of 1.0 → a solve (absorbs rounding)
  assert.equal(isOraclePass(0.9998), false);  // beyond EPS → NOT a pass
  assert.equal(isOraclePass(0.1429), false);
  assert.equal(isOraclePass(0), false);
  assert.equal(isOraclePass(null), false);
  assert.equal(isOraclePass("1.0"), false);               // must be a number
});

test("real solved task → passed", () => {
  const r = parseHbResult([pass]);
  assert.equal(r.n_trials, 1);
  assert.equal(r.n_errors, 0);
  assert.deepEqual(r.passVector, { "001-file": true });
  assert.equal(r.passed, 1);
});

test("real partial-credit task → NOT passed (partial is not a pass under D5)", () => {
  const r = parseHbResult([partial]);
  assert.equal(r.n_errors, 0);
  assert.deepEqual(r.passVector, { "020-archive-checksum": false });
  assert.equal(r.passed, 0);
});

test("a trial is an array of per-task results; pass vector aggregates them", () => {
  const r = parseHbResult([pass, partial]);
  assert.deepEqual(r.passVector, { "001-file": true, "020-archive-checksum": false });
  assert.equal(r.passed, 1);
  assert.equal(r.n_errors, 0);
});

test("a single object (not array) is accepted", () => {
  const r = parseHbResult(pass);
  assert.equal(r.passed, 1);
});

test("FAIL CLOSED: missing/non-numeric outcome → error + not passed, never a silent 0", () => {
  const noScore = { task_id: "x-broken" };            // adapter crashed before oracle
  const r = parseHbResult([noScore]);
  assert.equal(r.n_errors, 1);
  assert.deepEqual(r.passVector, { "x-broken": false });
  assert.equal(r.passed, 0);
});

test("FAIL CLOSED: missing task_id → error, not dropped silently", () => {
  const r = parseHbResult([{ scoring: { oracle_outcome_score: 1.0 } }]);
  assert.equal(r.n_errors, 1);
  assert.equal(r.passed, 0);
});

test("retries: any full solve of the same task counts as a pass", () => {
  const solvedRetry = { task_id: "001-file", scoring: { oracle_outcome_score: 1.0 } };
  const failedTry = { task_id: "001-file", scoring: { oracle_outcome_score: 0.0 } };
  assert.equal(parseHbResult([failedTry, solvedRetry]).passed, 1);
  assert.equal(parseHbResult([solvedRetry, failedTry]).passed, 1);
});
