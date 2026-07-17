"use client";
import { useRouter } from "next/navigation";
import { usd, type Leaderboard, type LeaderRow } from "@/lib/arena";

// Cost-vs-pass frontier: every entry as a dot (x = tasks passed, y = billed $), green if it
// clears the baseline pass count, red if below. The line traces the efficient frontier — the
// cheapest harness at each pass level. Baseline is pinned. Click a dot → that run.

const W = 720, H = 360, PL = 58, PR = 16, PT = 16, PB = 44;
const CW = W - PL - PR, CH = H - PT - PB;

export default function Frontier({ lb }: { lb: Leaderboard }) {
  const router = useRouter();
  const all: LeaderRow[] = [...lb.ranked, ...lb.below_bar];
  if (!all.length) return null;

  const passes = all.map((e) => e.pass).concat(lb.baseline ? [lb.baseline.pass] : []);
  const costs = all.map((e) => e.cost_usd).concat(lb.baseline ? [lb.baseline.cost_usd] : []);
  const xMin = Math.max(0, Math.min(...passes) - 3), xMax = Math.max(...passes) + 3;
  const yMax = Math.max(...costs) * 1.12 || 1;
  const sx = (p: number) => PL + ((p - xMin) / (xMax - xMin)) * CW;
  const sy = (c: number) => PT + CH - (c / yMax) * CH;

  // efficient frontier: qualified points not dominated by another (>= pass AND <= cost)
  const q = lb.ranked;
  const frontier = q
    .filter((p) => !q.some((o) => o !== p && o.pass >= p.pass && o.cost_usd <= p.cost_usd))
    .sort((a, b) => a.pass - b.pass);

  const xticks = 5, yticks = 4;
  return (
    <svg className="frontier" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="cost vs pass frontier">
      {/* horizontal gridlines + $ labels */}
      {Array.from({ length: yticks + 1 }, (_, i) => {
        const c = (yMax * i) / yticks, y = sy(c);
        return <g key={"y" + i}><line x1={PL} y1={y} x2={W - PR} y2={y} className="fr-grid" /><text x={PL - 8} y={y + 3} textAnchor="end" className="fr-axis">${c.toFixed(1)}</text></g>;
      })}
      {/* vertical gridlines + task-count labels */}
      {Array.from({ length: xticks + 1 }, (_, i) => {
        const p = xMin + ((xMax - xMin) * i) / xticks, x = sx(p);
        return <g key={"x" + i}><line x1={x} y1={PT} x2={x} y2={PT + CH} className="fr-grid" /><text x={x} y={H - PB + 18} textAnchor="middle" className="fr-axis">{Math.round(p)}</text></g>;
      })}
      {/* solid axes */}
      <line x1={PL} y1={PT} x2={PL} y2={PT + CH} className="fr-axisline" />
      <line x1={PL} y1={PT + CH} x2={W - PR} y2={PT + CH} className="fr-axisline" />
      <text x={PL + CW / 2} y={H - 4} textAnchor="middle" className="fr-label">tasks passed →</text>
      <text transform={`rotate(-90 14 ${PT + CH / 2})`} x={14} y={PT + CH / 2} textAnchor="middle" className="fr-label">billed $ →</text>

      {/* eligibility bar */}
      <line x1={sx(lb.eligibility_bar)} y1={PT} x2={sx(lb.eligibility_bar)} y2={PT + CH} stroke="var(--color-muted-foreground)" strokeDasharray="4 4" />
      <text x={sx(lb.eligibility_bar) + 4} y={PT + 12} className="fr-axis">bar {lb.eligibility_bar}</text>

      {/* frontier line + rings on the efficient points */}
      {frontier.length > 1 && (
        <polyline fill="none" stroke="#16a34a" strokeWidth="2" strokeDasharray="6 4"
          points={frontier.map((e) => `${sx(e.pass)},${sy(e.cost_usd)}`).join(" ")} />
      )}
      {frontier.map((e) => (
        <circle key={"fr" + (e.run_id ?? e.participant)} cx={sx(e.pass)} cy={sy(e.cost_usd)} r="10"
          fill="none" stroke="#16a34a" strokeWidth="1.5" opacity="0.55" />
      ))}

      {/* baseline marker */}
      {lb.baseline && (
        <g>
          <path d={`M ${sx(lb.baseline.pass)} ${sy(lb.baseline.cost_usd) - 7} l 7 7 l -7 7 l -7 -7 z`} fill="var(--color-foreground)" />
          <text x={sx(lb.baseline.pass)} y={sy(lb.baseline.cost_usd) - 11} textAnchor="middle" className="fr-axis">baseline</text>
        </g>
      )}

      {/* entry dots */}
      {all.map((e) => (
        <g key={e.run_id ?? e.participant} style={{ cursor: e.run_id ? "pointer" : "default" }}
          onClick={() => e.run_id && router.push(`/run/${e.run_id}`)}>
          <circle cx={sx(e.pass)} cy={sy(e.cost_usd)} r="6" fill={e.qualified ? "#16a34a" : "#dc2626"} opacity="0.85" stroke="#fff" strokeWidth="1.5">
            <title>{e.participant} — {e.pass} passed · {usd(e.cost_usd)} · {usd(e.cost_usd / Math.max(e.pass, 1))}/task{e.qualified ? "" : " · below bar"}</title>
          </circle>
        </g>
      ))}

      {/* best value = cheapest qualifying entry */}
      {lb.ranked[0] && (
        <text x={sx(lb.ranked[0].pass)} y={sy(lb.ranked[0].cost_usd) + 20} textAnchor="middle" className="fr-best">
          ★ best value · {lb.ranked[0].participant}
        </text>
      )}
    </svg>
  );
}
