"use client";
import { useRouter } from "next/navigation";
import { githubUrl, githubAvatar, usd, type LeaderRow } from "@/lib/arena";

// Harnesses that ran but missed the eligibility bar. Shown for transparency — we don't hide
// who tried and fell short. Sorted best-first; each row says how many more tasks it needs.
export default function BelowBar({ rows, bar }: { rows: LeaderRow[]; bar: number }) {
  const router = useRouter();
  if (!rows.length) return null;

  return (
    <div className="board-card" style={{ marginTop: 24 }}>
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
      </table>
    </div>
  );
}
