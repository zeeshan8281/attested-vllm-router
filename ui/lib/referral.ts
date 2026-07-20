// Referral program logic. Pure functions — no DB, no framework — so it's trivially testable.
// A referral grants extra ITERATION budget (bench runs), never any score advantage.

export type GrantSource = "base" | "referral" | "admin" | "clawback";

// Append-only budget ledger. Effective budget = sum of non-expired grants per kind.
export interface BudgetGrant {
  source: GrantSource;
  smoke_runs: number;      // per-day smoke allowance delta
  full_credits: number;    // one-off scored-run credits
  expires_at: string | null; // ISO; null = never
  created_at: string;
}

export interface Budget {
  smokeRunsPerDay: number;
  fullRunCredits: number;
  fromReferrals: { smokeRunsPerDay: number; fullRunCredits: number };
}

// Sum the ledger as of `now` (ISO), dropping expired grants. Clawbacks are negative grants.
export function effectiveBudget(grants: BudgetGrant[], now: string): Budget {
  const live = grants.filter((g) => !g.expires_at || g.expires_at > now);
  const sum = (f: (g: BudgetGrant) => number) => live.reduce((a, g) => a + f(g), 0);
  const ref = live.filter((g) => g.source === "referral");
  return {
    smokeRunsPerDay: Math.max(0, sum((g) => g.smoke_runs)),
    fullRunCredits: Math.max(0, sum((g) => g.full_credits)),
    fromReferrals: {
      smokeRunsPerDay: ref.reduce((a, g) => a + g.smoke_runs, 0),
      fullRunCredits: ref.reduce((a, g) => a + g.full_credits, 0),
    },
  };
}

// Reward per QUALIFIED referral (referee's first eligible submission). Referrer-only.
// Grants expire so unused budget doesn't accumulate; a per-referrer cap bounds org cost.
export const REWARD = {
  smokeRunsPerDay: 2,   // +2 smoke runs/day on top of the base 2
  fullRunCredits: 1,    // +1 scored $10 run credit
  expiryDays: 30,       // use-it-or-lose-it window
  maxQualifiedReferrals: 5, // cap: rewards beyond this don't pay out
} as const;

// Deterministic short code from a GitHub login. Opaque enough not to be trivially enumerable,
// stable so a user's invite link never changes. ponytail: djb2 is plenty for a public code.
export function referralCode(login: string): string {
  let h = 5381;
  for (const ch of login.toLowerCase()) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return h.toString(36).padStart(7, "0").slice(-7);
}
