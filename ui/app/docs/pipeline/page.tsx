import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Submission pipeline" };

export default function PipelinePage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Submission pipeline</div>
        <h1>PR → judge → smoke gate → scored run</h1>
        <p className="lede">
          Official entries flow through a GitHub PR so everything is auditable and reproducible.
          Here is every gate, in order, with what passes and what blocks.
        </p>
      </header>

      <section>
        <h2>End to end</h2>
        <pre className="docs-diagram">{`
   ┌────────────────────────────────────────────────────────────────────────────┐
   │  1. OPEN PR   submissions/<login>/  (harness: instruction + skills + config) │
   └───────────────────────────────────┬────────────────────────────────────────┘
                                        ▼
   ┌───────────────────────┐   fail    ┌──────────────────────────────┐
   │ 2. static + tripwire  │ ────────▶ │  PR blocked, feedback posted │
   │    checks             │           └──────────────────────────────┘
   └───────────┬───────────┘
               │ ok
               ▼
   ┌───────────────────────┐   reject  ┌──────────────────────────────┐
   │ 3. LLM judge          │ ────────▶ │  blocked: task-specific hints │
   │    (claude-sonnet-4-6)│           └──────────────────────────────┘
   └───────────┬───────────┘
               │ clean
               ▼
   ┌───────────────────────────────────────┐   under bar   ┌────────────────────┐
   │ 4. SMOKE GATE  capped $1.50 key        │ ───────────▶ │  listed, not ranked │
   │    median-of-3 × 16 tasks              │              └────────────────────┘
   └───────────┬───────────────────────────┘
               │ meets gate
               ▼
   ┌───────────────────────────────────────┐
   │ 5. FULL RUN  capped $10 key            │ ──▶ billed $ = SCORE ──▶ leaderboard
   │    32 ranked tasks, one trial          │
   └────────────────────────────────────────┘
`}</pre>
      </section>

      <section>
        <h2>Each stage</h2>
        <table className="docs-table">
          <thead><tr><th>#</th><th>Stage</th><th>What it does</th><th>Cost cap</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>Open PR</td><td>Harness lands in <code>submissions/&lt;login&gt;/</code></td><td>—</td></tr>
            <tr><td>2</td><td>Static + tripwire</td><td>Structure, size limits, scan for obvious embedded solutions</td><td>—</td></tr>
            <tr><td>3</td><td>LLM judge</td><td><code>claude-sonnet-4-6</code> blocks task-specific hints / baked-in answers</td><td>—</td></tr>
            <tr><td>4</td><td>Smoke gate</td><td>Median-of-3 × 16 tasks; gates on pass count; billed from the ledger</td><td>$1.50</td></tr>
            <tr><td>5</td><td>Full run</td><td>32 ranked tasks once; billed dollars committed as the score</td><td>$10.00</td></tr>
          </tbody>
        </table>
        <p className="muted">Smoke runs are limited to <b>2 per PR per day</b>. Keys are minted per-run and capped, so a runaway harness can&apos;t overspend.</p>
      </section>
    </>
  );
}
