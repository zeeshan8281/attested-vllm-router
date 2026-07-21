// Qualification + ranking for the ranked leaderboard. Mirrors the semantics of
// competition/scoring/score.mjs (leaderboardEntry / rankLeaderboard): a submission
// qualifies iff its median pass-count meets a FROZEN baseline; qualified rows rank
// cheapest-first with deterministic tie-breaks; below-baseline rows are separate.

export function qualifies(score: number, baselinePass: number): boolean {
  return baselinePass >= 0 && score >= baselinePass;
}

export function rankRows<T extends { submissionId: string; score: number; costUsd: string | number | null }>(
  rows: T[],
  baselinePass: number,
): { ranked: (T & { rank: number })[]; belowBar: T[] } {
  const cost = (r: T) => Number(r.costUsd);
  const qualified = rows.filter((r) => qualifies(r.score, baselinePass));
  const below = rows.filter((r) => !qualifies(r.score, baselinePass));

  qualified.sort((a, b) => {
    const dc = cost(a) - cost(b);
    if (dc !== 0) return dc;
    return a.submissionId.localeCompare(b.submissionId);
  });
  below.sort((a, b) => b.score - a.score);

  return {
    ranked: qualified.map((r, i) => ({ ...r, rank: i + 1 })),
    belowBar: below,
  };
}
