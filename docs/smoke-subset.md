# Smoke Subset — Terminal-Bench 2.x

Companion to [benchmark-cost-survey.md](./benchmark-cost-survey.md). Defines the fixed 16-task smoke set used for local iteration and as the CI gate before the ranked 32-task run.

Decisions locked 2026-07-16:

- **Size: 16 tasks**, same set for local iteration and CI, fully public. (Faster/cheaper local iteration is a possible future improvement — punted for now.)
- **Gate threshold: frozen to an absolute number after the baseline probe run** (vanilla pi + GLM 5.2). Announced as "baseline − 1" until then.
- **Benchmark source:** the official TerminalBench 2.1 Hub dataset. Its task
  definitions contain the authoritative, revised Docker-image pins.

## 1. Purpose

Two jobs, one task list:

1. **Local iteration signal** — a participant runs it with their own OpenRouter key and gets a pass count + billed cost that predicts how the full run will rank them.
2. **CI gate** — a PR must clear it before the maintainer-funded ranked 32-task run fires.

It is a **gate, not the score**. The full run decides the leaderboard. Gaming the smoke set only buys admission to the run that actually counts, which is why the set can be public.

## 2. Composition rules

Derived from the scored 84-task subset of the official TerminalBench 2.1 dataset:

- **Full-benchmark exclusions:** the scored subset omits the 5 direct-multimodal tasks (`code-from-image`, `chess-best-move`, `financial-document-processor`, `path-tracing`, `extract-moves-from-video`) because most of the 9 allowlisted models are text-only.
- **Exclude runtime outliers** (`build-pov-ray` 12000s, `sam-cell-seg` 7200s, and the 3600s tier) — any one would dominate smoke wall-clock and cost.
- **Stratify proportionally** to the full bench: 52 medium / 28 hard / 4 easy across 15 categories, software-engineering dominant (24/84).
- **Include one 1800s-tier task** so the caching/context-management levers participants tune are actually exercised; everything else from the cheap 900s / 1-CPU / 2GB tier.

## 3. The 16 tasks

| # | Task | Category | Difficulty | Agent timeout |
|---|------|----------|------------|---------------|
| 1 | fix-git | software-engineering | easy | 900s |
| 2 | git-leak-recovery | software-engineering | medium | 900s |
| 3 | pypi-server | software-engineering | medium | 900s |
| 4 | kv-store-grpc | software-engineering | medium | 900s |
| 5 | write-compressor | software-engineering | hard | 900s |
| 6 | nginx-request-logging | system-administration | medium | 900s |
| 7 | configure-git-webserver | system-administration | hard | 900s |
| 8 | modernize-scientific-stack | scientific-computing | medium | 600s |
| 9 | sanitize-git-repo | security | medium | 900s |
| 10 | password-recovery | security | hard | 900s |
| 11 | query-optimize | data-science | medium | 900s |
| 12 | custom-memory-heap-crash | debugging | medium | 1800s |
| 13 | db-wal-recovery | file-operations | medium | 900s |
| 14 | model-extraction-relu-logits | mathematics | hard | 900s |
| 15 | regex-log | data-processing | medium | 900s |
| 16 | pytorch-model-cli | model-training | medium | 900s |

Profile: 1 easy / 11 medium / 4 hard across 10 categories — an 18% proportional sample of the full bench. All tasks 1 CPU / 2048 MB. Worst-case total agent budget ≈ 15,000s; at `--n-concurrent 4` that is ≤1 hour wall clock, typically far less.

Note: `pypi-server` was among the 14 tasks affected by the missing-`procps` crash bug — fixed in the pinned Verified images, one of the reasons for pinning.

## 4. Running it

Harbor has no lite-dataset or category-filter mechanism; subset selection is by repeatable `-i` task-name filters:

```sh
harbor run -d terminal-bench/terminal-bench-2-1 \
  -i terminal-bench/fix-git -i terminal-bench/git-leak-recovery \
  -i terminal-bench/pypi-server -i terminal-bench/kv-store-grpc \
  -i terminal-bench/write-compressor -i terminal-bench/nginx-request-logging \
  -i terminal-bench/configure-git-webserver -i terminal-bench/modernize-scientific-stack \
  -i terminal-bench/sanitize-git-repo -i terminal-bench/password-recovery \
  -i terminal-bench/query-optimize -i terminal-bench/custom-memory-heap-crash \
  -i terminal-bench/db-wal-recovery -i terminal-bench/model-extraction-relu-logits \
  -i terminal-bench/regex-log -i terminal-bench/pytorch-model-cli \
  -m "<model>" -a "<agent>" --n-concurrent 4
```

The participant kit wraps this in a single command.

## 5. Trials and scoring

- **Median-of-3 trials** per smoke evaluation. Per-task token usage varies up to 30x across runs; a single trial is noise.
- Each trial scored independently: tasks passed + total billed dollars from OpenRouter generation records (cache telemetry included).
- Report the **median pass count** and **median cost** across the 3 trials. Not pass@3 (inflates), not mean (outlier-sensitive).
- **Smoke gate = pass count only.** Cost is recorded and displayed but not gated at smoke stage — cost judgment belongs to the full run, where it is measured properly.
- GLM 5.2's smoke cost is deliberately left uncalibrated until the baseline probe; the
  probe result will determine whether the current CI caps are suitable.

## 6. Gate threshold

Cannot be set before the baseline probe (vanilla pi + GLM 5.2 on the ranked 32). Shape:

- Baseline probe yields a smoke pass count `B`.
- Gate announced as `≥ B − 1` (one task of noise margin), then **frozen to that absolute number** in the rules so participants aren't chasing a moving target.

## 7. Validation plan (post-probe)

Run 2–3 harness variants (vanilla pi; pi + compaction plugin; a lean agent profile) on the smoke and ranked sets, with periodic full-84 audits:

- Check smoke cost rank predicts full-run cost rank (Spearman).
- If predictiveness is poor, rebalance the timeout mix (more 1800s representation) rather than growing the set.

## 8. Open items

- Baseline probe run (blocks the gate number and validation).
- Future: an even cheaper local iteration tier (e.g. 5-task micro-set or single-trial mode) — explicitly punted.
