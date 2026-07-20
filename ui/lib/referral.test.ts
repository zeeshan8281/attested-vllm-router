import { test } from "node:test";
import assert from "node:assert/strict";
import { referralCode, effectiveBudget, type BudgetGrant } from "./referral";

test("referralCode is deterministic and case-insensitive", () => {
  assert.equal(referralCode("octocat"), referralCode("OctoCat"));
});

test("referralCode differs across logins and is 7 chars", () => {
  assert.notEqual(referralCode("octocat"), referralCode("defunkt"));
  assert.equal(referralCode("octocat").length, 7);
});

const g = (o: Partial<BudgetGrant>): BudgetGrant => ({
  source: "referral", smoke_runs: 0, full_credits: 0, expires_at: null, created_at: "2026-01-01", ...o,
});

test("effectiveBudget sums live grants and drops expired ones", () => {
  const b = effectiveBudget([
    g({ source: "base", smoke_runs: 2 }),
    g({ smoke_runs: 2, full_credits: 1, expires_at: "2026-08-01" }),   // live
    g({ smoke_runs: 2, full_credits: 1, expires_at: "2026-06-01" }),   // expired
  ], "2026-07-20");
  assert.equal(b.smokeRunsPerDay, 4);           // 2 base + 2 live referral
  assert.equal(b.fullRunCredits, 1);
  assert.equal(b.fromReferrals.smokeRunsPerDay, 2);
});

test("effectiveBudget applies clawback and never goes negative", () => {
  const b = effectiveBudget([
    g({ smoke_runs: 2 }),
    g({ source: "clawback", smoke_runs: -5 }),
  ], "2026-07-20");
  assert.equal(b.smokeRunsPerDay, 0);
});
