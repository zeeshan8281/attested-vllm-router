"use client";
import { useState } from "react";
import { usd, type TaskResult } from "@/lib/arena";

// A real bar chart: one bar per task, height = billed cost, green if passed / red if failed.
// Y-axis in dollars, X-axis the task names. Click a bar → task detail. Successes AND
// failures are both shown, so people learn where the money went and what didn't work.

const TB_REPO = "https://github.com/laude-institute/terminal-bench-2";
const W = 720, H = 260, PL = 52, PR = 8, PT = 10, PB = 96; // viewBox + padding
const CW = W - PL - PR, CH = H - PT - PB;

export default function TaskBar({ tasks }: { tasks: TaskResult[] }) {
  const [sel, setSel] = useState<string | null>(null);
  if (!tasks.length) return <p className="muted">no per-task data yet</p>;

  const passed = tasks.filter((t) => t.passed).length;
  const hasCost = tasks.some((t) => t.cost_usd != null);
  const val = (t: TaskResult) => t.cost_usd ?? (t.passed ? 1 : 0.4); // fallback shape if no cost yet
  const max = Math.max(...tasks.map(val), 0.0001);
  const band = CW / tasks.length;
  const bw = Math.min(band * 0.7, 22);
  const ticks = 4;

  return (
    <div className="taskbar">
      <div className="taskbar__summary">
        <b className="metric-strong">{passed}</b> / {tasks.length} passed
        <span className="legend"><i className="dot pass" /> passed <i className="dot fail" /> failed
          {hasCost && <span className="muted"> · bar height = billed $</span>}</span>
      </div>

      <svg className="barchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="per-task billed cost">
        {/* Y grid + $ labels */}
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const y = PT + (CH * i) / ticks;
          const v = max * (1 - i / ticks);
          return (
            <g key={i}>
              <line x1={PL} y1={y} x2={W - PR} y2={y} stroke="var(--border)" strokeWidth="1" />
              <text x={PL - 6} y={y + 3} textAnchor="end" className="bc-axis">${v.toFixed(v < 0.1 ? 3 : 2)}</text>
            </g>
          );
        })}
        {/* bars */}
        {tasks.map((t, i) => {
          const h = (val(t) / max) * CH;
          const x = PL + i * band + (band - bw) / 2;
          const y = PT + CH - h;
          const on = sel === t.task;
          return (
            <g key={t.task} className="bc-bar" onClick={() => setSel(on ? null : t.task)} style={{ cursor: "pointer" }}>
              <rect x={PL + i * band} y={PT} width={band} height={CH} fill="transparent" />
              <rect x={x} y={y} width={bw} height={Math.max(h, 1)} rx="2"
                fill={t.passed ? "#16a34a" : "#dc2626"} opacity={on ? 1 : 0.85}
                stroke={on ? "var(--foreground)" : "none"} strokeWidth="1.5">
                <title>{t.task} — {t.passed ? "passed" : "failed"}{t.cost_usd != null ? ` · ${usd(t.cost_usd)}` : ""}</title>
              </rect>
              <text x={x + bw / 2} y={PT + CH + 8} transform={`rotate(-55 ${x + bw / 2} ${PT + CH + 8})`}
                textAnchor="end" className={`bc-x ${on ? "sel" : ""}`}>{t.task.length > 16 ? t.task.slice(0, 15) + "…" : t.task}</text>
            </g>
          );
        })}
      </svg>

      {sel && <Detail t={tasks.find((x) => x.task === sel)!} />}
    </div>
  );
}

function Detail({ t }: { t: TaskResult }) {
  return (
    <div className="taskdetail">
      <div className="taskdetail__head">
        <b>{t.task}</b>
        <span className={`badge ${t.passed ? "ok" : "void"}`}>{t.passed ? "passed" : "failed"}</span>
      </div>
      <div className="taskdetail__body">
        {t.model && <span className="kv"><span className="muted">model</span> <code>{t.model}</code></span>}
        {t.cost_usd != null && <span className="kv"><span className="muted">billed</span> <b>{usd(t.cost_usd)}</b></span>}
        {t.input_tokens != null && <span className="kv"><span className="muted">tokens</span> {fmt(t.input_tokens)} in · {fmt(t.output_tokens ?? 0)} out · {fmt(t.cache_read_tokens ?? 0)} cached</span>}
      </div>
      <div className="taskdetail__links">
        <a href={`${TB_REPO}/tree/main/tasks/${t.task}`} target="_blank" rel="noreferrer noopener">task definition ↗</a>
        <span className="muted"> · transcript coming soon</span>
      </div>
    </div>
  );
}

const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
