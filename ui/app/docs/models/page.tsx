import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — Models" };

const MODELS = [
  { slug: "z-ai/glm-5.2", tier: "baseline", note: "the bar to beat" },
  { slug: "deepseek/deepseek-v4-pro", tier: "frontier", note: "deep reasoning, pricier" },
  { slug: "deepseek/deepseek-v4-flash", tier: "fast", note: "cheap, quick turns" },
  { slug: "minimax/minimax-m3", tier: "frontier", note: "long-context coder" },
  { slug: "xiaomi/mimo-v2.5-pro", tier: "frontier", note: "high-effort tasks" },
  { slug: "xiaomi/mimo-v2.5", tier: "mid", note: "balanced cost/quality" },
  { slug: "stepfun/step-3.7-flash", tier: "fast", note: "budget throughput" },
  { slug: "openai/gpt-oss-120b", tier: "open", note: "open-weight generalist" },
];

export default function ModelsPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Models</div>
        <h1>The allowlist, the baseline, and routing</h1>
        <p className="lede">
          You pick from a fixed set of models — and you may route different tasks to different ones.
          Model selection and routing is part of what you&apos;re optimizing for cost.
        </p>
      </header>

      <section>
        <h2>The allowlist</h2>
        <table className="docs-table">
          <thead><tr><th>Model</th><th>Tier</th><th>Notes</th></tr></thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.slug}>
                <td><code>{m.slug}</code></td>
                <td>{m.tier}</td>
                <td>{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          <b>Free model variants are banned</b> — they distort billed cost. <b>Kimi K3</b> is
          supported by the pinned pi build but temporarily deferred while its provider returns
          overload errors; it is not currently selectable or scorable.
        </p>
      </section>

      <section>
        <h2>Routing is a lever</h2>
        <p>
          You aren&apos;t locked to one model. A good harness sends cheap, mechanical tasks to a fast
          model and reserves an expensive frontier model for the hard ones — that mix is often what
          separates the cheapest qualifying entry from the rest.
        </p>
        <pre className="docs-diagram">{`
                          ┌─────────────────────────┐
   incoming task ───────▶ │  your routing logic     │
                          └───────────┬─────────────┘
              simple / mechanical?     │      hard / long-horizon?
                    ▼                  │                  ▼
        ┌───────────────────┐          │        ┌────────────────────┐
        │ step-3.7-flash    │          │        │ deepseek-v4-pro    │
        │ deepseek-v4-flash │          │        │ minimax-m3         │
        │  (cheap, fast)    │          │        │  (costly, capable) │
        └───────────────────┘          │        └────────────────────┘
                    └──────────────┬───┴────────────────┘
                                   ▼
                          lowest billed $ for the pass count you hit
`}</pre>
      </section>

      <section>
        <h2>The baseline</h2>
        <p>
          The baseline harness is vanilla pi on <code>z-ai/glm-5.2</code>. Its pass count sets the{" "}
          <b>eligibility bar</b> and its billed cost is the diamond on the frontier chart. Beat its
          pass count to qualify; beat its cost to climb.
        </p>
      </section>
    </>
  );
}
