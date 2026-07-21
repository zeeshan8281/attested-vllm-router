import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Iterating locally" };

export default function IteratePage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Iterating locally</div>
        <h1>The fast local loop before you submit</h1>
        <p className="lede">
          Don&apos;t burn queued runs to experiment. Install the <code>arena</code> CLI, run{" "}
          <code>arena login</code> and <code>arena clone</code>, then iterate against a task subset
          with <code>arena run --local</code> — your own OpenRouter key + harbor, pass count and cost
          in seconds.
        </p>
      </header>

      <section>
        <h2>The loop</h2>
        <pre className="docs-diagram">{`
   edit harness ──▶ arena run --local (your key + harbor) ──▶ read pass + cost
        ▲                                                            │
        └────────────────── did it get cheaper / pass more? ─────────┘
`}</pre>
        <table className="docs-table">
          <thead><tr><th>Step</th><th>What you do</th><th>What you get</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>Tweak a skill, agent profile, or routing rule</td><td>—</td></tr>
            <tr><td>2</td><td>Run <code>arena run --local</code> with your key</td><td>Pass count + billed cost on the local subset</td></tr>
            <tr><td>3</td><td>Compare to your last run</td><td>Signal: cheaper? more passes?</td></tr>
            <tr><td>4</td><td>Repeat until happy, then <code>arena submit</code></td><td>—</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Read the local run as a signal, not a score</h2>
        <p>
          The local run is <b>ranking signal</b> — it tells you whether a change helped. It is{" "}
          <em>not</em> your final number. The official dollar score only comes from the full ranked
          run an EC2 worker executes on org-funded infra after <code>arena submit</code>, because
          absolute cost/pass shifts between a local subset and the full ranked set. Use the local run
          to steer; trust the scored run for the result.
        </p>
      </section>
    </>
  );
}
