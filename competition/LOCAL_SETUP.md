# Local harness setup (v2 unblock)

Gets `harbor` + `pi` running locally so the eval core (`competition/runner.mjs`,
§6.1) can be exercised against a real interface instead of docs, and so
participants can iterate locally with `arena run --local`. TerminalBench 2.1
requires the current Harbor runtime.

## TL;DR of what unblocked it

- **`badlogic/pi-terminal-bench`** already implements the pi↔Harbor adapter the
  spec (§6.2) treats as an unbuilt "load-bearing new component". It passes
  `OPENROUTER_API_KEY` through and parses `provider/model`, so
  `-m openrouter/z-ai/glm-5.2` works with **no changes**. Fork + pin, don't rebuild.
- Harbor 0.18.0 resolves the official `terminal-bench/terminal-bench-2-1` Hub
  dataset and supplies the verifier runtime required by TerminalBench 2.1. This
  repository's adapter is ported to its async `install` / `run` API.

## Install (reproducible)

```bash
# harbor CLI (global, for oracle/inspection) — Python
uv tool install harbor            # -> harbor 0.18.0, bins: harbor/hb/hr

# pi coding agent — Node/npm. Global dir is root-owned here, so use a user prefix:
npm config set prefix ~/.local
npm install -g @earendil-works/pi-coding-agent   # -> pi 0.74.2 at ~/.local/bin/pi
# NB: the adapter installs @mariozechner/pi-coding-agent *inside the task
# container* via nvm+node22 (install-pi.sh.j2). Same agent; container has its own.

# adapter + a COMPATIBLE harbor, in an isolated venv
mkdir -p ~/workspaces && cd ~/workspaces
git clone https://github.com/badlogic/pi-terminal-bench && cd pi-terminal-bench
uv venv && source .venv/bin/activate
uv pip install -e ".[dev]"
uv pip install 'harbor==0.18.0'
python -c "from pi_terminal_bench import PiAgent; print(PiAgent.name())"  # -> pi
```

Requires Docker running (have 29.2.0).

## Run interface (Harbor 0.18.0)

For day-to-day iteration, drive the eval through the CLI:

```bash
arena run --local        # runs the eval core against your local harbor + pi
```

The raw `harbor run` invocations below are for direct inspection/oracle checks; the
CLI wraps the same interface.

```bash
source ~/workspaces/pi-terminal-bench/.venv/bin/activate
# key-free end-to-end validation (reference solution + verifier):
harbor run -d terminal-bench/terminal-bench-2-1 -t terminal-bench/<task> -a oracle -n 1 -o ./out
# pi against a model:
harbor run -d terminal-bench/terminal-bench-2-1 -t terminal-bench/<task> \
  --agent-import-path pi_terminal_bench:PiAgent \
  -m openrouter/z-ai/glm-5.2 -n 1 -o ./out
```

Flag deltas vs `docs/smoke-subset.md` §4 (which assumes a newer/other harbor):
- `-t/--task` selects one package reference such as `terminal-bench/fix-git`;
  repeatable `-i/--include-task-name` filters a `-d` dataset run by qualified
  task name, such as `terminal-bench/fix-git`.
- `-o/--jobs-dir` for output; `-n/--n-concurrent`.
- The evaluation runner applies its fail-closed task-network compose-template patch
  during image build; use that image for production-equivalent local checks.

## Still blocked
- **OpenRouter key** — needed for any pi run, the baseline probe, and to
  live-validate `scoring/openrouter.mjs` response shapes. Oracle needs no key.
- Cost source: adapter self-reports cost from pi's JSON; the competition scores
  **OpenRouter billed generation records** instead (`scoring/openrouter.mjs`), so
  we don't depend on the adapter's number.
