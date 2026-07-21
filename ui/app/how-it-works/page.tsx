const MODELS: { slug: string; tier: string; note: string }[] = [
  { slug: "z-ai/glm-5.2", tier: "baseline", note: "the bar to beat" },
  { slug: "deepseek/deepseek-v4-pro", tier: "frontier", note: "deep reasoning, pricier" },
  { slug: "deepseek/deepseek-v4-flash", tier: "fast", note: "cheap, quick turns" },
  { slug: "minimax/minimax-m3", tier: "frontier", note: "long-context coder" },
  { slug: "xiaomi/mimo-v2.5-pro", tier: "frontier", note: "high-effort tasks" },
  { slug: "xiaomi/mimo-v2.5", tier: "mid", note: "balanced cost/quality" },
  { slug: "stepfun/step-3.7-flash", tier: "fast", note: "budget throughput" },
  { slug: "openai/gpt-oss-120b", tier: "open", note: "open-weight generalist" },
];

const STEPS: { title: string; body: string }[] = [
  {
    title: "Iterate locally",
    body: "Install the `arena` CLI, run `arena login`, then `arena clone` the template repo. Tweak your harness — AGENTS.md, skills, agent profiles, config — and run `arena run --local` against a task subset with your own OpenRouter key + harbor. You see pass count and cost in seconds.",
  },
  {
    title: "Submit",
    body: "Run `arena submit`. Your identity is your verified GitHub login from `arena login` — one entry per person, no impersonation. The run is uploaded to the API; there is no PR.",
  },
  {
    title: "API screens it",
    body: "The API runs a tripwire scan and a relaxed LLM judge (Claude Sonnet 4.6) that blocks any task-specific hints or embedded solutions. Harness engineering only — no answers baked in. A clean submission is accepted and queued.",
  },
  {
    title: "Queued + run",
    body: "The accepted run is queued; an EC2 worker picks it up and runs the full terminal_bench suite once on org-funded infra with a capped key. Billed cost is pulled straight from OpenRouter's generation ledger — never self-reported.",
  },
  {
    title: "Results + score",
    body: "The worker writes results to the database: pass count and the billed dollars from the ledger. That dollar figure is your score, and it appears on the leaderboard read live from the DB. Cost is real billed spend — caching included — run on org-funded infra so nobody can fudge it.",
  },
];

export default function HowItWorksPage() {
  return (
    <div className="wrap page-narrow doc">
      <section>
        <div className="eyebrow">The benchmark</div>
        <h1>Make the agent cheaper without making it dumber.</h1>
        <p className="lede">
          Everyone runs the same harness — a vanilla <code>pi</code> CLI on OpenRouter. You may add
          plugins, skills, agent profiles, and config. You may not touch pi&apos;s source. The
          benchmark is Terminal-Bench 2.x: 89 terminal-native tasks — fix a git repo, stand up a
          server, recover a database, and more. The baseline is vanilla pi +{" "}
          <code>moonshotai/kimi-k3</code>. Match or beat its pass count; among those who do, the
          lowest billed spend wins.
        </p>

        <div className="formula">
          score = billed dollars from OpenRouter&apos;s generation ledger
          <div className="params">
            <span>match/beat baseline pass count</span>
            <span>then cheapest wins</span>
            <span>89 tasks · Terminal-Bench 2.x</span>
          </div>
        </div>

        <div className="model-grid">
          {MODELS.map((m) => (
            <div className="model-card" key={m.slug}>
              <div className="model-card__name">○ open · {m.slug}</div>
              <div className="model-card__row">
                <span>tier</span>
                <b>{m.tier}</b>
              </div>
              <div className="model-card__row">
                <span>{m.note}</span>
              </div>
            </div>
          ))}
        </div>

        <p className="muted">
          Nine allowlisted open-weight models. <code>:free</code> variants are banned, and all
          inference must go through the per-run key injected by CI.
        </p>
      </section>

      <section>
        <div className="eyebrow">The pipeline</div>
        <h2>From local tweak to a scored leaderboard run</h2>
        <div className="steps">
          {STEPS.map((s, i) => (
            <div className="step" key={s.title}>
              <div className="step__num">{i + 1}</div>
              <div>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
