import Link from "next/link";

export default function ParticipatePage() {
  return (
    <div className="wrap page-narrow doc">
      <section>
        <div className="eyebrow">Participate</div>
        <h1>Iterate locally, then open a PR for the scored run.</h1>
        <p className="lede">
          Tune your harness against the smoke set with your own key — instant feedback, no waiting.
          When it&apos;s ready, open a PR and CI runs the official, org-funded eval.
        </p>

        <div className="terminal">
          <div className="terminal__bar">
            <span className="terminal__dot" />
            <span className="terminal__dot" />
            <span className="terminal__dot" />
            <span className="terminal__file">arena</span>
          </div>
          <pre>
            <span className="comment"># clone + install the kit</span>
            {"\n"}$ git clone https://github.com/mcclurejt/harness-arena && cd harness-arena
            {"\n"}$ cd kit && npm install
            {"\n"}
            {"\n"}
            <span className="comment"># scaffold, iterate, submit</span>
            {"\n"}$ arena init{"                          "}
            <span className="comment"># scaffold submissions/&lt;your-login&gt;/</span>
            {"\n"}$ arena smoke --trials 1{"              "}
            <span className="comment"># run the 16-task smoke set on your key</span>
            {"\n"}$ arena report{"                        "}
            <span className="comment"># cost/pass table vs your last run</span>
            {"\n"}
            <span className="comment">
              # then open a PR into submissions/&lt;your-login&gt;/ — CI runs the official scored eval
            </span>
          </pre>
        </div>

        <div style={{ marginTop: 24, display: "flex", gap: 12 }}>
          <a
            className="btn btn--indigo"
            href="https://github.com/mcclurejt/harness-arena"
          >
            Submit via GitHub →
          </a>
          <Link className="btn btn--outline" href="/how-it-works">
            How it works
          </Link>
        </div>
      </section>

      <section>
        <h2>What gets scored</h2>
        <p>
          Your harness — the plugins, skills, agent profiles, and config you layer over vanilla pi —
          is run across all 89 Terminal-Bench tasks on org-funded infrastructure. Your score is the
          billed OpenRouter dollars from the generation ledger, and you rank among everyone who
          matches or beats the GLM 5.2 baseline pass count. Lowest qualifying spend wins.
        </p>
        <p className="muted">
          No task-specific content is allowed: the LLM judge and the tripwire scan enforce
          harness-only engineering. See the{" "}
          <Link href="/how-it-works">full pipeline</Link> for how smoke and full runs are minted,
          capped, and scored.
        </p>
      </section>
    </div>
  );
}
