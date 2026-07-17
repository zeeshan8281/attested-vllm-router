// UI data layer. Reads from the DB (Drizzle + Neon) when DATABASE_URL is set, else falls
// back to the committed results/ JSON (spec §7.3) so the app works pre-DB. The committed
// JSON stays source-of-truth; the DB is a queryable mirror (scripts/sync-runs.ts).
import { eq } from "drizzle-orm";
import { db, hasDb } from "./db/client";
import { runs as runsTable, type RunRow } from "./db/schema";
import { computeLeaderboard } from "./leaderboard";

const BASE =
  process.env.RESULTS_BASE ||
  "https://raw.githubusercontent.com/mcclurejt/harness-arena/main";

// Frozen after the baseline probe (competition.toml full.eligibility_bar); -1 = unfrozen.
const eligibilityBar = () => Number(process.env.ELIGIBILITY_BAR ?? -1);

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
  try {
    const r = await fetch(`${BASE}/harness/${author}.json`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as HarnessBundle) : null;
  } catch {
    return null;
  }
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

function rowToRun(r: RunRow): RunResult {
  return {
    run_id: r.run_id,
    run_type: r.run_type as RunResult["run_type"],
    benchmark: (r as { benchmark?: string }).benchmark ?? "terminal_bench",
    author: r.author,
    entry_name: r.entry_name,
    pi_version: r.pi_version,
    median_pass_count: r.median_pass_count,
    median_billed_usd: r.median_billed_usd,
    trials: r.trials as Trial[],
    validity: r.validity ?? undefined,
    anomaly_flags: r.anomaly_flags ?? [],
  };
}

export async function fetchLeaderboard(): Promise<Leaderboard | null> {
  if (hasDb()) {
    try {
      const rows = await db().select().from(runsTable);
      return computeLeaderboard(rows, eligibilityBar());
    } catch {
      return null;
    }
  }
  try {
    const r = await fetch(`${BASE}/results/leaderboard.json`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as Leaderboard) : null;
  } catch {
    return null;
  }
}

export async function fetchRun(id: string): Promise<RunResult | null> {
  if (hasDb()) {
    try {
      const [row] = await db().select().from(runsTable).where(eq(runsTable.run_id, id));
      return row ? rowToRun(row) : null;
    } catch {
      return null;
    }
  }
  try {
    const r = await fetch(`${BASE}/results/runs/${id}.json`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as RunResult) : null;
  } catch {
    return null;
  }
}
