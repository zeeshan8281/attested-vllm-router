"use client";
import { useRouter } from "next/navigation";
import { githubUrl, githubAvatar, usd, type LeaderRow } from "@/lib/arena";

// Harnesses that ran but missed the eligibility bar. Shown for transparency — we don't hide
// who tried and fell short. Sorted best-first; each row says how many more tasks it needs.
export default function BelowBar({ rows, bar }: { rows: LeaderRow[]; bar: number }) {
  const router = useRouter();
  if (!rows.length) return null;
  // closest to the bar first; ties broken by cheaper run
  const sorted = [...rows].sort((a, b) => b.pass - a.pass || a.cost_usd - b.cost_usd);

  return (
    <div className="board-card board-card--muted" style={{ marginTop: 24 }}>
      <div className="board-card__head">
        <span className="board-card__title">Below the bar</span>
        <span className="board-card__count">
          {rows.length} {rows.length === 1 ? "entry" : "entries"} · ran but under {bar} passed
        </span>
      </div>
      <table className="board">
        <thead>
          <tr>
            <th>Participant</th>
            <th className="num">Passed</th>
            <th className="num">Billed cost</th>
            <th className="num">To qualify</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((e) => {
            const clickable = Boolean(e.run_id);
            return (
              <tr
                key={e.run_id ?? e.participant}
                className={clickable ? "link" : ""}
                onClick={() => e.run_id && router.push(`/run/${encodeURIComponent(e.run_id)}`)}
              >
                <td>
                  <span className="user-cell">
                    <img className="user-cell__avatar" src={githubAvatar(e.participant)} alt="" loading="lazy" />
                    <a
                      className="user-cell__name"
                      href={githubUrl(e.participant)}
                      target="_blank"
                      rel="noreferrer noopener"
                      onClick={(ev) => ev.stopPropagation()}
                    >
                      {e.participant}
                    </a>
                  </span>
                </td>
                <td className="num">{e.pass}</td>
                <td className="num">{usd(e.cost_usd)}</td>
                <td className="num">+{Math.max(bar - e.pass, 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
