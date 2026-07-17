import { fetchLeaderboard, usd } from "@/lib/arena";
import Leaderboard from "@/components/Leaderboard";
import BelowBar from "@/components/BelowBar";
import Frontier from "@/components/Frontier";
import HowItWorks from "@/components/HowItWorks";

// Always fresh off the DB (or committed JSON) — gameplan #2/#3.
export const dynamic = "force-dynamic";

export default async function Home() {
  const lb = await fetchLeaderboard();
  const best = lb?.ranked[0]; // ranked = cheapest-qualifying first
  const saved = best && lb?.baseline ? lb.baseline.cost_usd - best.cost_usd : null;

  return (
    <div className="wrap">
      <div className="home-head">
        <span className="eyebrow">Harness-efficiency benchmark · Terminal-Bench 2.x</span>
        <h1>Can your harness ship it for less?</h1>
        <p className="subheader">
          Everyone runs the same agent — a vanilla <code>pi</code> CLI on OpenRouter. Tune the
          harness, not the model, to solve 89 terminal tasks for the fewest billed dollars. Match the
          GLM&nbsp;5.2 baseline&apos;s pass count, then <b>cheapest wins</b> — and every dollar is
          real, pulled from OpenRouter&apos;s generation ledger.
        </p>
      </div>

      {lb?.baseline && (
        <p className="muted" style={{ marginBottom: 16 }}>
          Baseline (vanilla pi + GLM 5.2): <b>{lb.baseline.pass}</b> passed at{" "}
          <b>${lb.baseline.cost_usd.toFixed(4)}</b> ·{" "}
          <span title="Minimum tasks you must pass to qualify for the leaderboard — frozen at the baseline's pass count." style={{ borderBottom: "1px dotted currentColor", cursor: "help" }}>
            eligibility bar
          </span>{" "}
          <b>{lb.eligibility_bar}</b> passed.
        </p>
      )}

      {best && (
        <div className="statcards" style={{ marginBottom: 28 }}>
          <div className="statcard"><span className="statcard__n">{usd(best.cost_usd)}</span><span className="statcard__l">cheapest qualifying · {best.participant}</span></div>
          <div className="statcard"><span className="statcard__n">{best.pass}</span><span className="statcard__l">tasks passed</span></div>
          {saved != null && saved > 0 && (
            <div className="statcard"><span className="statcard__n">{usd(saved)}</span><span className="statcard__l">under baseline</span></div>
          )}
          <div className="statcard"><span className="statcard__n">{(lb?.ranked.length ?? 0) + (lb?.below_bar.length ?? 0)}</span><span className="statcard__l">harnesses submitted</span></div>
        </div>
      )}

      {lb && (lb.ranked.length + lb.below_bar.length) > 0 && (
        <section className="fr-wrap">
          <div className="fr-head">
            <h2>Cost vs. tasks passed</h2>
            <span className="legend"><i className="dot pass" /> qualified <i className="dot fail" /> below bar · dashed line = efficient frontier</span>
          </div>
          <Frontier lb={lb} />
          <p className="fr-caption">
            The ◆ marks the GLM&nbsp;5.2 baseline. The dashed line is the efficient frontier — the
            cheapest harness at each pass count. Anything down and to the right of it is a better deal.
          </p>
        </section>
      )}

      <Leaderboard rows={lb?.ranked ?? []} />

      {lb && <BelowBar rows={lb.below_bar} bar={lb.eligibility_bar} />}

      <HowItWorks />
    </div>
  );
}
