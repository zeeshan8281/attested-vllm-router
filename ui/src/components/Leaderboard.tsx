import { useNavigate } from "react-router-dom";
import { githubUrl, githubAvatar, usd, type LeaderRow } from "../arena";

const score = (e: LeaderRow) => (typeof e.score === "number" ? e.score : e.pass);

export default function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  const navigate = useNavigate();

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
          {rows.length} {rows.length === 1 ? "entry" : "entries"} · best score per participant · enclave-signed
        </span>
      </div>
      <table className="board">
        <thead>
          <tr>
            <th style={{ width: 56 }}>#</th>
            <th>Participant</th>
            <th className="num">Score</th>
            <th className="num">Benchmark cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e, i) => {
            const pos = e.rank ?? i + 1;
            const clickable = Boolean(e.run_id);
            return (
              <tr
                key={e.run_id ?? e.participant}
                className={clickable ? "link" : ""}
                onClick={() => e.run_id && navigate(`/?run=${encodeURIComponent(e.run_id)}`)}
              >
                <td>
                  <span className={`rank${pos === 1 ? " rank--1" : ""}`}>{pos}</span>
                </td>
                <td>
                  <span className="user-cell">
                    <img
                      className="user-cell__avatar"
                      src={githubAvatar(e.participant)}
                      alt=""
                      loading="lazy"
                    />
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
                <td className="num metric-strong">{score(e).toFixed(2)}</td>
                <td className="num metric-strong">{usd(e.cost_usd)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
