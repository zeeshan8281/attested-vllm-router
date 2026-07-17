# Harness Arena — harness-efficiency competition

Make an AI coding agent as cheap as possible without making it dumber.

- Everyone runs the same vendored `pi` CLI through OpenRouter.
- Submissions may add plugins, skills, profiles, and configuration, but may not
  modify `pi` or contain task-specific solutions.
- TerminalBench 2.1 supplies the 84 scored tasks after excluding five tasks
  that require direct multimodal input.
- Entries must meet the frozen vanilla-pi baseline pass count.
- Qualifying entries rank by actual billed OpenRouter ledger spend.

## Evaluation flow

1. A PR may modify only `submissions/<github-login>/`.
2. Static containment, manifest, size, tripwire, and LLM-judge checks run.
3. A clean PR receives a capped median-of-three 16-task smoke run.
4. Passing smoke dispatches the capped 32-task ranked benchmark.
5. Integrity checks and ledger records produce `results/runs/<run-id>.json`.
6. `results/leaderboard.json` is regenerated for the static UI.

## Implementation

- `runner.mjs` orchestrates capped keys, Harbor trials, ledger reads, integrity
  checks, aggregation, and result writing.
- `anti-abuse/` contains PR containment, tripwire, and judge tooling.
- `scoring/` contains configuration, budget, OpenRouter, integrity, score, and
  result logic.
- `../kit/` is the participant CLI and iteration skill.

See `../docs/implementation-spec.md` for the design, `../docs/IMPLEMENTED.md`
for current status, and `LOCAL_SETUP.md` for local Harbor setup.

## Not live yet

Official smoke and full runs remain blocked until the OpenRouter wire format is
verified, the baseline probe freezes the `-1` thresholds in `competition.toml`,
and the new repository's GitHub environment and runner are configured.

Published run files deliberately include per-task pass vectors. This improves
auditability but exposes task names and per-entry outcomes; changing that
tradeoff later requires coordinated schema and UI changes.
