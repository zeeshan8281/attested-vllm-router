"use client";
import { useRouter } from "next/navigation";
import { githubUrl, githubAvatar, usd, type LeaderRow } from "@/lib/arena";

// Cheapest qualifying harness wins: rank, participant, tasks passed, billed dollars.
export default function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  const router = useRouter();

  if (!rows.length) {
    return (
      <div className="board-card">
        <div className="board-empty">No qualified entries yet — be the first.</div>
      </div>
    );
  }

  return (
    <div className="board-card">
      <div className="board-card__head">
        <span className="board-card__title">Leaderboard</span>
        <span className="board-card__count">
          {rows.length} {rows.length === 1 ? "entry" : "entries"} · cheapest qualifying harness per participant
        </span>
      </div>
      <table className="board">
        <thead>
          <tr>
            <th style={{ width: 56 }}>#</th>
            <th>Participant</th>
            <th className="num" title="Terminal-Bench tasks solved (out of 89)">Passed</th>
            <th className="num" title="Real dollars billed by OpenRouter for the whole run">Billed cost</th>
            <th className="num" title="Billed cost divided by tasks passed — efficiency per solved task">$/passed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e, i) => {
            const pos = e.rank ?? i + 1;
            const clickable = Boolean(e.run_id);
            return (
              <tr
                key={e.run_id ?? e.participant}
                className={`${clickable ? "link" : ""}${pos === 1 ? " leader" : ""}`}
                onClick={() => e.run_id && router.push(`/run/${encodeURIComponent(e.run_id)}`)}
              >
                <td><span className={`rank${pos <= 3 ? ` rank--${pos}` : ""}`}>{pos}</span></td>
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
                <td className="num metric-strong">{e.pass}</td>
                <td className="num metric-strong">{usd(e.cost_usd)}</td>
                <td className="num muted">{usd(e.cost_usd / Math.max(e.pass, 1))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
