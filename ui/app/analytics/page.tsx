import { fetchLeaderboard, fetchRun, type RunResult } from "@/lib/arena";
import { buildHeatmap } from "@/lib/heatmap";
import Heatmap from "@/components/Heatmap";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const lb = await fetchLeaderboard();
  const ids = [...(lb?.ranked ?? []), ...(lb?.below_bar ?? [])]
    .map((e) => e.run_id)
    .filter((x): x is string => Boolean(x));
  const runs = (await Promise.all(ids.map((id) => fetchRun(id)))).filter(
    (r): r is RunResult => Boolean(r),
  );
  const hm = buildHeatmap(runs);

  return (
    <div className="wrap">
      <div className="home-head">
        <span className="eyebrow">Analytics · what&apos;s hard, and who beat it</span>
        <h1>Task heatmap</h1>
        <p className="subheader">
          Every task (rows, hardest first) against every submission (columns, best first).
          <span className="hm-legend"><i className="hm-cell pass" /> passed <i className="hm-cell fail" /> failed <i className="hm-cell none" /> not run</span>
          Tasks at the top with low pass-rate are the ones almost nobody cracks; a red row across
          most columns is where the whole field is stuck. Click a cell → that run.
        </p>
      </div>
      <Heatmap hm={hm} />
    </div>
  );
}
