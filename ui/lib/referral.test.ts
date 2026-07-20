import { test } from "node:test";
import assert from "node:assert/strict";
import { referralCode } from "./referral";

test("referralCode is deterministic and case-insensitive", () => {
  assert.equal(referralCode("octocat"), referralCode("OctoCat"));
});

test("referralCode differs across logins and is 7 chars", () => {
  assert.notEqual(referralCode("octocat"), referralCode("defunkt"));
  assert.equal(referralCode("octocat").length, 7);
});
