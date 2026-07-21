# Harness-efficiency changelog — build progress vs the spec

Tracks implementation of the harness-efficiency competition against the work packages
in [`docs/implementation-spec.md`](./docs/implementation-spec.md) §10. Legend:
**✅ done** · **🟡 partial** · **⛔ blocked** (needs a key/infra) · **⬜ not started**.

_Last updated: 2026-07-21._

## 2026-07-21 — Architecture pivot: CLI + API + AWS replace the PR/eval-box flow

The competition no longer runs off pull requests, a static-JSON leaderboard, and a
self-hosted eval box. It now runs as a service:

- **Submission path.** An `arena` CLI (`cli/`) submits to a Hono/Drizzle **API**
  (`api/`); the API enqueues onto **SQS** and an **EC2 worker** (`worker/`) runs the
  eval. `submissions/<login>/` PRs, the participant `kit/`, the Next.js `web/`, and
  the on-disk `results/` tree are **removed** — the CLI + API + DB replace all four.
- **Leaderboard is DB-driven.** Rankings are served from `GET /benchmark` (Aurora),
  not a committed `results/leaderboard.json`. Per-run results live in the DB, not
  `results/runs/*.json`.
- **Anti-abuse moved server-side.** Static tripwire + LLM-judge gating now run in the
  API (`api/src/antiabuse/*`), mirroring `competition/anti-abuse/{tripwire,judge}.mjs`
  and its curated lists, instead of gating PRs in CI.
- **`competition/` is now the reused eval core.** `runner.mjs runRun` + `scoring/*`
  (ledger/integrity/score) are imported directly by `worker/`; `runner.mjs main()` is
  a local dev tool that prints run-result JSON to stdout and never writes `results/`.
- **Deploy via AWS.** Images publish to **ECR** through GitHub **OIDC**; infra is
  managed with **terraform** (Aurora, SQS, worker, API) rather than the squid/eval-box
  compose runbook.

The pre-pivot PR/static-JSON build below is retained for history.

## Score: 12/12 work packages implemented as far as code allows; the former implementation is quarantined in `legacy/`. What remains is live validation and infrastructure setup. The local suite contains 101 Node tests and 7 Python adapter tests.

| WP | Package | Status | What's in the tree | What's left |
|----|---------|--------|--------------------|-------------|
| 1 | Repo pivot & scaffolding | ✅ | `vendor/pi/pi.tgz` vendored + checksummed; `competition.toml` (full §8); `config.mjs` loader + TBD-sentinel guard; **v1 quarantined into `legacy/`** (non-destructive per handoff; `main` untouched) | deliberate layout choice: pipeline is `competition/*.mjs` (Node, no build) not `pipeline/src/*.ts` — a lazy deviation from §2, not a gap |
| 2 | pi ↔ Harbor adapter | ✅ | `agent/pi_agent.py` (D20 vendored install + checksum + echo mode); 7 offline tests; oracle + echo-install validated live, key-free | real model call unvalidated (needs a key) |
| 3 | Keys, ledger, budget | 🟡 | `scoring/openrouter.mjs` (mint/status/delete/generation/**keyGenerations**/**selfKeyUsage**/withCappedKey), `integrity.mjs`, `budget.mjs`, `runner.mjs` — unit-tested | runner enforces **per-generation-record** allowlist (§6.1.6); OpenRouter endpoint/field **shapes VERIFY-marked** — need a mgmt key to confirm |
| 4 | Static checks + tripwire | ✅ | `anti-abuse/checks.mjs` (path-containment incl. D20 vendor guard, manifest, size caps) + `tripwire.mjs` (89 task IDs, base64/hex) + `solution-strings.txt` (9 verified high-signal answers from real TB-2 solution dirs) — tested | — |
| 5 | LLM judge | 🟡 | `anti-abuse/judge.mjs` → Anthropic Sonnet 4.6 (D13); `callJudge`/`isBlocked` (D12); SHA verdict cache + surfacing helpers (`stickyCommentBody`/`judgeLogLine`/`judgeLabel`) all tested; prompt versioned | live model call needs `ANTHROPIC_API_KEY`; helpers are wired into `checks.yml` but that workflow is unrun |
| 6 | CI workflows | 🟡 | `.github/workflows/{checks,smoke,full-run,leaderboard,baseline-probe}.yml` per §5–§7; `checks.yml` fast-paths OWNER maintenance PRs (keeps `static` meaningful) | can't run here; depends on `runner.mjs` (below) + secrets + self-hosted runner |
| 7 | Eval box + egress | 🟡 | `infra/` (squid allowlist, internal-network compose, runner-setup runbook) hardened: runner supervisor (`runner/runner-supervisor.sh`) + systemd unit, GitHub-proxy egress split into `squid/runner-squid.conf` with registry + runner-asset fetches routed through the proxy, compose templates | not provisioned; empirical 89-task allowlist derivation pending (log-only run) |
| 8 | Results + leaderboard | ✅ | `scoring/results.mjs` + `harbor-results.mjs` (tested on real output) + `results/schema/{run,leaderboard}.schema.json`; `run.json` matches §7.1 exactly (validity fields, `openrouter_key_name`, per-trial tokens/gen-ids); leaderboard CLI verified end-to-end | results unsigned by design — branch protection + CI path gate are the integrity guarantee |
| 9 | Web UI | ✅ | `ui/` **Next.js App Router** — Home+leaderboard, how-it-works, participate, submissions, `/run/[id]`; **DB-backed** (Drizzle + Neon dual-path, JSON fallback); **real GitHub OAuth** (Auth.js v5); Eigen branding, v2 copy; deployed live | on branch `nextjs-migration` / PR #11, not merged (separate from John's v1 UI) |
| 10 | Participant kit | ✅ | `kit/arena.mjs` + `kit/smoke.mjs` — `init`/`check`/`verify-pi`/`smoke`/`report` built + tested (injectable spawn, `--out` artifacts, `--tasks`, report deltas); `SKILL.md`, `_template/` | only the Harbor spawn needs a key at runtime |
| 11 | Baseline probe + config freeze | 🟡 | baseline restored to **GLM 5.2** / `z-ai/glm-5.2`; Kimi K3 removed from the selectable allowlist but retained as deferred metadata; probe path (`runner --type baseline`, cap-exempt) + sentinel guard built; dedicated trusted, confirm-gated, budget-exempt `baseline-probe.yml` workflow added; freeze procedure documented (`docs/baseline-probe.md`) | a successful calibration run must fill `smoke.gate` + `full.eligibility_bar` (the `-1` sentinels) |
| 12 | Improvement-loop skill | ✅ | `kit/skill/SKILL.md` — minimal one-pager (revised D22) | — |

**Runner (§6.1, the orchestrator WP6 depends on):** ✅ built + tested — `competition/runner.mjs`
wires config gate → budget → mint capped key → Harbor trials → `parseHarborResult` → ledger
cost deltas → integrity → results JSON. 5 orchestration tests (all seams mocked). Live run
needs a key; per-generation allowlist enforcement (transcript gen-IDs) is a marked follow-up.

## Blocked on you (not on code)
- **OPENROUTER_MANAGEMENT_KEY + ANTHROPIC_API_KEY**: must be added to the new repository's `eval-runner` environment. Add the required-reviewer rule, then run `scripts/verify-openrouter.mjs` (~$0.05) before any real dispatch.
- **RESULTS_BOT_TOKEN**: must be scoped to `mcclurejt/harness-arena`; full-run.yml falls back to a workflow artifact until it is configured.
- **Eval box / runner registration token**: the runner must be registered to `mcclurejt/harness-arena`; interim runs use the `EVAL_RUNS_ON` hosted-runner toggle (maintainer-approved only, no egress lockdown).

## Test status
The explicit Node test command in `HANDOFF.md` runs 101 tests. `python3 -m pytest -q agent` runs the 7 adapter tests.

## Imported development history
- `73918c8`/`99ea919`/`6608c28` WP7: route runner registry + asset fetches through a separate GitHub proxy (`squid/runner-squid.conf`)
- `5417444` WP11: Kimi K3 baseline probe workflow (`baseline-probe.yml`) + runner `--type baseline` wiring
- `1762169` set Kimi K3 (`moonshotai/kimi-k3`) as the competition baseline across config/docs/UI
- `03ea160` WP7: harden eval-runner provisioning (supervisor + systemd unit, full-run/smoke tightening)
- `a5290ab` WP6: fast-path OWNER maintenance PRs through `checks.yml` static suite
- fidelity to §6.1/§6.5/§7.1: per-record allowlist, ledger cost for `arena smoke`, `run.json` shape
- WP9 UI: Next.js App Router + Drizzle/Neon DB + Auth.js GitHub OAuth (branch nextjs-migration / PR #11)
- real `arena smoke`/`report` + enriched tripwire + leaderboard schema
- WP1 quarantine v1 → `legacy/`
- WP9 static views + WP5 judge surfacing/cache + WP11 freeze doc
- WP6 runner + WP10 kit CLI
- `dce005e` WP5 judge → Anthropic (D13/D12)
- `e15b399` pipeline core (config/budget/checks/results) + CI/infra/kit scaffolds
- `c90e264` harbor result.json parser (harbor→scoring seam)
- `c091a1b` WP1 vendor pi + validate D20 install path (key-free)
- `efd0bf6` WP2 pi↔Harbor adapter + local setup notes
