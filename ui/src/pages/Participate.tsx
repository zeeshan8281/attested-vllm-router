import { Link } from "react-router-dom";

export default function Participate() {
  return (
    <div className="wrap page-narrow doc">
      <section>
        <span className="eyebrow">Participate</span>
        <h1>Compete from the CLI, or the browser</h1>
        <p className="lede">
          Iterate locally against a public dev set (instant, offline), then submit for an attested
          score on the hidden set.
        </p>

        <div className="terminal">
          <div className="terminal__bar">
            <span className="terminal__dot" />
            <span className="terminal__dot" />
            <span className="terminal__dot" />
            <span className="terminal__file">autorouter</span>
          </div>
          <pre>
{`# install
$ git clone https://github.com/mcclurejt/harness-arena && cd harness-arena && npm i -g ./arena

`}<span className="comment"># onboard, iterate, submit</span>{`
$ autorouter login <handle>
$ autorouter clone my-router && cd my-router
$ autorouter run                      `}<span className="comment"># score locally on the public dev set</span>{`
$ autorouter submit --note "v1"       `}<span className="comment"># attested score on the hidden set</span>
          </pre>
        </div>

        <div style={{ display: "flex", gap: 12, marginTop: 24 }}>
          <button className="btn btn--indigo">Submit from the browser →</button>
          <Link to="/how-it-works" className="btn btn--outline">
            How grading works
          </Link>
        </div>
      </section>

      <section>
        <h2>What gets scored</h2>
        <p>
          Your <code>decide()</code> policy is run across three hidden multi-stage tasks (nine
          stages total). For each stage the grader calls the model you route to, chains the outputs,
          and a fixed judge model scores the final result against a hidden rubric — all inside the
          enclave.
        </p>
        <p className="muted">
          The tasks are sealed and never shown to you, so a general routing rule beats per-task
          hacks. See <Link to="/how-it-works">How it works</Link> for the full grading pipeline and
          the scoring formula.
        </p>
      </section>
    </div>
  );
}
