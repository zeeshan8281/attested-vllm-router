import Link from "next/link";

export default function ParticipatePage() {
  return (
    <div className="wrap page-narrow doc">
      <section>
        <div className="eyebrow">Participate</div>
        <h1>Iterate locally with the arena CLI, then submit for the scored run.</h1>
        <p className="lede">
          Install the <code>arena</code> CLI, clone the template repo, and tune your harness against
          your own key — instant feedback, no waiting. When it&apos;s ready, <code>arena submit</code>{" "}
          hands it to the server, which judges it and queues the official, org-funded eval.
        </p>

        <div className="terminal">
          <div className="terminal__bar">
            <span className="terminal__dot" />
            <span className="terminal__dot" />
            <span className="terminal__dot" />
            <span className="terminal__file">arena</span>
          </div>
          <pre>
            <span className="comment"># 1. install the arena CLI</span>
            {"\n"}$ curl -fsSL https://raw.githubusercontent.com/mcclurejt/harness-arena/main/install/install.sh | sh
            {"\n"}
            {"\n"}
            <span className="comment"># 2. authenticate (device-code GitHub login)</span>
            {"\n"}$ arena login
            {"\n"}
            {"\n"}
            <span className="comment"># 3. clone the template repo</span>
            {"\n"}$ arena clone{"                      "}
            <span className="comment"># AGENTS.md / skills/ / agents/</span>
            {"\n"}
            {"\n"}
            <span className="comment"># 4. iterate locally on your own key + harbor</span>
            {"\n"}$ arena run --local --tasks fix-git{"  "}
            <span className="comment"># needs OPENROUTER_API_KEY</span>
            {"\n"}
            {"\n"}
            <span className="comment"># 5. submit — the server judges + queues the scored run</span>
            {"\n"}$ arena submit
            {"\n"}
            {"\n"}
            <span className="comment"># 6. watch the leaderboard</span>
          </pre>
        </div>

        <div style={{ marginTop: 24, display: "flex", gap: 12 }}>
          <Link className="btn btn--indigo" href="/docs/iterate">
            CLI iteration guide →
          </Link>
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
          <Link href="/how-it-works">full pipeline</Link> for how <code>arena submit</code> is
          screened, queued, and scored on org-funded infra.
        </p>
      </section>
    </div>
  );
}
