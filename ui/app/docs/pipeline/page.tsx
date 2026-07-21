import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Submission pipeline" };

export default function PipelinePage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Submission pipeline</div>
        <h1>arena submit → judge → queue → scored run</h1>
        <p className="lede">
          Official entries flow through <code>arena submit</code> to the API, so everything is
          auditable and reproducible. Here is every gate, in order, with what passes and what blocks.
        </p>
      </header>

      <section>
        <h2>End to end</h2>
        <pre className="docs-diagram">{`
   ┌────────────────────────────────────────────────────────────────────────────┐
   │  1. arena submit   uploads your harness (AGENTS.md + skills/ + agents/)      │
   └───────────────────────────────────┬────────────────────────────────────────┘
                                        ▼
   ┌───────────────────────┐   fail    ┌──────────────────────────────┐
   │ 2. tripwire scan      │ ────────▶ │  rejected, feedback returned │
   │    (API)              │           └──────────────────────────────┘
   └───────────┬───────────┘
               │ ok
               ▼
   ┌───────────────────────┐   reject  ┌──────────────────────────────┐
   │ 3. relaxed LLM judge  │ ────────▶ │  blocked: task-specific hints │
   │    (claude-sonnet-4-6)│           └──────────────────────────────┘
   └───────────┬───────────┘
               │ clean
               ▼
   ┌───────────────────────────────────────┐
   │ 4. QUEUED                              │
   │    accepted run enters the run queue   │
   └───────────┬───────────────────────────┘
               ▼
   ┌───────────────────────────────────────┐
   │ 5. EC2 WORKER  capped key              │ ──▶ terminal_bench once
   │    runs the full suite                 │
   └───────────┬───────────────────────────┘
               ▼
   ┌───────────────────────────────────────┐
   │ 6. RESULTS → DATABASE                  │ ──▶ billed $ = SCORE ──▶ leaderboard
   │    pass count + billed $ from ledger   │
   └────────────────────────────────────────┘
`}</pre>
      </section>

      <section>
        <h2>Each stage</h2>
        <table className="docs-table">
          <thead><tr><th>#</th><th>Stage</th><th>What it does</th></tr></thead>
          <tbody>
            <tr><td>1</td><td><code>arena submit</code></td><td>Uploads the harness to the API under your verified GitHub identity</td></tr>
            <tr><td>2</td><td>Tripwire scan</td><td>Structure, size limits, scan for obvious embedded solutions</td></tr>
            <tr><td>3</td><td>Relaxed LLM judge</td><td><code>claude-sonnet-4-6</code> blocks task-specific hints / baked-in answers</td></tr>
            <tr><td>4</td><td>Queued</td><td>A clean submission is accepted and enters the run queue</td></tr>
            <tr><td>5</td><td>EC2 worker</td><td>Runs the full terminal_bench suite once with a capped key on org-funded infra</td></tr>
            <tr><td>6</td><td>Results → DB</td><td>Pass count and billed dollars from the ledger written to the database as the score</td></tr>
          </tbody>
        </table>
        <p className="muted">Keys are minted per-run and capped, so a runaway harness can&apos;t overspend. The leaderboard reads live from the database — there is no static JSON.</p>
      </section>
    </>
  );
}
