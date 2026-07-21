# CLI Local-Run harborSpawn — Design

**Date:** 2026-07-21
**Status:** Approved (design)
**Scope:** Phase 3 (final remaining item): implement the real `harborSpawn` in `cli/src/local/spawn.ts` so `arena run --local` invokes the user's installed harbor toolchain instead of throwing `requires a live environment`.

## Problem

`cli/src/local/spawn.ts:17` is the injected seam for `arena run --local`. Today it PATH-checks `docker`/`harbor` and then throws `harborSpawn requires a live environment; injected in tests`. The command therefore cannot perform a real local run. The maintainer-side reference (`kit/arena.mjs:56`) shows the shape of a real harbor invocation, but it lives inside the monorepo (with `agent/pi_agent.py`, `vendor/pi/`, `competition.toml`), whereas the CLI runs inside a user's forked **template repo** that contains only `arena.toml` + `AGENTS.md` + `skills/` + `agents/`.

## Goal

Implement `harborSpawn` as a thin shell over the user's **pre-installed** harbor toolchain: map the manifest/opts onto a `harbor run` invocation, run one invocation per trial, collect the output artifacts, and return `{ outDir, files }` for `run.ts` → `maybeUploadTrace`. Extract the argv/env-building and file-collection logic into pure, unit-tested functions; keep only the live `spawnSync("harbor", ...)` call untested (it cannot run in CI).

## Decisions (from brainstorming)

- **Runtime source:** the user pre-installs the harbor toolchain (harbor engine + agent adapter + dataset) as a documented prerequisite. The CLI shells out to the installed `harbor`; it does not pull a runner image or vendor a runtime. (Matches the existing docker/harbor PATH check and the spec's "real harbor + pi on the user's machine" wording, §5.3.)
- **Invocation mapping:** thin pass-through — manifest `benchmark` and `harness` names go straight to `harbor run` args. The CLI holds no benchmark→dataset / harness→adapter mapping tables and does not consult the API catalog.
- **Config delivery:** point harbor at the template `repoRoot` on disk (it already holds `AGENTS.md` + `skills/` + `agents/`) via an env var, mirroring the maintainer reference's `PI_SUBMISSION_DIR`. No temp-dir materialization.
- **Artifact collection:** after harbor writes `outDir`, recursively collect all files under it and return their paths as `files`.
- **Trials + testability:** loop trials (one harbor invocation per trial, into a `trial-<i>-harbor/` subdir like the maintainer). Extract pure `harborRunArgs` / `harborEnv` / `collectFiles`, unit-tested; keep the `spawnSync` composition as the thin untested live shell.

## Interfaces (unchanged public seam)

`cli/src/local/spawn.ts` keeps its existing exports/types:

```ts
export interface LocalSpawnOpts {
  repoRoot: string;
  tasks?: string[];
  trials: number;
  outDir: string;
  model: string;
  providerKey: string;
}
export type LocalSpawn = (opts: LocalSpawnOpts) => Promise<{ outDir: string; files: string[] }>;
export const harborSpawn: LocalSpawn;
```

`run.ts` and the `run.ts` seam tests are unchanged — they inject `spawn` and only assert the flow around it.

## Components (all in `cli/src/local/spawn.ts`)

### 1. `harborRunArgs(opts: LocalSpawnOpts, trialOut: string): string[]` — pure

Builds the `harbor run` argv, thin pass-through of manifest names:

```
["run", "-d", opts.<benchmark>, "--agent", opts.<harness>, "-m", opts.model, "-o", trialOut, ...tasks.flatMap(t => ["-t", t])]
```

- `benchmark` and `harness` are **not** in `LocalSpawnOpts` today; `run.ts` passes only `model`. The seam must carry them. **`LocalSpawnOpts` gains `benchmark: string` and `harness: string`**, and `run.ts:49` is updated to pass `manifest.target.benchmark` and `manifest.target.harness` (already parsed at `run.ts:24`).
- No `tasks` → omit `-t` entirely (harbor runs its default set).
- The provider key is **never** placed in argv.

### 2. `harborEnv(baseEnv: Record<string,string|undefined>, opts: LocalSpawnOpts): Record<string,string>` — pure

Builds the child env:

- Spread `baseEnv`.
- `OPENROUTER_API_KEY = opts.providerKey` (injected by name; value never in argv/logs).
- `PI_SUBMISSION_DIR = opts.repoRoot` (points harbor at the template repo on disk).

### 3. `collectFiles(dir: string): string[]` — pure

Recursively walk `dir`; return all **file** paths (directories excluded), sorted for stable ordering. Missing/empty dir → `[]`.

### 4. `harborSpawn: LocalSpawn` — thin live shell (untested)

```
1. PATH-check "docker" and "harbor" (existing `have()`); throw the existing message if missing.
2. for trialIndex in 0..opts.trials-1:
     trialOut = join(opts.outDir, `trial-${trialIndex}-harbor`)
     r = spawnSync("harbor", harborRunArgs(opts, trialOut),
                   { env: harborEnv(baseEnv, opts), stdio: ["ignore", "inherit", "inherit"] })
     if (r.error) throw r.error
     if (r.status !== 0) throw new Error(`harbor exited ${r.status}`)
3. return { outDir: opts.outDir, files: collectFiles(opts.outDir) }
```

`baseEnv` is `process.env` in production; the pure functions take it as a parameter so tests never touch the real environment.

## Data flow

```
arena run --local
  run.ts: parse arena.toml → manifest; assemble(repoRoot) → cfg
          providerKey = env.OPENROUTER_API_KEY (validated, else exit 2)
          spawn({ repoRoot, tasks, trials, outDir, model, benchmark, harness, providerKey })
  harborSpawn:
     PATH-check docker+harbor
     per trial: harbor run -d <benchmark> --agent <harness> -m <model> -o <trialOut> [-t <task>...]
                env: OPENROUTER_API_KEY (by name) + PI_SUBMISSION_DIR=<repoRoot>
     → { outDir, files: collectFiles(outDir) }
  run.ts: maybeUploadTrace(files) under consent (best-effort)
```

## Error handling & edge cases

- **Missing docker/harbor:** existing explicit throw before any trial — `local run needs '<tool>' on PATH — install the local toolchain or use --lightweight`.
- **harbor non-zero exit:** `throw new Error("harbor exited <status>")`; aborts before trace upload, no partial upload.
- **spawnSync launch failure (`r.error`):** throw `r.error` (clearer than a null status).
- **Provider key (argv):** validated in `run.ts:43` before spawn; injected by name in `harborEnv`, never in argv or logs. This guarantee covers the **argv/log** surface only — see the artifact-egress caveat below.
- **Provider key (artifact egress) — CAVEAT:** `harborSpawn` returns *every* file under `outDir` via `collectFiles`, and `run.ts` feeds them to `maybeUploadTrace` → `packageTrace` (`trace.ts`), which base64-encodes raw file **contents** and uploads them under the trace-share consent flag. `OPENROUTER_API_KEY` is present in the harbor child env; if harbor or the adapter writes that env (or a resolved config embedding it) into any artifact under `outDir`, `collectFiles` would sweep it into the upload. This egress path is **not** redacted here (`trace.ts` is out of scope). The safety assumption is therefore: *harbor must not write the provider key into `outDir` artifacts.* Follow-up FU-1 (below) tracks adding secret-pattern redaction in `packageTrace`.
- **trials default:** `run.ts` passes `trials ?? 1`; loop is always over a concrete count.
- **empty tasks:** `-t` omitted; `harborRunArgs` treats undefined/empty identically.
- **outDir harbor didn't populate:** `collectFiles` → `[]`; `maybeUploadTrace` with empty files is harmless (consent-guarded).

## Testing

- `harborRunArgs` — exact argv for: no-tasks, multi-task (`-t a -t b`), correct positions of model/benchmark/harness; assert provider key absent from argv.
- `harborEnv` — `OPENROUTER_API_KEY` set from `providerKey`; `PI_SUBMISSION_DIR` equals `repoRoot`; base env preserved.
- `collectFiles` — nested temp tree: all file paths returned, sorted, directories excluded; empty/missing dir → `[]`.
- `run.ts` seam tests — unchanged (spawn injected/stubbed).

## Accepted unverifiable live surface (stated, not a gap to fix)

A live-only seam cannot be exercised in CI. The following are **assumptions about the user's installed harbor/adapter contract** that cannot be verified from the CLI side or in CI, and are isolated in the pure builders so they can be adjusted in one place once validated against a real harbor install:

- The exact `harbor run` flag names (`-d`, `--agent`, `-m`, `-o`, `-t`). These were **chosen**, not verified against a live harbor. Note the maintainer reference (`kit/arena.mjs:59`) actually uses `--agent-import-path pi_agent:PiAgent` (not `--agent <name>`), a resolved `-d <dataset>` (not the raw benchmark name), plus `-n <concurrency>`/`PYTHONPATH`/`PI_VENDOR_*` — so the CLI's flag surface is a deliberate simplification, not a mirror. If the user's harbor shares the maintainer flag surface, `--agent <name>` will need adjusting. All flag literals live in `harborRunArgs` for one-place change.
- `PI_SUBMISSION_DIR` as the env var harbor/the adapter reads for the on-disk config dir. (Verified: `agent/pi_agent.py` in *this* monorepo does not currently read it; the maintainer `harborSpawn` sets it regardless. The CLI targets the user's installed adapter, whose contract is external.)
- That passing manifest `benchmark`/`harness` names directly resolves the dataset + adapter in the user's harbor install.
- That harbor does not write the provider key into `outDir` artifacts (see the artifact-egress caveat under Error handling).

The actual `spawnSync("harbor", ...)` composition remains untested (live-only), exactly as before.

## Follow-ups (tracked, out of this scope)

- **FU-1:** Redact known secret patterns (or filter env-derived files) in `packageTrace`/`trace.ts` so a provider key written into an artifact cannot be uploaded. Closes the artifact-egress caveat.
- **FU-2:** `packageTrace` names artifacts by `basename`, so multi-trial runs collide (`trial-0-harbor/result.json` and `trial-1-harbor/result.json` both upload as `result.json`). Use a path relative to `outDir` as the artifact name. The new multi-trial loop is what first makes this reachable.

## Change surface

- Modify: `cli/src/local/spawn.ts` — add `benchmark`/`harness` to `LocalSpawnOpts`; add pure `harborRunArgs`/`harborEnv`/`collectFiles`; implement `harborSpawn` composition.
- Modify: `cli/src/commands/run.ts:49` — pass `benchmark: manifest.target.benchmark` and `harness: manifest.target.harness` into `spawn(...)`.
- Create: `cli/test/spawn.test.ts` — unit tests for the three pure functions.

## Out of scope

- Pulling/publishing a prebuilt runner image; vendoring a runtime into the CLI.
- Benchmark→dataset / harness→adapter mapping tables or catalog-driven mapping.
- Parsing harbor's results into scores (the CLI uploads raw artifacts; scoring is server-side).
- Any change to `run.ts`'s lightweight path, `trace.ts`, or the API.
