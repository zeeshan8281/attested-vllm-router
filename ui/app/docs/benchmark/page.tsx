import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — The benchmark" };

const SMOKE = ["fix-git", "git-leak-recovery", "pypi-server", "kv-store-grpc", "write-compressor",
  "nginx-request-logging", "configure-git-webserver", "modernize-scientific-stack", "sanitize-git-repo",
  "password-recovery", "query-optimize", "custom-memory-heap-crash", "db-wal-recovery",
  "model-extraction-relu-logits", "regex-log", "pytorch-model-cli"];

const RANKED_EXTRA = ["cobol-modernization", "caffe-cifar-10", "constraints-scheduling", "extract-elf",
  "headless-terminal", "largest-eigenval", "multi-source-data-merger", "openssl-selfsigned-cert",
  "pytorch-model-recovery", "qemu-startup", "cancel-async-tasks", "fix-code-vulnerability",
  "llm-inference-batching-scheduler", "make-mips-interpreter", "protein-assembly", "sparql-university"];

export default function BenchmarkPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">The benchmark</div>
        <h1>Terminal-Bench 2.1 &amp; the bounded protocol</h1>
        <p className="lede">
          The tasks are terminal-native and pass/fail. Routine scoring runs a bounded, stratified
          subset — not all 89 tasks every time — for cost. Here&apos;s exactly how the pool is split.
        </p>
      </header>

      <section>
        <h2>What a task looks like</h2>
        <p>
          Each task drops the agent into a Docker container with a real problem — fix a broken git
          repo, stand up a gRPC server, recover a corrupted database write-ahead log, modernize a
          COBOL program — and an <b>oracle check</b> that verifies the final system state. Scoring is{" "}
          <b>binary</b>: the oracle passes or it doesn&apos;t. No partial credit.
        </p>
      </section>

      <section>
        <h2>The four stages of the pool</h2>
        <table className="docs-table">
          <thead><tr><th>Stage</th><th>Tasks</th><th>Trials</th><th>Purpose</th></tr></thead>
          <tbody>
            <tr><td>Canary preflight</td><td>4</td><td>1</td><td>One-eighth-scale paid check, easy→hard</td></tr>
            <tr><td>Smoke gate</td><td>16</td><td>3 (median)</td><td>Cheap pass/cost signal; gates the full run</td></tr>
            <tr><td>Ranked (&ldquo;full&rdquo;) run</td><td>32 = 16 smoke + 16 stratified</td><td>1</td><td>The scored run behind the leaderboard</td></tr>
            <tr><td>Audit pool</td><td>84 (modality-neutral)</td><td>—</td><td>Periodic integrity audits, not routine scoring</td></tr>
          </tbody>
        </table>
        <pre className="docs-diagram">{`
   Terminal-Bench 2.1 dataset  (~89 tasks)
   │
   ├─▶ 84-task modality-neutral pool ──────────────▶ periodic AUDITS (catch overfitting)
   │
   └─▶ bounded scoring protocol
         ┌────────────┐   gate   ┌─────────────────────────────┐
         │ smoke: 16  │ ───────▶ │ ranked: 32 (16 smoke + 16)  │ ──▶ billed $ = score
         └────────────┘          └─────────────────────────────┘
              median-of-3               one trial
`}</pre>
        <p className="muted">
          Why a subset: a difficulty-stratified slice reproduces the full-benchmark <em>ranking</em>{" "}
          at a fraction of the cost. Absolute pass-rates shift on a subset, but who-beats-whom is
          stable — which is all a leaderboard needs. The 84-task pool stays in reserve so anyone who
          overfits the fixed 32 gets caught on audit.
        </p>
      </section>

      <section>
        <h2>The smoke set (16)</h2>
        <ul className="docs-models">{SMOKE.map((t) => <li key={t}><code>{t}</code></li>)}</ul>
      </section>

      <section>
        <h2>The 16 stratified additions (→ 32 ranked)</h2>
        <ul className="docs-models">{RANKED_EXTRA.map((t) => <li key={t}><code>{t}</code></li>)}</ul>
      </section>
    </>
  );
}
