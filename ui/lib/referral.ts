// Referral program logic. Pure functions — no DB, no framework — so it's trivially testable.
// A referral grants extra ITERATION budget (bench runs), never any score advantage.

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
