# CLI Local-Run harborSpawn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the real `harborSpawn` in `cli/src/local/spawn.ts` so `arena run --local` invokes the user's pre-installed harbor toolchain instead of throwing `requires a live environment`.

**Architecture:** Split `spawn.ts` into three pure, unit-tested functions (`harborRunArgs`, `harborEnv`, `collectFiles`) plus a thin untested live shell (`harborSpawn`) that composes them around `spawnSync("harbor", ...)`. Extend the `LocalSpawnOpts` seam with `benchmark`/`harness` and pass them from the manifest in `run.ts`.

**Tech Stack:** Bun/TypeScript, `bun:test`, `node:child_process` (`spawnSync`), `node:fs`.

## Global Constraints

- The provider key (`OPENROUTER_API_KEY`) is injected into the child env **by name** via `harborEnv`; it must NEVER appear in the `harbor` argv.
- Manifest names pass straight through to harbor: `benchmark` → `-d`, `harness` → `--agent`. No mapping tables, no catalog lookup.
- Config is delivered to harbor by pointing it at the template `repoRoot` via `PI_SUBMISSION_DIR=<repoRoot>` (mirrors the maintainer reference `kit/arena.mjs:63`).
- Artifacts: recursively collect all **files** (directories excluded) under `outDir`, sorted for stable order.
- One `harbor run` invocation per trial, writing into `trial-<i>-harbor/` subdirs of `outDir` (mirrors `kit/arena.mjs:58`).
- Pure functions take `baseEnv` as a parameter — tests never read the real `process.env`.
- The `spawnSync("harbor", ...)` composition inside `harborSpawn` stays untested (live-only, cannot run in CI). The three pure functions get real unit tests.
- The public seam (`LocalSpawn` type, `harborSpawn` export) and the `run.ts` seam tests (`cli/test/cmd-run.test.ts`) stay behavior-compatible — the injected-spawn tests must still pass unchanged.
- Work in worktree `/private/tmp/harness-arena-spawn` on branch `feat/cli-harbor-spawn` (already created off `origin/main`). All commands run from the repo root unless noted. Deps are already installed in this worktree (repo-root `bun install` has been run, so the `@harness-arena/shared` workspace symlink exists) — do NOT run `bun install`. Baseline: `cd cli && bun test` = 60 pass / 0 fail.

---

### Task 1: Pure functions — `harborRunArgs`, `harborEnv`, `collectFiles`

**Files:**
- Modify: `cli/src/local/spawn.ts` (extend `LocalSpawnOpts`; add three exported pure functions)
- Create: `cli/test/spawn.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces, in `cli/src/local/spawn.ts`:
  - `LocalSpawnOpts` gains two required fields: `benchmark: string`, `harness: string` (added to the existing interface).
  - `export function harborRunArgs(opts: LocalSpawnOpts, trialOut: string): string[]`
  - `export function harborEnv(baseEnv: Record<string, string | undefined>, opts: LocalSpawnOpts): Record<string, string>`
  - `export function collectFiles(dir: string): string[]`

- [ ] **Step 1: Write the failing tests**

Create `cli/test/spawn.test.ts`:

```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harborRunArgs, harborEnv, collectFiles, type LocalSpawnOpts } from "../src/local/spawn";

function opts(over: Partial<LocalSpawnOpts> = {}): LocalSpawnOpts {
  return {
    repoRoot: "/repo",
    trials: 1,
    outDir: "/out",
    model: "openrouter/m",
    benchmark: "tb",
    harness: "opencode",
    providerKey: "sk-secret",
    ...over,
  };
}

describe("harborRunArgs", () => {
  it("builds the base invocation with no tasks", () => {
    expect(harborRunArgs(opts(), "/out/trial-0-harbor")).toEqual([
      "run", "-d", "tb", "--agent", "opencode", "-m", "openrouter/m", "-o", "/out/trial-0-harbor",
    ]);
  });

  it("appends -t per task", () => {
    expect(harborRunArgs(opts({ tasks: ["a", "b"] }), "/out/trial-0-harbor")).toEqual([
      "run", "-d", "tb", "--agent", "opencode", "-m", "openrouter/m", "-o", "/out/trial-0-harbor",
      "-t", "a", "-t", "b",
    ]);
  });

  it("treats empty tasks like no tasks", () => {
    expect(harborRunArgs(opts({ tasks: [] }), "/out/t")).toEqual([
      "run", "-d", "tb", "--agent", "opencode", "-m", "openrouter/m", "-o", "/out/t",
    ]);
  });

  it("never places the provider key in argv", () => {
    const args = harborRunArgs(opts({ tasks: ["x"] }), "/out/t");
    expect(args).not.toContain("sk-secret");
  });
});

describe("harborEnv", () => {
  it("injects the provider key by name and points harbor at repoRoot", () => {
    const env = harborEnv({ PATH: "/usr/bin", HOME: "/h" }, opts());
    expect(env.OPENROUTER_API_KEY).toBe("sk-secret");
    expect(env.PI_SUBMISSION_DIR).toBe("/repo");
  });

  it("preserves the base env", () => {
    const env = harborEnv({ PATH: "/usr/bin" }, opts());
    expect(env.PATH).toBe("/usr/bin");
  });
});

describe("collectFiles", () => {
  it("returns all file paths recursively, sorted, excluding dirs", () => {
    const root = mkdtempSync(join(tmpdir(), "arena-collect-"));
    mkdirSync(join(root, "sub", "deep"), { recursive: true });
    writeFileSync(join(root, "b.json"), "{}");
    writeFileSync(join(root, "a.txt"), "x");
    writeFileSync(join(root, "sub", "c.log"), "l");
    writeFileSync(join(root, "sub", "deep", "d.jsonl"), "{}");
    const files = collectFiles(root);
    expect(files).toEqual([
      join(root, "a.txt"),
      join(root, "b.json"),
      join(root, "sub", "c.log"),
      join(root, "sub", "deep", "d.jsonl"),
    ]);
  });

  it("returns [] for a missing directory", () => {
    expect(collectFiles(join(tmpdir(), "arena-does-not-exist-xyz"))).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd cli && bun test test/spawn.test.ts`
Expected: FAIL — `harborRunArgs`/`harborEnv`/`collectFiles` are not exported yet (import error or "not a function").

- [ ] **Step 3: Extend `LocalSpawnOpts` and implement the three functions**

In `cli/src/local/spawn.ts`, replace the current file contents down through the `LocalSpawn` type with the extended interface, and add the three functions. The full new top of the file:

```ts
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface LocalSpawnOpts {
  repoRoot: string;
  tasks?: string[];
  trials: number;
  outDir: string;
  model: string;
  benchmark: string;
  harness: string;
  providerKey: string;
}
export type LocalSpawn = (opts: LocalSpawnOpts) => Promise<{ outDir: string; files: string[] }>;

/** Build the `harbor run` argv. Manifest names pass straight through; the
 *  provider key is never placed here (it goes in the env, by name). */
export function harborRunArgs(opts: LocalSpawnOpts, trialOut: string): string[] {
  const args = ["run", "-d", opts.benchmark, "--agent", opts.harness, "-m", opts.model, "-o", trialOut];
  for (const t of opts.tasks ?? []) args.push("-t", t);
  return args;
}

/** Child env for harbor: inject the provider key by name and point harbor at
 *  the template repo on disk (mirrors the maintainer reference). */
export function harborEnv(baseEnv: Record<string, string | undefined>, opts: LocalSpawnOpts): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) if (v !== undefined) env[k] = v;
  env.OPENROUTER_API_KEY = opts.providerKey;
  env.PI_SUBMISSION_DIR = opts.repoRoot;
  return env;
}

/** Recursively collect every file path under dir (directories excluded),
 *  sorted for stable ordering. Missing dir → []. */
export function collectFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}
```

Leave the existing `have()` helper and the `harborSpawn` export below this for now (Task 2 rewrites `harborSpawn`). If leaving the old `harborSpawn` causes a duplicate-import or unused-import error, keep the old `harborSpawn` body unchanged in this task — it still compiles because it references only `spawnSync`/the message. Do NOT delete `have()`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd cli && bun test test/spawn.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Typecheck**

Run: `cd cli && bun run typecheck`
Expected: clean. (If the old `harborSpawn` now references removed imports, it will surface here — but per Step 3 the old body only uses `spawnSync`/`have`, both still present.)

- [ ] **Step 6: Commit**

```bash
git add cli/src/local/spawn.ts cli/test/spawn.test.ts
git commit -m "feat(cli): pure harbor argv/env builders + recursive file collector"
```

---

### Task 2: `harborSpawn` live composition

**Files:**
- Modify: `cli/src/local/spawn.ts` (replace the `harborSpawn` export)

**Interfaces:**
- Consumes: `harborRunArgs`, `harborEnv`, `collectFiles`, `LocalSpawnOpts` (Task 1); the existing `have()` helper.
- Produces: `export const harborSpawn: LocalSpawn` that PATH-checks docker+harbor, runs one `harbor` invocation per trial into `trial-<i>-harbor/`, throws on launch error or non-zero exit, and returns `{ outDir, files: collectFiles(outDir) }`.

- [ ] **Step 1: Replace the `harborSpawn` export**

In `cli/src/local/spawn.ts`, replace the existing `have()` + `harborSpawn` block (currently lines ~13–24) with:

```ts
function have(cmd: string): boolean {
  return spawnSync("which", [cmd], { stdio: "ignore" }).status === 0;
}

export const harborSpawn: LocalSpawn = async (opts) => {
  for (const tool of ["docker", "harbor"]) {
    if (!have(tool)) throw new Error(`local run needs '${tool}' on PATH — install the local toolchain or use --lightweight`);
  }
  for (let trialIndex = 0; trialIndex < opts.trials; trialIndex++) {
    const trialOut = join(opts.outDir, `trial-${trialIndex}-harbor`);
    const r = spawnSync("harbor", harborRunArgs(opts, trialOut), {
      env: harborEnv(process.env, opts),
      stdio: ["ignore", "inherit", "inherit"],
    });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`harbor exited ${r.status}`);
  }
  return { outDir: opts.outDir, files: collectFiles(opts.outDir) };
};
```

Note: `process.env` is `Record<string, string | undefined>`-compatible for `harborEnv`. `join` and `spawnSync` are already imported (Task 1 added `join`; `spawnSync` was already there).

- [ ] **Step 2: Typecheck**

Run: `cd cli && bun run typecheck`
Expected: clean.

- [ ] **Step 3: Run the full CLI test suite (nothing should regress)**

Run: `cd cli && bun test`
Expected: PASS, 0 fail. The `cmd-run.test.ts` seam tests (which inject `spawn`) still pass unchanged; `spawn.test.ts` (8) still passes. Total: 68 pass.

- [ ] **Step 4: Commit**

```bash
git add cli/src/local/spawn.ts
git commit -m "feat(cli): implement live harborSpawn over installed harbor toolchain"
```

---

### Task 3: Wire `run.ts` seam + full verification

**Files:**
- Modify: `cli/src/commands/run.ts` (pass `benchmark`/`harness` into `spawn(...)`)
- Modify: `cli/test/cmd-run.test.ts` (only if a stubbed `spawn` needs the new opts — see Step 1)

**Interfaces:**
- Consumes: `LocalSpawnOpts` now requires `benchmark`/`harness` (Task 1).
- Produces: `run.ts` supplies `benchmark: manifest.target.benchmark` and `harness: manifest.target.harness` to the spawn call, so the real `harborSpawn` receives them.

- [ ] **Step 1: Check whether the seam tests need updating**

Run: `cd cli && bun run typecheck`
Expected: a type error at `cli/src/commands/run.ts` — the `deps.spawn({...})` call at `run.ts:49` is missing the new required `benchmark`/`harness` fields. The stubbed `spawn` functions in `cmd-run.test.ts` take no args (`async () => ({...})`), so they do NOT need changes (they ignore opts). Only `run.ts` needs the fields added.

- [ ] **Step 2: Add the fields to the spawn call**

In `cli/src/commands/run.ts`, update the local-mode `deps.spawn({...})` call (currently `run.ts:49-56`) to include `benchmark` and `harness`:

```ts
  const { files } = await deps.spawn({
    repoRoot: deps.repoRoot,
    tasks: deps.tasks,
    trials: deps.trials ?? 1,
    outDir,
    model: manifest.target.model,
    benchmark: manifest.target.benchmark,
    harness: manifest.target.harness,
    providerKey,
  });
```

`manifest` is already parsed at `run.ts:24` and has `.target.benchmark`/`.target.harness` (see `cli/src/manifest.ts` `ManifestSchema`).

- [ ] **Step 3: Typecheck**

Run: `cd cli && bun run typecheck`
Expected: clean.

- [ ] **Step 4: Run the full CLI test suite**

Run: `cd cli && bun test`
Expected: PASS, 0 fail (68: baseline 60 + 8 new from `spawn.test.ts`).

- [ ] **Step 5: Confirm the binary still compiles (workspace + release path unaffected)**

Run: `sh cli/scripts/build-release.sh 2>&1 | tail -3 && rm -rf dist/release`
Expected: builds all four targets, prints the artifact list. Then output is cleaned.

- [ ] **Step 6: Commit**

```bash
git add cli/src/commands/run.ts
git commit -m "feat(cli): pass benchmark/harness from manifest into local spawn"
```

- [ ] **Step 7: Push branch and open PR**

```bash
git push -u origin feat/cli-harbor-spawn
gh pr create --title "feat(cli): real harborSpawn for arena run --local" --body "Implements docs/superpowers/specs/2026-07-21-cli-local-run-harborspawn-design.md (final Phase 3 item). harborSpawn now shells out to the user's pre-installed harbor toolchain: pure harborRunArgs/harborEnv/collectFiles (unit-tested) + a thin untested live spawnSync composition. Provider key injected by name (never argv); harbor pointed at the template repoRoot via PI_SUBMISSION_DIR. See spec for the accepted unverifiable live surface (harbor CLI contract can't run in CI)."
```
Expected: PR URL. Then poll `gh pr checks <n>` until `static`, `test` (cli-ci), and `harness-judge` pass.

---

## Self-Review

**Spec coverage:**
- `harborRunArgs` thin pass-through (`-d`/`--agent`/`-m`/`-o`/`-t`) → Task 1. ✓
- Provider key never in argv → Task 1 test + impl. ✓
- `harborEnv` injects key by name + `PI_SUBMISSION_DIR=repoRoot` → Task 1. ✓
- `collectFiles` recursive, sorted, dirs excluded, missing→[] → Task 1. ✓
- `harborSpawn` PATH-check, per-trial `trial-<i>-harbor/`, throw on `r.error`/non-zero, return `{outDir,files}` → Task 2. ✓
- `LocalSpawnOpts` gains `benchmark`/`harness`; `run.ts` passes them → Task 1 (type) + Task 3 (wiring). ✓
- pure fns take `baseEnv` param, tests avoid real env → Task 1. ✓
- live spawn untested; run.ts seam tests unchanged → Tasks 2/3. ✓
- accepted unverifiable surface (harbor contract) → documented in spec; no task needed (nothing to build/verify in CI). ✓

**Placeholder scan:** none — every code step has complete content.

**Type/name consistency:** `harborRunArgs(opts, trialOut)`, `harborEnv(baseEnv, opts)`, `collectFiles(dir)`, `LocalSpawnOpts.{benchmark,harness}`, `PI_SUBMISSION_DIR`, `OPENROUTER_API_KEY`, `trial-${trialIndex}-harbor` — identical across Tasks 1–3 and match the spec. `harborSpawn: LocalSpawn` signature unchanged (opts-in, `{outDir,files}`-out) so `run.ts` and `cmd-run.test.ts` stay compatible.
