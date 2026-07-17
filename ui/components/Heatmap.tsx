"use client";
import { useState } from "react";
import Link from "next/link";
import type { Heatmap as HeatmapData } from "@/lib/heatmap";

// Tasks (rows) × submissions (columns, best first). Green = passed, red = failed, blank =
// not run. Per-task pass-rate shows which tasks nobody cracks vs. where harnesses differ.
// Toggle task order: hardest-first (default) or alphabetical.
export default function Heatmap({ hm }: { hm: HeatmapData }) {
  const [sort, setSort] = useState<"difficulty" | "name">("difficulty");
  if (!hm.tasks.length || !hm.submissions.length) {
    return <p className="muted">No runs to compare yet.</p>;
  }
  const tasks = sort === "difficulty" ? hm.tasks : [...hm.tasks].sort();

  return (
    <>
      <div className="hm-controls">
        <span className="muted">sort tasks:</span>
        <button className={`hm-sort${sort === "difficulty" ? " on" : ""}`} onClick={() => setSort("difficulty")}>hardest first</button>
        <button className={`hm-sort${sort === "name" ? " on" : ""}`} onClick={() => setSort("name")}>A–Z</button>
      </div>
      <div className="heatmap">
        <table>
          <thead>
            <tr>
              <th className="hm-task">task</th>
              <th className="hm-rate">pass&nbsp;rate</th>
              {hm.submissions.map((s) => (
                <th key={s.key} className="hm-col" title={`${s.participant} — ${s.passed} passed`}>
                  <span className="hm-colname">{s.participant}</span>
                  <span className="hm-colpass">{s.passed}✓</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => {
              const rate = hm.taskPassRate[task];
              return (
                <tr key={task} className={rate === 0 ? "hm-unsolved" : rate === 1 ? "hm-allsolved" : ""}>
                  <td className="hm-task">
                    <a href={`https://github.com/laude-institute/terminal-bench-2/tree/main/tasks/${task}`} target="_blank" rel="noreferrer noopener">{task}</a>
                  </td>
                  <td className="hm-rate">
                    <span className="hm-ratebar"><span style={{ width: `${rate * 100}%` }} /></span>
                    <span className="hm-ratenum">{Math.round(rate * 100)}%</span>
                  </td>
                  {hm.submissions.map((s) => {
                    const v = hm.grid[s.key]?.[task];
                    const cls = v === undefined ? "none" : v ? "pass" : "fail";
                    const cell = <span className={`hm-cell ${cls}`} title={`${task} · ${s.participant}: ${v === undefined ? "not run" : v ? "passed" : "failed"}`} />;
                    return <td key={s.key} className="hm-c">{s.run_id ? <Link href={`/run/${s.run_id}`}>{cell}</Link> : cell}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
