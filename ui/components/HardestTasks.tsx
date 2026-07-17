import type { Heatmap } from "@/lib/heatmap";

// Quick digest of the tasks the field struggles with most — the N lowest pass-rate tasks.
// Scannable callout above the full heatmap. Server component.
const TBENCH_TASK = "https://github.com/laude-institute/terminal-bench-2/tree/main/tasks";

export default function HardestTasks({ hm, n = 5 }: { hm: Heatmap; n?: number }) {
  const hardest = hm.tasks.slice(0, n); // hm.tasks is already hardest-first
  if (!hardest.length) return null;

  return (
    <div className="hardest">
      <h3 className="hardest__title">Hardest tasks</h3>
      <ol className="hardest__list">
        {hardest.map((task) => {
          const rate = Math.round((hm.taskPassRate[task] ?? 0) * 100);
          return (
            <li key={task}>
              <a href={`${TBENCH_TASK}/${task}`} target="_blank" rel="noreferrer noopener">{task}</a>
              <span className="hardest__rate">{rate}% solved</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
