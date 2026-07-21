// Loads the real competition.toml and checks the subset TOML parser + sentinel guard.
// Run: node --test competition/scoring/config.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseToml, loadConfig, pendingTbd, assertRunnable, assertAllowlistConsistent, activeBenchmark, assertActiveBenchmark, benchmarkSections, assertRankedProtocol, RANKED_TASK_COUNT, CANARY_TASK_COUNT } from "./config.mjs";
import { ALLOWLIST } from "./integrity.mjs";

test("real competition.toml round-trips", () => {
  const c = loadConfig();
  assert.equal(c.competition.season, 0);
  assert.equal(c.pi.version, "0.80.9");
  assert.equal(c.pi.sha256.length, 64);
  assert.equal(c.benchmark.concurrency, 4);
  assert.equal(RANKED_TASK_COUNT, 4);
  assert.equal(CANARY_TASK_COUNT, 4);
  assert.equal(c.full.tasks.length, RANKED_TASK_COUNT);
  assert.equal(new Set(c.full.tasks).size, RANKED_TASK_COUNT);
  assert.deepEqual(c.full.canary_tasks, [
    "fix-git", "query-optimize", "custom-memory-heap-crash", "llm-inference-batching-scheduler",
  ]);
  assert.equal(c.full.concurrency, 16);
  assert.equal(c.full.agent_timeout_multiplier, 0.6);
  assert.equal(c.full.wall_timeout_seconds, 3600);
  assert.equal(c.models.allowlist.length, 8);
  assert.ok(c.models.allowlist.includes("z-ai/glm-5.2"));
  assert.ok(!c.models.allowlist.includes("moonshotai/kimi-k3"));
  assert.equal(c.models.baseline_model, "z-ai/glm-5.2");
  assert.equal(c.models.ban_free_variants, true);
  assert.equal(c.smoke.tasks.length, 4);
  assert.equal(c.smoke.cap_usd, 1.5);
  assert.equal(c.full.cap_usd, 10);
  assert.equal(c.submission.max_bytes, 1048576);
  assert.equal(c.judge.model, "claude-sonnet-4-6");
});

test("ranked protocol is fixed, contains smoke, and canary is a ranked subset", () => {
  const c = loadConfig();
  assert.equal(assertRankedProtocol(c), true);
  assert.deepEqual(c.full.tasks, [
    "fix-git", "query-optimize", "custom-memory-heap-crash", "llm-inference-batching-scheduler",
  ]);
  assert.deepEqual(c.smoke.tasks, c.full.tasks);
  assert.deepEqual(c.full.canary_tasks, c.full.tasks);
  assert.deepEqual(c.smoke.tasks.filter((task) => !c.full.tasks.includes(task)), []);
  const duplicate = structuredClone(c);
  duplicate.full.tasks[RANKED_TASK_COUNT - 1] = duplicate.full.tasks[0];
  assert.throws(() => assertRankedProtocol(duplicate), /4 unique/);
  const invalidCanary = structuredClone(c);
  invalidCanary.full.canary_tasks[CANARY_TASK_COUNT - 1] = "not-a-ranked-task";
  assert.throws(() => assertRankedProtocol(invalidCanary), /must be ranked tasks/);
});

test("M11: real config's TOML allowlist matches models.json exactly (loadConfig asserts it)", () => {
  const c = loadConfig(); // throws if divergent
  assert.deepEqual([...c.models.allowlist].sort(), [...ALLOWLIST].sort());
  assert.equal(assertAllowlistConsistent(c), true);
});

test("Kimi K3 is deferred, not selectable, with reintegration metadata retained", () => {
  const models = JSON.parse(readFileSync(new URL("./models.json", import.meta.url), "utf8"));
  assert.equal(models.baseline.slug, "z-ai/glm-5.2");
  assert.ok(!models.allowlist.some(({ slug }) => slug === "moonshotai/kimi-k3"));
  assert.ok(models.deferred.some(({ slug }) => slug === "moonshotai/kimi-k3"));
});

test("M11: assertAllowlistConsistent throws on divergence", () => {
  const c = loadConfig();
  assert.throws(() => assertAllowlistConsistent(c, [...ALLOWLIST, "sneaky/extra-model"]), /diverged/);
  assert.throws(() => assertAllowlistConsistent({ models: { allowlist: ["only/one"] } }), /diverged/);
});

test("multi-line arrays and inline comments parse", () => {
  const c = parseToml(`
[x]
a = "hello"   # trailing comment
b = 42
flag = true
list = ["one", "two",
  "three"]   # spans lines
`);
  assert.deepEqual(c.x, { a: "hello", b: 42, flag: true, list: ["one", "two", "three"] });
});

test("# inside a string is not treated as a comment", () => {
  const c = parseToml(`[x]\nk = "a#b"`);
  assert.equal(c.x.k, "a#b");
});

test("sentinel guard blocks official runs until frozen", () => {
  const c = loadConfig();
  assert.deepEqual(pendingTbd(c), ["smoke.gate", "full.eligibility_bar"]);
  assert.throws(() => assertRunnable(c, "smoke"), /baseline probe/);
  assertRunnable(c, "baseline"); // exempt — no throw
  c.smoke.gate = 10;
  c.full.eligibility_bar = 40;
  assert.deepEqual(pendingTbd(c), []);
  assertRunnable(c, "full"); // frozen — no throw
});

test("benchmark selector: defaults to terminal_bench and validates the value", () => {
  const c = loadConfig();
  assert.equal(activeBenchmark(c), "terminal_bench");
  assert.equal(c.benchmark.active, "terminal_bench");
  // absent selector => default terminal_bench (pre-selector configs keep working)
  assert.equal(activeBenchmark({ benchmark: {} }), "terminal_bench");
  assert.equal(activeBenchmark({}), "terminal_bench");
  assert.throws(() => assertActiveBenchmark({ benchmark: { active: "nope" } }), /not one of/);
});

test("ARENA_ACTIVE_BENCHMARK env overrides the committed [benchmark].active", () => {
  const c = loadConfig(); // committed default is terminal_bench
  const prior = process.env.ARENA_ACTIVE_BENCHMARK;
  try {
    // The HB workflow sets this for its own invocation; TB's committed default is untouched.
    process.env.ARENA_ACTIVE_BENCHMARK = "harness_bench";
    assert.equal(activeBenchmark(c), "harness_bench");
    assert.equal(c.benchmark.active, "terminal_bench"); // config object unchanged
    assert.equal(assertActiveBenchmark(c), "harness_bench");
    // The override routes the active-benchmark-derived selectors too (gates, sections).
    assert.equal(benchmarkSections(c).prefix, "harness_bench.");

    // An empty override is ignored (falls back to the committed default).
    process.env.ARENA_ACTIVE_BENCHMARK = "";
    assert.equal(activeBenchmark(c), "terminal_bench");

    // A bogus override fails closed rather than silently scoring the wrong benchmark.
    process.env.ARENA_ACTIVE_BENCHMARK = "nope";
    assert.throws(() => assertActiveBenchmark(c), /not one of/);
  } finally {
    if (prior === undefined) delete process.env.ARENA_ACTIVE_BENCHMARK;
    else process.env.ARENA_ACTIVE_BENCHMARK = prior;
  }
});

test("harness_bench config round-trips (inactive by default)", () => {
  const c = loadConfig();
  assert.equal(c.harness_bench.runner, "harnessbench.cli");
  assert.equal(c.harness_bench.score_mode, "oracle_only");
  assert.equal(c.harness_bench.skip_process_grade, true);
  assert.equal(c.harness_bench.concurrency, 4);
  assert.equal(c.harness_bench.task_ids, "competition/anti-abuse/hb-task-ids.txt");
  assert.equal(c.harness_bench.smoke.tasks.length, 11); // D6 <30-min subset
  assert.equal(c.harness_bench.smoke.trials, 3);
  assert.equal(c.harness_bench.smoke.cap_usd, 1.5);
  assert.equal(c.harness_bench.full.cap_usd, 10);
});

test("pendingTbd gates on the ACTIVE benchmark's thresholds", () => {
  const c = loadConfig();
  // terminal_bench active: reports the top-level TB sentinels
  assert.deepEqual(pendingTbd(c), ["smoke.gate", "full.eligibility_bar"]);
  assert.equal(benchmarkSections(c).prefix, "");

  // switch active to harness_bench: reports the prefixed HB sentinels, not TB's
  c.benchmark.active = "harness_bench";
  assert.deepEqual(pendingTbd(c), ["harness_bench.smoke.gate", "harness_bench.full.eligibility_bar"]);
  assert.equal(benchmarkSections(c).prefix, "harness_bench.");
  assert.throws(() => assertRunnable(c, "smoke"), /baseline probe/);

  // a frozen TB gate must NOT unblock an unfrozen HB run
  c.smoke.gate = 10;
  c.full.eligibility_bar = 40;
  assert.deepEqual(pendingTbd(c), ["harness_bench.smoke.gate", "harness_bench.full.eligibility_bar"]);

  // freezing HB's own thresholds clears it
  c.harness_bench.smoke.gate = 8;
  c.harness_bench.full.eligibility_bar = 60;
  assert.deepEqual(pendingTbd(c), []);
  assertRunnable(c, "full"); // no throw
});
