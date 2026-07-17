// Build a task × submission pass/fail matrix from runs — the data behind the heatmap.
// Rows = tasks, columns = submissions. Also computes each task's pass rate (how many
// harnesses solved it) so the grid can surface tasks nobody cracks vs. universally easy.
import type { RunResult } from "./arena";

export interface HeatSubmission {
  key: string;
  participant: string;
  entry_name?: string | null;
  run_id?: string;
  passed: number;
}

export interface Heatmap {
  tasks: string[]; // sorted hardest-first (lowest pass rate)
  submissions: HeatSubmission[]; // sorted most-passed-first
  taskPassRate: Record<string, number>; // 0..1 fraction of submissions that passed the task
  grid: Record<string, Record<string, boolean | undefined>>; // grid[submissionKey][task]
}

function results(run: RunResult): { task: string; passed: boolean }[] {
  const t0 = run.trials?.[0];
  if (t0?.task_results?.length) return t0.task_results.map((r) => ({ task: r.task, passed: r.passed }));
  return Object.entries(t0?.pass_vector ?? {}).map(([task, passed]) => ({ task, passed }));
}

export function buildHeatmap(runs: RunResult[]): Heatmap {
  const taskSet = new Set<string>();
  const grid: Heatmap["grid"] = {};
  const submissions: HeatSubmission[] = [];

  for (const run of runs) {
    const key = run.run_id ?? run.author;
    const row = results(run);
    grid[key] = {};
    let passed = 0;
    for (const { task, passed: ok } of row) {
      taskSet.add(task);
      grid[key][task] = ok;
      if (ok) passed++;
    }
    submissions.push({ key, participant: run.author, entry_name: run.entry_name, run_id: run.run_id, passed });
  }

  const tasks = [...taskSet];
  const taskPassRate: Record<string, number> = {};
  for (const task of tasks) {
    const seen = submissions.filter((s) => grid[s.key][task] !== undefined);
    taskPassRate[task] = seen.length ? seen.filter((s) => grid[s.key][task]).length / seen.length : 0;
  }

  tasks.sort((a, b) => taskPassRate[a] - taskPassRate[b]); // hardest first
  submissions.sort((a, b) => b.passed - a.passed); // best first

  return { tasks, submissions, taskPassRate, grid };
}
