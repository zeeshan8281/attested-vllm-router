"use client";
import { useState } from "react";
import { useSession, signIn } from "next-auth/react";
import { demoReferralSummary } from "@/lib/referral-demo";
import { referralLink } from "@/lib/referral";

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="invite-link">
      <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      <button
        className="btn btn--default"
        onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {}
        }}
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}

export default function InvitePage() {
  const { data: session, status } = useSession();
  const login = (session?.user as { login?: string } | undefined)?.login;

  if (status === "loading") return <div className="wrap page-narrow"><p className="muted">Loading…</p></div>;

  if (!login) {
    return (
      <div className="wrap page-narrow">
        <h1>Invite &amp; earn budget</h1>
        <p className="lede">Refer people to Harness Arena and earn extra iteration budget. Sign in to get your link.</p>
        <button className="btn btn--default" onClick={() => signIn("github")}>Sign in with GitHub</button>
      </div>
    );
  }

  const now = new Date().toISOString();
  const summary = demoReferralSummary(login, now);
  const link = typeof window !== "undefined" ? referralLink(login, window.location.origin) : "";

  return (
    <div className="wrap page-narrow invite">
      <div className="eyebrow">Invite &amp; earn</div>
      <h1>Bring people in, earn optimization budget</h1>
      <p className="lede">
        Every person you refer who lands their first qualifying submission earns you more benchmark
        runs to tune with. It never changes your score — only how much you can experiment.
      </p>

      <h3 className="invite-h">Your invite link</h3>
      <CopyLink link={link} />

      <div className="statcards" style={{ marginTop: 24 }}>
        <div className="statcard"><span className="statcard__n">{summary.invited}</span><span className="statcard__l">people invited</span></div>
        <div className="statcard"><span className="statcard__n">{summary.qualified}</span><span className="statcard__l">qualified referrals</span></div>
        <div className="statcard"><span className="statcard__n">{summary.qualified}/{summary.cappedAt}</span><span className="statcard__l">toward the cap</span></div>
      </div>

      <h3 className="invite-h">Your current budget</h3>
      <table className="docs-table">
        <thead><tr><th>Resource</th><th>Total</th><th>From referrals</th></tr></thead>
        <tbody>
          <tr>
            <td>Smoke runs / day</td>
            <td>{summary.budget.smokeRunsPerDay}</td>
            <td className="metric-strong">+{summary.budget.fromReferrals.smokeRunsPerDay}</td>
          </tr>
          <tr>
            <td>Full-run credits</td>
            <td>{summary.budget.fullRunCredits}</td>
            <td className="metric-strong">+{summary.budget.fromReferrals.fullRunCredits}</td>
          </tr>
        </tbody>
      </table>
      <p className="muted" style={{ marginTop: 8 }}>
        Referral budget expires 30 days after it&apos;s earned, and pays out only when a referee
        lands their first submission that beats the baseline. It never affects your rank.
      </p>
    </div>
  );
}
