# Baseline probe & config freeze (WP11)

The two `-1` sentinels in `competition.toml` — `smoke.gate` and `full.eligibility_bar` —
are the only numbers the spec can't know until vanilla pi + GLM 5.2 actually runs the
bench. `config.assertRunnable()` refuses official (non-baseline) runs while either is `-1`.
This is the one-PR procedure that fills them.

## Prerequisite
An **OpenRouter management key** (`OPENROUTER_MANAGEMENT_KEY`) and a provisioned eval box
(or a local run with Docker + harbor, see `competition/LOCAL_SETUP.md`). The baseline run
is **monthly-budget-exempt** (D2), but still mints an explicitly capped OpenRouter key.

## 1. Run the probe

Before the ranked probe, run the manual `baseline-canary` workflow. It exercises
the production baseline path on `fix-git` with a server-side $1 cap. Proceed
only when its result is non-void and its Harbor trial has no errors.

### Recommended: the dedicated eval runner

On the **Actions → baseline-probe → Run workflow** screen, select the default branch,
select a hard spend cap, check the confirmation box, and run it. The workflow is
manual-only, targets exactly the `self-hosted` + `eval` runner labels, and uses the protected `eval-runner`
environment for `OPENROUTER_MANAGEMENT_KEY`. It checks out only trusted default-branch
code and runs vanilla pi with `models.baseline_model` (currently GLM 5.2).

When it finishes, download the `baseline-probe-<run id>` artifact. It contains:

- `results/runs/pr0-baseline-a<N>.json` — the workflow-produced run evidence;
- `baseline-calibration.json` — the ranked and smoke pass counts plus the two proposed
  frozen values.

The workflow derives the smoke count from the ranked probe's pass vector, so it does not
need a second paid smoke run. It deliberately does **not** push to `main`; freeze the
numbers in the separately reviewed PR described below.

The selected cap is enforced server-side by the OpenRouter key. Baselines are exempt
from the contributor monthly budget, but are never unlimited: the workflow offers
`$25`, `$50` (default), or `$100`. Select the smallest amount you expect will let the
32-task GLM 5.2 run finish; a cap exhaustion is preserved as evidence but cannot safely
freeze the thresholds.

### Local fallback

```bash
OPENROUTER_MANAGEMENT_KEY=sk-or-... \
  node competition/runner.mjs --type baseline --author _baseline
# → results/runs/pr0-baseline-a1.json  { median_pass_count, median_billed_usd, ... }
```
This runs the ranked 32-task bench once (D14 single trial) with the baseline model
(`models.baseline_model`), pulls billed cost from the key ledger, and writes a
`run_type: "baseline"` result. The leaderboard pins this row (§7.2).

## 2. Freeze the numbers
Read `median_pass_count` (call it `B`) from the probe result, then edit `competition.toml`:

| field | set to | rationale |
|---|---|---|
| `full.eligibility_bar` | `B` | must match the baseline pass count to qualify (D16) |
| `smoke.gate` | `B_smoke − 1` | absolute smoke pass count; announced as "baseline − 1" (smoke-subset §6) |

Also sanity-check the caps (D5): if the probe's billed cost is far from the assumed
`$1.50 smoke / $10 full`, recalibrate `smoke.cap_usd` / `full.cap_usd` so a legitimate run
can't hit the cap mid-bench.

`B_smoke` = the baseline's pass count **on the 16 smoke tasks** (parse the probe's
per-task `pass_vector`, or run one `--type smoke` baseline). Keep it separate from the
32-task ranked `B`.

## 3. Commit
One PR touching `competition.toml` only. Once merged, `pendingTbd(config)` returns `[]`
and `assertRunnable()` permits smoke/full runs — the pipeline is live.

## Verify it worked
```bash
node -e 'import("./competition/scoring/config.mjs").then(m=>console.log(m.pendingTbd(m.loadConfig())))'
# → []   (was: [ 'smoke.gate', 'full.eligibility_bar' ])
```
