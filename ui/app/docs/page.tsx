import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Docs — Harness Arena",
  description: "How Harness Arena works, in detail: the rules, the benchmark, scoring, the submission pipeline, integrity, and how to read the site.",
};

// Single-source table of contents — drives both the sticky sidebar and the section anchors.
const TOC: { id: string; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "rules", label: "The rules" },
  { id: "benchmark", label: "The benchmark" },
  { id: "models", label: "Models" },
  { id: "scoring", label: "Scoring" },
  { id: "pipeline", label: "Submission pipeline" },
  { id: "integrity", label: "Integrity & anti-abuse" },
  { id: "reading", label: "Reading the site" },
  { id: "iterate", label: "Iterating locally" },
  { id: "faq", label: "FAQ" },
];

export default function DocsPage() {
  return (
    <div className="wrap docs-layout">
      <aside className="docs-toc">
        <div className="eyebrow">Docs</div>
        <nav>
          {TOC.map((t) => (
            <a key={t.id} href={`#${t.id}`}>{t.label}</a>
          ))}
        </nav>
      </aside>

      <article className="docs-body doc">
        <header className="docs-hero">
          <h1>How Harness Arena works</h1>
          <p className="lede">
            Everyone runs the <b>same</b> coding agent — a vanilla <code>pi</code> CLI on OpenRouter.
            You compete by tuning the <b>harness</b> around it (skills, profiles, config), not the
            model, to solve terminal tasks for the fewest billed dollars. This page documents the
            whole system end to end: the rules, the benchmark, how a dollar score is produced, the
            submission pipeline, and how the leaderboard and charts are built.
          </p>
        </header>

        {/* ── Overview ── */}
        <section id="overview">
          <h2>Overview</h2>
          <p>
            Harness Arena is a <b>harness-efficiency competition</b>. The base agent is fixed:{" "}
            <code>@earendil-works/pi-coding-agent</code> v0.80.9, installed from a hash-pinned
            tarball so every entry runs byte-identical agent code. What you change is everything{" "}
            <em>around</em> the model — plugins, skills, agent profiles, and config.
          </p>
          <p>
            This matters because the harness, not the model, is the dominant lever. In controlled
            studies, swapping the harness while holding the model fixed moves outcomes far more than
            swapping models — on the order of a <b>7.8× larger share of performance variance</b>, with
            most head-to-head rankings flipping when the harness changes. So a competition that fixes
            the agent and scores the harness is measuring the thing that actually moves the needle.
          </p>
          <div className="formula">
            score = billed dollars from OpenRouter&apos;s generation ledger
            <div className="params">
              <span>match or beat the baseline pass count</span>
              <span>then cheapest wins</span>
              <span>Terminal-Bench 2.x</span>
            </div>
          </div>
        </section>

        {/* ── Rules ── */}
        <section id="rules">
          <h2>The rules</h2>
          <p>You may tune the harness. You may not touch the model or the agent&apos;s source.</p>
          <table className="docs-table">
            <thead><tr><th>Allowed</th><th>Not allowed</th></tr></thead>
            <tbody>
              <tr><td>Skills (markdown capability files)</td><td>Editing pi&apos;s source</td></tr>
              <tr><td>Agent profiles / personas</td><td>Task-specific hints or embedded answers</td></tr>
              <tr><td>Plugins &amp; config</td><td>Models outside the allowlist</td></tr>
              <tr><td>An instruction file (<code>claude_md</code>)</td><td>Free model variants (banned)</td></tr>
            </tbody>
          </table>
          <p className="muted">
            Your identity is your verified GitHub login — one entry per person, no impersonation.
            Submissions are capped at 1&nbsp;MB and 200 files.
          </p>
        </section>

        {/* ── Benchmark ── */}
        <section id="benchmark">
          <h2>The benchmark</h2>
          <p>
            Tasks come from <b>Terminal-Bench 2.1</b> — terminal-native problems (fix a git repo,
            stand up a server, recover a database, build an extension, and so on), each scored{" "}
            <b>binary pass/fail</b> by an oracle check. The full dataset is ~89 tasks.
          </p>
          <p>
            Routine leaderboard scoring does <b>not</b> run all 89 every time — that would be
            needlessly expensive. Instead it uses a <b>bounded, stratified protocol</b>:
          </p>
          <table className="docs-table">
            <thead><tr><th>Stage</th><th>Tasks</th><th>Purpose</th></tr></thead>
            <tbody>
              <tr><td>Smoke gate</td><td>16 tasks</td><td>Cheap pass/cost signal, median of 3 trials</td></tr>
              <tr><td>Ranked (&quot;full&quot;) run</td><td>32 tasks (the 16 smoke + 16 stratified)</td><td>The scored run, one trial</td></tr>
              <tr><td>Audit pool</td><td>84-task modality-neutral pool</td><td>Periodic integrity audits, not routine scoring</td></tr>
              <tr><td>Canary preflight</td><td>4 tasks</td><td>One-eighth-scale paid check spanning easy→hard</td></tr>
            </tbody>
          </table>
          <p className="muted">
            The bounded subset is deliberate: a stratified slice reproduces the full-benchmark{" "}
            <em>ranking</em> at a fraction of the cost, while the 84-task pool stays in reserve to
            catch anyone who overfits the fixed set.
          </p>
        </section>

        {/* ── Models ── */}
        <section id="models">
          <h2>Models</h2>
          <p>You pick your model from a fixed allowlist. The baseline everyone races is <code>z-ai/glm-5.2</code>.</p>
          <ul className="docs-models">
            <li><code>z-ai/glm-5.2</code> <span className="muted">— baseline, the bar to beat</span></li>
            <li><code>deepseek/deepseek-v4-pro</code></li>
            <li><code>deepseek/deepseek-v4-flash</code></li>
            <li><code>minimax/minimax-m3</code></li>
            <li><code>xiaomi/mimo-v2.5-pro</code></li>
            <li><code>xiaomi/mimo-v2.5</code></li>
            <li><code>stepfun/step-3.7-flash</code></li>
            <li><code>openai/gpt-oss-120b</code> <span className="muted">— open-weight</span></li>
          </ul>
          <p className="muted">
            Free model variants are banned (they distort billed cost). Kimi K3 is supported by the
            pinned pi build but temporarily deferred while its provider is overloaded — not
            currently selectable or scorable.
          </p>
        </section>

        {/* ── Scoring ── */}
        <section id="scoring">
          <h2>Scoring</h2>
          <p>
            Your score is <b>real billed dollars</b>, pulled straight from OpenRouter&apos;s
            generation ledger — caching included, never self-reported. Runs execute on org-funded
            infrastructure with capped keys, so nobody can fudge the number.
          </p>
          <ol className="docs-steps">
            <li><b>Eligibility.</b> You must match or beat the baseline&apos;s pass count (the <b>eligibility bar</b>, frozen by a baseline probe). Below the bar, you&apos;re listed but not ranked.</li>
            <li><b>Ranking.</b> Among eligible entries, <b>cheapest billed run wins.</b></li>
            <li><b>Efficiency.</b> The board also shows <code>$/passed</code> — billed cost divided by tasks solved — as a secondary read on efficiency.</li>
            <li><b>Stability.</b> The smoke gate is median-of-3 trials so a single lucky/unlucky run doesn&apos;t decide the gate.</li>
          </ol>
          <p className="muted">
            Why cost and not just accuracy: without a cost axis, agents chase marginal pass-rate
            with unbounded spend. In the literature, simple agents routinely match complex ones at a
            fraction of the cost — so the dollar axis is the real signal.
          </p>
        </section>

        {/* ── Pipeline ── */}
        <section id="pipeline">
          <h2>Submission pipeline</h2>
          <p>Official entries go through a GitHub PR so everything is auditable and reproducible.</p>
          <ol className="docs-steps">
            <li><b>Open a PR</b> into <code>submissions/&lt;your-github-login&gt;/</code> with your harness (instruction + skills + config).</li>
            <li><b>Static checks + tripwire scan</b> run first — structure, size limits, and a scan for obvious embedded solutions.</li>
            <li><b>LLM judge</b> (<code>claude-sonnet-4-6</code>) reviews the harness and blocks task-specific hints or baked-in answers. Harness engineering only.</li>
            <li><b>Smoke gate:</b> CI mints a capped <b>$1.50</b> OpenRouter key and runs median-of-3 × 16 tasks. Billed cost comes from the ledger; the run gates on pass count. Limited to <b>2 runs per PR per day.</b></li>
            <li><b>Full run + score:</b> on a pass, a capped <b>$10</b> key runs the 32-task ranked set once. The billed dollars is your score, committed to the leaderboard.</li>
          </ol>
        </section>

        {/* ── Integrity ── */}
        <section id="integrity">
          <h2>Integrity &amp; anti-abuse</h2>
          <table className="docs-table">
            <thead><tr><th>Risk</th><th>Mitigation</th></tr></thead>
            <tbody>
              <tr><td>Self-reported / fudged cost</td><td>Billed straight from OpenRouter&apos;s ledger on org-funded infra</td></tr>
              <tr><td>Runaway spend</td><td>Per-run capped keys ($1.50 smoke, $10 full)</td></tr>
              <tr><td>Baked-in task answers</td><td>Tripwire scan + <code>claude-sonnet-4-6</code> judge</td></tr>
              <tr><td>Overfitting the fixed set</td><td>84-task audit pool held in reserve</td></tr>
              <tr><td>Spam / brute forcing</td><td>2 smoke runs / PR / day; 1 MB &amp; 200-file submission caps</td></tr>
              <tr><td>Impersonation</td><td>Identity = verified GitHub login, one entry per person</td></tr>
            </tbody>
          </table>
        </section>

        {/* ── Reading the site ── */}
        <section id="reading">
          <h2>Reading the site</h2>
          <p>Nothing is hidden — you can see exactly what each entry did, including where it failed.</p>
          <ul className="docs-list">
            <li><b>Leaderboard</b> — cheapest qualifying harness per participant, with tasks passed, billed cost, and <code>$/passed</code>. The #1 row and top-3 get podium treatment.</li>
            <li><b>Below the bar</b> — entries that ran but missed the eligibility bar, with how many more passes they need. Shown for transparency.</li>
            <li><b>Cost-vs-pass frontier</b> — every entry as a dot (x = tasks passed, y = billed $). The ◆ is the baseline; the dashed line is the efficient frontier (cheapest harness at each pass count). Down-and-right is a better deal.</li>
            <li><b>Analytics / heatmap</b> — every task against every submission (green = passed, red = failed, blank = not run), plus a hardest-tasks digest showing where the whole field is stuck.</li>
            <li><b>Run detail</b> — per-task pass/fail bars, where the compute went (model + cost + tokens per task), and the full harness files, so others can learn from it.</li>
          </ul>
        </section>

        {/* ── Iterate ── */}
        <section id="iterate">
          <h2>Iterating locally</h2>
          <p>
            Before you submit, iterate fast with your own OpenRouter key. Tweak the harness, then run
            a smoke pass against the 16-task subset — you see pass count and cost in seconds. Treat
            the smoke result as <b>ranking signal</b>, not a final score: the official dollar number
            only comes from the full ranked run on org-funded infra.
          </p>
        </section>

        {/* ── FAQ ── */}
        <section id="faq">
          <h2>FAQ</h2>
          <dl className="docs-faq">
            <dt>Can I change the model mid-run?</dt>
            <dd>Yes — your harness can route different tasks to different allowlisted models. That routing is part of what you&apos;re optimizing.</dd>
            <dt>Is caching counted in my cost?</dt>
            <dd>Yes. The billed figure is exactly what OpenRouter charges, cache reads included.</dd>
            <dt>Why am I listed but not ranked?</dt>
            <dd>You ran but didn&apos;t clear the eligibility bar (the baseline&apos;s pass count). Pass more tasks to qualify.</dd>
            <dt>Is the leaderboard the full 89 tasks?</dt>
            <dd>No — routine scoring uses the bounded 32-task ranked set for cost reasons. The 84-task pool is reserved for periodic audits.</dd>
          </dl>
        </section>
      </article>
    </div>
  );
}
