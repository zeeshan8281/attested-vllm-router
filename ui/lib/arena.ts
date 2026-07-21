// UI data layer. Reads via the arena API (WS-E) when NEXT_PUBLIC_ARENA_API_URL is set,
// else falls back to the bundled demo data so the app renders offline. The UI holds NO
// database driver — Aurora is reached only through the API (spec WS-D / api-infra-design §562).
import { apiConfigured, getLeaderboard, getSubmission } from "./api";
import { mapLeaderboard, mapRun } from "./map";
import { demoLeaderboard, demoRun, demoHarness } from "./demo";

export interface LeaderRow {
  rank: number | null;
  participant: string;
  entry_name?: string | null;
  pass: number;
  cost_usd: number;
  qualified?: boolean;
  run_id?: string;
}

// GitHub identity helpers — participant is the verified GitHub login.
export const githubUrl = (handle: string) => `https://github.com/${encodeURIComponent(handle)}`;
export const githubAvatar = (handle: string, size = 64) =>
  `https://github.com/${encodeURIComponent(handle)}.png?size=${size}`;

export interface Leaderboard {
  schema_version: number;
  eligibility_bar: number;
  baseline: { pass: number; cost_usd: number; run_id: string } | null;
  ranked: LeaderRow[];
  below_bar: LeaderRow[];
}

export interface TaskResult {
  task: string;
  passed: boolean;
  model?: string;
  cost_usd?: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
}

export interface Trial {
  pass_vector?: Record<string, boolean>;
  pass_count: number;
  billed_usd: number;
  task_results?: TaskResult[];
}

export interface HarnessFile {
  path: string;
  lang?: string;
  content: string;
}
export interface HarnessBundle {
  author: string;
  files: HarnessFile[];
}

export async function fetchHarness(author: string): Promise<HarnessBundle | null> {
  // TODO(db): read submission files from the DB/repo once wired; demo bundle for now.
  return demoHarness(author);
}

export interface RunResult {
  run_id: string;
  run_type: "smoke" | "full" | "baseline";
  benchmark?: string;
  author: string;
  entry_name?: string | null;
  pi_version?: string | null;
  median_pass_count: number;
  median_billed_usd: number;
  trials: Trial[];
  validity?: { voided?: boolean; void_reason?: unknown };
  anomaly_flags?: unknown[];
}

export const usd = (n: number) => `$${Number(n).toFixed(4)}`;

export async function fetchLeaderboard(): Promise<Leaderboard | null> {
  if (!apiConfigured()) return demoLeaderboard();
  try {
    return mapLeaderboard(await getLeaderboard());
  } catch {
    return null;
  }
}

export async function fetchRun(id: string): Promise<RunResult | null> {
  if (!apiConfigured()) return demoRun(id);
  try {
    return mapRun(await getSubmission(id));
  } catch {
    return null;
  }
}
