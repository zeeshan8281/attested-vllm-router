// Runner orchestration tests (spec §6.1) — all seams mocked, no key/Docker. Run:
//   node --test competition/runner.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allTaskIds, harborArgs, selectTasks, planFor, keyName, nextAttempt, runRun, taskIdsFile, parseResultFor, hbArgs, hbDockerArgs, readHbResults, spawnWithTimeout, aggregateModelCosts, liveDeps } from "./runner.mjs";
import { loadConfig, RANKED_TASK_COUNT } from "./scoring/config.mjs";
import { parseHbResult } from "./scoring/hb-results.mjs";

// a frozen config so assertRunnable passes
function frozenConfig() {
  const c = loadConfig();
  c.smoke.gate = 10;
  c.full.eligibility_bar = 40;
  return c;
}

// a frozen config with harness_bench active, so HB-path seams can be tested
function frozenHbConfig() {
  const c = loadConfig();
  c.benchmark.active = "harness_bench";
  c.harness_bench.smoke.gate = 8;
  c.harness_bench.full.eligibility_bar = 60;
  return c;
}

// build a harbor result.json object with a given pass/fail per task
function harborResult(passByTask) {
  const reward = {};
  for (const [task, pass] of Object.entries(passByTask)) {
    const k = pass ? "1.0" : "0.0";
    (reward[k] ??= []).push(`${task}__x`);
  }
  return { n_total_trials: 1, stats: { n_trials: 1, n_errors: 0, evals: { e: { reward_stats: { reward } } } } };
}

test("harborArgs is exact and carries the ranked timeout policy", () => {
  const a = harborArgs({ dataset: "terminal-bench/terminal-bench-2-1", tasks: ["fix-git", "terminal-bench/pypi-server"], model: "z-ai/glm-5.2", outDir: "/o", concurrency: 16, agentTimeoutMultiplier: 0.4 });
  assert.deepEqual(a, ["run", "-d", "terminal-bench/terminal-bench-2-1", "--agent-import-path", "pi_agent:PiAgent", "-m", "openrouter/z-ai/glm-5.2", "-n", "16", "-o", "/o", "--agent-timeout-multiplier", "0.4", "-i", "terminal-bench/fix-git", "-i", "terminal-bench/pypi-server"]);
});

test("spawnWithTimeout terminates an overlong subprocess", async () => {
  await assert.rejects(
    spawnWithTimeout(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeoutMs: 25 }),
    (error) => error.code === "BENCHMARK_WALL_TIMEOUT",
  );
});

test("wrapped Harbor response ids reach the live ledger seam", async () => {
  let requested;
  const deps = {
    allTasks: ["fix-git"], priorRuns: [], now: () => "2026-07-17T00:00:00Z",
    mint: async () => ({ key: "sk", hash: "h" }), del: async () => {},
    cost: async () => ({ usage: 0.1, byok_usage: 0 }),
    runTrial: async () => ({ harborResult: harborResult({ "fix-git": true }), generationIds: ["gen-1"] }),
    generations: async (args) => { requested = args; return [{ id: "gen-1", model: "z-ai/glm-5.2", total_cost: 0.1 }]; },
  };
  await runRun({ config: frozenConfig(), type: "baseline", author: "_canary", task: "fix-git", deps });
  assert.deepEqual(requested, { key: "sk", hash: "h", generationIds: ["gen-1"], billedUsage: 0.1 });
});

test("complete audit pool remains the 84-task modality-neutral subset", () => {
  const tasks = allTaskIds();
  assert.equal(tasks.length, 84);
  for (const excluded of ["code-from-image", "chess-best-move", "financial-document-processor", "path-tracing", "extract-moves-from-video"]) {
    assert.equal(tasks.includes(excluded), false);
  }
});

test("selectTasks / planFor / keyName", () => {
  const c = frozenConfig();
  const pool = allTaskIds();
  assert.equal(selectTasks(c, "smoke", pool).length, RANKED_TASK_COUNT);
  assert.deepEqual(selectTasks(c, "full", pool), c.full.tasks);
  assert.deepEqual(c.full.tasks.filter((task) => !pool.includes(task)), []);
  assert.deepEqual(selectTasks(c, "baseline", pool, "fix-git"), ["fix-git"]);
  assert.deepEqual(selectTasks(c, "baseline", pool, undefined, "ranked-canary"), c.full.canary_tasks);
  assert.throws(() => selectTasks(c, "baseline", pool, "missing"), /unknown scored task/);
  assert.throws(() => selectTasks(c, "baseline", pool, "fix-git", "ranked-canary"), /mutually exclusive/);
  assert.deepEqual(planFor(c, "smoke"), { cap: 1.5, trials: 3, capExempt: false });
  assert.deepEqual(planFor(c, "baseline"), { cap: 10, trials: 1, capExempt: true });
  assert.deepEqual(planFor(c, "baseline", 50), { cap: 50, trials: 1, capExempt: true });
});

test("backend seam: harness_bench active selects the HB task file, smoke set, plan, and parser", () => {
  const c = frozenHbConfig();
  // task-id file + full set (104 in-scope HB tasks)
  assert.equal(taskIdsFile(c), "competition/anti-abuse/hb-task-ids.txt");
  assert.equal(allTaskIds(c).length, 104);
  // smoke set is the 11-task <30-min subset (D6), not TB's smoke set
  assert.equal(selectTasks(c, "smoke", allTaskIds(c)).length, 11);
  assert.deepEqual(selectTasks(c, "full", ["a", "b"]), ["a", "b"]);
  // plan reads the HB caps/trials, not the top-level TB tables
  assert.deepEqual(planFor(c, "smoke"), { cap: 1.5, trials: 3, capExempt: false });
  assert.deepEqual(planFor(c, "full"), { cap: 10, trials: 1, capExempt: false });
  // parser is the HB per-task parser
  assert.equal(parseResultFor(c), parseHbResult);
});

test("backend seam: terminal_bench (default) is unchanged — 84 tasks, harbor parser", () => {
  const c = frozenConfig();
  assert.equal(taskIdsFile(c), "competition/anti-abuse/task-ids.txt");
  assert.equal(allTaskIds(c).length, 84);
  assert.equal(selectTasks(c, "smoke", allTaskIds(c)).length, RANKED_TASK_COUNT);
  assert.notEqual(parseResultFor(c), parseHbResult); // parseHarborResult
});

test("hbArgs: full uses one run-suite; smoke uses one run-task per id", () => {
  assert.deepEqual(hbArgs({ tasks: [], isFull: true }), [
    ["python", "-m", "harnessbench.cli", "run-suite", "--harness", "pi", "--mode", "live"],
  ]);
  assert.deepEqual(hbArgs({ tasks: ["002-exec", "005-email-triage"], isFull: false }), [
    ["python", "-m", "harnessbench.cli", "run-task", "--task", "002-exec", "--harness", "pi", "--mode", "live"],
    ["python", "-m", "harnessbench.cli", "run-task", "--task", "005-email-triage", "--harness", "pi", "--mode", "live"],
  ]);
  // Honors a configured runner module.
  assert.deepEqual(hbArgs({ tasks: [], isFull: true, runner: "harnessbench.cli" })[0].slice(0, 3), [
    "python", "-m", "harnessbench.cli",
  ]);
});

test("hbDockerArgs is exact: egress-restricted network, proxy env, key-by-name, no mgmt key", () => {
  const a = hbDockerArgs({
    image: "arena-hb-run:pinned", network: "arena-internal", squidUrl: "http://squid:3128",
    outMount: "/o/trial-0", hbCmd: ["python", "-m", "harnessbench.cli", "run-suite", "--harness", "pi", "--mode", "live"],
  });
  assert.deepEqual(a, [
    "run", "--rm",
    "--network", "arena-internal",
    "-e", "HTTP_PROXY=http://squid:3128", "-e", "HTTPS_PROXY=http://squid:3128",
    "-e", "http_proxy=http://squid:3128", "-e", "https_proxy=http://squid:3128",
    "-e", "NO_PROXY=localhost,127.0.0.1,squid,::1", "-e", "no_proxy=localhost,127.0.0.1,squid,::1",
    "-e", "PI_RUN_KEY", "-e", "PI_MODEL", "-e", "HARNESSBENCH_SKIP_PROCESS_GRADE=1",
    "-v", "/o/trial-0:/results",
    "arena-hb-run:pinned",
    "python", "-m", "harnessbench.cli", "run-suite", "--harness", "pi", "--mode", "live",
  ]);
  // The capped key + model are passed by NAME only (never a literal value in argv).
  assert.equal(a.includes("PI_RUN_KEY"), true);
  assert.equal(a.some((x) => typeof x === "string" && x.startsWith("PI_RUN_KEY=")), false);
  // The management key must never appear.
  assert.equal(a.some((x) => typeof x === "string" && x.includes("MANAGEMENT")), false);
});

test("readHbResults reads every per-task result JSON under the results tree", () => {
  const dir = mkdtempSync(join(tmpdir(), "hbres-"));
  const nested = join(dir, "z-ai", "glm-5.2");
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, "002-exec.json"), JSON.stringify({ task_id: "002-exec", scoring: { oracle_outcome_score: 1.0 } }));
  writeFileSync(join(nested, "005-email-triage.json"), JSON.stringify({ task_id: "005-email-triage", scoring: { oracle_outcome_score: 0.0 } }));
  writeFileSync(join(nested, "notes.txt"), "ignored");
  const results = readHbResults(dir);
  assert.equal(results.length, 2);
  assert.deepEqual(results.map((r) => r.task_id).sort(), ["002-exec", "005-email-triage"]);
  // empty/absent dir → [] (parseHbResult then fails closed)
  assert.deepEqual(readHbResults(join(dir, "does-not-exist")), []);
});

test("smoke run: 3 trials aggregated, per-trial cost from key deltas, gate applied", async () => {
  const c = frozenConfig();
  const costs = [0.4, 0.9, 1.5]; // cumulative billed read after each trial
  let costIdx = 0, trial = 0;
  const passes = [
    { "fix-git": true, "pypi-server": false }, // 1 pass
    { "fix-git": true, "pypi-server": true },  // 2 pass
    { "fix-git": true, "pypi-server": false }, // 1 pass -> median 1
  ];
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "2026-07-17T00:00:00Z", startedAt: "2026-07-17T00:00:00Z",
    mint: async () => ({ key: "sk-inf", hash: "h1" }),
    del: async () => {},
    cost: async () => ({ usage: costs[Math.min(costIdx++, costs.length - 1)], byok_usage: 0 }),
    // A verifiable run needs at least one allowlisted generation record (integrity is
    // fail-closed on zero records) — the final cost read is the last cost() call.
    generations: async () => [{ id: "g", model: "z-ai/glm-5.2" }],
    runTrial: async () => harborResult(passes[trial++]),
  };
  const r = await runRun({ config: c, type: "smoke", pr: 7, author: "alice", model: "z-ai/glm-5.2", deps });
  assert.equal(r.trials.length, 3);
  assert.equal(r.median_pass_count, 1);
  assert.deepEqual(r.trials.map((t) => t.billed_usd), [0.4, 0.5, 0.6]); // deltas of cumulative
  assert.equal(r.median_billed_usd, 0.5);
  assert.equal(r.validity.voided, false);
  assert.equal(r.smoke_gate.pass, false); // 1 < gate 10
});

test("budget-exhausted → void before any key mint", async () => {
  const c = frozenConfig();
  let minted = false;
  const deps = {
    allTasks: allTaskIds(), now: () => "2026-07-17T00:00:00Z",
    priorRuns: [{ author: "alice", started_at: "2026-07-01T00:00:00Z", median_billed_usd: 30, validity: { voided: false } }],
    mint: async () => { minted = true; return { key: "k", hash: "h" }; },
    del: async () => {}, cost: async () => ({ usage: 0, byok_usage: 0 }), runTrial: async () => harborResult({}),
  };
  const r = await runRun({ config: c, type: "full", pr: 1, author: "alice", deps });
  assert.equal(r.validity.voided, true);
  assert.equal(minted, false);
});

test("harness_bench run: HB per-task result array flows through the shared pipeline", async () => {
  const c = frozenHbConfig();
  // A trial returns an ARRAY of HB per-task result objects (one JSON per task). 2 of 3 solved.
  const hbTrial = [
    { task_id: "002-exec", scoring: { oracle_outcome_score: 1.0 } },
    { task_id: "005-email-triage", scoring: { oracle_outcome_score: 1.0 } },
    { task_id: "062-k8s-config-audit", scoring: { oracle_outcome_score: 0.4 } }, // partial → not a pass
  ];
  const deps = {
    allTasks: ["002-exec", "005-email-triage", "062-k8s-config-audit"], priorRuns: [],
    now: () => "2026-07-17T00:00:00Z", startedAt: "2026-07-17T00:00:00Z",
    mint: async () => ({ key: "sk-inf", hash: "h1" }), del: async () => {},
    cost: async () => ({ usage: 2.0, byok_usage: 0 }),
    generations: async () => [{ id: "g", model: "z-ai/glm-5.2" }],
    // HB backend returns { result: <array>, generationIds }
    runTrial: async () => ({ result: hbTrial, generationIds: ["g"] }),
  };
  const r = await runRun({ config: c, type: "full", pr: 3, author: "bob", model: "z-ai/glm-5.2", deps });
  assert.equal(r.validity.voided, false);
  assert.equal(r.trials.length, 1);
  assert.equal(r.trials[0].pass_count, 2); // 2 full solves; the 0.4 partial does not count
  assert.deepEqual(r.trials[0].pass_vector, {
    "002-exec": true, "005-email-triage": true, "062-k8s-config-audit": false,
  });
  // The run is tagged harness_bench and its run_id carries the hb- infix, so it never
  // collides with a TB run for the same PR and never lands on the TB leaderboard.
  assert.equal(r.benchmark, "harness_bench");
  assert.equal(r.run_id, "pr3-hb-full-a1");
});

test("run_id + attempt counters are benchmark-scoped (HB never collides with TB)", () => {
  const runsDir = mkdtempSync(join(tmpdir(), "runs-bench-"));
  // TB run ids are byte-identical to the historical scheme.
  assert.equal(keyName("full", 7, 1), "pr7-full-a1");
  assert.equal(keyName("full", 7, 1, "terminal_bench"), "pr7-full-a1");
  // HB inserts an hb- segment.
  assert.equal(keyName("full", 7, 1, "harness_bench"), "pr7-hb-full-a1");
  assert.equal(keyName("baseline", 0, 2, "harness_bench"), "pr0-hb-baseline-a2");
  // A TB run file for the same PR does not advance the HB attempt counter and vice versa.
  writeFileSync(join(runsDir, "pr7-full-a1.json"), "{}");
  writeFileSync(join(runsDir, "pr7-full-a2.json"), "{}");
  writeFileSync(join(runsDir, "pr7-hb-full-a1.json"), "{}");
  assert.equal(nextAttempt(runsDir, "full", 7), 3);                    // TB: a1,a2 → 3
  assert.equal(nextAttempt(runsDir, "full", 7, "terminal_bench"), 3);
  assert.equal(nextAttempt(runsDir, "full", 7, "harness_bench"), 2);   // HB: only a1 → 2
});

test("per-record allowlist: a real generation off the allowlist voids; clean sets audit trail", async () => {
  const c = frozenConfig();
  // clean run — two allowlisted records → models_allowlisted true, trial[0] gets the audit trail
  const cleanDeps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "t", startedAt: "t",
    mint: async () => ({ key: "k", hash: "h" }), del: async () => {},
    cost: async () => ({ usage: 3.0, byok_usage: 0 }),
    runTrial: async () => harborResult({ "fix-git": true }),
    generations: async () => [
      { id: "gen-1", model: "z-ai/glm-5.2-20260616", tokens_prompt: 1000, tokens_completion: 200, cache_read_tokens: 50 },
      { id: "gen-2", model: "z-ai/glm-5.2-20260616", tokens_prompt: 500, tokens_completion: 100, cache_read_tokens: 0 },
    ],
  };
  const ok = await runRun({ config: c, type: "full", pr: 3, author: "alice", model: "z-ai/glm-5.2", deps: cleanDeps });
  assert.equal(ok.validity.voided, false);
  assert.equal(ok.validity.models_allowlisted, true);
  assert.deepEqual(ok.trials[0].generation_ids, ["gen-1", "gen-2"]);
  assert.equal(ok.trials[0].input_tokens, 1500);
  assert.equal(ok.trials[0].output_tokens, 300);
  assert.equal(ok.openrouter_key_name, "pr3-full-a1");

  // one off-allowlist record → void, even though we told pi to use an allowlisted model
  const cheatDeps = { ...cleanDeps, generations: async () => [{ id: "g", model: "openai/gpt-5", tokens_prompt: 1 }] };
  const bad = await runRun({ config: c, type: "full", pr: 4, author: "alice", model: "z-ai/glm-5.2", deps: cheatDeps });
  assert.equal(bad.validity.voided, true);
  assert.equal(bad.validity.models_allowlisted, false);
});

test("off-allowlist model voids the run", async () => {
  const c = frozenConfig();
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "t", startedAt: "t",
    mint: async () => ({ key: "k", hash: "h" }), del: async () => {},
    cost: async () => ({ usage: 0.1, byok_usage: 0 }),
    runTrial: async () => harborResult({ "fix-git": true }),
  };
  const r = await runRun({ config: c, type: "baseline", pr: 0, author: "_baseline", model: "anthropic/claude-4", deps });
  assert.equal(r.validity.voided, true);
});

// C3: the authoritative final reads (cost/generations) must run while the key is ALIVE,
// i.e. BEFORE del(hash). Track call order in the stubs and assert it.
test("C3: final cost + generations are read before the key is deleted", async () => {
  const c = frozenConfig();
  const order = [];
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "t", startedAt: "t",
    mint: async () => ({ key: "k", hash: "h" }),
    del: async () => { order.push("del"); },
    cost: async () => { order.push("cost"); return { usage: 1.0, byok_usage: 0 }; },
    generations: async () => { order.push("generations"); return [{ id: "g", model: "z-ai/glm-5.2" }]; },
    runTrial: async () => harborResult({ "fix-git": true }),
  };
  const r = await runRun({ config: c, type: "full", pr: 5, author: "alice", model: "z-ai/glm-5.2", deps });
  assert.equal(r.validity.voided, false);
  // the LAST cost read (final status) and the generations read both precede del
  assert.ok(order.indexOf("generations") < order.indexOf("del"), `generations before del: ${order}`);
  assert.ok(order.lastIndexOf("cost") < order.indexOf("del"), `final cost before del: ${order}`);
});

// C3: if the authoritative reads THROW (deleted-key / API failure), the run must VOID
// rather than fall back to {byok_usage:0} / [{model:runModel}] (which would no-op both gates).
test("C3: final cost read failure fails closed → void (integrity-read-failed)", async () => {
  const c = frozenConfig();
  let costCalls = 0;
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "t", startedAt: "t",
    mint: async () => ({ key: "k", hash: "h" }),
    del: async () => {},
    // per-trial cost reads succeed; the FINAL read (after the loop) throws
    cost: async () => { costCalls++; if (costCalls > 1) throw new Error("key gone"); return { usage: 0.5, byok_usage: 0 }; },
    generations: async () => [{ id: "g", model: "z-ai/glm-5.2" }],
    runTrial: async () => harborResult({ "fix-git": true }),
  };
  const r = await runRun({ config: c, type: "full", pr: 6, author: "alice", model: "z-ai/glm-5.2", deps });
  assert.equal(r.validity.voided, true);
  assert.equal(r.validity.void_reason, "integrity-read-failed");
});

test("C3: generations read failure fails closed → void", async () => {
  const c = frozenConfig();
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "t", startedAt: "t",
    mint: async () => ({ key: "k", hash: "h" }),
    del: async () => {},
    cost: async () => ({ usage: 0.5, byok_usage: 0 }),
    generations: async () => { throw new Error("key gone"); },
    runTrial: async () => harborResult({ "fix-git": true }),
  };
  const r = await runRun({ config: c, type: "full", pr: 8, author: "alice", model: "z-ai/glm-5.2", deps });
  assert.equal(r.validity.voided, true);
  assert.equal(r.validity.void_reason, "integrity-read-failed");
});

// C3: del() is still called (teardown guaranteed) even when the final reads throw.
test("C3: key is still deleted when the integrity reads throw", async () => {
  const c = frozenConfig();
  let deleted = false;
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "t", startedAt: "t",
    mint: async () => ({ key: "k", hash: "h" }),
    del: async () => { deleted = true; },
    cost: async () => ({ usage: 0.5, byok_usage: 0 }),
    generations: async () => { throw new Error("key gone"); },
    runTrial: async () => harborResult({ "fix-git": true }),
  };
  await runRun({ config: c, type: "full", pr: 9, author: "alice", model: "z-ai/glm-5.2", deps });
  assert.equal(deleted, true);
});

test("wall timeout voids, deletes the key, and preserves billed spend", async () => {
  const c = frozenConfig();
  let deleted = false;
  const timeout = Object.assign(new Error("deadline"), {
    code: "BENCHMARK_WALL_TIMEOUT",
    generationIds: ["partial-gen"],
  });
  const deps = {
    allTasks: allTaskIds(), priorRuns: [], now: () => "2026-07-17T00:30:00Z", startedAt: "2026-07-17T00:00:00Z",
    mint: async () => ({ key: "k", hash: "h" }),
    del: async () => { deleted = true; },
    cost: async () => ({ usage: 1.25, byok_usage: 0 }),
    generations: async ({ generationIds }) => {
      assert.deepEqual(generationIds, ["partial-gen"]);
      return [{ id: "partial-gen", model: "z-ai/glm-5.2", total_cost: 1.25 }];
    },
    runTrial: async () => { throw timeout; },
  };
  const result = await runRun({ config: c, type: "full", pr: 10, author: "alice", deps });
  assert.equal(result.validity.voided, true);
  assert.equal(result.validity.void_reason, "benchmark-wall-timeout");
  assert.equal(result.median_billed_usd, 1.25);
  assert.deepEqual(result.trials[0].generation_ids, ["partial-gen"]);
  assert.equal(deleted, true);
});

// M2: attempt is real — nextAttempt counts existing run files, and two attempts on the
// same PR produce two distinct run files (so monthlySpend counts both, not just the latest).
test("M2: nextAttempt increments past existing attempt files", () => {
  const runsDir = mkdtempSync(join(tmpdir(), "runs-attempt-"));
  assert.equal(nextAttempt(runsDir, "full", 7), 1); // empty dir
  writeFileSync(join(runsDir, "pr7-full-a1.json"), "{}");
  writeFileSync(join(runsDir, "pr7-full-a2.json"), "{}");
  writeFileSync(join(runsDir, "pr7-smoke-a1.json"), "{}"); // different type, ignored
  writeFileSync(join(runsDir, "pr8-full-a5.json"), "{}");  // different pr, ignored
  assert.equal(nextAttempt(runsDir, "full", 7), 3);
  assert.equal(nextAttempt(runsDir, "smoke", 7), 2);
});

test("M2: two attempts on one PR write two files, both counted by monthlySpend", async () => {
  const { hashRun } = await import("./scoring/results.mjs");
  const { readRuns, monthlySpend } = await import("./scoring/budget.mjs");
  const runsDir = mkdtempSync(join(tmpdir(), "runs-m2-"));
  // The old CLI writeRun sink was retired (WS-H); the leaderboard is served from the DB.
  // Stamp + persist inline here to keep exercising the two-attempts monthlySpend contract.
  const writeRun = (dir, result) => {
    const stamped = { ...result, content_sha256: hashRun(result) };
    const p = join(dir, `${stamped.run_id}.json`);
    writeFileSync(p, JSON.stringify(stamped, null, 2) + "\n");
    return p;
  };
  const c = frozenConfig();
  const mkDeps = () => ({
    allTasks: allTaskIds(), priorRuns: readRuns(runsDir), now: () => "2026-07-17T00:00:00Z", startedAt: "2026-07-17T00:00:00Z",
    mint: async () => ({ key: "k", hash: "h" }), del: async () => {},
    cost: async () => ({ usage: 2.0, byok_usage: 0 }),
    generations: async () => [{ id: "g", model: "z-ai/glm-5.2" }],
    runTrial: async () => harborResult({ "fix-git": true }),
  });
  const a1 = await runRun({ config: c, type: "full", pr: 11, author: "alice", model: "z-ai/glm-5.2", attempt: nextAttempt(runsDir, "full", 11), deps: mkDeps() });
  writeRun(runsDir, a1);
  const a2 = await runRun({ config: c, type: "full", pr: 11, author: "alice", model: "z-ai/glm-5.2", attempt: nextAttempt(runsDir, "full", 11), deps: mkDeps() });
  const p2 = writeRun(runsDir, a2);
  assert.equal(a1.run_id, "pr11-full-a1");
  assert.equal(a2.run_id, "pr11-full-a2");
  assert.match(p2, /pr11-full-a2\.json$/);
  const runs = readRuns(runsDir);
  assert.equal(runs.filter((r) => r.pr === 11).length, 2); // both files present, not overwritten
  assert.equal(monthlySpend(runs, "alice", "2026-07"), 4.0); // 2.0 + 2.0, both attempts counted
});

// ---- WS-A 3b: aggregateModelCosts ----
test("aggregateModelCosts sums per-model tokens and puts the full billed ledger on the primary model", () => {
  const gens = [
    { id: "g1", model: "z-ai/glm-5.2", tokens_prompt: 100, tokens_completion: 40, cache_read_tokens: 10 },
    { id: "g2", model: "z-ai/glm-5.2", tokens_prompt: 50, tokens_completion: 20, cache_read_tokens: 5 },
    { id: "g3", model: "anthropic/claude", tokens_prompt: 20, tokens_completion: 5, cache_read_tokens: 0 },
  ];
  const rows = aggregateModelCosts(gens, 1.25);
  const byModel = Object.fromEntries(rows.map((r) => [r.provider_model_id, r]));
  // tokens are truthfully summed per model
  assert.deepEqual(byModel["z-ai/glm-5.2"], { provider_model_id: "z-ai/glm-5.2", input_tokens: 150, output_tokens: 60, cache_read_tokens: 15, cost_usd: 1.25 });
  assert.deepEqual(byModel["anthropic/claude"], { provider_model_id: "anthropic/claude", input_tokens: 20, output_tokens: 5, cache_read_tokens: 0, cost_usd: 0 });
  // full ledger on primary (most tokens), 0 elsewhere; sum == ledger
  assert.equal(rows.reduce((s, r) => s + r.cost_usd, 0), 1.25);
});

test("aggregateModelCosts returns [] for empty/null gens", () => {
  assert.deepEqual(aggregateModelCosts([], 1.0), []);
  assert.deepEqual(aggregateModelCosts(null, 1.0), []);
});

test("aggregateModelCosts breaks a token tie by first-seen model", () => {
  const gens = [
    { id: "g1", model: "model-b", tokens_prompt: 10, tokens_completion: 0, cache_read_tokens: 0 },
    { id: "g2", model: "model-a", tokens_prompt: 10, tokens_completion: 0, cache_read_tokens: 0 },
  ];
  const rows = aggregateModelCosts(gens, 0.9);
  assert.equal(rows.find((r) => r.provider_model_id === "model-b").cost_usd, 0.9);
  assert.equal(rows.find((r) => r.provider_model_id === "model-a").cost_usd, 0);
});

// ---- WS-A 6: liveDeps is exported so the worker reuses the CLI run path ----
test("liveDeps exposes the injectable run seams", () => {
  const d = liveDeps({ mgmt: "m", outRoot: "/tmp", concurrency: 16 });
  for (const k of ["now", "mint", "del", "cost", "generations", "runTrial"]) {
    assert.equal(typeof d[k], "function", `liveDeps.${k}`);
  }
});
