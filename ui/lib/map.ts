import type { ApiLeaderboard, ApiLeaderRow, ApiSubmissionDetail } from "./api";
import type { Leaderboard, LeaderRow, RunResult, TaskResult } from "./arena";

// Fallback only if the API omits `benchmark` (older API before WS-E Task 2a).
const DEFAULT_BENCHMARK = "terminal_bench";

function toLeaderRow(r: ApiLeaderRow, qualified: boolean): LeaderRow {
  return {
    rank: r.rank ?? null,
    participant: r.username,
    entry_name: null,
    pass: r.score,
    cost_usd: Number(r.costUsd ?? 0),
    qualified,
    run_id: r.submissionId,
  };
}

export function mapLeaderboard(api: ApiLeaderboard): Leaderboard {
  return {
    schema_version: 1,
    eligibility_bar: api.baselinePass,
    baseline: null, // baseline run not part of this envelope; add later if surfaced
    ranked: api.ranked.map((r) => toLeaderRow(r, true)),
    below_bar: api.belowBar.map((r) => toLeaderRow(r, false)),
  };
}

export function mapRun(api: ApiSubmissionDetail): RunResult {
  const nameById = Object.fromEntries((api.tasks ?? []).map((t) => [t.id, t.name]));
  const task_results: TaskResult[] = (api.taskResults ?? []).map((t) => ({
    task: nameById[t.taskId] ?? t.taskId,
    passed: Number(t.score ?? 0) >= 1,
    cost_usd: t.costUsd != null ? Number(t.costUsd) : undefined,
  }));
  const pass_vector: Record<string, boolean> = {};
  for (const tr of task_results) pass_vector[tr.task] = tr.passed;

  const passCount = task_results.filter((t) => t.passed).length;
  const billed = Number(api.result?.costUsd ?? 0);

  return {
    run_id: api.id,
    run_type: "full",
    benchmark: api.benchmark ?? DEFAULT_BENCHMARK,
    author: api.primaryModelName ? api.primaryModelName : "",
    entry_name: null,
    pi_version: null,
    median_pass_count: api.result?.score != null ? Number(api.result.score) : passCount,
    median_billed_usd: billed,
    trials: [{ pass_vector, pass_count: passCount, billed_usd: billed, task_results }],
    validity: api.result?.error ? { voided: true, void_reason: api.result.error } : { voided: false },
    anomaly_flags: [],
  };
}
