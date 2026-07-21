// competition.toml loader + validation (spec §8, WP1). Node ships no TOML parser and
// our config is a flat set of tables with scalar / string-array values, so a focused
// subset parser beats pulling a dependency.
// ponytail: minimal TOML — tables, strings, numbers, bools, string/number arrays
// (may span lines), # comments. No inline tables, dates, or nested arrays. If the
// config ever needs those, swap in a real TOML dep.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWLIST } from "./integrity.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Strip a trailing `# comment` that is outside a double-quoted string. */
function stripComment(line) {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inStr = !inStr;
    else if (c === "#" && !inStr) return line.slice(0, i);
  }
  return line;
}

const balanced = (s) => (s.match(/\[/g)?.length || 0) === (s.match(/\]/g)?.length || 0);

function parseScalar(raw) {
  const v = raw.trim();
  if (v.startsWith('"')) return v.slice(1, -1).replace(/\\"/g, '"');
  if (v === "true") return true;
  if (v === "false") return false;
  if (v !== "" && !Number.isNaN(Number(v))) return Number(v);
  return v;
}

/** Split top-level array elements on commas (our arrays never nest). */
function parseArray(raw) {
  const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "").trim();
  if (!inner) return [];
  const parts = [];
  let cur = "";
  let inStr = false;
  for (const c of inner) {
    if (c === '"') inStr = !inStr;
    if (c === "," && !inStr) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map(parseScalar);
}

export function parseToml(text) {
  const root = {};
  let cur = root;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const s = stripComment(lines[i]).trim();
    if (!s) continue;
    if (s.startsWith("[")) {
      const path = s.slice(1, s.indexOf("]")).split(".").map((p) => p.trim());
      cur = root;
      for (const p of path) cur = cur[p] ??= {};
      continue;
    }
    const eq = s.indexOf("=");
    if (eq < 0) continue;
    const key = s.slice(0, eq).trim();
    let val = s.slice(eq + 1).trim();
    if (val.startsWith("[")) {
      while (!balanced(val) && i + 1 < lines.length) val += " " + stripComment(lines[++i]).trim();
      cur[key] = parseArray(val);
    } else {
      cur[key] = parseScalar(val);
    }
  }
  return root;
}

/** M11: the TOML [models] allowlist and models.json are two sources of truth for the
 *  same list — a divergence would let one check pass a model the other rejects. Assert
 *  they hold the exact same set (order-independent) and throw on any mismatch. */
export function assertAllowlistConsistent(config, slugs = ALLOWLIST) {
  const toml = config?.models?.allowlist ?? [];
  const a = new Set(toml);
  const b = new Set(slugs);
  const onlyToml = [...a].filter((s) => !b.has(s));
  const onlyJson = [...b].filter((s) => !a.has(s));
  if (onlyToml.length || onlyJson.length) {
    throw new Error(
      `models allowlist diverged between competition.toml and models.json — ` +
      `only in toml: [${onlyToml.join(", ")}]; only in models.json: [${onlyJson.join(", ")}]`,
    );
  }
  return true;
}

export function loadConfig(path = join(REPO_ROOT, "competition.toml")) {
  const config = parseToml(readFileSync(path, "utf8"));
  assertAllowlistConsistent(config);
  assertActiveBenchmark(config);
  assertRankedProtocol(config);
  return config;
}

const BENCHMARKS = ["terminal_bench", "harness_bench"];

/** Which benchmark scores this run. Precedence: the ARENA_ACTIVE_BENCHMARK env override,
 *  then [benchmark].active, then terminal_bench (so pre-selector configs keep working).
 *
 *  The env override is how HB runs *alongside* TB on the SAME runner without editing the
 *  committed competition.toml: an opt-in HB workflow sets ARENA_ACTIVE_BENCHMARK=harness_bench
 *  for its own invocation, while the committed default (and every TB workflow) stays
 *  terminal_bench. An unknown value is rejected by assertActiveBenchmark (fail closed) rather
 *  than silently scoring the wrong benchmark. */
export function activeBenchmark(config) {
  const override = process.env.ARENA_ACTIVE_BENCHMARK;
  if (override != null && override !== "") return override;
  return config?.benchmark?.active ?? "terminal_bench";
}

/** Fail fast on an unknown/misspelled active benchmark rather than silently scoring TB. */
export function assertActiveBenchmark(config) {
  const active = activeBenchmark(config);
  if (!BENCHMARKS.includes(active)) {
    throw new Error(`[benchmark].active = "${active}" is not one of: ${BENCHMARKS.join(", ")}`);
  }
  return active;
}

/** The smoke + full sections for the active benchmark. terminal_bench uses the top-level
 *  [smoke]/[full] tables (unchanged); harness_bench uses [harness_bench.smoke]/[.full]. */
export function benchmarkSections(config) {
  if (activeBenchmark(config) === "harness_bench") {
    const hb = config?.harness_bench ?? {};
    return { smoke: hb.smoke ?? {}, full: hb.full ?? {}, prefix: "harness_bench." };
  }
  return { smoke: config?.smoke ?? {}, full: config?.full ?? {}, prefix: "" };
}

/** Frozen ranked-protocol sizes. Changing these IS a protocol revision: update
 *  competition.toml, config.test.mjs, api/drizzle/seed.sql, run
 *  api/scripts/revise-ranked-variant.ts against the deployed DB, then re-freeze
 *  smoke.gate / full.eligibility_bar / the DB baseline (see deploy runbook). */
export const RANKED_TASK_COUNT = 4;
export const CANARY_TASK_COUNT = 4;

/** Validate the bounded ranked protocol independently of Harbor. */
export function assertRankedProtocol(config) {
  const tasks = config?.full?.tasks ?? [];
  if (tasks.length !== RANKED_TASK_COUNT || new Set(tasks).size !== RANKED_TASK_COUNT) {
    throw new Error(`full.tasks must contain exactly ${RANKED_TASK_COUNT} unique task IDs (got ${tasks.length}/${new Set(tasks).size})`);
  }
  const smoke = config?.smoke?.tasks ?? [];
  const ranked = new Set(tasks);
  const missingSmoke = smoke.filter((task) => !ranked.has(task));
  if (missingSmoke.length) throw new Error(`full.tasks must include every smoke task: ${missingSmoke.join(", ")}`);
  const canary = config?.full?.canary_tasks ?? [];
  if (canary.length !== CANARY_TASK_COUNT || new Set(canary).size !== CANARY_TASK_COUNT) {
    throw new Error(`full.canary_tasks must contain exactly ${CANARY_TASK_COUNT} unique task IDs (got ${canary.length}/${new Set(canary).size})`);
  }
  const unknownCanary = canary.filter((task) => !ranked.has(task));
  if (unknownCanary.length) throw new Error(`full.canary_tasks must be ranked tasks: ${unknownCanary.join(", ")}`);
  if (config?.full?.concurrency !== 16) throw new Error("full.concurrency must be 16");
  if (config?.full?.agent_timeout_multiplier !== 0.6) throw new Error("full.agent_timeout_multiplier must be 0.6");
  const wall = Number(config?.full?.wall_timeout_seconds);
  if (!Number.isFinite(wall) || wall <= 0 || wall > 3600) {
    throw new Error("full.wall_timeout_seconds must be positive and at most 3600s (the workflow timeout-minutes must exceed it)");
  }
  return true;
}

/** The TBD(probe) sentinel is -1 (spec §8). Official (non-baseline) runs are refused
 *  while any remains. Returns the list of unfrozen fields ([] when ready) for the ACTIVE
 *  benchmark — a frozen TB gate must not unblock an unfrozen HB run or vice versa. */
export function pendingTbd(config) {
  const { smoke, full, prefix } = benchmarkSections(config);
  const pending = [];
  if (smoke?.gate === -1) pending.push(`${prefix}smoke.gate`);
  if (full?.eligibility_bar === -1) pending.push(`${prefix}full.eligibility_bar`);
  return pending;
}

/** Throw unless the config is ready for an official run of `runType`. Baseline runs
 *  are exempt — they exist to fill the sentinels. */
export function assertRunnable(config, runType) {
  if (runType === "baseline") return;
  const pending = pendingTbd(config);
  if (pending.length) {
    throw new Error(`config not frozen — run the baseline probe first; pending: ${pending.join(", ")}`);
  }
}
