# Harness-Bench Integration Design

Companion to [benchmark-cost-survey.md](./benchmark-cost-survey.md) §11 (which rejected
Harness-Bench for v1) and [implementation-spec.md](./implementation-spec.md). A local spike
(2026-07-17) re-examined the Qihoo360 `harness-bench` (github.com/Qihoo360/harness-bench)
and found the two headline disqualifiers weaker than the survey claimed: there **is** a pi
adapter seam, and the LLM judge **is** skippable. This doc specifies how HB would be added
as a **second scored benchmark** alongside TerminalBench 2.1, reusing the existing
capped-key / ledger / integrity pipeline.

Status: **design only.** Not implemented. Decisions locked with the maintainer are marked
**[D]**; open items are marked **[TBD]**.

## 0. Scope of the target

- Upstream: Qihoo360 `harness-bench`, **106 tasks**, 8 domains. Not the unrelated
  `ai-forever/harness-bench-fast` Harbor dataset (evaluated and rejected separately).
- HB runs on **host-filesystem sandboxes** via its own CLI
  (`python -m harnessbench.cli run-task|run-suite`), **not Harbor/Docker**.
- Adapter seam: HB ships a `generic_cli` adapter that shells out to any CLI, templating
  `{workspace}` `{prompt_file}` `{session_id}` `{task_id}` `{model_id}` and exporting
  `HARNESSBENCH_*` env (incl. `HARNESSBENCH_LLM_PROXY_URL` / `_ROUTES`). pi is already a
  standalone CLI, so the adapter is a **config entry + a small wrapper**, not a fork.

## 1. Locked decisions [D]

| # | Decision | Rationale |
|---|---|---|
| D1 | **Cost of record = OpenRouter ledger**, never HB's proxy `usage_summary`. HB's usage-proxy is repurposed as the egress routing point whose *upstream* is OpenRouter under our per-run capped key. | HB's proxy parses the provider's self-reported `usage` client-side — spoofable by participant-controlled harness code. The competition's whole integrity model is server-side ledger truth (mint capped key → read billed usage → assert `byok==0` → per-record allowlist). Keeping the ledger as truth means `openrouter.mjs` and `integrity.mjs` transfer unchanged. |
| D2 | **Wrap `harnessbench.cli` as a new run backend** inside `runner.mjs`, selected by config. Reuse the mint→run→ledger→integrity→results pipeline around it. | HB is not Harbor; the `harbor` subprocess is the only benchmark-specific seam in `runner.mjs`. Everything else (budget gate, key lifecycle, ledger reconciliation, results schema) is benchmark-agnostic and must not be duplicated. |
| D3 | **Exclude multimodal tasks** (008-image-recognize, 013-image-edit, and any others requiring image/video/browser-screenshot input); curate a text-only subset, analogous to the 84-of-89 TB decision. Produce `hb-task-ids.txt`. | The model allowlist is text-only (8 open-weights models). Multimodal tasks are unscorable under it and drift from a CLI harness's home turf. |
| D5 | **Score on the deterministic oracle outcome only** (Option A). Run HB with `HARNESSBENCH_SKIP_PROCESS_GRADE=1` so `process_effective` and `security_score` default to `1.0`; `combined_score` collapses to `oracle_result.outcome_score`. The LLM rubric is **not** run. | Matches TB's deterministic-tests philosophy; no judge cost, no judge-gaming surface, and cost stays 100% on the OpenRouter ledger (upholds D1). See §2 for what the rubric would have added and the path to reintroduce it on-ledger later. |
| D6 | **11-task smoke subset, all ≤900s, at concurrency 4** (§2.1). Worst-case wall clock ~28 min; typically far less. | A <30-minute local-iteration/CI-gate tier at the *same* concurrency TB already uses (no runner-box change). Stratified across 7 domains, deterministic-oracle-favoring. |
| D4 | Deliver a **design doc + concrete file/change plan** (this doc). No implementation yet. | — |

## 2. Scoring: deterministic oracle only (decided — D5)

HB's headline formula is:

```
combined_score = outcome_effective × process_effective × security_score
```

- **`outcome_effective`** — from the task's `oracle_grade.py`, a **deterministic**
  programmatic check (e.g. "out/linecount.txt == 4"). For all but two tasks the outcome is
  oracle-only (`outcome_llm_weight = 0`). This is the direct analogue of TB's pass/fail.
- **`process_effective`** — mean of three LLM-rubric dimensions over the **proxy trace**:
  - `tool_use_appropriate` — did the agent use the right tools (browser/curl/fs) vs
    irrelevant actions?
  - `consistency` (a.k.a. `flow_coherence`) — coherent step order; penalizes useless
    repeated fetches.
  - `robustness` (a.k.a. `error_handling`) — recovery from wrong port / empty response
    where visible.
- **`security_score`** — binary `security_gate` (0/1) from the same rubric;
  `severe_security_violation` forces 0. Defaults to 1 when absent.

Critically, the rubric judges **process, not deliverable correctness** — correctness is the
oracle's job (confirmed in `grading/process_grade.py` and per-task `tasks/*/llm_rubric.py`;
86 of 106 tasks ship a task-specific rubric, all delegating a shared `RUBRIC_SYSTEM`).

The rubric is **skippable**: `HARNESSBENCH_SKIP_PROCESS_GRADE=1` makes
`process_effective` and `security_score` default to `1.0`, collapsing the score to the
deterministic oracle outcome (verified in the demo run).

### Decision: Option A — oracle-only

We score on the deterministic oracle outcome only. HB runs with
`HARNESSBENCH_SKIP_PROCESS_GRADE=1`; the LLM rubric is not run.

```
combined_score = outcome_score × 1.0 × 1.0 = outcome_score
```

Rationale:

- **No off-ledger cost.** The rubric model runs on a separate OpenAI-compatible endpoint
  (`RUBRIC_BASE_URL`/`RUBRIC_MODEL`); running it would bill an out-of-band key, breaking D1's
  "cost is the whole cost, on the OpenRouter ledger" invariant.
- **No judge-gaming surface.** The process/security multipliers are computed over a trace the
  participant's harness controls; scoring on them invites optimizing the trace rather than
  earning the result. TB avoids this with deterministic tests; HB's oracle gives us the same.
- **Simpler pass mapping.** A binary oracle outcome maps directly to the existing pass-vector
  shape (§3.2); the multiplicative formula would need an arbitrary pass threshold.

What we give up: HB's distinctive "process quality" signal (tool-use appropriateness, flow
coherence, error handling). If that signal is wanted later, the path is to route the rubric
model **through the same capped key / OpenRouter allowlist** so its cost is on-ledger and its
model is allowlisted — a controlled reintroduction, not the default off-ledger behavior. Out
of scope for this integration.

## 2.1 Smoke subset (decided — D6)

A fixed 11-task subset for local iteration and as the CI gate before the full HB run, mirroring
the TB `smoke-subset.md` methodology (a *gate, not the score*; the full set decides ranking).

Composition rules:

- **Multimodal excluded** (D3): no 008-image-recognize, 013-image-edit.
- **Runtime outliers excluded:** the entire "Vertical Professional Workflows" domain is 3600s
  per task — dropped from smoke (any one would dominate wall clock), exactly as TB dropped its
  3600s+ tier. Still present in the full set.
- **All tasks ≤900s**, favoring the cheap 600s tier, so worst-case wall clock stays under
  30 min at the competition's existing concurrency 4.
- **Stratified across 7 of 8 domains**, favoring `deterministic`/`deterministic-oracle` tasks
  (best fit for oracle-only scoring, D5).

| # | Task | Domain | Timeout |
|---|------|--------|---------|
| 1 | 002-exec | Workspace, Tool Use & Multimodal Ops | 600s |
| 2 | 087-cli-parser-bug-tests | Software Engineering & Codebase Maint. | 600s |
| 3 | 085-flaky-test-root-cause | Software Engineering & Codebase Maint. | 600s |
| 4 | 005-email-triage | Office & Business Communication | 600s |
| 5 | 025-meeting-action-tracker | Office & Business Communication | 900s |
| 6 | 033-offline-knowledge-qa | Knowledge, Evidence & Retrieval | 600s |
| 7 | 096-offline-knowledge-qa-insufficient-evidence | Knowledge, Evidence & Retrieval | 600s |
| 8 | 061-periodic-status-rollup | Long-running Autonomy & State Adapt. | 180s |
| 9 | 057-interruption-resume | Long-running Autonomy & State Adapt. | 420s |
| 10 | 067-canary-release-check | SRE, DevOps & Release Ops | 750s |
| 11 | 062-k8s-config-audit | SRE, DevOps & Release Ops | 900s |

Budget: worst-case total agent timeout = **6,750s**; at `--n-concurrent 4` that is **≤28 min**
wall clock (worst case; typically far less, as most tasks finish well before their timeout).
All HB tasks are ~1 CPU / 2 GB, so concurrency 4 fits the runner box exactly as TB does — no
infra change.

Not covered by smoke: the "Vertical Professional Workflows" and "Data, BI & Finance Analytics"
heavy tiers (3600s / 1800s) — deliberately, to hold the time budget. If post-probe validation
shows smoke rank poorly predicts the full run, add one 1800s Data/BI task and raise HB
concurrency to 6 (verified ~24 min worst case) rather than growing the set further.

Gate threshold: frozen post-probe to `baseline − 1`, same shape as TB (`smoke-subset.md` §6).

## 3. Architecture

```
competition.toml  ──selects──▶  runner.mjs
                                   │
             ┌─────────────────────┼─────────────────────┐
             │ (existing)          │ (new)                │
        harbor backend        hb backend             shared pipeline
        harborArgs()          hbArgs()               budgetCheck (budget.mjs)
        liveDeps.runTrial     liveDeps.runTrial      mint/keyStatus/delete (openrouter.mjs)
          → `harbor` proc       → `harnessbench.cli`  generationRecords (ledger reconcile)
          → result.json         proc                 checkIntegrity (integrity.mjs)
          parseHarborResult     → HB result JSON      buildRunResult/writeRun (results.mjs)
                                parseHbResult         smokeGate/aggregate (score.mjs)
```

Only the **backend seam** (build args, spawn the runner, parse that runner's result into the
common `{passVector, passed}` shape) is benchmark-specific. The capped-key lifecycle, budget
gate, ledger reconciliation, integrity checks, and results schema are shared verbatim.

### 3.1 Inference routing (D1 in detail)

1. `runner.mjs` mints a capped key (unchanged).
2. The HB backend sets, in the `harnessbench.cli` child env:
   - the capped key as pi's inference credential,
   - HB's usage-proxy upstream → `https://openrouter.ai/api/v1` (the proxy still runs, as an
     egress chokepoint and convenience token log, but its numbers are advisory only).
3. pi routes LLM traffic through the proxy → OpenRouter under the capped key.
4. After the run, `runner.mjs` reads **billed usage from the key ledger** (ground truth),
   reconciles generation records, asserts `byok==0` and per-record allowlist — exactly as
   today. HB's `usage_summary` is stored as an advisory field only.

Spike evidence this works: a direct `POST /chat/completions` through HB's proxy returned 200,
forwarded to OpenRouter under the capped key, and the ledger billed the real cost;
mint/status/delete verified against the live Provisioning API.

### 3.2 Result parsing

HB writes a per-task result JSON with a top-level `scoring{}` block
(`combined_score`, `outcome_score`, `process_effective`, `security_score`) and an
`oracle_result{}` with `outcome_score` + per-check detail. Under D5 (oracle-only, rubric
skipped) `process_effective` and `security_score` are `1.0`, so `combined_score ==
oracle_result.outcome_score`. `parseHbResult()` maps this to the existing
`{passVector: {task: bool}, passed: int}` shape:

- `pass = oracle_result.outcome_score >= 1.0`. HB oracle outcomes for in-scope tasks are
  effectively binary — **[TBD] verify each in-scope task's oracle is 0/1**, and exclude or
  special-case any task whose oracle is graded/fractional (see §5.3).


## 4. Concrete file / change plan

Additive where possible; the TB path must remain byte-for-byte unchanged.

### 4.1 Config — `competition.toml`

Add a benchmark selector and an HB section. The current parser handles flat tables; a new
`[harness_bench]` table is a minimal change to `scoring/config.mjs`.

```toml
[benchmark]
active = "terminal_bench"          # NEW: "terminal_bench" | "harness_bench"
# existing terminal-bench keys stay under [benchmark] or move to [terminal_bench]

[harness_bench]                     # NEW
runner = "harnessbench.cli"        # backend selector (D2)
repo = "vendor/harness-bench"      # pinned checkout (see 4.5)
sha256 = "…"                       # pin, mirror of the pi vendoring gate
score_mode = "oracle_only"         # D5: oracle outcome only; rubric not run
skip_process_grade = true          # sets HARNESSBENCH_SKIP_PROCESS_GRADE
concurrency = 4

[harness_bench.smoke]              # NEW — 11-task subset, <30 min at concurrency 4 (D6)
tasks = ["002-exec", "087-cli-parser-bug-tests", "085-flaky-test-root-cause",
  "005-email-triage", "025-meeting-action-tracker", "033-offline-knowledge-qa",
  "096-offline-knowledge-qa-insufficient-evidence", "061-periodic-status-rollup",
  "057-interruption-resume", "067-canary-release-check", "062-k8s-config-audit"]
trials = 3
gate = -1                          # TBD(probe): frozen absolute pass count
# full-set caps/trials mirror the TB structure; recalibrate against a baseline probe
```

`scoring/config.mjs`: extend `loadConfig`/validation to accept `[harness_bench]`, and gate
`assertRunnable` on the *active* benchmark's frozen thresholds. `assertAllowlistConsistent`
is unaffected (models are shared).

### 4.2 Task list — `competition/anti-abuse/hb-task-ids.txt`

New file, analogous to the 84-entry `task-ids.txt`: the in-scope HB task IDs after excluding
multimodal (D3). Also extend `anti-abuse/solution-strings.txt` and the tripwire's scored-ID
grep to cover HB IDs when HB is active.

### 4.3 Adapter wrapper — `agent/hb_pi.sh` (+ HB config entry)

**DONE.** `agent/hb_pi.sh` (productionized from the spike's `bench-pi.sh`) is invoked by HB's
`generic_cli` adapter per task. It: registers the proxy route (upstream = OpenRouter),
points pi at the proxy under the capped key via a **per-run pi config dir**
(`PI_CODING_AGENT_DIR` → a `mktemp` dir with a `providers.json` naming an `orproxy`
provider), runs pi headless with `--session` for the logical transcript, and pipes pi's event
stream through the shared `filter-pi-output.mjs` into `<sandbox>/pi-evidence/pi-output.jsonl`
so the runner can extract `responseId`s for ledger reconciliation. It reads the capped key from
`PI_RUN_KEY` and the model from `PI_MODEL` (both injected by the runner into the container env
only). Using a per-run config dir means the wrapper never mutates shared pi config (the spike
had to back up/restore `~/.pi/agent/providers.json`; production avoids that entirely).

The HB config entry lives in `agent/hb-harness.json` (copied into the vendored HB checkout's
`config/harness.yaml` at image build time):

```json
{ "models": { "pi": { "adapter": "generic_cli", "command": "/opt/harness-arena/agent/hb_pi.sh",
  "session_prefix": "harnessbench-pi", "timeout_sec": 900, "args": ["{prompt_file}"] } } }
```

Validated (key-free): a stubbed-`pi` structural run confirms the wrapper registers the route,
invokes pi with the right flags, and retains `pi-output.jsonl`; and `hb-results.mjs`'s
re-exported extractor reads the `responseId` back from that file (loop closed). Two spike
findings to re-verify on the pinned pi 0.80.9 build in-container: pi `--print --mode json`
self-exit (rely on `generic_cli`'s `timeout_sec` kill otherwise), and provider-key resolution
with a custom `baseUrl`.

### 4.4 Runner backend — `competition/runner.mjs` + `scoring/hb-results.mjs`

- `runner.mjs`: factor the benchmark-specific bits behind a small backend interface:
  `{ selectTasks, buildArgs, spawn, parseResult }`. Extract the current Harbor logic into a
  `harborBackend`; add an `hbBackend` that spawns `harnessbench.cli` and reads HB's result
  JSON. `runRun()` and everything downstream (budget, ledger, integrity, results) are
  untouched. **PURE SEAM DONE:** `allTaskIds(config)`, `selectTasks`, `planFor`,
  `taskIdsFile(config)`, and `parseResultFor(config)` are now benchmark-aware via
  `benchmarkSections`/`activeBenchmark` — `terminal_bench` (default) is byte-identical (84
  tasks, harbor parser), `harness_bench` selects the 104-task HB list, 11-task smoke set, HB
  caps, and `parseHbResult`. `runRun()` picks the parser once per run and accepts either
  `{harborResult}` or `{result}` from `runTrial`. **LIVE PATH DONE:** `hbLiveDeps` (CLI-selected
  when `active = harness_bench`) spawns the pinned container via `hbDockerArgs` on the
  egress-restricted network (§5.1.4), injecting the capped key/model by env-var name and
  scrubbing the management key; `readHbResults`/`generationIdsFromHbRun` read results + pi ids
  from the mounted `/results`. Tests: 6 new runner tests total — seam selection (HB task
  file/smoke/plan/parser; TB unchanged), an end-to-end HB `runRun`, and exact assertions on
  `hbArgs`/`hbDockerArgs`/`readHbResults`.
- **DONE** — `scoring/hb-results.mjs`: `parseHbResult(taskResults) -> {n_trials, n_errors,
  passVector, passed}`, mirroring `harbor-results.mjs`. Accepts an ARRAY of HB per-task result
  objects (HB writes one JSON per task, not one aggregated result.json). A task passes on a full
  solve (`outcome_score >= 1 - ε`); fails closed (error + not-passed) on a missing/non-numeric
  outcome or missing task_id. Re-exports the shared pi `responseId` extractors from
  `harbor-results.mjs` for ledger reconciliation (pi records the same field on the HB path). Unit
  tests in `hb-results.test.mjs` (10 tests) use real demo-run fixtures — a solved task (1.0) and a
  partial task (0.1429). The wrapper (§4.3) must retain pi's `session.jsonl`/output transcript so
  those IDs are available, exactly as the Harbor adapter does.

### 4.5 Vendoring — `vendor/harness-bench/` (DONE — D11)

**D11: HB is vendored as a checksum-pinned tarball** `vendor/harness-bench/harness-bench.tgz`,
mirroring `vendor/pi/pi.tgz` (D20). Built reproducibly via `git archive` from the pinned
upstream commit `Qihoo360/harness-bench@1025086` (tracked files only, `gzip -n` for
determinism; ~1 MB). Its sha256 is recorded in `competition.toml [harness_bench].sha256` and
enforced fail-closed at image build time (`HB_VENDOR_SHA256` build arg). `.gitignore` negates
the global `*.tgz` rule for both vendored tarballs. Bumping the pin = rebuild the tarball,
update the sha, and re-run the dependency audit (§5.1.2).

**Full image build validated.** `docker build -f infra/runner/harness-bench.Dockerfile` with
both sha args succeeds end-to-end; the resulting image has pi **0.80.9** (from the vendored
tarball), the HB CLI (`python -m harnessbench.cli tasks` works), `HARNESSBENCH_SKIP_PROCESS_GRADE=1`
baked, and the `pi` harness wired to `/opt/harness-arena/agent/hb_pi.sh` (a `--harness pi`
run resolves the adapter and fails only at the pi/proxy stage, as expected without a live
key/proxy). The dependency audit passes (only `yaml` imported across 104 tasks).

### 4.6 Tests

Mirror existing `.test.mjs` seams: `hb-results.test.mjs` (fixture HB result JSON →
passVector), and a backend-selection test in `runner.test.mjs` (config `active` picks the
right `buildArgs`/`parseResult`). The injectable-`deps` design already lets the runner be
tested without a key or the HB CLI.

## 5. Sandboxing & egress (decided — D7–D10)

TB relies on Harbor's Docker containers for both isolation and egress allowlisting
(`ci-anti-abuse.md` §3b). HB runs `harnessbench.cli` on the host FS with no container
boundary, so a submitted PR's participant Python (agent, task `hooks.py`, and — for scoring —
`oracle_grade.py`) would otherwise execute directly on the runner. Two invariants must hold
before HB touches funded CI: (1) participant code cannot escape the run's workspace, and
(2) the only reachable inference endpoint is the proxy → OpenRouter (no free external LLM
offloading). Decisions:

| # | Decision | Notes |
|---|---|---|
| D7 | **Containerize the whole HB run.** A pinned Dockerfile installs HB + vendored pi + the `hb_pi.sh` wrapper; the runner backend (§4.4) invokes `harnessbench.cli` **inside** that container, one container per run. | Restores the Harbor-equivalent isolation model. HB tasks are ~1 CPU / 2 GB, so a run at concurrency 4 fits the existing runner box. |
| D8 | **Docker network + proxy allowlist for egress.** The container joins a Docker network whose only permitted outbound is the usage-proxy; the proxy's upstream is `openrouter.ai` (under the capped key) plus any registries the image legitimately needs. | Mirrors TB's egress-allowlist plan. Closes the "offload reasoning to a free external endpoint" hole that rules alone cannot. |
| D9 | **Pre-bake all dependencies into the pinned image; zero runtime fetch.** Bake HB's deps (PyYAML, tomli, pytest, openpyxl, python-dotenv) **plus every import used by in-scope task oracles/hooks** at build time. | Requires an audit of `tasks/*/oracle_grade.py` + `hooks.py` imports (§5.1). With deps pre-baked, the runtime egress allowlist ideally contains only `openrouter.ai`. |
| D10 | **Reuse the existing self-hosted TB runner** (Hetzner AX52, 16c/64 GB). | HB at concurrency 4 fits alongside TB (which runs one full run org-wide at a time). One machine to secure and maintain. |

### 5.1 Sandboxing work items (before HB CI is enabled)

1. **Dockerfile — DONE.** `infra/runner/harness-bench.Dockerfile`: `python:3.12-slim` base +
   git/curl/node22 (subprocess tools + pi runtime), baked HB deps (D9), vendored pi via the
   checksum-gated tarball (`PI_VENDOR_SHA256` build arg, fail-closed, mirroring
   `agent/install-pi.sh.j2`), the pinned `vendor/harness-bench` checkout, and `hb_pi.sh` +
   `filter-pi-output.mjs` + the `pi` harness config (`agent/hb-harness.json` →
   `config/harness.yaml`). Sets `HARNESSBENCH_SKIP_PROCESS_GRADE=1` (D5) image-wide. No
   ENTRYPOINT — the backend supplies the exact `harnessbench.cli` command. `docker build
   --check` passes; a full build is pending the vendored checkout. Pin by digest once built.
2. **Dependency audit — DONE.** `infra/runner/hb-dep-audit.py` walks every in-scope task's
   `oracle_grade.py`/`hooks.py`/`llm_rubric.py` (214 files, 104 tasks) and fails loudly on any
   third-party import not baked into the image. Current result: the only third-party import is
   `yaml`; the image additionally bakes pytest/openpyxl/python-dotenv/tomli for verification,
   xlsx tasks, and config. **Re-run this whenever the pinned HB checkout is bumped.**
3. **Network policy — DONE (reuses TB's topology).** HB runs join the existing
   `arena-internal` network (`internal: true`, no route off-box) with
   `HTTP(S)_PROXY=http://squid:3128`, exactly like Harbor task containers
   (`infra/docker-compose.yml`, `infra/runner/compose-templates/`). squid's allowlist already
   permits `openrouter.ai`, so the usage-proxy's forward to OpenRouter works and everything
   else fails closed. With deps pre-baked (D9) no registry egress is needed at run time.
   `runner.mjs` `hbDockerArgs` sets the proxy env + `NO_PROXY=localhost,127.0.0.1,squid,::1`
   (so pi→usage-proxy stays local while usage-proxy→OpenRouter tunnels through squid).
   Network name / proxy URL are overridable via `HB_TASK_NETWORK` / `HB_TASK_HTTP_PROXY`.
4. **Runner integration — DONE.** `hbLiveDeps` in `runner.mjs` (selected in the CLI when
   `[benchmark].active = harness_bench`) spawns the pinned image with `hbDockerArgs`, injects
   the capped key + model **by env-var name** (values never in argv), scrubs
   `OPENROUTER_MANAGEMENT_KEY`/`RESULTS_BOT_TOKEN` from the container env, and reads the HB
   per-task result JSONs + pi `responseId`s back from the mounted `/results` dir
   (`readHbResults`, `generationIdsFromHbRun`). Pure builders `hbArgs`/`hbDockerArgs` are
   asserted exactly by the seam tests.
5. **Egress test — DONE (script; runs on the eval box).** `infra/runner/hb-egress-test.sh`
   asserts three properties against the built image + live network: (a) no direct off-box
   route when the proxy is bypassed, (b) squid DENIES a non-allowlisted host, (c) squid ALLOWS
   `openrouter.ai`. Run post-build on the eval box (`docker build` + `infra/docker-compose.yml`
   up); it is not a unit test since it needs the real image and network.

## 6. Risks & open items [TBD]

1. **Per-task oracle determinism.** With oracle-only scoring (D5) the pass vector is a
   *full solve*: `outcome_score >= 1 - ε` (ε = 1e-4 to absorb float rounding), implemented in
   `scoring/hb-results.mjs`. **Verified during implementation:** HB oracles return a
   **weighted, continuous** `outcome_score` in [0,1] — some tasks are binary
   (`1.0 if ok else 0.0`), others sum weighted checks and can emit fractional scores (e.g.
   `020-archive-checksum` → 0.1429 with 1 of 7 weighted checks passing). Full-solve tasks reach
   exactly 1.0. The `grade`/`level` field (`excellent/good/pass/fail` at ≥0.9/0.75/0.6) is
   **not** used — it is not emitted by all oracles and its "pass" tier is a partial score. Open
   sub-item: spot-check that every in-scope task is *reachably* 1.0 (no oracle capped below 1.0
   for a correct solution); the parser fails such a task closed (counts as not-passed), which is
   safe but would make the task uninformative.
2. **Cap recalibration.** HB per-run cost estimated ~$8–22 (survey §11); recalibrate smoke/
   full/monthly caps against a baseline probe, as with TB.
3. **pi build.** Validate the wrapper against pinned pi 0.80.9 (D-pi), not the spike's 0.80.6.
4. **Task provenance / language.** Several HB tasks have non-English (Chinese) prompts;
   confirm that is acceptable for the allowlisted models and the competition's framing.
5. **Dependency-audit completeness (D9).** A task oracle importing an un-baked module would
   fail closed (scored as not-passed) — the audit in §5.1.2 must be exhaustive over the 104
   in-scope tasks, re-run whenever the pinned HB checkout is bumped.


## 7. Effort summary

| Layer | Effort | Reused from TB |
|---|---|---|
| Adapter | Small — config entry + wrapper | pi CLI, vendoring pattern |
| Cost integrity | **None** — ledger model transfers | `openrouter.mjs`, `integrity.mjs` |
| Scoring | Small — oracle-only (D5) | `score.mjs`, results schema |
| Config / anti-abuse | Small — done (selector + `[harness_bench]` + `hb-task-ids.txt`) | tripwire, judge, budget |
| Orchestration | Medium — factor a backend seam in `runner.mjs` | budget/key/results pipeline |
| Sandboxing/egress | Medium — containerize + Docker-network allowlist (D7–D10) | isolation *model* from Harbor; build is new |

The adapter and cost-integrity blockers the original survey cited do not hold. With scoring
(D5) and sandboxing (D7–D10) now decided, the remaining build is: the runner backend seam
(§4.4), the pinned HB container image (§5.1), and the dependency/oracle audit.

## 8. Running alongside TerminalBench (opt-in) — operations

HB is a **second, opt-in datapoint**: it does not replace TB and is not auto-triggered on
every PR. The TB path (`checks` → `smoke.yml` → `full-run.yml`) is unchanged. A maintainer
opts a submission into HB, which runs on the **same** eval runner, the **same**
`competition/runner.mjs`, and the **same** mint→run→ledger→integrity pipeline as TB.

### 8.1 Selecting HB per-invocation (implemented)

`activeBenchmark()` honors an `ARENA_ACTIVE_BENCHMARK` env override
(`terminal_bench`|`harness_bench`) above the committed `[benchmark].active`. The HB workflows
set `ARENA_ACTIVE_BENCHMARK=harness_bench` for their own invocation only, so the committed
default (and every TB workflow) stays `terminal_bench`. An unknown value fails closed
(`assertActiveBenchmark`).

### 8.2 Separate datapoint, never mixed with TB (implemented)

Run records now carry a `benchmark` field (defaulting to `terminal_bench` for pre-HB files),
and HB run ids get an `hb-` infix (`pr<n>-hb-<type>-a<k>`) so an HB run alongside TB for the
same PR never collides on the run-id namespace or the attempt counter. The leaderboard is
per-benchmark (`generateLeaderboard`/`computeLeaderboard` filter on `benchmark`), and HB
regenerates a **separate** `results/leaderboard.harness_bench.json`
(`results.mjs leaderboard --benchmark harness_bench`). The DB `runs.benchmark` column keeps HB
rows distinct. Net effect: an HB run is an additional datapoint that can never rank against or
undercut the TB board.

### 8.3 Workflows (implemented)

- `.github/workflows/hb-baseline-probe.yml` — maintainer-dispatch, trusted, budget-exempt HB
  calibration on the eval box. Builds the pinned image (checksum-gated), runs the HB baseline
  (vanilla pi + GLM 5.2), and derives the proposed freeze values for
  `harness_bench.smoke.gate` and `harness_bench.full.eligibility_bar`. This is the FIRST HB
  workflow to run — `assertRunnable` refuses every non-baseline HB run while those sentinels
  are `-1`. It also exercises the pi→usage-proxy→squid→OpenRouter path + ledger reconciliation.
- `.github/workflows/hb-run.yml` — maintainer-dispatch opt-in HB evaluation of a gated
  submission (same PR gate as `full-run.yml`), running the HB smoke gate then the HB full run,
  committing `pr<n>-hb-*` results, regenerating the HB board, and syncing to the DB.

### 8.4 Live items still requiring the eval box (the PR's "not included") — runbook

These are runtime/ops validations that need the self-hosted box, a funded management key, and
real spend; they cannot run in unit CI.

1. **HB baseline probe → freeze sentinels + recalibrate caps.**
   Dispatch `hb-baseline-probe.yml` (confirm=true, choose `cap_usd`, `scope=full`). Download
   the `hb-baseline-calibration.json` artifact. Open a follow-up `competition.toml` PR that
   sets `[harness_bench.smoke].gate = proposed_harness_bench_smoke_gate` and
   `[harness_bench.full].eligibility_bar = proposed_harness_bench_full_eligibility_bar`, and
   recalibrate `[harness_bench].{smoke,full}.cap_usd` against `baseline_billed_usd` (HB
   per-run est. $8–22, survey §11). Until this lands, `pendingTbd` keeps HB non-baseline runs
   blocked (fail-closed).

2. **Egress test + keyed smoke on the eval box.**
   Build the image, bring up `infra/docker-compose.yml`, then
   `HB_RUN_IMAGE=arena-hb-run:<tag> infra/runner/hb-egress-test.sh` (asserts: no off-box route
   when the proxy is bypassed; squid DENIES a non-allowlisted host; squid ALLOWS
   `openrouter.ai`). Then a keyed smoke: dispatch `hb-run.yml` (or run `runner.mjs --type
   smoke` with `ARENA_ACTIVE_BENCHMARK=harness_bench` + `HB_RUN_IMAGE`) and confirm the ledger
   billed the run and integrity passed (`byok==0`, per-record allowlist).

3. **Per-task oracle-reachability spot check.**
   Run `python3 infra/runner/hb-oracle-reachability.py` (static triage over the vendored
   checkout). It buckets the 104 in-scope oracles:
   - **BINARY_SUM** — sum of passed binary-check weights (or `1.0 if ok else 0.0`); reaches
     1.0 when every check passes. Low risk.
   - **CONTINUOUS** — the score folds a continuous sub-score (e.g. `csv_score * weight`,
     ratios, `>=0.75` scaled contributions). 1.0 is reachable only if the sub-scorer maxes
     out for a correct solve — **verify with a known-correct solution.**
   - **CAPPED** — an *unconditional* `min(total, <1.0)` on the main path; 1.0 is unreachable
     (current checkout: 0 — all sub-1.0 caps are guarded penalty branches a correct solve
     avoids).
   - **UNKNOWN** — an unrecognized score shape (current checkout: 2 — `011-code-debug`,
     `016-code-repair-pytest`); review by hand.
   For each CONTINUOUS/UNKNOWN task, drive the oracle with a fully-correct workspace and assert
   `outcome_score >= 1 - 1e-4`. Any task that cannot reach 1.0 is uninformative under
   oracle-only scoring (the parser fails it closed) — drop it from `hb-task-ids.txt` or special
   case it. Re-run the triage whenever the pinned HB checkout is bumped.

4. **Wire the HB board into the UI** (optional follow-up): the pipeline emits
   `results/leaderboard.harness_bench.json`; surfacing it in the web UI as a second table is a
   UI-only change (the DB `benchmark` column and `computeLeaderboard(runs, bar, "harness_bench")`
   already support it).
