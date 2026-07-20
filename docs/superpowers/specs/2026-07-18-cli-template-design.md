# Harness Arena CLI + Template Repo — Design

> Companion to `2026-07-17-api-infra-design.md`. That spec defines the API and
> its data model (`HarnessConfig` = `instruction` + `skills` + `agents`,
> `VersionedHarness`, `BenchmarkVariant`, `BenchmarkSubmission`, `BenchmarkRun`,
> `training_consent_*`, API-key + OAuth device-code auth). This spec defines the
> two client-side deliverables the API spec explicitly stubbed: the standalone
> **`arena` CLI** and the canonical **template repo** that serves as the user's
> base of operations.

## 1. Goal

Ship a TypeScript CLI and a companion template repo that let a user:

1. Install the CLI and the arena agent-skill in one `curl | bash` step.
2. Clone the template repo, edit a harness overlay (`AGENTS.md` + `skills/**` +
   `agents/**`), and have those files deterministically assembled into the API's
   `HarnessConfig` and submitted for benchmarking.
3. Iterate through three run tiers — **local**, **lightweight**, **full** — with
   an agent guiding the loop.
4. Fork a winning submission's config to iterate from.
5. Optionally share improvement-loop traces (consent-gated).

The CLI is a **thin, stateless client** of the API. It never scores, judges, or
gates authoritatively — the API owns all writes, scoring, judging, and the
canonical consent record. Local checks are cheap pre-flights only.

## 2. Deliverables & boundaries

### 2.1 Two deliverables

- **`arena` CLI** — Bun-compiled, per-platform standalone binary. Distributed
  via `curl | bash`, which also installs the global **`arena` skill** into every
  detected agent. Config/token/consent stored in `~/.config/arena/`.
- **Template repo** — a canonical GitHub repo (`harness-arena/template`) the user
  git-clones. The user's base of operations: edit `AGENTS.md`,
  `skills/<name>/SKILL.md`, and `agents/<name>.md`; a manifest (`arena.toml`)
  pins targeting. The CLI assembles exactly these files into a `HarnessConfig`.

### 2.2 Run tiers

| Tier            | Where                                | Tasks              | Pays for inference   | Traces                                    |
| --------------- | ------------------------------------ | ------------------ | -------------------- | ----------------------------------------- |
| **local**       | user's machine (harbor + pi + Docker)| user-chosen subset | user's provider key  | uploaded by CLI **if consented**          |
| **lightweight** | arena workers via API                | reduced `variant`  | per API model policy | captured server-side under consent flag   |
| **full**        | arena workers via API                | ranked `variant`   | per API model policy | captured server-side under consent flag   |

"Lightweight" and "local" are different axes: lightweight = a reduced task set
run over the API; local = a real harness run on the user's own machine. The CLI
supports both.

### 2.3 Boundary rules

- The **API owns** all DB writes, scoring, judging, and the authoritative
  consent record (`training_consent_version`/`training_consent_at`).
- Local `lint` is a structural + static tripwire pre-flight — never a substitute
  for the server judge.
- One **global `arena` skill** (installed per-agent) teaches the CLI + loop and
  answers questions from local repo content when cwd is inside a template repo.
  The template's `skills/` and `agents/` are **user harness content**, not agent
  instructions.
- The CLI shares the `contentHash(instruction, skills, agents)` helper with the
  API (via the shared workspace) so hashing can never drift between client and
  server.

## 3. Repo / workspace placement

- The CLI lives in a new **`cli/`** Bun workspace package, alongside `api/`. It
  imports the `contentHash` helper from a shared location so client/server
  hashing is identical.
- The **template repo is a separate GitHub repo** (`harness-arena/template`), not
  part of this workspace. `arena clone` git-clones it.

## 4. Template repo

### 4.1 Layout

```
arena.toml            # manifest — the only file the CLI reads for targeting
AGENTS.md             # → HarnessConfig.instruction (the harness overlay prompt)
skills/
  <skill-name>/
    SKILL.md          # → HarnessConfig.skills["<skill-name>"]
agents/
  <agent-name>.md     # → HarnessConfig.agents["<agent-name>"] (opencode-style
                      #   agent definition w/ frontmatter incl. per-agent model)
README.md             # human/agent-facing: what this repo is, how to iterate
.gitignore            # ignores .arena/ (local run artifacts, token cache)
```

Only `AGENTS.md`, `skills/**/SKILL.md`, and `agents/**.md` contribute to the
submitted config. Everything else (README, .gitignore, local artifacts) is
ignored by assembly.

### 4.2 Manifest — `arena.toml`

```toml
[target]
benchmark       = "terminal-bench-2-1"   # must match an API benchmark name
variant         = "text_only"            # named task subset; lightweight/full both reference variants
harness_version = "latest"               # resolves server-side to pinned VersionedHarness; or a literal version
provider        = "openrouter"
model           = "z-ai/glm-5.2"         # must be in the API allowlist

[entry]
name        = "my-cheap-harness"         # leaderboard display name
description = "one-liner"
```

`harness_version = "latest"` is the shipped default so submissions always resolve
to the current pinned harness.

### 4.3 Assembly (deterministic, CLI-side)

1. Read `arena.toml`; validate required fields against the API-served catalog
   (allowed benchmark / variant / model).
2. `instruction` = contents of `AGENTS.md`.
3. `skills` = `{ "<name>": <SKILL.md body> }` for each `skills/<name>/SKILL.md`,
   keyed by directory name.
4. `agents` = `{ "<name>": <agent-def body> }` for each `agents/<name>.md`, keyed
   by file basename. Verbatim bodies (frontmatter included).
5. `content_hash` = `contentHash(instruction, skills, agents)` — the **same**
   helper the API uses, so server-side dedup and the leaderboard's
   `instruction` / `skills` / `agents` filters align.
6. Enforce caps locally: total ≤ 1 MB, ≤ 200 files; only `AGENTS.md`,
   `skills/**`, and `agents/**` contribute.

### 4.4 Fork (inverse of assembly)

`arena fork <submission-id>` fetches the submission's `HarnessConfig` from the
API and writes:
- `HarnessConfig.instruction` → `AGENTS.md`
- each `skills[name]` → `skills/<name>/SKILL.md`
- each `agents[name]` → `agents/<name>.md`
- `arena.toml`'s `harness_version` ← the forked submission's version

A round-trip (config → files → re-assemble) must produce an identical
`content_hash`.

## 5. CLI command surface

All commands are subcommands of `arena`. Auth/config/consent live in
`~/.config/arena/config.json` (token, active API base URL, local consent flag).
`ARENA_API_KEY` env var overrides the stored token for non-interactive/CI use.

Commands that operate on a config (`lint`, `run`, `submit`, `fork`) require a
**template repo context**, detected via the presence of `arena.toml`. Outside
one, they exit non-zero with: *"run inside a cloned template repo, or `arena
clone` first."*

### 5.1 Auth & config

- `arena login` — GitHub OAuth **device-code**: print a code + verification URL,
  poll until authorized, store the token. `--api-key <k>` (or `ARENA_API_KEY`)
  for the non-interactive path.
- `arena logout` — clear the stored token.
- `arena consent [--share | --no-share]` — view/set trace-sharing consent. Writes
  the local flag **and** PATCHes the server user record
  (`training_consent_version`/`_at`). No flag → print current state.

### 5.2 Get a base of operations

- `arena clone [dir]` — git-clone the canonical template repo. Warn if the
  template's committed revision / pinned harness version is stale vs the API's
  current template revision / `latest`.
- `arena fork <submission-id> [--into <dir>]` — hydrate a template repo from an
  existing submission's config (see §4.4).

### 5.3 Iterate (inside a template repo)

- `arena lint` — structural + static tripwire pre-flight on the assembled config.
  Non-zero exit on hard structural errors; warnings for tripwire hits. No spend.
- `arena run --local [--tasks a,b] [--trials N] [--out dir]` — real harbor + pi
  run on the user's machine using the user's provider key; write artifacts
  locally under `.arena/out/`. If consented, upload transcripts/artifacts to the
  API afterward (best-effort; §7).
- `arena run --lightweight` — assemble + upload the config, call the API to run
  the reduced `variant` on arena workers; print the returned run id and, when
  finished, its result.
- `arena submit` — assemble + upload the config and enqueue a **full** ranked run
  via the API. Runs `lint` first; refuses on hard errors before any spend.

### 5.4 Browse & inspect

- `arena list [--filter ...] [--order-by score|time|cost] [--asc] [--page N]` —
  leaderboard rows via `GET /benchmark`; filters mirror the API
  (username/model/harness/harness_version/variant/instruction/skills/agents).
- `arena show <submission-id>` — combined status + result detail via
  `GET /benchmark/:id`.
- `arena status <run-id>` — poll a run's state (used after lightweight/full).

### 5.5 Maintenance

- `arena update` — self-update the binary from the releases host; re-sync
  per-agent skills.
- `arena version` — print CLI version, resolved API base, and pinned
  template/harness version.

### 5.6 Not in scope

- No configurable "level of involvement" / autonomy policy. Deciding when a
  lightweight result is "competitive" enough to `submit` is **agent judgment via
  the skill**, not a CLI-enforced policy. `run --lightweight` and `submit` are
  distinct explicit steps.

## 6. Installer, agent-skill install & self-update

### 6.1 `curl | bash` bootstrap (`install.sh`, served from the releases host)

1. Detect OS/arch (darwin/linux × arm64/x64); map to the matching Bun-compiled
   binary asset.
2. Download the binary + checksum, **verify the checksum**, install to
   `~/.local/bin/arena` (fallback `/usr/local/bin`), `chmod +x`, ensure PATH
   (print the line to add if missing).
3. Install the global `arena` skill into every **detected** agent (§6.2).
4. Prompt for trace-sharing consent (`Share improvement-loop traces? [y/N]`);
   write the choice to `~/.config/arena/config.json`. Non-interactive installs
   default to **no-share** and print how to enable later. The authoritative
   server record is written on first `arena login` / `arena consent`.
5. Print next steps: `arena login`, then `arena clone`.

### 6.2 Agent-skill install (per-agent adapters)

One skill source is bundled in the binary (`skill/SKILL.md` + assets). The
installer enumerates known agents via an **agent-registry** table and, for each
**present** agent, writes the skill into that agent's convention:

| Agent       | Install path (convention)          |
| ----------- | ---------------------------------- |
| Claude Code | `~/.claude/skills/arena/`          |
| opencode    | `~/.config/opencode/skills/arena/` |
| Codex       | Codex skills/prompt dir            |
| pi          | pi config/skills dir               |

- Absent agents are skipped; the installer prints a summary
  (`installed → [...]; skipped → [...]`).
- Re-running is idempotent (overwrites only the arena skill).
- Adding a new agent = one registry entry (keeps the "install to all agents"
  story extensible).
- **Implementation detail:** exact Codex/pi paths are pinned during
  implementation by checking each agent's current convention. This is a lookup,
  not a design unknown.

### 6.3 Self-update

`arena update` checks the releases endpoint for a newer version, downloads +
verifies the platform binary, atomically replaces the running binary, and
re-runs the per-agent skill sync.

### 6.4 The global `arena` skill

A single, agent-agnostic skill. Its responsibilities:

- Teach the CLI command surface and the **local → lightweight → full** loop.
- When cwd is inside a template repo (detected via `arena.toml`), answer
  questions from the repo's `README.md` + manifest + `arena` CLI output (`lint`,
  `list`, `show`, `status`). No dedicated help endpoint.
- Guide iteration: analyze local run artifacts, make one change, `arena lint`,
  `arena run --local` / `--lightweight`, and `arena submit` when results look
  competitive (agent judgment — see §5.6).

## 7. Trace upload (local runs only; consent-gated)

- After `arena run --local` completes, if the **local** consent flag is set, the
  CLI packages the run's transcripts + artifacts (under `.arena/out/<run>/`) and
  uploads them to the API, which stores them in the raw-traces S3 bucket tagged
  to the user + this config's `content_hash`.
- Upload is **best-effort and non-blocking**: a failed upload prints a warning,
  never fails the run.
- Only local-loop traces are CLI-uploaded. Lightweight/full traces are captured
  server-side by the workers under the same server consent flag. No consent →
  nothing uploaded.
- The **local flag is a fast gate; the server record is source of truth.**
  Consent is reconciled with the server on `login` / `consent`.

## 8. Error handling

Consistent taxonomy; failures propagate (nothing swallowed); secrets (tokens,
provider keys) are never logged.

- **Auth** (401 / expired token) → prompt to re-run `arena login`; on the
  API-key path, exit non-zero with a clear message.
- **Context** (command needs a template repo, none found) → explicit "run inside
  a cloned template repo, or `arena clone` first."
- **Validation** (lint hard failures, unknown benchmark/variant/model) →
  non-zero exit, itemized reasons; `submit`/`run` refuse before any spend.
- **Network/API** → surface the API's structured error + status; retry only
  idempotent GETs (`status`, `list`, `show`) with backoff; **never** auto-retry a
  spend/submit.
- **Local toolchain missing** (Docker/harbor/pi absent for `run --local`) →
  detect up-front and instruct, rather than failing mid-run.

## 9. Testing strategy

Bun test runner, matching the `api/` package.

- **Assembly/lint** — pure functions over fixture template dirs: AGENTS.md +
  skills + agents → HarnessConfig mapping, `content_hash` parity with the API's
  `contentHash`, cap enforcement, every lint rule (hard vs warning).
- **Manifest validation** — valid/invalid `arena.toml` fixtures against a fake
  catalog.
- **API client** — against a stubbed HTTP layer: device-code polling, `submit` /
  `run --lightweight` request shapes, `list` / `show` / `status` parsing, error
  taxonomy, no-retry-on-spend.
- **Fork** — round-trip: config JSON → files → re-assemble → identical
  `content_hash`.
- **Installer** — shell test of `install.sh` OS/arch detection + checksum verify
  (dry-run download); agent-registry install into a temp HOME with fake agent
  dirs, verifying detected-vs-skipped behavior and idempotency.
- **Consent gating** — local run with/without the consent flag exercises the
  upload path via a stubbed uploader (asserts nothing uploaded when unconsented).
- Real harbor + pi execution is **not** unit-tested (needs Docker + a provider
  key); the spawn seam is injected so `run --local` is tested with a fake spawn,
  as today's `smokeCmd` does.

## 10. Open questions / implementation lookups

These are not design unknowns — they are values to pin during implementation:

- Exact Codex / pi skill-install paths (§6.2).
- Releases host URL + binary asset naming scheme for `install.sh` and
  `arena update`.
- The API endpoint(s) for: catalog (allowed benchmark/variant/model + current
  template revision), submission config fetch (for `fork`), and local-trace
  upload — these must exist in the API spec or be added there.
