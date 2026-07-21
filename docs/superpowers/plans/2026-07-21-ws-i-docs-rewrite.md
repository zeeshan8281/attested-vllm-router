# WS-I — Documentation Rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite every doc that still describes the OLD GitHub-PR-submission + static-JSON-leaderboard + self-hosted-eval-box flow so the documentation describes only the shipped CLI → API → Aurora → SQS → EC2-worker → leaderboard flow.

**Architecture:** This is a text-only workstream. Each task rewrites one doc (or a small cluster) to the new flow, using the authoritative source of truth already written: `docs/superpowers/specs/2026-07-21-readiness-checklist-design.md` and the WS-A…WS-H plans. No code changes. `legacy/` docs stay (they correctly describe the quarantined v1). `docs/superpowers/specs/*` and `docs/superpowers/plans/*` are historical design records and are NOT rewritten (they are accurate as-of their date); only user/operator-facing docs are updated.

**Tech Stack:** Markdown. Optional: the elements-of-style writing skill if available.

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree. (spec Delivery model)
- Describe ONLY the new flow: `arena` CLI (`login`/`clone`/iterate/`submit`) → API (relaxed judge + tripwire gate) → SQS → EC2 worker (reuses `competition/` eval core) → Aurora → leaderboard via `GET /benchmark` → UI. (readiness spec §1)
- No doc may instruct users to "open a PR under submissions/<login>", describe a static-JSON leaderboard, or reference removed secrets (`RESULTS_BOT_TOKEN`, `GH_RUNNER_TOKEN`, Neon keys, `EVAL_RUNS_ON`). (spec WS-I; WS-G/WS-H)
- Secrets docs must match the WS-G inventory exactly (Secrets Manager + GitHub OIDC + Vercel). (spec WS-I I3)
- Do NOT edit `legacy/**` or `docs/superpowers/specs|plans/**` (historical records). (accuracy)
- Keep each doc's useful structure; rewrite content, don't gratuitously restructure.

## File Structure (docs touched)

- `README.md` — top-level pivot diagram, build-status, run instructions.
- `docs/USER_FLOW.md` — participant flow (CLI).
- `docs/SECRETS.md` — WS-G inventory.
- `HANDOFF.md` — go-live steps.
- `docs/implementation-spec.md`, `docs/IMPLEMENTED.md`, `docs/ci-anti-abuse.md` — architecture/decision drift.
- `CHANGELOG.md` — pivot entry.
- `competition/README.md`, `competition/LOCAL_SETUP.md` — reframe as the eval-core reused by the worker.
- `docs/baseline-probe.md` — already rewritten in WS-B Task 7; verified here only.

---

### Task 1: Rewrite `README.md`

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace the pivot diagram (lines ~20-31)**

Replace the OLD ASCII flow ("PR into submissions/<github-login>/ … leaderboard (static JSON) → web UI") with the new flow:

```
install arena CLI → arena login → arena clone (template repo)
        │  iterate locally (own key, arena run --local)
        ▼
arena submit  → API: relaxed judge + tripwire gate → enqueue (SQS)
        ▼
EC2 worker pool → run terminal_bench (harbor + vendored pi) → OpenRouter ledger
        │  score = pass-count; cost = billed dollars; results → Aurora
        ▼
leaderboard (GET /benchmark, baseline-qualified, cheapest-first) → web UI
```

- [ ] **Step 2: Fix the "Where the design lives" + build-status table**

Update the build-status table (lines ~49-59): `kit/` → removed (superseded by `cli/`); `ui/` now reads the API (not `results/*.json`, and there IS an application backend); workflows/infra now = ECS API + EC2 worker + Aurora + SQS on AWS. Point "where the design lives" at `docs/superpowers/specs/2026-07-21-readiness-checklist-design.md` and the WS-* plans.

- [ ] **Step 3: Fix "Run the harness locally"**

Replace the `kit/arena.mjs` recipe with `arena run --local` (needs the user's OpenRouter key + harbor/pi on PATH), per `cli/src/commands/run.ts`.

- [ ] **Step 4: Confirm no OLD references remain in README**

Run: `grep -niE "submissions/<|static json|kit/|RESULTS_BOT_TOKEN|open a PR" README.md`
Expected: no matches.

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "docs: rewrite README to the CLI/API/DB flow"
```

---

### Task 2: Rewrite `docs/USER_FLOW.md`

**Files:**
- Modify: `docs/USER_FLOW.md`

- [ ] **Step 1: Replace the mermaid flow + prose**

Rewrite the whole file to the CLI participant flow:

```mermaid
flowchart TD
  U([Participant]) --> I[Install arena CLI]
  I --> L[arena login  ·  device-code GitHub auth]
  L --> C[arena clone  ·  clone the template repo]
  C --> E[Iterate: edit AGENTS.md / skills / agents; arena run --local]
  E --> S[arena submit]
  S --> G[API: relaxed judge + tripwire gate]
  G -->|blocked| E
  G -->|clean| Q[Enqueued to SQS]
  Q --> W[EC2 worker runs terminal_bench]
  W --> R[Results scored + written to Aurora]
  R --> B[Leaderboard via GET /benchmark → UI]
```

In prose: the participant installs the CLI, authenticates via device code, clones the template, iterates locally with their own OpenRouter key, and `arena submit`s a harness config. The API screens it (blocking only malicious/obfuscated/eval-targeting content), queues it, an EC2 worker runs the ranked terminal_bench subset, and the DB-driven leaderboard ranks baseline-qualified submissions cheapest-first.

- [ ] **Step 2: Confirm no OLD references**

Run: `grep -niE "submissions/|static UI|results/leaderboard|kit" docs/USER_FLOW.md`
Expected: no matches.

- [ ] **Step 3: Commit**

```bash
git add docs/USER_FLOW.md
git commit -m "docs: rewrite USER_FLOW to the CLI submission flow"
```

---

### Task 3: Rewrite `docs/SECRETS.md` to the WS-G inventory

**Files:**
- Modify: `docs/SECRETS.md`

- [ ] **Step 1: Replace the whole secrets doc**

Rewrite to the WS-G inventory (source: WS-F+WS-G plan §WS-G table + `docs/deploy-runbook.md`). Cover, grouped by home:
- **AWS Secrets Manager** (injected into ECS API task / EC2 worker): `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY` (API judge), `OPENROUTER_MANAGEMENT_KEY` (worker only). Note the Aurora master password is auto-managed by RDS.
- **GitHub Actions**: AWS deploy via OIDC role (`AWS_DEPLOY_ROLE_ARN`, no static keys); TF backend config secrets.
- **Vercel (UI)**: `NEXT_PUBLIC_ARENA_API_URL`, `AUTH_*` / GitHub OAuth.
- **Removed/obsolete** (call out explicitly): `RESULTS_BOT_TOKEN`, `GH_RUNNER_TOKEN`, `EVAL_BOX_SSH`, `GH_REPO_URL`, `NEON_API_KEY`, `NEON_PROJECT_ID`, `DATABASE_URL_UNPOOLED`, `RESULTS_BASE`, `EVAL_RUNS_ON`.

Cross-reference `docs/deploy-runbook.md` for the seeding/injection steps.

- [ ] **Step 2: Confirm no obsolete secret is documented as active**

Run: `grep -niE "RESULTS_BOT_TOKEN|GH_RUNNER_TOKEN|neon|EVAL_RUNS_ON|eval-runner" docs/SECRETS.md`
Expected: matches ONLY in the "removed/obsolete" section (as things NOT to use), nowhere as active config.

- [ ] **Step 3: Commit**

```bash
git add docs/SECRETS.md
git commit -m "docs: rewrite SECRETS to the Secrets Manager + OIDC + Vercel inventory"
```

---

### Task 4: Update `HANDOFF.md` go-live steps

**Files:**
- Modify: `HANDOFF.md`

- [ ] **Step 1: Replace the "Current state" + go-live checklist**

Rewrite the go-live steps to the new architecture (source: `docs/deploy-runbook.md` + WS-B baseline freeze):
1. Provision AWS via terraform (VPC/S3/SQS/Aurora/ECR/Secrets Manager/ECS/OIDC/worker-pool).
2. Seed real secret values in Secrets Manager.
3. Build + push the API image (deploy workflow) and bake the worker AMI; set `worker_ami_ids`.
4. Run migrations (one-shot ECS task) against Aurora.
5. Run the funded baseline probe and freeze the baseline via `scripts/freeze-baseline.mjs` (WS-B).
6. Set Vercel `NEXT_PUBLIC_ARENA_API_URL` + GitHub OAuth.

Remove the OLD steps (`eval-runner` environment, `RESULTS_BOT_TOKEN` scoping, judge labels/branch-protection for PR submissions, `kit/*.test.mjs web/*.test.mjs` local verify, Vercel `ui` root pointing at committed JSON).

- [ ] **Step 2: Update the local-verification block**

Replace the `node --test … kit/*.test.mjs web/*.test.mjs` command with the current suites: `cd api && bun test` (Postgres via `docker-compose.test.yml`), `cd cli && bun test`, `cd worker && npm test`, `node --test competition/**/*.test.mjs`, `cd ui && npm test`.

- [ ] **Step 3: Confirm no OLD references**

Run: `grep -niE "RESULTS_BOT_TOKEN|eval-runner|kit/|web/|submissions/" HANDOFF.md`
Expected: no matches.

- [ ] **Step 4: Commit**

```bash
git add HANDOFF.md
git commit -m "docs: update HANDOFF go-live steps to the AWS/CLI/DB flow"
```

---

### Task 5: Update `docs/implementation-spec.md`, `docs/IMPLEMENTED.md`, `docs/ci-anti-abuse.md`

These carry the heaviest architecture/decision drift (D10 dir-per-author, D15 "no backend / static JSON", PR-diff judge framing).

**Files:**
- Modify: `docs/implementation-spec.md`
- Modify: `docs/IMPLEMENTED.md`
- Modify: `docs/ci-anti-abuse.md`

- [ ] **Step 1: `docs/implementation-spec.md` — correct the drifted decisions**

Add a prominent header note at the top: "This spec described the OLD PR/static-JSON build. The project pivoted to a CLI/API/DB architecture; see `docs/superpowers/specs/2026-07-21-readiness-checklist-design.md` for the current design." Then correct the load-bearing drifted lines:
- D10 (dir-per-author PRs) → submissions are API-driven configs via `arena submit`.
- D15 ("results committed to repo, web UI reads static JSON, no new backend") → REVERSED: there is an API + Aurora; the UI reads `GET /benchmark`.
- The `RESULTS_BOT_TOKEN` / path-containment / §7.3 static-leaderboard sections → note superseded, point to WS-B (DB leaderboard) + WS-C (server-side gate).

Prefer a clear "superseded by" note per drifted section over silent rewriting, so the historical decision record stays legible while the current truth is unambiguous.

- [ ] **Step 2: `docs/IMPLEMENTED.md` — update the WP status**

Update WP8 (results — now DB rows via `PATCH /internal/runs`, not committed JSON), WP9 (UI reads the API, not Neon/JSON), WP10 (`kit/` removed; `cli/` is the participant tool), WP12 (`cli/src/skill/SKILL.md`, not `kit/skill/`).

- [ ] **Step 3: `docs/ci-anti-abuse.md` — reframe server-side**

Reframe the tripwire + judge from PR-diff CI to the server-side gate at `POST /benchmark` (relaxed: block only malicious/obfuscated/eval-targeting), per WS-C. Note path-containment/`checks.mjs` is retired (CLI `assemble` + API validation replace it).

- [ ] **Step 4: Confirm no active OLD guidance remains**

Run: `grep -niE "commit.*results/|static JSON|dir-per-author|RESULTS_BOT_TOKEN" docs/implementation-spec.md docs/IMPLEMENTED.md docs/ci-anti-abuse.md`
Expected: matches only inside explicit "superseded"/historical notes, not as active instruction.

- [ ] **Step 5: Commit**

```bash
git add docs/implementation-spec.md docs/IMPLEMENTED.md docs/ci-anti-abuse.md
git commit -m "docs: reconcile spec/IMPLEMENTED/ci-anti-abuse with the shipped architecture"
```

---

### Task 6: `CHANGELOG.md` pivot entry + `competition/` READMEs

**Files:**
- Modify: `CHANGELOG.md`
- Modify: `competition/README.md`
- Modify: `competition/LOCAL_SETUP.md`

- [ ] **Step 1: Add the pivot entry to `CHANGELOG.md`**

Add a dated top entry summarizing the pivot: CLI + API (Hono/Drizzle) + Aurora + SQS + EC2 worker replace the PR/static-JSON/eval-box flow; `submissions/`, `kit/`, `web/`, `results/` removed; leaderboard is DB-driven; anti-abuse moved server-side; deploy via ECR/OIDC/terraform.

- [ ] **Step 2: Reframe `competition/README.md`**

Reframe `competition/` as the **eval + scoring + ledger core reused by the worker** (not a standalone CLI/PR tool): `runner.mjs` `runRun` + `scoring/*` (ledger/integrity/score) are imported by `worker/`; `anti-abuse/{tripwire,judge}.mjs` + lists are mirrored by the API gate. Note the `runner.mjs` CLI `main()` is a local dev tool (prints run-result JSON; no longer writes `results/`).

- [ ] **Step 3: Update `competition/LOCAL_SETUP.md`**

Keep the harbor + pi version-pin setup (still accurate for local eval), but remove references to the `kit/` CLI and `submissions/` layout; point local iteration at `arena run --local`.

- [ ] **Step 4: Confirm consistency**

Run: `grep -niE "kit/|submissions/|writeRun|static leaderboard" competition/README.md competition/LOCAL_SETUP.md`
Expected: no matches (or only in clearly-historical notes).

- [ ] **Step 5: Commit**

```bash
git add CHANGELOG.md competition/README.md competition/LOCAL_SETUP.md
git commit -m "docs: changelog pivot entry + reframe competition/ as the reused eval core"
```

---

### Task 7: Full docs verification sweep

**Files:** none modified. Verification only.

- [ ] **Step 1: Repo-wide scan for OLD-flow instruction (excluding historical records)**

Run:
```bash
grep -rniE "open a PR under submissions|submissions/<|static json leaderboard|RESULTS_BOT_TOKEN|GH_RUNNER_TOKEN|EVAL_RUNS_ON" . \
  --include=*.md \
  --exclude-dir=node_modules --exclude-dir=.worktrees --exclude-dir=.git \
  --exclude-dir=legacy \
  | grep -v "docs/superpowers/"
```
Expected: no matches outside explicit "superseded/removed/obsolete" notes. Any active-guidance hit is a WS-I gap to fix.

- [ ] **Step 2: Confirm `legacy/` + `docs/superpowers/` were not edited**

Run: `git status --porcelain legacy/ docs/superpowers/specs/ docs/superpowers/plans/`
Expected: no changes (the plans dir gains only the WS-* plan files created by this planning effort, which is expected; no edits to existing spec/plan files).

- [ ] **Step 3: Confirm `docs/baseline-probe.md` is the WS-B version**

Run: `grep -niE "results/runs/pr0-baseline|freeze-baseline.mjs" docs/baseline-probe.md`
Expected: the OLD `results/runs/pr0-baseline` path is gone; `freeze-baseline.mjs` (WS-B) is referenced.

- [ ] **Step 4: No commit (verification only)** unless a gap was fixed.

---

## Self-Review

**Spec coverage (WS-I I1–I6):**
- I1 (README): Task 1. ✅
- I2 (USER_FLOW): Task 2. ✅
- I3 (SECRETS → WS-G inventory): Task 3. ✅
- I4 (HANDOFF go-live): Task 4. ✅
- I5 (implementation-spec, IMPLEMENTED, ci-anti-abuse): Task 5. ✅
- I6 (CHANGELOG pivot + competition/ READMEs + template/SKILL docs): Task 6 covers CHANGELOG + `competition/` READMEs. `cli/src/skill/SKILL.md` is already the NEW skill (per the readiness spec's note that it describes the new flow); the OLD `kit/skill/SKILL.md` is deleted with `kit/` in WS-H, so no rewrite is needed. Template-repo docs live in the external `harness-arena-template` repo (out of this repo's scope) — noted as a follow-up. ✅

**Placeholder scan:** No unresolved TODO/TBD as work. Each task specifies the exact content to write and a grep gate proving the OLD text is gone.

**Consistency:** All rewrites point to a single source of truth (`docs/superpowers/specs/2026-07-21-readiness-checklist-design.md`) and the WS-* plans, so terminology (relaxed gate, DB leaderboard, EC2 worker, Aurora, OIDC deploy) is uniform across docs.

**Dependencies noted:**
- Reflects the end state of WS-A…WS-H; in the single-PR model these coexist. `docs/baseline-probe.md` is authored in WS-B Task 7 and only verified here (Task 7 Step 3).
- `docs/deploy-runbook.md` (WS-F Task 11) is the injection/seeding source SECRETS/HANDOFF cross-reference.

**Follow-up surfaced:**
- The external `harness-arena-template` repo's own README/docs should mirror the CLI flow — a change in that separate repo, tracked as a follow-up.
