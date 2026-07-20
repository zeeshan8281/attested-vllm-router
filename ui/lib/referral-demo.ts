import { referralCode, effectiveBudget, REWARD, type BudgetGrant, type ReferralSummary } from "./referral";

// Demo referral state for a login, so the Invite panel works before the DB is wired (mirrors
// the demo.ts pattern). Deterministic per login so a given user always sees the same numbers.
export function demoReferralSummary(login: string, now: string): ReferralSummary {
  // Seed a few referral outcomes off the login so different users show different-but-stable stats.
  const seed = [...login].reduce((a, c) => a + c.charCodeAt(0), 0);
  const qualified = seed % 4;             // 0..3 qualified referrals
  const pendingCount = seed % 3;          // 0..2 still pending

  const base: BudgetGrant = { source: "base", smoke_runs: 2, full_credits: 0, expires_at: null, created_at: now };
  const grants: BudgetGrant[] = [base];
  for (let i = 0; i < qualified; i++) {
    grants.push({
      source: "referral",
      smoke_runs: REWARD.smokeRunsPerDay,
      full_credits: REWARD.fullRunCredits,
      expires_at: null,
      created_at: now,
    });
  }

  return {
    code: referralCode(login),
    invited: qualified + pendingCount,
    qualified,
    cappedAt: REWARD.maxQualifiedReferrals,
    budget: effectiveBudget(grants, now),
    pending: Array.from({ length: pendingCount }, (_, i) => ({ referee: `pending-${i + 1}` })),
  };
}
