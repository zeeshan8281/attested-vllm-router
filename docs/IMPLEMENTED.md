# What is implemented (vs the build spec)

> **Architecture-pivot note (2026-07-21):** the project moved off the OLD
> PR/static-JSON build (`submissions/<login>/` PRs, results committed to the repo,
> UI reads static JSON, anti-abuse on the PR git-diff) to a **CLI/API/DB
> architecture**: `arena submit` (config → API), a Bun/Hono API on ECS + Aurora +
> SQS + worker, results as DB rows via `PATCH /internal/runs`, a DB-driven
> leaderboard read by the UI via `GET /benchmark`, and a server-side anti-abuse
> gate at `POST /benchmark`. See
> `docs/superpowers/specs/2026-07-21-readiness-checklist-design.md`. WP statuses
> below reflect the shipped (pivoted) architecture.

One caveat first: this was built against the **revised** decisions the maintainer committed
(at `dac16fef`), which changed a few things — most notably **D19 (Node/TS, not Python)** and
**D22 (minimal skill, not budgeted-autonomy)**. So where the original spec text says
Python/`pipeline/arena_pipeline/*.py`, the real implementation is Node `.mjs` under
`competition/`. Same functions, different language/paths. Flagged below.

## WP-by-WP (§10)

| WP | Status | Where it lives | Note vs the spec |
|----|--------|----------------|-------------------|
| 1 Repo pivot & scaffolding | ✅ | `vendor/pi/pi.tgz`, `competition.toml` (§8), `config.mjs` | v1 **quarantined to `legacy/`** (your call), not deleted; layout is `competition/*.mjs`, not `pipeline/` |
| 2 pi↔Harbor adapter | ✅ | `agent/pi_agent.py` | the one Python file (Harbor forces it); validated live key-free (oracle + vendored install) |
| 3 Keys, ledger, budget | 🟡 | `scoring/openrouter.mjs`, `integrity.mjs`, `budget.mjs`, `runner.mjs` | built + unit-tested; runner resolves pi response IDs through the documented **generation endpoint**, reconciles their summed cost to key usage, and checks **every record's** model vs the allowlist (§6.1.6) |
| 4 Static checks + tripwire | ✅ | `anti-abuse/checks.mjs`, `tripwire.mjs`, `solution-strings.txt` | path/manifest/size/tripwire; solution-strings curated from real TB-2 solution dirs (9 verified high-signal answers) |
| 5 LLM judge | 🟡 | `anti-abuse/judge.mjs` | Anthropic Sonnet 4.6, D12 gating, SHA cache + all 4 surfacing helpers tested; **live call needs `ANTHROPIC_API_KEY`** |
| 6 CI workflows | 🟡 | `.github/workflows/{checks,smoke,full-run,leaderboard,baseline-probe}.yml` | written per §5–§7; **unrun** (need runner + secrets). `checks.yml` now fast-paths OWNER maintenance PRs while keeping `static` meaningful; `baseline-probe.yml` added for WP11 |
| 7 Eval box + egress | 🟡 | `infra/{squid,docker-compose,runner-setup,runner/}` | written + hardened: runner supervisor (`runner/runner-supervisor.sh`) + systemd unit, GitHub-proxy egress split into `squid/runner-squid.conf` (registry + runner asset fetches routed through the proxy), compose templates. **needs hardware** to provision + derive the real allowlist |
| 8 Results + leaderboard | ✅ | `scoring/results.mjs`, `harbor-results.mjs`, API `PATCH /internal/runs`, `benchmark_baseline` table | **Pivoted to the CLI/API/DB architecture:** results are **DB rows** written by the worker via `PATCH /internal/runs` to Aurora — **not** committed per-run JSON on `main`. The leaderboard is **DB-driven** (`benchmark_baseline` table + qualification gate, served via `GET /benchmark`, WS-B). The historical `run.json`/`RESULTS_BOT_TOKEN`/`results/` commit flow is retired; the run schema shape carried over into the DB row + API envelope. |
| 9 Web UI | ✅ | `ui/` — **Next.js App Router** (SSR) | v2 harness site: Home+leaderboard, how-it-works, participate, submissions, `/run/[id]`. **API-backed:** the UI reads `GET /benchmark` from the arena API (Bun/Hono on ECS + Aurora) — **not** committed static `results/` JSON and **not** a direct Neon query. **Real GitHub OAuth** (Auth.js v5). Eigen branding, v2-correct copy. |
| 10 Participant kit | ✅ | `cli/` (`arena` binary) | **Pivoted:** the maintainer `kit/arena.mjs` is **removed**; the participant tool is now `cli/` — the `arena` CLI (`login`/`init`/`assemble`/`submit`/`benchmark`/`report`). Submissions are API-driven configs via `arena submit` (CLI assembles + POSTs the config), not `submissions/<login>/` PRs. Local runs shell out to the user's pre-installed Harbor (`cli/src/local/spawn.ts`). |
| 11 Baseline probe + freeze | 🟡 | `runner --type baseline` + `.github/workflows/baseline-probe.yml` + `docs/baseline-probe.md` | baseline restored to **GLM 5.2** (`z-ai/glm-5.2`); Kimi K3 is retained as deferred metadata but removed from the selectable allowlist after provider-overload failures. A dedicated trusted, confirm-gated, budget-exempt probe workflow is built; the two `-1` sentinels still need a successful calibration run. |
| 12 Improvement-loop skill | ✅* | `cli/src/skill/SKILL.md` | *built as the **revised** one-pager (D22-minimal); **not** the R1–R6 budgeted-autonomy version in the original text. Lives under the CLI (`cli/src/skill/`), not the removed `kit/skill/`. |

Plus the runner (`competition/runner.mjs`) — the §6.1 orchestrator, built + tested with mocked seams.

## Deliberate deviations from the pre-revision spec
- **Architecture**: CLI/API/DB, not PR/static-JSON — submissions via `arena submit` to a Bun/Hono API + Aurora + SQS + worker; results are DB rows (`PATCH /internal/runs`); the UI reads `GET /benchmark`; anti-abuse is a server-side gate at `POST /benchmark`. See the architecture-pivot note above.
- **D19**: Node `.mjs`, not Python `pipeline/arena_pipeline/`. Only `agent/pi_agent.py` is Python (Harbor forces it).
- **§6.6 skill**: minimal one-pager, not R1–R6 autonomy — per the maintainer's revised D22.
- **judge prompt**: `competition/anti-abuse/judge-prompt.md`, not `judge/prompts/v1.md`.
- **Teardown**: quarantined to `legacy/`, not deleted.

## Correct-but-unvalidated (`VERIFY`-marked in code — need a key to confirm the wire format)
The logic matches the spec; these OpenRouter HTTP shapes are written to the documented
format but unconfirmed without a live key:
- `openrouter.selfKeyUsage(key)` — the participant key's own billed usage (`arena smoke`, §6.5).
- `mintKey`/`keyStatus` — Provisioning field names (§6.1.3–5).

## Genuinely not implemented (execution, not code — all externally blocked)
- Live judge (WP5), the baseline probe *run* + config freeze (WP11 — workflow is built, but
  dispatching it and freezing the two thresholds is pending), and the actual Harbor *spawn* in
  `arena smoke`/`runner` → **need an OpenRouter mgmt key (+ credits) and an Anthropic key**.
- Eval-box provisioning + empirical egress allowlist (WP7) → **needs the bare-metal box**.
- T+30min ledger re-check (§6.1.7) — deliberately unbuilt (its logic depends on how the ledger
  behaves for a *deleted* key; can't write it correctly without observing the live API).

Everything that is code-and-docs is written and committed to `main` in
`mcclurejt/harness-arena`. The local suite contains 101 Node tests and 7 Python
adapter tests. The remaining work needs the external keys and eval infrastructure.
