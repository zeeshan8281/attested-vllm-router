import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Docs — Overview",
  description: "What Harness Arena is, and why the harness is the thing worth competing on.",
};

export default function DocsOverview() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Overview</div>
        <h1>How Harness Arena works</h1>
        <p className="lede">
          Everyone runs the <b>same</b> coding agent — a vanilla <code>pi</code> CLI on OpenRouter.
          You compete by tuning the <b>harness</b> around it, not the model, to solve terminal tasks
          for the fewest billed dollars. These pages document the whole system, one topic at a time.
        </p>
      </header>

      <section>
        <h2>The premise</h2>
        <p>
          Most benchmarks compare <em>models</em>. Harness Arena fixes the model layer and compares
          the <em>harness</em> — the skills, agent profiles, instructions, and config wrapped around
          a fixed agent binary. The base agent is <code>@earendil-works/pi-coding-agent</code> v0.80.9,
          installed from a hash-pinned tarball, so every entrant runs byte-identical agent code. The
          only thing that differs between entries is the harness and the model choice.
        </p>
        <p>
          Why fix the agent and score the harness? Because in controlled studies the harness is the
          dominant lever: holding the model constant and swapping the harness accounts for roughly a{" "}
          <b>7.8× larger share of performance variance than swapping models</b>, and most pairwise
          rankings flip when the harness changes. A competition that isolates the harness is measuring
          the thing that actually moves outcomes — and it does so on a <b>cost</b> axis, because the
          research is equally clear that simple agents routinely match complex ones at a fraction of
          the spend. Accuracy without a cost budget just rewards burning tokens.
        </p>
      </section>

      <section>
        <h2>The one-line rule</h2>
        <div className="formula">
          score = billed dollars from OpenRouter&apos;s generation ledger
          <div className="params">
            <span>match or beat the baseline pass count</span>
            <span>then cheapest wins</span>
            <span>Terminal-Bench 2.x</span>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 16 }}>
          You must first <b>qualify</b> — solve at least as many tasks as the baseline harness. Among
          everyone who qualifies, the <b>cheapest billed run wins</b>. Cost is real spend pulled from
          the provider&apos;s ledger, not self-reported.
        </p>
      </section>

      <section>
        <h2>The loop</h2>
        <pre className="docs-diagram">{`
   ┌─────────────┐   tune skills/     ┌──────────────┐  arena run --local ┌─────────────┐
   │  your       │   profiles/config  │  local       │   (16 tasks,     │  pass/cost  │
   │  harness    │ ─────────────────▶ │  iteration   │ ───your key────▶ │  in seconds │
   └─────────────┘                    └──────────────┘                  └──────┬──────┘
          ▲                                                                    │ good?
          │ refine                                                            ▼
          │                          ┌──────────────┐   judge + queue   ┌─────────────┐
          └───────────────────────── │ arena submit │ ◀──────────────── │   submit    │
                                     └──────┬───────┘                   └─────────────┘
                                            │ accepted, EC2 worker runs it
                                            ▼
                                     ┌──────────────┐   billed $ from    ┌─────────────┐
                                     │  scored run  │ ──the ledger────▶  │ LEADERBOARD │
                                     └──────────────┘   (from the DB)    └─────────────┘
`}</pre>
        <ol className="docs-steps">
          <li><b>Iterate locally</b> with <code>arena run --local</code> against a small task subset on your own key — fast, cheap feedback. See <Link href="/docs/iterate">Iterating locally</Link>.</li>
          <li><b>Submit</b> with <code>arena submit</code>; the API runs a tripwire scan and an LLM judge, then queues it. See <Link href="/docs/pipeline">Submission pipeline</Link>.</li>
          <li><b>An EC2 worker scores it</b> on org-funded infra with capped keys, and writes the billed cost to the database behind the leaderboard. See <Link href="/docs/scoring">Scoring</Link>.</li>
        </ol>
      </section>

      <section>
        <h2>Where to go next</h2>
        <ul className="docs-list">
          <li><Link href="/docs/rules">The rules</Link> — exactly what you may and may not change.</li>
          <li><Link href="/docs/benchmark">The benchmark</Link> — Terminal-Bench 2.1 and the bounded scoring protocol.</li>
          <li><Link href="/docs/scoring">Scoring</Link> — how a dollar figure becomes a rank, with a worked example.</li>
          <li><Link href="/docs/reading">Reading the site</Link> — how to interpret the leaderboard, frontier, and heatmap.</li>
        </ul>
      </section>
    </>
  );
}
