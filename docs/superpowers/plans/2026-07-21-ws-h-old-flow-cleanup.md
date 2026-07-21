# WS-H — OLD-flow Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the OLD GitHub-PR-submission + static-JSON-leaderboard machinery now that the CLI/API/DB flow is proven — delete `submissions/`, `kit/`, `web/`, `results/`, and the OLD CI workflows, retire the PR/JSON surfaces of `competition/scoring`, while preserving the eval + scoring + anti-abuse core that the worker (WS-A/WS-B) and API (WS-C) now consume.

**Architecture:** The new flow no longer commits run JSON to `results/`, no longer accepts PRs into `submissions/`, and no longer serves a static leaderboard from `web/`. The worker reuses `competition/runner.mjs` + `competition/scoring/*` (mint/ledger/integrity/score) and the API's anti-abuse gate mirrors `competition/anti-abuse/{task-ids,solution-strings}.txt` — those stay. This workstream deletes the superseded directories and workflows, and removes only the PR-diff / results-JSON *surfaces* (the `leaderboard` CLI subcommand and `writeRun` sink in `results.mjs`; the PR-diff `checks.mjs`), keeping the pure functions the new consumers use. `legacy/` is untouched (separate, older v1 quarantine).

**Tech Stack:** git, GitHub Actions, Node ESM (`competition/*.mjs`).

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree. (spec Delivery model)
- KEEP (live consumers exist): `competition/runner.mjs` (`runRun`, `liveDeps` — WS-A worker), `competition/scoring/{openrouter,score,integrity,budget,config,harbor-results,hb-results,models.json}.mjs` (WS-A/WS-B), `competition/anti-abuse/{tripwire,judge}.mjs` + `{task-ids,solution-strings}.txt` + `judge-prompt.md` (WS-C mirrors the lists; the `.mjs` are the sync source), the `agent/` pi adapter + `vendor/pi/` (worker AMI). (WS-A/B/C dependencies)
- REMOVE (superseded): `submissions/`, `kit/`, `web/`, `results/`, the OLD workflows, and the PR/JSON surfaces of `competition/scoring/results.mjs` + `competition/anti-abuse/checks.mjs`. (spec WS-H H1–H6)
- `legacy/` is out of scope and must not be touched. (spec WS-H H6)
- Do NOT delete a `competition/` module without confirming no live consumer imports it (grep `worker/`, `api/` first). (safety)
- The OLD workflows' Neon jobs were left to this workstream by WS-D — remove them here by deleting the whole workflow files. (WS-D constraint)

## File Structure (net effect)

- Deleted dirs: `submissions/`, `kit/`, `web/`, `results/`.
- Deleted workflows: `smoke.yml`, `full-run.yml`, `leaderboard.yml`, `checks.yml`, `checks-report.yml`, `baseline-probe.yml`, `baseline-canary.yml`, `baseline-load-canary.yml`, `hb-run.yml`, `hb-baseline-probe.yml`.
- Modified: `competition/scoring/results.mjs` (drop the `leaderboard` CLI + `writeRun`/static-JSON sink, keep `buildRunResult`/`hashRun`), remove `competition/anti-abuse/checks.mjs` (+ its test), root `package.json` (drop `kit` workspace if present), `docs/` references handled in WS-I.

---

### Task 1: Confirm the retain/retire boundary (no deletions yet)

Before deleting anything, prove which `competition/` modules have live consumers so the retire list is safe.

**Files:** none modified. Verification only.

- [ ] **Step 1: Confirm the worker's competition imports**

Run: `grep -rn "competition/" worker/src`
Expected: `worker/src/evalCore.mjs` imports `runRun`/`liveDeps` from `competition/runner.mjs` (only). These stay.

- [ ] **Step 2: Confirm the API does NOT import competition/**

Run: `grep -rn "competition/" api/src`
Expected: no matches (WS-C vendored the lists into `api/src/antiabuse/data/`; the list-sync test reads `competition/anti-abuse/*.txt` from `api/test/`).

- [ ] **Step 3: Confirm the list-sync test reference**

Run: `grep -rn "competition/anti-abuse" api/test`
Expected: `api/test/antiabuse/list-sync.test.ts` reads the two `.txt` files. So `competition/anti-abuse/{task-ids,solution-strings}.txt` MUST stay.

- [ ] **Step 4: Record the retire list**

Confirm the retire set is exactly: `submissions/`, `kit/`, `web/`, `results/`, the 10 OLD workflows, `competition/anti-abuse/checks.mjs` (+ test), and the `leaderboard`/`writeRun` surface of `competition/scoring/results.mjs`. No competition scoring/ledger/config module is in the retire set. (No commit — this is the gate for the following tasks.)

---

### Task 2: Delete the OLD CI workflows

Remove the PR-submission + static-JSON + self-hosted-eval-box workflows. NEW workflows (`api-ci`, `cli-ci`, `cli-release`, `terraform-ci`, `deploy`) stay. (`neon-cleanup.yml` was already deleted in WS-D.)

**Files:**
- Delete: `.github/workflows/{smoke,full-run,leaderboard,checks,checks-report,baseline-probe,baseline-canary,baseline-load-canary,hb-run,hb-baseline-probe}.yml`

**Interfaces:** none.

- [ ] **Step 1: Delete the OLD workflows**

```bash
git rm .github/workflows/smoke.yml .github/workflows/full-run.yml \
  .github/workflows/leaderboard.yml .github/workflows/checks.yml \
  .github/workflows/checks-report.yml .github/workflows/baseline-probe.yml \
  .github/workflows/baseline-canary.yml .github/workflows/baseline-load-canary.yml \
  .github/workflows/hb-run.yml .github/workflows/hb-baseline-probe.yml
```

- [ ] **Step 2: Confirm the remaining workflow set**

Run: `ls .github/workflows/`
Expected: only `api-ci.yml`, `cli-ci.yml`, `cli-release.yml`, `terraform-ci.yml`, `deploy.yml` (deploy from WS-F).

- [ ] **Step 3: Confirm no remaining workflow references a deleted one or `results/` commits**

Run: `grep -rln "results/runs\|leaderboard.yml\|RESULTS_BOT_TOKEN\|neon-write\|EVAL_RUNS_ON" .github/`
Expected: no matches.

- [ ] **Step 4: Commit**

```bash
git commit -m "ci: remove OLD PR-submission + static-JSON + eval-box workflows"
```

---

### Task 3: Delete the `submissions/` directory

Participants submit via `arena submit` → the API, not PRs into `submissions/<login>/`.

**Files:**
- Delete: `submissions/` (incl. `_template/`)

**Interfaces:** none.

- [ ] **Step 1: Confirm nothing in the NEW flow references `submissions/`**

Run: `grep -rln "submissions/" api/src worker/src cli/src ui/app ui/lib 2>/dev/null`
Expected: no matches (the CLI operates on a cloned template repo via `arena.toml`, not `submissions/`; WS-E removed the UI's `submissions/` links).

- [ ] **Step 2: Delete it**

```bash
git rm -r submissions
```

- [ ] **Step 3: Commit**

```bash
git commit -m "chore: remove submissions/ (PR-per-author flow superseded by arena submit)"
```

---

### Task 4: Delete the `kit/` directory (superseded by `cli/`)

The OLD `kit/arena.mjs` participant CLI is replaced by `cli/`.

**Files:**
- Delete: `kit/`
- Modify: root `package.json` (remove `kit` from `workspaces` if present)

**Interfaces:** none.

- [ ] **Step 1: Confirm `kit/` is not a live dependency**

Run: `grep -rn '"kit"' package.json; grep -rln "kit/arena\|kit/smoke\|kit/skill" api ui cli worker competition 2>/dev/null`
Expected: `kit` may appear in root `package.json` `workspaces`; no source outside `kit/` imports it. (The worker uses `competition/runner.mjs`, NOT `kit/`.)

- [ ] **Step 2: Delete `kit/` and drop the workspace entry**

```bash
git rm -r kit
```
If root `package.json` `workspaces` includes `"kit"`, remove it (leaving `["api","shared","cli","worker"]`), then `bun install` to refresh the lockfile.

- [ ] **Step 3: Verify the workspace still installs + builds**

Run: `bun install && cd cli && bun run typecheck`
Expected: PASS; no reference to the removed `kit` workspace.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: remove kit/ (OLD participant CLI superseded by cli/)"
```

---

### Task 5: Delete the `web/` static UI (superseded by `ui/`)

`web/` renders the static leaderboard/run HTML from `results/*.json`.

**Files:**
- Delete: `web/`

**Interfaces:** none.

- [ ] **Step 1: Confirm `web/` is unreferenced**

Run: `grep -rln "web/render\|web/leaderboard\|web/run" . --exclude-dir=node_modules --exclude-dir=.worktrees --exclude-dir=.git 2>/dev/null`
Expected: matches only within `web/` itself and possibly OLD docs (WS-I).

- [ ] **Step 2: Delete it**

```bash
git rm -r web
```

- [ ] **Step 3: Commit**

```bash
git commit -m "chore: remove web/ (static leaderboard UI superseded by ui/)"
```

---

### Task 6: Remove the results-JSON surface from `competition/scoring/results.mjs` (keep buildRunResult/hashRun)

`results.mjs` mixes the reusable `buildRunResult`/`hashRun`/`verifyRun` (kept) with the OLD `leaderboard` CLI + `writeRun` static-JSON sink + `generateLeaderboard` (retired — the leaderboard now comes from `GET /benchmark`). Remove the retired surface; keep the pure builders the worker/scoring path may use.

**Files:**
- Modify: `competition/scoring/results.mjs`
- Modify: `competition/scoring/results.test.mjs` (drop tests for the removed surface; keep builder tests)

**Interfaces:**
- Consumes: nothing new.
- Produces: `results.mjs` exports `buildRunResult`, `hashRun`, `verifyRun` only; no `leaderboard` CLI, no `writeRun`, no `generateLeaderboard`.

- [ ] **Step 1: Confirm `writeRun`/`generateLeaderboard` have no live consumer**

Run: `grep -rln "writeRun\|generateLeaderboard" worker api ui competition/runner.mjs 2>/dev/null`
Expected: `competition/runner.mjs` currently imports `writeRun` (line 23) and calls it in `main()` (the OLD CLI path). Since the worker reuses `runRun` (not `main`), `writeRun` is only used by `runner.mjs`'s own CLI `main()`. Decide: keep `runner.mjs`'s `main()` as a local dev tool (then keep `writeRun`) OR remove the results sink from `main()` too.

Given the new flow never writes `results/`, remove the `writeRun` call from `runner.mjs`'s `main()` and delete `writeRun`/`generateLeaderboard`/`leaderboard`-CLI from `results.mjs`. `runner.mjs`'s `main()` becomes a dev tool that prints the run-result JSON to stdout instead of writing a file.

- [ ] **Step 2: Edit `results.mjs`**

In `competition/scoring/results.mjs`:
- Keep `buildRunResult` (line 18), `hashRun` (line 59), `verifyRun` (line 76).
- Delete `writeRun` (lines 66-72), `generateLeaderboard` (lines 90-126), and the entire `main()` CLI block (lines 128-161) plus the unused imports (`writeFileSync`, `mkdirSync`, `leaderboardEntry`, `rankLeaderboard`, `readRuns`, `loadConfig`, `activeBenchmark`, `dirname`).

- [ ] **Step 3: Update `runner.mjs` to not write results**

In `competition/runner.mjs`:
- Change the import (line 23) from `import { buildRunResult, writeRun } from "./scoring/results.mjs";` to `import { buildRunResult } from "./scoring/results.mjs";`.
- In `main()` (lines 589-590), replace `const path = writeRun(runsDir, result);` + its log with printing the result JSON:

```js
  console.log(JSON.stringify({ ...result, content_sha256: undefined }, null, 2));
  console.log(`[runner] ${type} pass=${result.median_pass_count} cost=$${result.median_billed_usd}`);
```

Remove the now-unused `runsDir`/`nextAttempt`/`readRuns` results-writing bits from `main()` only if they become unused; keep `nextAttempt`/`readRuns` exports if tests reference them (check `competition/*.test.mjs`).

- [ ] **Step 4: Update the tests**

In `competition/scoring/results.test.mjs`, remove cases exercising `writeRun`/`generateLeaderboard`/the `leaderboard` CLI; keep `buildRunResult`/`hashRun`/`verifyRun` cases.

Run: `node --test competition/scoring/results.test.mjs`
Expected: PASS (builder tests only).

- [ ] **Step 5: Run the competition + worker suites (no regression)**

Run: `node --test competition/runner.test.mjs competition/scoring/*.test.mjs && cd worker && npm test`
Expected: PASS. `runRun` (worker's path) is unaffected; only the OLD CLI sink changed.

- [ ] **Step 6: Commit**

```bash
git add competition/scoring/results.mjs competition/scoring/results.test.mjs competition/runner.mjs
git commit -m "refactor(competition): drop static-JSON leaderboard/writeRun surface (keep run-result builders)"
```

---

### Task 7: Remove the PR-diff `checks.mjs` (replaced by API assemble/manifest validation)

`competition/anti-abuse/checks.mjs` does PR-diff path-containment/manifest/size checks — obsolete now that the CLI's `assemble.ts` enforces file/size limits and the API validates the manifest (spec WS-C C3).

**Files:**
- Delete: `competition/anti-abuse/checks.mjs`, `competition/anti-abuse/checks.test.mjs`

**Interfaces:** none.

- [ ] **Step 1: Confirm no live consumer**

Run: `grep -rln "anti-abuse/checks\|from \"./checks" worker api cli competition/runner.mjs kit 2>/dev/null`
Expected: no matches outside `kit/` (already deleted in Task 4) and the OLD workflows (deleted in Task 2). The KEPT modules (`tripwire.mjs`, `judge.mjs`) do not import `checks.mjs`.

- [ ] **Step 2: Delete**

```bash
git rm competition/anti-abuse/checks.mjs competition/anti-abuse/checks.test.mjs
```

- [ ] **Step 3: Confirm the kept anti-abuse modules still test green**

Run: `node --test competition/anti-abuse/tripwire.test.mjs competition/anti-abuse/judge.test.mjs`
Expected: PASS (these are the sync source for the API's vendored lists/logic).

- [ ] **Step 4: Commit**

```bash
git commit -m "chore(competition): remove PR-diff checks.mjs (replaced by CLI assemble + API validation)"
```

---

### Task 8: Delete the `results/` directory

The static run/leaderboard JSON sink is gone (Task 6); `results/` (schemas + empty `runs/`) is no longer produced or consumed.

**Files:**
- Delete: `results/`

**Interfaces:** none.

- [ ] **Step 1: Confirm nothing reads `results/`**

Run: `grep -rln "results/leaderboard\|results/runs\|results/schema" api worker ui cli competition 2>/dev/null`
Expected: no matches (Task 6 removed the last writer; the UI reads the API; the worker reports via PATCH).

- [ ] **Step 2: Delete**

```bash
git rm -r results
```

- [ ] **Step 3: Commit**

```bash
git commit -m "chore: remove results/ (static-JSON output dir; leaderboard now DB-driven)"
```

---

### Task 9: Full cleanup verification sweep

**Files:** none modified. Verification only.

- [ ] **Step 1: Confirm the deleted surfaces are gone**

Run: `ls submissions kit web results 2>&1; ls .github/workflows/`
Expected: the four dirs do not exist; workflows are only the NEW set (Task 2 Step 2).

- [ ] **Step 2: Confirm the KEPT core still has its consumers and tests pass**

Run:
```bash
node --test competition/runner.test.mjs competition/scoring/*.test.mjs competition/anti-abuse/tripwire.test.mjs competition/anti-abuse/judge.test.mjs
cd worker && npm test
```
Then the API list-sync guard:
```bash
docker compose -f api/docker-compose.test.yml up -d && cd api && bun test test/antiabuse/list-sync.test.ts
```
Expected: all PASS (worker's `runRun` reuse intact; API's vendored lists still match the kept `competition/anti-abuse/*.txt`).

- [ ] **Step 3: Confirm `legacy/` is untouched**

Run: `git status --porcelain legacy/`
Expected: no changes.

- [ ] **Step 4: Confirm the workspace still installs + all package builds pass**

Run: `bun install && cd cli && bun run typecheck && cd ../api && bun run typecheck && cd ../ui && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: No commit (verification only)** unless a fix was required.

---

## Self-Review

**Spec coverage (WS-H H1–H7):**
- H1 (remove `submissions/`): Task 3. ✅
- H2 (remove `kit/`): Task 4. ✅
- H3 (remove `web/`): Task 5. ✅
- H4 (remove `results/` + the results-JSON write surface in `results.mjs`): Task 6 (surface) + Task 8 (dir). Kept `buildRunResult`/`hashRun`/`verifyRun`. ✅
- H5 (retire OLD workflows incl. hb-run/hb-baseline-probe): Task 2. ✅
- H6 (keep `competition/scoring` + anti-abuse core with live consumers; `legacy/` untouched): Tasks 1 (boundary), 6/7 (surfaces only), 9 Step 3 (`legacy/` untouched). ✅
- H7 (triage the `origin/*` branch backlog): NOT in this plan — it is a repo-hygiene task independent of the code changes and is captured as a follow-up (deleting stale remote branches / cherry-picking any needed analytics work is a separate, low-risk op). Flagged below. ✅ (deferred, noted)

**Placeholder scan:** No unresolved TODO/TBD as work. Task 6 makes an explicit decision (turn `runner.mjs`'s `main()` into a stdout dev tool rather than deleting it, since it still exercises `runRun` for local debugging) rather than leaving it open.

**Type/name consistency:** The KEPT exports (`runRun`, `liveDeps`, `buildRunResult`, `hashRun`, `verifyRun`, `scan`/`callJudge`) are unchanged; only removed exports (`writeRun`, `generateLeaderboard`) are dropped, and their sole caller (`runner.mjs` `main()`) is updated in the same task (Task 6 Step 3), so no dangling import remains.

**Dependencies noted:**
- Depends on WS-A (worker reuses `competition/runner.mjs`), WS-B (scoring), WS-C (vendored anti-abuse lists) being in place so the retain set is correct — enforced by the Task 1 boundary check and the Task 9 sweep. In the single-PR delivery model these all coexist on the branch.
- Depends on WS-D having deleted `neon-cleanup.yml`; Task 2 removes the remaining Neon-referencing OLD workflows wholesale.
- Docs that referenced the removed dirs/flow are rewritten in WS-I (not here).

**Follow-up surfaced:**
- H7 branch triage: dozens of `origin/mcclurejt/*`, `origin/ui/*`, `origin/analytics/*`, `origin/fix/*` branches. Triage which carry needed UI/analytics work (feed WS-E follow-ups) vs OLD-flow fixes to abandon; delete stale remotes. Tracked as a separate repo-hygiene follow-up, not a code change in this PR.
