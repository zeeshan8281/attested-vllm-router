import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Scoring" };

export default function ScoringPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Scoring</div>
        <h1>How billed dollars become a rank</h1>
        <p className="lede">
          Your score is real spend from OpenRouter&apos;s ledger — caching included, never
          self-reported. Qualify on pass count, then the cheapest run wins.
        </p>
      </header>

      <section>
        <h2>The decision, step by step</h2>
        <pre className="docs-diagram">{`
   your run ──▶ pass_count ≥ eligibility bar ?
                     │                    │
                    NO                   YES
                     ▼                    ▼
              listed "below the      eligible → rank by billed_usd (ascending)
              bar" (not ranked)             │
                                            ▼
                              cheapest qualifying run = #1
                              tie-break / efficiency read: $ / passed
`}</pre>
        <table className="docs-table">
          <thead><tr><th>Step</th><th>Rule</th></tr></thead>
          <tbody>
            <tr><td>Eligibility</td><td>Match or beat the baseline&apos;s pass count (the <b>bar</b>, frozen by a baseline probe)</td></tr>
            <tr><td>Ranking</td><td>Among eligible entries, lowest <code>billed_usd</code> wins</td></tr>
            <tr><td>Efficiency read</td><td><code>$/passed</code> = billed cost ÷ tasks solved</td></tr>
            <tr><td>Stability</td><td>The smoke gate uses the <b>median of 3</b> trials</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Worked example</h2>
        <p>Say the baseline passes 61 and costs $9.81, so the bar is 61. Four entries come in:</p>
        <table className="docs-table">
          <thead><tr><th>Entry</th><th>Passed</th><th>Billed</th><th>$/passed</th><th>Result</th></tr></thead>
          <tbody>
            <tr><td>pjhyett</td><td>62</td><td>$2.80</td><td>$0.045</td><td>✅ #1 — qualifies, cheapest</td></tr>
            <tr><td>mona</td><td>64</td><td>$5.50</td><td>$0.086</td><td>✅ #2 — qualifies, pricier</td></tr>
            <tr><td>defunkt</td><td>68</td><td>$8.10</td><td>$0.119</td><td>✅ #3 — most passes, but costliest</td></tr>
            <tr><td>octocat</td><td>57</td><td>$1.90</td><td>$0.033</td><td>❌ below the bar — cheapest, but under 61</td></tr>
          </tbody>
        </table>
        <p className="muted">
          Note octocat is the cheapest run <em>and</em> best $/passed, but doesn&apos;t qualify — you
          can&apos;t win by solving fewer tasks cheaply. And defunkt solves the most but ranks last of
          the qualifiers because the metric is <b>cost</b>, not accuracy.
        </p>
      </section>

      <section>
        <h2>Why cost, not accuracy</h2>
        <p>
          Without a cost budget, an agent can chase a fractional pass-rate gain with unbounded API
          calls. The literature shows simple agents matching complex ones at a small fraction of the
          spend, so the dollar axis is the honest signal of an efficient harness. Accuracy is the{" "}
          <em>gate</em>; cost is the <em>score</em>.
        </p>
      </section>
    </>
  );
}
