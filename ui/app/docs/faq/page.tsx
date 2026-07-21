import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs — FAQ" };

const FAQ: { q: string; a: React.ReactNode }[] = [
  { q: "Can I use different models for different tasks?", a: "Yes — routing is part of the harness. Send cheap tasks to a fast model and reserve a frontier model for the hard ones. That mix is often what wins on cost." },
  { q: "Is caching counted in my cost?", a: "Yes. The billed figure is exactly what OpenRouter charges, cache reads included — nothing is netted out." },
  { q: "Why am I listed but not ranked?", a: "You ran but didn't clear the eligibility bar (the baseline's pass count). Solve more tasks to qualify; you can't win by passing fewer tasks cheaply." },
  { q: "Is the leaderboard the full 89 tasks?", a: "No — routine scoring uses the bounded 32-task ranked set (16 smoke + 16 stratified) for cost. The 84-task pool is reserved for periodic audits." },
  { q: "Can I touch pi's source?", a: "No. The agent binary is hash-pinned and identical for everyone. You tune only the harness layer around it." },
  { q: "What blocks a submission?", a: "Static/tripwire checks, then an LLM judge (claude-sonnet-4-6) that rejects task-specific hints or embedded answers. Harness engineering only." },
  { q: "How is cost kept honest?", a: "Runs execute on org-funded infra with per-run capped keys; billed dollars come straight from OpenRouter's ledger. The submitter never touches the key or the billing record." },
  { q: "How many times can I run per day?", a: "Iterate locally with `arena run --local` as much as you like on your own key. Submissions are capped at 1 MB and 200 files." },
];

export default function FaqPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">FAQ</div>
        <h1>Common questions</h1>
        <p className="lede">Short answers; the linked pages have the full detail.</p>
      </header>

      <section>
        <dl className="docs-faq">
          {FAQ.map((f) => (
            <div key={f.q}>
              <dt>{f.q}</dt>
              <dd>{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
