import Link from "next/link";
import { fetchRun, usd, type RunResult } from "@/lib/arena";

export const dynamic = "force-dynamic";

const REPO = "https://github.com/mcclurejt/harness-arena";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await fetchRun(id);

  return (
    <div className="wrap page-narrow">
      <Link className="back" href="/">← Leaderboard</Link>
      {!run ? (
        <section className="empty">
          <p>Run {id} not found.</p>
          <p className="muted">Results appear once the pipeline runs (baseline probe → smoke → full).</p>
        </section>
      ) : (
        <RunBody run={run} />
      )}
    </div>
  );
}

function RunBody({ run }: { run: RunResult }) {
  const t0 = run.trials?.[0] ?? { pass_vector: {} as Record<string, boolean>, pass_count: 0, billed_usd: 0 };
  const voided = run.validity?.voided;
  const flags = run.anomaly_flags ?? [];
  return (
    <>
      <h2>
        {run.run_id} <span className="tag">{run.run_type}</span>{" "}
        <span className={`badge ${voided ? "void" : "ok"}`}>{voided ? "VOID" : "valid"}</span>
      </h2>
      <p className="muted" style={{ marginTop: 8 }}>
        author <b>{run.author}</b>
        {run.entry_name ? <> · entry <b>{run.entry_name}</b></> : null} · pi {run.pi_version ?? "?"} ·
        passed <b>{run.median_pass_count}</b> · billed <b>{usd(run.median_billed_usd)}</b>
      </p>
      <div className="grid">
        {Object.entries(t0.pass_vector ?? {}).map(([task, ok]) => (
          <span key={task} className={`cell ${ok ? "pass" : "fail"}`} title={task}>{task}</span>
        ))}
        {!Object.keys(t0.pass_vector ?? {}).length && <span className="muted">no per-task data</span>}
      </div>
      {flags.length > 0 && <p className="anom">⚠ {flags.length} anomaly flag(s)</p>}
      <p className="muted" style={{ marginTop: 24 }}>
        <a href={`${REPO}/blob/main/results/runs/${run.run_id}.json`}>Raw run JSON ↗</a>
      </p>
    </>
  );
}
