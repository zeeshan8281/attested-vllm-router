import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Iterating locally" };

export default function IteratePage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Iterating locally</div>
        <h1>The fast local loop before you submit</h1>
        <p className="lede">
          Don&apos;t burn PR runs to experiment. Iterate against the 16-task smoke set with your own
          OpenRouter key and get pass count + cost in seconds.
        </p>
      </header>

      <section>
        <h2>The loop</h2>
        <pre className="docs-diagram">{`
   edit harness ──▶ arena smoke (16 tasks, your key) ──▶ read pass + cost
        ▲                                                       │
        └───────────────── did it get cheaper / pass more? ─────┘
`}</pre>
        <table className="docs-table">
          <thead><tr><th>Step</th><th>What you do</th><th>What you get</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>Tweak a skill, profile, or routing rule</td><td>—</td></tr>
            <tr><td>2</td><td>Run <code>arena smoke</code> with your key</td><td>Pass count + billed cost on 16 tasks</td></tr>
            <tr><td>3</td><td>Compare to your last run</td><td>Signal: cheaper? more passes?</td></tr>
            <tr><td>4</td><td>Repeat until happy, then open a PR</td><td>—</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Read smoke as a signal, not a score</h2>
        <p>
          The local smoke run is <b>ranking signal</b> — it tells you whether a change helped. It is{" "}
          <em>not</em> your final number. The official dollar score only comes from the full 32-task
          ranked run on org-funded infra, because absolute cost/pass shifts between the 16-task subset
          and the full ranked set. Use smoke to steer; trust the ranked run for the result.
        </p>
      </section>
    </>
  );
}
