import Link from "next/link";
import { fetchRun, fetchHarness, usd, type RunResult, type TaskResult } from "@/lib/arena";
import TaskBar from "@/components/TaskBar";
import ModelUsage from "@/components/ModelUsage";
import HarnessFiles from "@/components/HarnessFiles";

export const dynamic = "force-dynamic";

const REPO = "https://github.com/mcclurejt/harness-arena";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await fetchRun(id);
  if (!run) {
    return (
      <div className="wrap page-narrow">
        <Link className="back" href="/">← Leaderboard</Link>
        <section className="empty">
          <p>Run {id} not found.</p>
          <p className="muted">Results appear once the pipeline runs (baseline probe → smoke → full).</p>
        </section>
      </div>
    );
  }
  const harness = await fetchHarness(run.author);
  return <SubmissionDetail run={run} harness={harness?.files ?? null} />;
}

function taskResults(run: RunResult): TaskResult[] {
  const t0 = run.trials?.[0];
  if (t0?.task_results?.length) return t0.task_results;
  // fall back to pass_vector (pre-DB runs): pass/fail only
  return Object.entries(t0?.pass_vector ?? {}).map(([task, passed]) => ({ task, passed }));
}

function SubmissionDetail({ run, harness }: { run: RunResult; harness: import("@/lib/arena").HarnessFile[] | null }) {
  const tasks = taskResults(run);
  const voided = run.validity?.voided;
  const passed = tasks.filter((t) => t.passed).length;
  const total = tasks.length;
  const pct = total ? Math.round((passed / total) * 100) : 0;

  return (
    <div className="wrap page-narrow">
      <Link className="back" href="/">← Leaderboard</Link>
      <h2>
        {run.run_id} <span className="tag">{run.run_type}</span>{" "}
        <span className={`badge ${voided ? "void" : "ok"}`}>{voided ? "VOID" : "valid"}</span>
      </h2>
      <p className="muted" style={{ marginTop: 8 }}>
        by <b>{run.author}</b>
        {run.entry_name ? <> · <b>{run.entry_name}</b></> : null} · pi {run.pi_version ?? "?"} ·
        passed <b>{run.median_pass_count}</b> · billed <b>{usd(run.median_billed_usd)}</b> ·{" "}
        <b>{usd(run.median_billed_usd / Math.max(run.median_pass_count, 1))}</b>/passed
      </p>

      <h3>Per-task result</h3>
      <div className="runsum">
        <div className="runsum__bar"><span style={{ width: `${pct}%` }} /></div>
        <span className="runsum__label"><b>{passed}</b> / {total} tasks passed · {pct}%</span>
      </div>
      <TaskBar tasks={tasks} />

      <h3 style={{ marginTop: 28 }}>Where the compute went</h3>
      <ModelUsage tasks={tasks} />

      <h3 style={{ marginTop: 28 }}>The harness</h3>
      <p className="muted" style={{ marginBottom: 12 }}>
        Everything this entry added on top of vanilla pi — public, so others can learn from it.{" "}
        <a href={`${REPO}/tree/main/submissions/${run.author}`} target="_blank" rel="noreferrer noopener">on GitHub ↗</a>
      </p>
      {harness ? <HarnessFiles files={harness} /> : <p className="muted">Harness files load once the submission is on the repo.</p>}

      <p className="muted" style={{ marginTop: 28, fontSize: 13 }}>
        Full pi transcripts (per task) land next — needs the runner to capture them.{" "}
        <a href={`${REPO}/blob/main/results/runs/${run.run_id}.json`} target="_blank" rel="noreferrer noopener">Raw run JSON ↗</a>
      </p>
    </div>
  );
}
