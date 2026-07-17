import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Docs — Reading the site" };

export default function ReadingPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Reading the site</div>
        <h1>Leaderboard, frontier, heatmap, run detail</h1>
        <p className="lede">
          Every surface is built to be read at a glance and then drilled into. Here&apos;s what each
          one shows and how to interpret it.
        </p>
      </header>

      <section>
        <h2>Leaderboard columns</h2>
        <table className="docs-table">
          <thead><tr><th>Column</th><th>Meaning</th></tr></thead>
          <tbody>
            <tr><td>#</td><td>Rank among qualifiers; top 3 get gold/silver/bronze podium badges</td></tr>
            <tr><td>Participant</td><td>Verified GitHub identity (avatar + link)</td></tr>
            <tr><td>Passed</td><td>Tasks solved on the ranked run</td></tr>
            <tr><td>Billed cost</td><td>Real dollars from the ledger — the score</td></tr>
            <tr><td><code>$/passed</code></td><td>Cost ÷ tasks solved — efficiency per solved task</td></tr>
          </tbody>
        </table>
        <p className="muted">Below it, a muted <b>&ldquo;Below the bar&rdquo;</b> table shows entries that ran but missed the eligibility bar, with a <code>+N</code> of how many more passes they need.</p>
      </section>

      <section>
        <h2>The cost-vs-pass frontier</h2>
        <p>Each entry is a dot: x = tasks passed, y = billed dollars. Read it like a shopping chart — you want down (cheap) and right (more passes).</p>
        <pre className="docs-diagram">{`
   billed $
     ▲
  $11│        ◆ baseline
     │                       ● defunkt (many passes, costly)
   $8│              ● mona
     │        ○───────○ efficient frontier (dashed)
   $5│    ○
     │   ╱ ● pjhyett  ← "best value": cheapest that still qualifies
   $2│  ●   (down-and-right of the line = a better deal)
     │ ● (red = below the bar)
   $0└────────────────────────────────────▶ tasks passed
        55      59      63      67     71
`}</pre>
        <table className="docs-table">
          <thead><tr><th>Mark</th><th>Meaning</th></tr></thead>
          <tbody>
            <tr><td>◆ diamond</td><td>The baseline (GLM 5.2)</td></tr>
            <tr><td>● green dot</td><td>Qualified entry (met the bar)</td></tr>
            <tr><td>● red dot</td><td>Below the bar</td></tr>
            <tr><td>○ dashed line</td><td>Efficient frontier — cheapest harness at each pass count</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Analytics: the heatmap</h2>
        <p>
          Tasks (rows, hardest first) against submissions (columns, best first). Green = passed,
          red = failed, blank = not run. A red row across most columns is a task the whole field is
          stuck on; the <b>hardest-tasks digest</b> above it lists the lowest solve-rate tasks.
        </p>
      </section>

      <section>
        <h2>Run detail</h2>
        <p>Click any entry to open its run page, which hides nothing:</p>
        <ul className="docs-list">
          <li><b>Pass/fail summary bar</b> — solved fraction at a glance.</li>
          <li><b>Per-task bar chart</b> — cost per task, green/red by pass; click a bar for model + tokens.</li>
          <li><b>Where the compute went</b> — per-model tasks / tokens / cost.</li>
          <li><b>The harness</b> — the actual instruction + skill files, so others can learn from it.</li>
        </ul>
        <p className="muted">See it in action from the <Link href="/">leaderboard</Link> — click any row.</p>
      </section>
    </>
  );
}
