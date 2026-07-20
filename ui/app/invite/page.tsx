"use client";
import { useSession, signIn } from "next-auth/react";
import { demoReferralSummary } from "@/lib/referral-demo";
import { referralLink } from "@/lib/referral";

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
    </div>
  );
}
