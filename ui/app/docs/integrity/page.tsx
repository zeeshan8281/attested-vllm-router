import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Integrity & anti-abuse" };

export default function IntegrityPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Integrity &amp; anti-abuse</div>
        <h1>Why the numbers can be trusted</h1>
        <p className="lede">
          A leaderboard with money attached is only worth reading if the scores can&apos;t be gamed.
          Here is each way someone might try, and what stops them.
        </p>
      </header>

      <section>
        <h2>Threat model</h2>
        <table className="docs-table">
          <thead><tr><th>Attack</th><th>Mitigation</th></tr></thead>
          <tbody>
            <tr><td>Self-reported / fudged cost</td><td>Billed straight from OpenRouter&apos;s generation ledger on org-funded infra</td></tr>
            <tr><td>Runaway or padded spend</td><td>Per-run capped keys — $1.50 smoke, $10 full</td></tr>
            <tr><td>Baked-in task answers</td><td>Tripwire scan + <code>claude-sonnet-4-6</code> judge</td></tr>
            <tr><td>Overfitting the fixed 32</td><td>84-task audit pool held in reserve for periodic re-scoring</td></tr>
            <tr><td>Spam / brute forcing configs</td><td>Per-account submission limits; 1 MB &amp; 200-file submission caps</td></tr>
            <tr><td>Impersonation / multi-entry</td><td>Identity = verified GitHub login, one entry per person</td></tr>
            <tr><td>Free-variant cost dodging</td><td>Free model variants banned outright</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>The trust chain</h2>
        <p>Every number on the board traces back to a source nobody in the competition controls:</p>
        <pre className="docs-diagram">{`
   pinned pi binary (sha256)      ┐
   fixed task set + oracle checks ├─▶ org-funded run  ─▶  OpenRouter ledger  ─▶  committed score
   capped provider key            ┘        │                    │                     │
                                    can't alter agent     can't fake spend     public + auditable
`}</pre>
        <p className="muted">
          The submitter never touches the key, the infra, or the billing record — so the cost on the
          board is the cost the provider actually charged.
        </p>
      </section>

      <section>
        <h2>Transparency as a defense</h2>
        <p>
          Nothing is hidden. Every entry&apos;s harness files, per-task pass/fail, and per-task
          model/cost are public on its run page. That&apos;s deliberate: open submissions let the
          community spot anything fishy, and let everyone learn from what works.
        </p>
      </section>
    </>
  );
}
