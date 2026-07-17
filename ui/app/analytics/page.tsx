import { fetchLeaderboard, fetchRun, type RunResult } from "@/lib/arena";
import { buildHeatmap } from "@/lib/heatmap";
import Heatmap from "@/components/Heatmap";
import HardestTasks from "@/components/HardestTasks";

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
  const unsolved = hm.tasks.filter((t) => hm.taskPassRate[t] === 0).length;
  const avgRate = hm.tasks.length
    ? Math.round((hm.tasks.reduce((s, t) => s + hm.taskPassRate[t], 0) / hm.tasks.length) * 100)
    : 0;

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

      <div className="statcards">
        <div className="statcard"><span className="statcard__n">{hm.submissions.length}</span><span className="statcard__l">submissions</span></div>
        <div className="statcard"><span className="statcard__n">{hm.tasks.length}</span><span className="statcard__l">tasks</span></div>
        <div className="statcard"><span className="statcard__n">{unsolved}</span><span className="statcard__l">unsolved by all</span></div>
        <div className="statcard"><span className="statcard__n">{avgRate}%</span><span className="statcard__l">avg pass rate</span></div>
      </div>

      <HardestTasks hm={hm} />

      <Heatmap hm={hm} />
    </div>
  );
}
