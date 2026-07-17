# agent/ — pi ↔ Harbor adapter (WP2, spec §6.2)

The single Python component (D19). Harbor loads it in-process:

```bash
harbor run -d terminal-bench/terminal-bench-2-1 -t terminal-bench/<task> \
  --agent-import-path pi_agent:PiAgent \
  -m openrouter/z-ai/glm-5.2 -n 1
```

`runner.ts` sets the env the adapter reads: `OPENROUTER_API_KEY` (per-run capped key),
`PI_VENDOR_TARBALL` + `PI_VENDOR_SHA256` (vendored pi, D20), optional `PI_AGENT_ECHO=1`
(dry run), and opt-in `PI_AGENT_RAW_EVENTS=1` for local event-stream diagnostics.
See the module docstring in `pi_agent.py`.

## What differs from the upstream adapter
Forked from `badlogic/pi-terminal-bench`. Substantive change = **D20**: pi is installed
from the vendored tarball only (`install-pi.sh.j2` → `npm install -g /installed-agent/pi.tgz`),
never fetched from the npm registry, and `install()` checksum-gates the tarball before upload.
The gate is **fail-closed** (SEC C2b): a missing/blank `PI_VENDOR_TARBALL` or
`PI_VENDOR_SHA256` raises and refuses to install, and `install-pi.sh.j2` re-verifies the
sha256 (`sha256sum -c`) before `npm install` (defense in depth). Plus an echo mode so CI
can exercise the harness plumbing without a key.

## Validated
- **Offline (`pytest test_pi_agent.py`):** model parsing, run-command shape,
  provider-key passthrough, echo switch, D20 install-template content, the fail-closed
  checksum gate, and the install-template sha256 verification.
- **Live, key-free (oracle):** `harbor run ... -a oracle` passes end-to-end (reward 1.0 on
  `fix-git`), proving harbor→Docker→verifier. See `competition/LOCAL_SETUP.md`.
- **Live, key-free (D20 install path):** echo-mode run against `fix-git` with the vendored
  tarball — `install()` uploaded `vendor/pi/pi.tgz`, checksum passed, in-container
  `npm install -g /installed-agent/pi.tgz` succeeded ("added 127 packages", `pi --help` OK),
  Errors = 0. The whole install+run+verify plumbing works from vendored source only.
- **Live, paid production canary:** GLM 5.2 completed `fix-git` with reward 1.0,
  zero exceptions, a reconciled OpenRouter ledger, and $0.0229 billed usage in
  [run 29572863509](https://github.com/mcclurejt/harness-arena/actions/runs/29572863509).

## Evidence retention

Pi's raw JSON mode emits cumulative `message_update` snapshots: every token can
repeat the complete assistant response-so-far. Retaining that stream directly
therefore grows quadratically on long tasks. Production runs keep two bounded,
complementary artifacts instead:

- `session.jsonl` is pi's complete logical conversation/tool transcript.
- `pi-output.jsonl` contains only final assistant ledger metadata (`responseId`,
  provider/model, usage, stop reason) plus truncated early-failure diagnostics.

Set `PI_AGENT_RAW_EVENTS=1` only for a deliberate local diagnostic. That opt-in
keeps the unfiltered JSON event stream in `pi-output.jsonl`; the scoring runner
still parses it incrementally to avoid loading the whole file into memory.

## Harbor pin
`harbor==0.18.0` (pyproject). The adapter is ported to Harbor's current async
`install` / `run` interface so it can execute TerminalBench 2.1.
