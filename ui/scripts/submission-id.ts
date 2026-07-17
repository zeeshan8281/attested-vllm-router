// Stable identity for a parent submission row: one per PR entry.
//
// A "submission" is a participant's PR entry, which may be run many times (smoke +
// one-or-more full attempts) and re-pushed across revisions. We key it on the PR
// number — the one identifier reliably available in BOTH the committed run JSON
// (pr) and the CI denial path (pr). When pr is absent (e.g. a local/baseline run)
// we fall back to the author so the row is still stable and non-colliding.
export function submissionId({ pr, author }: { pr?: number | string | null; author?: string | null }): string {
  if (pr != null && String(pr).trim() !== "") return `pr${pr}`;
  return `pr-${author ?? "unknown"}`;
}
