// Derive the leaderboard from run rows (spec §7.2). Qualification/ranking mirror
// competition/scoring/score.mjs's leaderboardEntry/rankLeaderboard semantics so the
// DB-backed board (served via GET /benchmark) is consistent:
// full non-void runs only, one row per author (cheapest qualifying, else highest pass),
// ranked by billed dollars ascending; baseline pinned.
import type { Leaderboard, LeaderRow } from "./arena";

export type RunLike = {
  run_id: string;
  run_type: string;
  benchmark?: string | null;
  author: string;
  entry_name?: string | null;
  median_pass_count: number;
  median_billed_usd: number;
  voided?: boolean;
};

export function computeLeaderboard(
  runs: RunLike[],
  eligibilityBar: number,
  benchmark = "terminal_bench",
): Leaderboard {
  // Per-benchmark board: default terminal_bench when the field is absent (pre-HB rows).
  const ofBench = (r: RunLike) => (r.benchmark ?? "terminal_bench") === benchmark;
  const full = runs.filter((r) => ofBench(r) && r.run_type === "full" && !r.voided);
  const baseline = runs.find((r) => ofBench(r) && r.run_type === "baseline");

  const best = new Map<string, LeaderRow>();
  for (const r of full) {
    const qualified = r.median_pass_count >= eligibilityBar;
    const row: LeaderRow = {
      rank: null,
      participant: r.author,
      entry_name: r.entry_name ?? null,
      pass: r.median_pass_count,
      cost_usd: r.median_billed_usd,
      qualified,
      run_id: r.run_id,
    };
    const prev = best.get(r.author);
    if (
      !prev ||
      (row.qualified && (!prev.qualified || row.cost_usd < prev.cost_usd)) ||
      (!row.qualified && !prev.qualified && row.pass > prev.pass)
    ) {
      best.set(r.author, row);
    }
  }

  const all = [...best.values()];
  const ranked = all
    .filter((e) => e.qualified)
    .sort((a, b) => a.cost_usd - b.cost_usd)
    .map((e, i) => ({ ...e, rank: i + 1 }));
  const below_bar = all.filter((e) => !e.qualified).sort((a, b) => b.pass - a.pass);

  return {
    schema_version: 1,
    eligibility_bar: eligibilityBar,
    baseline: baseline
      ? { pass: baseline.median_pass_count, cost_usd: baseline.median_billed_usd, run_id: baseline.run_id }
      : null,
    ranked,
    below_bar,
  };
}
