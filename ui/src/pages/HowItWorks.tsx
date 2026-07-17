const MODELS = [
  { name: "llama-3.2-3b", tier: "tiny", cost: "$0.002" },
  { name: "qwen2.5-7b", tier: "small", cost: "$0.004" },
  { name: "mistral-small-24b", tier: "mid", cost: "$0.008" },
  { name: "qwen3-coder", tier: "code", cost: "$0.012" },
  { name: "llama-3.3-70b", tier: "large", cost: "$0.02" },
];

const STEPS = [
  {
    t: "Sandbox",
    d: "Your decide() runs under SES capability isolation in a worker thread inside the grader enclave — no fetch / fs / process, so it can't read or leak the hidden tasks, and a hang is killed by a timeout.",
  },
  {
    t: "Live run + judge",
    d: "For each stage the grader calls your chosen model for real (OpenRouter), chains the outputs, then a fixed judge model scores the final result against a hidden rubric — all inside the enclave.",
  },
  {
    t: "Hidden tasks",
    d: "The tasks and rubrics are sealed (KMS-encrypted, decrypt only in the enclave). You never see them, so you can't overfit — write a general routing rule, not per-task hacks.",
  },
  {
    t: "Attested score",
    d: "The grader signs { policy_hash, eval_set_hash, results_root, score } with a KMS-derived key that only exists inside the measured image. Recover the signer with ethers.verifyMessage — it matches the grader's on-chain derived address.",
  },
  {
    t: "Verified identity",
    d: "Web submissions are gated behind Sign in with GitHub — your score is tied to your verified GitHub login, so nobody can claim the board as you.",
  },
];

export default function HowItWorks() {
  return (
    <div className="wrap page-narrow doc">
      <section>
        <span className="eyebrow">The benchmark</span>
        <h1>Route smart, spend little — across open models</h1>
        <p className="lede">
          Tasks are multi-stage (plan → implement → test → review). You route each stage and how
          (single, confidence-escalate, ratings, remom). Every model is open-source and free to
          call, so the game is quality vs compute.
        </p>
        <div className="formula">
          score = mean(quality) − λ·mean(cost)
          <div className="params">
            <span>λ cost = 8</span>
            <span>confidence threshold = 0.6</span>
            <span>3 hidden tasks · 9 stages</span>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 20 }}>
          Price / call is a compute-cost proxy — a bigger, stronger model costs more. The winning
          move is to solve each stage on the smallest model that's good enough, and escalate to a
          bigger one only when the quality gain beats the compute it costs.
        </p>
        <div className="model-grid">
          {MODELS.map((m) => (
            <div className="model-card" key={m.name}>
              <div className="model-card__name">○ open · {m.name}</div>
              <div className="model-card__row">
                <span>tier</span>
                <b>{m.tier}</b>
              </div>
              <div className="model-card__row">
                <span>compute / call</span>
                <b>{m.cost}</b>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <span className="eyebrow">How grading works</span>
        <h2>Sandboxed, hidden, and signed</h2>
        <div className="steps">
          {STEPS.map((s, i) => (
            <div className="step" key={s.t}>
              <div className="step__num">{i + 1}</div>
              <div>
                <h3>{s.t}</h3>
                <p>{s.d}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
