// Loads the real competition.toml and checks the subset TOML parser + sentinel guard.
// Run: node --test competition/scoring/config.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseToml, loadConfig, pendingTbd, assertRunnable, assertAllowlistConsistent, assertRankedProtocol } from "./config.mjs";
import { ALLOWLIST } from "./integrity.mjs";

test("real competition.toml round-trips", () => {
  const c = loadConfig();
  assert.equal(c.competition.season, 0);
  assert.equal(c.pi.version, "0.80.9");
  assert.equal(c.pi.sha256.length, 64);
  assert.equal(c.benchmark.concurrency, 4);
  assert.equal(c.full.tasks.length, 32);
  assert.equal(new Set(c.full.tasks).size, 32);
  assert.deepEqual(c.full.canary_tasks, [
    "fix-git", "query-optimize", "custom-memory-heap-crash", "llm-inference-batching-scheduler",
  ]);
  assert.equal(c.full.concurrency, 16);
  assert.equal(c.full.agent_timeout_multiplier, 0.4);
  assert.equal(c.full.wall_timeout_seconds, 1620);
  assert.equal(c.models.allowlist.length, 8);
  assert.ok(c.models.allowlist.includes("z-ai/glm-5.2"));
  assert.ok(!c.models.allowlist.includes("moonshotai/kimi-k3"));
  assert.equal(c.models.baseline_model, "z-ai/glm-5.2");
  assert.equal(c.models.ban_free_variants, true);
  assert.equal(c.smoke.tasks.length, 16);
  assert.equal(c.smoke.cap_usd, 1.5);
  assert.equal(c.full.cap_usd, 10);
  assert.equal(c.submission.max_bytes, 1048576);
  assert.equal(c.judge.model, "claude-sonnet-4-6");
});

test("ranked protocol is fixed, contains smoke, and stays below 30 minutes", () => {
  const c = loadConfig();
  assert.equal(assertRankedProtocol(c), true);
  assert.deepEqual(c.smoke.tasks.filter((task) => !c.full.tasks.includes(task)), []);
  const duplicate = structuredClone(c);
  duplicate.full.tasks[31] = duplicate.full.tasks[0];
  assert.throws(() => assertRankedProtocol(duplicate), /32 unique/);
  const invalidCanary = structuredClone(c);
  invalidCanary.full.canary_tasks[3] = invalidCanary.full.canary_tasks[0];
  assert.throws(() => assertRankedProtocol(invalidCanary), /4 unique/);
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
