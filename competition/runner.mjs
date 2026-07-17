#!/usr/bin/env node
// Run orchestration (spec §6.1, WP6). Common path for smoke / full / baseline:
//   config gate → budget check → mint capped key → run Harbor (N trials) → parse
//   pass vectors → pull billed cost from the key ledger → integrity → results JSON.
//
// The live seams (OpenRouter Provisioning, Harbor subprocess) are injected as `deps`
// so the orchestration is unit-testable without a key or Docker. The CLI wires the real
// ones. Cost is the key's billed usage (ground truth) — never self-reported.
//
//   node competition/runner.mjs --type smoke|full|baseline --pr <n> --author <login> \
//     --submission submissions/<login> [--model <slug>] [--out <dir>]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, assertRunnable } from "./scoring/config.mjs";
import { mintKey, keyStatus, deleteKey, generationRecords } from "./scoring/openrouter.mjs";
import { generationIdsFromPiOutputFile, parseHarborResult } from "./scoring/harbor-results.mjs";
import { checkIntegrity, expandLedgerAllowlist } from "./scoring/integrity.mjs";
import { budgetCheck, readRuns } from "./scoring/budget.mjs";
import { aggregate, smokeGate } from "./scoring/score.mjs";
import { buildRunResult, writeRun } from "./scoring/results.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_IMPORT = "pi_agent:PiAgent";

/** Complete 84-task modality-neutral pool. Ranked runs use config.full.tasks. */
export function allTaskIds(root = REPO_ROOT) {
  return readFileSync(join(root, "competition/anti-abuse/task-ids.txt"), "utf8")
    .split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
}

export function selectTasks(config, type, allTasks, taskOverride, taskSetOverride) {
  if (taskOverride && taskSetOverride) throw new Error("--task and --task-set are mutually exclusive");
  if (taskOverride) {
    if (!allTasks.includes(taskOverride)) throw new Error(`unknown scored task: ${taskOverride}`);
    return [taskOverride];
  }
  if (taskSetOverride) {
    if (taskSetOverride !== "ranked-wave-1") throw new Error(`unknown task set: ${taskSetOverride}`);
    const selected = config.full.tasks.slice(0, 16);
    const unknown = selected.filter((task) => !allTasks.includes(task));
    if (unknown.length) throw new Error(`configured task is outside the scored pool: ${unknown.join(", ")}`);
    return selected;
  }
  const selected = type === "smoke" ? config.smoke.tasks : config.full.tasks;
  const unknown = selected.filter((task) => !allTasks.includes(task));
  if (unknown.length) throw new Error(`configured task is outside the scored pool: ${unknown.join(", ")}`);
  return selected;
}

export function planFor(config, type, baselineCap) {
  // A baseline is a trusted, manual calibration job. It is exempt from the
  // contributor budget but still receives a hard per-key limit. The explicit
  // override lets that one probe finish even when the deliberately tight
  // participant full-run cap would be insufficient.
  const cap = type === "baseline"
    ? (baselineCap ?? config.full.cap_usd)
    : type === "full" ? config.full.cap_usd : config.smoke.cap_usd;
  const trials = type === "smoke" ? config.smoke.trials : config.full.trials;
  return { cap, trials, capExempt: type === "baseline" };
}

export const keyName = (type, pr, attempt = 1) => `pr${pr ?? 0}-${type}-a${attempt}`;

/** Next attempt number for (type, pr): 1 + the highest existing a<N> among committed
 *  run files. Ensures re-running a PR writes a NEW file instead of overwriting the prior
 *  attempt (M2 — otherwise monthlySpend would only ever see the latest attempt). */
export function nextAttempt(runsDir, type, pr) {
  let names;
  try { names = readdirSync(runsDir); } catch { return 1; }
  const re = new RegExp(`^pr${pr ?? 0}-${type}-a(\\d+)\\.json$`);
  let max = 0;
  for (const n of names) {
    const m = n.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

/** Harbor CLI args for one trial (pure — the seam tests assert this exactly).
 *  The submission dir is mounted via the PI_SUBMISSION_DIR env var (see liveDeps.runTrial),
 *  not passed as a CLI flag, so it is not an argument here. */
export function harborArgs({ dataset, tasks, model, outDir, concurrency, agentTimeoutMultiplier }) {
  const piModel = model.startsWith("openrouter/") ? model : `openrouter/${model}`;
  const args = ["run", "-d", dataset, "--agent-import-path", AGENT_IMPORT, "-m", piModel, "-n", String(concurrency), "-o", outDir];
  if (agentTimeoutMultiplier != null) args.push("--agent-timeout-multiplier", String(agentTimeoutMultiplier));
  const datasetOrg = dataset.split("/", 1)[0];
  for (const t of tasks) args.push("-i", t.includes("/") ? t : `${datasetOrg}/${t}`);
  return args;
}

/** Run a subprocess with a bounded wall clock. Harbor gets its own process group so
 * timeout terminates the CLI and children; the caller then removes task containers
 * created during this invocation. */
export function spawnWithTimeout(command, args, { env, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: ["ignore", "inherit", "inherit"],
      detached: process.platform !== "win32",
    });
    let timedOut = false;
    let forceTimer;
    const timer = timeoutMs == null ? null : setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === "win32") child.kill("SIGTERM");
        else process.kill(-child.pid, "SIGTERM");
      } catch {}
      forceTimer = setTimeout(() => {
        try {
          if (process.platform === "win32") child.kill("SIGKILL");
          else process.kill(-child.pid, "SIGKILL");
        } catch {}
      }, 10_000);
      forceTimer.unref?.();
    }, timeoutMs);
    timer?.unref?.();
    child.once("error", (error) => {
      if (timer) clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      reject(error);
    });
    child.once("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      if (timedOut) {
        const error = new Error(`benchmark wall timeout after ${timeoutMs}ms`);
        error.code = "BENCHMARK_WALL_TIMEOUT";
        reject(error);
      } else if (code !== 0) {
        reject(new Error(`${command} exited ${code ?? signal}`));
      } else resolve({ code, signal });
    });
  });
}

function dockerContainers() {
  const r = spawnSync("docker", ["ps", "-aq"], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`[runner] could not snapshot Docker containers: ${r.stderr?.trim() || r.status}`);
    return null;
  }
  return new Set(r.stdout.split(/\s+/).filter(Boolean));
}

function removeNewContainers(before) {
  // Never interpret a failed pre-trial snapshot as "there were no containers";
  // doing so could remove the runner/proxies themselves after a transient error.
  if (!(before instanceof Set)) return;
  const after = dockerContainers();
  if (!(after instanceof Set)) return;
  const created = [...after].filter((id) => !before.has(id));
  if (!created.length) return;
  const r = spawnSync("docker", ["rm", "-f", ...created], { encoding: "utf8" });
  if (r.status !== 0) console.error(`[runner] failed to remove timed-out containers: ${r.stderr?.trim() || r.status}`);
}

/** Read every pi transcript retained by Harbor's convention artifact directory. */
export async function generationIdsFromHarborRun(runDir) {
  const ids = [];
  const seen = new Set();
  for (const entry of readdirSync(runDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const taskDir = join(runDir, entry.name);
    const candidates = [
      // Legacy runs wrote the same unfiltered event stream twice. Keep the
      // artifact path as a read-compatible fallback; new runs retain only the
      // bounded agent ledger file alongside pi's logical session transcript.
      join(taskDir, "artifacts", "logs", "artifacts", "pi-output.jsonl"),
      join(taskDir, "agent", "pi-output.jsonl"),
    ];
    const transcript = candidates.find((path) => existsSync(path));
    if (!transcript) continue;
    for (const id of await generationIdsFromPiOutputFile(transcript)) {
      if (!seen.has(id)) { seen.add(id); ids.push(id); }
    }
  }
  return ids;
}

/**
 * Orchestrate a run. `deps` (all injectable):
 *   mint(name, cap) -> {key, hash}
 *   runTrial(key, {tasks, model, submission, trialIndex}) -> harbor result.json object
 *   cost(hash) -> {usage, byok_usage}            (billed so far on the key)
 *   del(hash), now() -> ISO string
 * Returns the §7.1 run-result object (also written to results/runs/ by the CLI).
 */
export async function runRun({ config, type, pr, author, submission, model, task, taskSet, attempt = 1, baselineCap, deps }) {
  assertRunnable(config, type);
  const allTasks = deps.allTasks ?? allTaskIds();
  const tasks = selectTasks(config, type, allTasks, task, taskSet);
  const { cap, trials: nTrials, capExempt } = planFor(config, type, baselineCap);
  const runModel = model || config.models.baseline_model;
  const runId = keyName(type, pr, attempt);

  // Budget gate (baseline is cap-exempt, §6.1).
  if (!capExempt) {
    const b = budgetCheck({
      runs: deps.priorRuns ?? [], author, yyyymm: (deps.now?.() ?? "").slice(0, 7),
      cap: config.budget.author_monthly_usd, runType: type, nextCost: cap,
    });
    if (!b.allowed) return voidResult({ runId, type, pr, author, reason: b.reason, now: deps.now });
  }

  const { key, hash } = await deps.mint(runId, cap);
  const trials = [];
  let prevCost = 0;
  // The authoritative final reads (billed usage + generation ledger) MUST happen while the
  // key is still alive — mirror openrouter.mjs withCappedKey (read status, THEN delete).
  // Reading them after deletion throws and would let the unspoofable gates silently no-op.
  let finalStatus = null;
  let gens = null;
  let runFailure = null;
  let integrityReadFailed = false;
  try {
    for (let i = 0; i < nTrials; i++) {
      const trialRun = await deps.runTrial(key, { tasks, model: runModel, submission, trialIndex: i });
      const result = trialRun?.harborResult ?? trialRun;
      const parsed = parseHarborResult(result);
      const c = await deps.cost(hash);
      trials.push({
        pass_vector: parsed.passVector,
        pass_count: parsed.passed,
        n_errors: parsed.n_errors,
        billed_usd: Number((c.usage - prevCost).toFixed(4)),
        generation_ids: trialRun?.generationIds ?? [],
        input_tokens: 0, output_tokens: 0, cache_read_tokens: 0,
      });
      prevCost = c.usage;
    }
  } catch (error) {
    runFailure = error;
    console.error(`[runner] benchmark execution failed: ${error?.message ?? error}`);
  }
  try {
    // Final integrity reads — against the LIVE key, before teardown.
    finalStatus = await deps.cost(hash);
    // The key's generation records are the authoritative per-record source for the
    // allowlist check (spec §6.1.6 "every record's model ∈ allowlist").
    const generationIds = [
      ...trials.flatMap((trial) => trial.generation_ids),
      ...(runFailure?.generationIds ?? []),
    ];
    gens = deps.generations ? await deps.generations({ key, hash, generationIds, billedUsage: finalStatus.usage }) : null;
  } catch (error) {
    // FAIL CLOSED: if the authoritative reads throw (e.g. the key is gone), we cannot
    // prove BYOK-zero or that every record is allowlisted — so VOID rather than substitute
    // self-reported / assumed-good data. (integrity.mjs also fails closed on empty input;
    // this is defense in depth so the runner never emits a scoring run it can't back.)
    integrityReadFailed = true;
    console.error(`[runner] integrity read failed: ${error?.message ?? error}`);
  } finally {
    await deps.del(hash).catch(() => {});
  }

  if (runFailure || integrityReadFailed) {
    const reason = runFailure?.code === "BENCHMARK_WALL_TIMEOUT"
      ? "benchmark-wall-timeout"
      : runFailure ? "run-failed" : "integrity-read-failed";
    return voidResult({
      runId, type, pr, author, reason, now: deps.now, startedAt: deps.startedAt,
      billedUsd: finalStatus?.usage,
      generationIds: gens?.map((g) => g.id).filter(Boolean) ?? runFailure?.generationIds ?? [],
    });
  }

  const integrity = checkIntegrity({
    generations: gens ?? [],
    keyStatus: finalStatus,
    allowlist: expandLedgerAllowlist(config.models.allowlist),
  });

  // Attach the ledger audit trail. Per-trial attribution needs record timestamps (a
  // follow-up); for single-trial runs (full/baseline, D14) the whole run IS trial[0].
  if (gens && trials.length === 1) {
    trials[0].generation_ids = gens.map((g) => g.id).filter(Boolean);
    trials[0].input_tokens = gens.reduce((s, g) => s + (g.tokens_prompt || 0), 0);
    trials[0].output_tokens = gens.reduce((s, g) => s + (g.tokens_completion || 0), 0);
    trials[0].cache_read_tokens = gens.reduce((s, g) => s + (g.cache_read_tokens || 0), 0);
  }

  const offAllowlist = integrity.flags.some((f) => f.type === "off-allowlist" || f.type === "free-variant");
  const result = buildRunResult({
    runId, runType: type, pr, author,
    entryName: deps.entryName, submissionSha: deps.submissionSha,
    piVersion: config.pi.version, configSha: deps.configSha,
    startedAt: deps.startedAt, finishedAt: deps.now?.(),
    trials,
    validity: {
      byok_zero: (finalStatus.byok_usage ?? 0) === 0,
      models_allowlisted: !offAllowlist,
      post_teardown_records: false, // set by the T+30 re-check job (§6.1.7) when wired
      voided: integrity.void,
      void_reason: integrity.void ? integrity.flags : null,
    },
    anomalyFlags: integrity.flags.filter((f) => f.severity !== "void"),
  });

  if (type === "smoke") {
    result.smoke_gate = smokeGate(result.median_pass_count, config.smoke.gate);
  }
  return result;
}

function voidResult({ runId, type, pr, author, reason, now, startedAt, billedUsd, generationIds = [] }) {
  // A failed/timeout run still consumed real money. Preserve authoritative key
  // usage so monthly budget accounting cannot be bypassed by forcing a void.
  const hasBilledEvidence = Number.isFinite(Number(billedUsd));
  return buildRunResult({
    runId, runType: type, pr, author, startedAt: startedAt ?? now?.(), finishedAt: now?.(),
    trials: hasBilledEvidence ? [{
      pass_vector: {}, pass_count: 0, n_errors: 1,
      billed_usd: Number(Number(billedUsd).toFixed(4)), generation_ids: generationIds,
      input_tokens: 0, output_tokens: 0, cache_read_tokens: 0,
    }] : [],
    validity: { voided: true, void_reason: reason },
  });
}

// ---- live deps (used by the CLI) ----
function liveDeps({ mgmt, outRoot, concurrency, agentTimeoutMultiplier, wallTimeoutMs }) {
  return {
    now: () => new Date().toISOString(),
    mint: (name, cap) => mintKey(mgmt, name, cap),
    del: (hash) => deleteKey(mgmt, hash),
    cost: async (hash) => { const s = await keyStatus(mgmt, hash); return { usage: s.usage, byok_usage: s.byok_usage }; },
    generations: ({ key, generationIds, billedUsage }) => generationRecords(key, generationIds, billedUsage),
    runTrial: async (key, { tasks, model, submission, trialIndex }) => {
      const outDir = join(outRoot, `trial-${trialIndex}`);
      const args = harborArgs({ dataset: loadConfig().benchmark.dataset, tasks, submission, model, outDir, concurrency, agentTimeoutMultiplier });
      // PYTHONPATH must include agent/ or harbor cannot resolve --agent-import-path pi_agent:PiAgent.
      const pythonPath = [join(REPO_ROOT, "agent"), process.env.PYTHONPATH].filter(Boolean).join(":");
      // Harbor starts participant-controlled task containers.  The management
      // key is required by this Node process for provisioning/ledger reads, but
      // must never be inherited by Harbor or its descendants.  Keep all other
      // ordinary runtime configuration, then explicitly inject only the capped
      // per-run inference key required by pi.
      const { OPENROUTER_MANAGEMENT_KEY: _managementKey, RESULTS_BOT_TOKEN: _resultsBotToken, ...harborParentEnv } = process.env;
      const env = { ...harborParentEnv, PYTHONPATH: pythonPath, OPENROUTER_API_KEY: key, PI_VENDOR_TARBALL: join(REPO_ROOT, "vendor/pi/pi.tgz"), PI_VENDOR_SHA256: loadConfig().pi.sha256, PI_SUBMISSION_DIR: submission || "" };
      const before = dockerContainers();
      try {
        await spawnWithTimeout("harbor", args, { env, timeoutMs: wallTimeoutMs });
      } catch (error) {
        if (error?.code === "BENCHMARK_WALL_TIMEOUT") {
          removeNewContainers(before);
          // Harbor may not have written its aggregate result, but completed agent
          // ledgers are already durable. Attach their response IDs so the caller
          // can reconcile partial billed usage before deleting the key.
          try {
            const runs = readdirSync(outDir).map((d) => join(outDir, d)).sort();
            if (runs.length) error.generationIds = await generationIdsFromHarborRun(runs[runs.length - 1]);
          } catch {}
        }
        throw error;
      }
      // harbor writes <outDir>/<run>/result.json — find the newest
      const runs = readdirSync(outDir).map((d) => join(outDir, d)).sort();
      const runDir = runs[runs.length - 1];
      return {
        harborResult: JSON.parse(readFileSync(join(runDir, "result.json"), "utf8")),
        generationIds: await generationIdsFromHarborRun(runDir),
      };
    },
  };
}

// ---- CLI ----
async function main(argv) {
  const args = argv.slice(2);
  const get = (f, d) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : d; };
  const type = get("--type");
  if (!["smoke", "full", "baseline"].includes(type)) { console.error("--type smoke|full|baseline required"); process.exit(2); }
  const mgmt = process.env.OPENROUTER_MANAGEMENT_KEY;
  if (!mgmt) { console.error("OPENROUTER_MANAGEMENT_KEY required"); process.exit(2); }

  const config = loadConfig();
  const pr = get("--pr");
  const author = get("--author", "_baseline");
  const submission = get("--submission");
  const model = get("--model");
  const task = get("--task");
  const taskSet = get("--task-set");
  const capArg = get("--cap-usd");
  const hasCapArg = args.includes("--cap-usd");
  if (hasCapArg && type !== "baseline") {
    console.error("--cap-usd is permitted only for a manual baseline probe");
    process.exit(2);
  }
  if (task && type !== "baseline") {
    console.error("--task is permitted only for a manual baseline canary");
    process.exit(2);
  }
  if (taskSet && type !== "baseline") {
    console.error("--task-set is permitted only for a manual baseline load canary");
    process.exit(2);
  }
  if (taskSet && taskSet !== "ranked-wave-1") {
    console.error("--task-set must be ranked-wave-1");
    process.exit(2);
  }
  const baselineCap = hasCapArg ? Number(capArg) : undefined;
  if (hasCapArg && (!Number.isFinite(baselineCap) || baselineCap <= 0)) {
    console.error("--cap-usd must be a positive number");
    process.exit(2);
  }
  const runsDir = join(REPO_ROOT, "results", "runs");
  // Real attempt number so re-running a PR writes a NEW file instead of overwriting the
  // prior attempt (M2). A fixed run_id would let monthlySpend see only the latest attempt.
  const attempt = nextAttempt(runsDir, type, pr);
  const outRoot = get("--out", join(REPO_ROOT, "results", "harbor", `${type}-pr${pr ?? 0}-a${attempt}`));

  const rankedProtocol = type !== "smoke";
  const deps = {
    ...liveDeps({
      mgmt,
      outRoot,
      concurrency: rankedProtocol ? config.full.concurrency : config.benchmark.concurrency,
      agentTimeoutMultiplier: rankedProtocol ? config.full.agent_timeout_multiplier : undefined,
      wallTimeoutMs: rankedProtocol ? config.full.wall_timeout_seconds * 1000 : undefined,
    }),
    startedAt: new Date().toISOString(),
    priorRuns: readRuns(runsDir),
  };
  const result = await runRun({ config, type, pr, author, submission, model, task, taskSet, attempt, baselineCap, deps });
  const path = writeRun(runsDir, result);
  console.log(`[runner] ${type} → ${path}  pass=${result.median_pass_count} cost=$${result.median_billed_usd}`);
  if (type === "smoke") console.log(`[runner] smoke gate: ${result.smoke_gate?.pass ? "PASS" : "FAIL"} (${result.median_pass_count} vs ${config.smoke.gate})`);
  process.exit(result.validity?.voided ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv);
