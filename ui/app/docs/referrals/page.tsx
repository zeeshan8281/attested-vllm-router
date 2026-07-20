import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Docs — Referrals" };

export default function ReferralsPage() {
  return (
    <>
      <header className="docs-hero">
        <div className="eyebrow">Referrals</div>
        <h1>Invite people, earn iteration budget</h1>
        <p className="lede">
          Bring people into the arena and earn more benchmark runs to tune with. Referrals change
          how much you can <em>experiment</em> — never your score or your rank.
        </p>
      </header>

      <section>
        <h2>How it flows</h2>
        <pre className="docs-diagram">{`
   you share  /join/<code>
        │
        ▼
   friend signs in with GitHub      → referred_by recorded (first-touch, immutable)
        │
        ▼
   friend lands their FIRST         → payout gate: must beat the baseline
   ELIGIBLE submission
        │
        ▼
   you earn budget  (+ smoke runs/day, + full-run credit)   [expires in 30 days]
`}</pre>
      </section>

      <section>
        <h2>What you earn</h2>
        <table className="docs-table">
          <thead><tr><th>Per qualified referral</th><th>Amount</th></tr></thead>
          <tbody>
            <tr><td>Extra smoke runs / day</td><td>+2</td></tr>
            <tr><td>Full-run ($10) credits</td><td>+1</td></tr>
            <tr><td>Expiry</td><td>30 days from earning</td></tr>
            <tr><td>Cap</td><td>Up to 5 qualified referrals pay out</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>The rules that keep it fair</h2>
        <table className="docs-table">
          <thead><tr><th>Rule</th><th>Why</th></tr></thead>
          <tbody>
            <tr><td>Budget only, never score</td><td>You can try more, not win cheaper — the leaderboard stays fair</td></tr>
            <tr><td>Pays out on first <em>eligible</em> submission</td><td>Farming fake referrals would mean building baseline-beating harnesses — more work than just competing</td></tr>
            <tr><td>Verified GitHub identity, no self-referral</td><td>Blocks sockpuppets and reciprocal rings</td></tr>
            <tr><td>Caps + expiry + clawback</td><td>Bounds cost; a referee later voided for cheating reverses the reward</td></tr>
          </tbody>
        </table>
        <p className="muted">Grab your link on the <Link href="/invite">Invite page</Link> once you&apos;re signed in.</p>
      </section>
    </>
  );
}
