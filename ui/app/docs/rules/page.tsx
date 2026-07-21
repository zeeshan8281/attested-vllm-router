import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — The rules" };

export default function RulesPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">The rules</div>
        <h1>What you can and can&apos;t change</h1>
        <p className="lede">
          The agent binary is frozen. You compete on everything wrapped around it. This page draws
          the exact line, and how it&apos;s enforced.
        </p>
      </header>

      <section>
        <h2>The boundary</h2>
        <table className="docs-table">
          <thead><tr><th>Layer</th><th>Yours to tune?</th><th>Notes</th></tr></thead>
          <tbody>
            <tr><td>Instruction file (<code>AGENTS.md</code>)</td><td>✅ Yes</td><td>The system/behavioral prompt for the agent</td></tr>
            <tr><td>Skills (markdown capability files)</td><td>✅ Yes</td><td>Reusable how-to knowledge the agent can pull in</td></tr>
            <tr><td>Agent profiles / personas</td><td>✅ Yes</td><td>Roles, tool preferences, reasoning style</td></tr>
            <tr><td>Plugins &amp; config</td><td>✅ Yes</td><td>Anything the harness layer exposes</td></tr>
            <tr><td>Model choice &amp; routing</td><td>✅ Yes</td><td>From the allowlist — you may route per task</td></tr>
            <tr><td>pi&apos;s source code</td><td>❌ No</td><td>Hash-pinned; identical for everyone</td></tr>
            <tr><td>The task set / oracle checks</td><td>❌ No</td><td>Fixed by the benchmark</td></tr>
            <tr><td>Task-specific hints or answers</td><td>❌ No</td><td>Rejected by the judge — see below</td></tr>
            <tr><td>Free model variants</td><td>❌ No</td><td>Banned; they distort billed cost</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>The one hard line: harness engineering, not answers</h2>
        <p>
          The single rule that gets enforced hardest: your harness must encode <em>general
          capability</em>, not memorized solutions to specific tasks. A skill that says &ldquo;how
          to debug a failing pytest suite&rdquo; is fair game. A skill that embeds the exact patch
          for the <code>fix-git</code> task is not. Every submission is checked:
        </p>
        <pre className="docs-diagram">{`
   submission ──▶ [ tripwire scan ] ──ok──▶ [ relaxed LLM judge ]
                        │                          │
                   obvious answer            task-specific
                   strings / paths           hints? reject
                        │                          │
                        └──── any fail ────────────┘
                                     │
                                     ▼
                          rejected, feedback returned
`}</pre>
        <p className="muted">
          The judge is <code>claude-sonnet-4-6</code> reading your harness against a rubric. If it
          flags baked-in answers, <code>arena submit</code> is rejected with an explanation.
        </p>
      </section>

      <section>
        <h2>Identity &amp; submission limits</h2>
        <table className="docs-table">
          <thead><tr><th>Constraint</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>Identity</td><td>Verified GitHub login from <code>arena login</code> — one entry per person, no impersonation</td></tr>
            <tr><td>Submission</td><td>Uploaded via <code>arena submit</code> (AGENTS.md + skills/ + agents/)</td></tr>
            <tr><td>Max size</td><td>1 MB</td></tr>
            <tr><td>Max files</td><td>200</td></tr>
          </tbody>
        </table>
      </section>
    </>
  );
}
