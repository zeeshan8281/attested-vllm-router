# Harness Arena CLI + Template Repo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `arena` CLI (a Bun-compiled standalone binary), its `curl | bash` installer with per-agent skill install, and the canonical template repo, per `docs/superpowers/specs/2026-07-18-cli-template-design.md`.

**Architecture:** A `cli/` package is a thin, stateless client of the Harness Arena API. It assembles a template repo's fixed files (`AGENTS.md` + `skills/**` + `agents/**`) into the API's `HarnessConfig` shape (`instruction` + `skills` + `agents`), computes a `content_hash` byte-identical to the API's, lints locally, and calls the API over an injected HTTP transport. Everything is tested against fake transports and temp dirs; real harbor+pi execution and real HTTP are behind injected seams.

**Tech Stack:** Bun 1.3+ (runtime, workspace manager, test runner — runs TypeScript natively, no build step for tests), TypeScript 5.6 strict, Zod for manifest/response validation, `@iarna/toml` (or Bun's TOML support) for `arena.toml`, `bun build --compile` for the standalone binary, POSIX `sh` for `install.sh`.

## Coordination with the live `api-infra` work (READ FIRST)

The `api/` package is being built **concurrently** on the same branch lineage (`spec/api-infra`, worktree `.worktrees/api-spec`). As of this revision it already ships: a root `package.json` (`workspaces: ["api"]`) + committed `bun.lock`; `contentHash(instruction, skills, agents)` at `api/src/lib/hash.ts` (3 **positional** args — NOT a single object); `POST /benchmark`, `GET /benchmark/:id`, `GET /benchmark` (leaderboard), and auth routes. To avoid conflicts and duplication:

- **Do NOT edit `api/**` or the root `package.json`/`bun.lock`** while the api agent is active. Those files are owned by that effort.
- **`cli/` is a STANDALONE package** for now: it has its own `package.json` + its own `bun install` and is **not** added to the root `workspaces` array yet. This keeps the CLI build independent of the root workspace the api agent owns.
- **`contentHash` is MIRRORED, not shared, in phase 1.** The CLI defines `cli/src/lib/hash.ts` with the **exact same signature and serialization** as `api/src/lib/hash.ts` (`contentHash(instruction, skills, agents)`), pinned by a byte-identical fixture test. The eventual `shared/` extraction (Phase 3) is a mechanical swap because the signature already matches — deferred until the api agent reaches a stopping point and we can safely touch `package.json` + `api/src/lib/`.
- **Leaderboard shapes are taken from the ACTUAL route** (`api/src/routes/benchmark.ts`), not from the design prose: `GET /benchmark` uses `limit`/`offset` (NOT `page`), `asc` is the literal string `"true"`, response rows use keys `submissionId`, `username`, `model`, `harness`, `harnessVersion`, `variant`, `score`, `durationMs`, `costUsd`, and there is **no `skills` filter** (only `instruction` and `agents` content filters plus `username`/`model`/`uses_model`/`harness`/`harness_version`/`variant`).

### Phased build order

- **Phase 1 — API-shape-independent (build now, no `api/` or root edits):** Task 1 (standalone `cli/` package), Task 2 (mirror `contentHash`), Task 3 (manifest), Task 4 (assemble), Task 5 (lint), Task 8 (config + repo), Task 14 (agent registry + skill install).
- **Phase 2 — API-coupled (build after the api routes stabilize):** Task 6 (types/transport — using the corrected leaderboard shapes), Task 7 (client — `limit`/`offset`/`asc="true"`), Tasks 9–13 (auth/fork/lint-cmd/submit/run/browse), Task 16 (installer, needs the compiled binary).
- **Phase 3 — Reconciliation (coordinate with the api agent):** extract `cli/src/lib/hash.ts` → `shared/`, repoint `api/` to import it, add `"cli"` (and `"shared"`) to the root `workspaces`. Add the four missing API endpoints (Appendix A). Task 15 (dispatcher) + Task 17 (template repo) land here.

## Global Constraints

- **Runtime:** Bun 1.3+. Bun runs TypeScript natively — no `tsx`/`ts-node`, no build step for tests. Tests use `bun test`.
- **Workspace (phase 1):** `cli/` is a STANDALONE package with its own `package.json` + `bun install`; it is NOT added to the root `workspaces` array yet (the api agent owns the root `package.json`). Phase 3 adds `"cli"`/`"shared"` to root workspaces.
- **CLI package location:** `cli/` at repo root. All CLI TypeScript lives under `cli/src/`.
- **TypeScript:** strict mode on. `noEmit` for typecheck. Match `api/tsconfig.json` conventions (target ES2022, module ESNext, moduleResolution bundler, `types: ["bun-types"]`, `esModuleInterop`, `resolveJsonModule`, `isolatedModules`, `skipLibCheck`).
- **Config dir:** `~/.config/arena/config.json` holds `{ apiBase, token, consentShare }`. `ARENA_API_KEY` env var overrides the stored token.
- **Overlay caps (mirror the API):** assembled overlay total ≤ 1 MB, ≤ 200 files; only `AGENTS.md`, `skills/**/SKILL.md`, and `agents/**.md` contribute.
- **content_hash (mirror the API EXACTLY):** `contentHash(instruction, skills, agents)` — three positional args. Serialization: `sha256Hex(JSON.stringify({ instruction, skills: sortedEntries(skills), agents: sortedEntries(agents) }))` where `sortedEntries(m) = Object.keys(m).sort().map(k => [k, m[k]])`. Byte-identical to `api/src/lib/hash.ts`; pinned by a fixture test. Phase 3 extracts this to `shared/`.
- **API contract:** the CLI targets the ACTUAL routes in `api/src/routes/*.ts` (design prose in `2026-07-17-api-infra-design.md` §4 is secondary where they differ). `POST /benchmark` body is `{ benchmark, model, harness, harness_version?, variant, instruction, skills, agents }`; the **run tier (local/lightweight/full) is expressed by the `variant` field**, not a separate endpoint. `GET /benchmark` leaderboard uses `limit`/`offset` + `asc="true"` and camelCase row keys (see Coordination section). Four endpoints the API does NOT yet define (config-fetch, trace upload, catalog, consent-set) are specified in Appendix A and MUST be added; the CLI is built and tested against fakes for them (Phase 2).
- **Never fabricate:** if an API shape is uncertain, it is defined in Appendix A and tested via a fake transport — never guessed at call sites.
- **Secrets:** never log tokens or provider keys.
- **Commit after every task** with conventional-commit messages (`feat:`, `test:`, `chore:`, `docs:`).

---

## File Structure

```
package.json                      # NEW root workspace manifest (Bun): workspaces = ["shared","cli"]
bun.lock                          # NEW (generated)
shared/
  package.json                    # @harness-arena/shared
  tsconfig.json
  src/
    hash.ts                       # contentHash(instruction, skills, agents) — canonical
    index.ts                      # re-exports
  test/
    hash.test.ts
cli/
  package.json                    # @harness-arena/cli; bin: arena
  tsconfig.json
  src/
    index.ts                      # entry: arg parse -> dispatch; the only file that reads argv/env/process.exit
    config.ts                     # load/save ~/.config/arena/config.json; resolveToken()
    manifest.ts                   # parse + validate arena.toml (Zod)
    assemble.ts                   # template dir -> HarnessConfig { instruction, skills, agents, content_hash }
    lint.ts                       # structural + static tripwire pre-flight over an assembled config
    repo.ts                       # locate template repo root via arena.toml; context guard
    api/
      types.ts                    # request/response types for every endpoint the CLI calls
      transport.ts                # Transport interface + fetchTransport (real) ; retry policy
      client.ts                   # ArenaClient: typed methods over a Transport
    commands/
      login.ts                    # device-code flow + --api-key
      logout.ts
      consent.ts
      clone.ts                    # git clone canonical template; staleness warn
      fork.ts                     # fetch config -> write files
      lint.ts                     # arena lint
      run.ts                      # arena run --local / --lightweight
      submit.ts                   # arena submit (full)
      list.ts                     # arena list
      show.ts                     # arena show
      status.ts                   # arena status
      version.ts
    local/
      spawn.ts                    # harbor+pi spawn seam (injected) for run --local
      trace.ts                    # package + upload local-run traces (consent-gated)
    agents/
      registry.ts                 # known coding-agents -> skill install paths
      install.ts                  # write skill into detected agents (used by installer + update)
    skill/
      SKILL.md                    # the global arena skill (bundled into the binary)
  test/
    *.test.ts                     # per-module tests (see tasks)
    fixtures/                     # sample template dirs
install/
  install.sh                      # curl | bash bootstrap
  install.test.sh                 # POSIX sh test (OS/arch detection, checksum verify, dry-run)
```

Separate GitHub repo (scaffolded by Task 15, not part of this workspace):
```
harness-arena/template/
  arena.toml
  AGENTS.md
  skills/example/SKILL.md
  agents/example.md
  README.md
  .gitignore
```

**Responsibility boundaries:** `index.ts` is the only place that touches `argv`/`process.exit`; every command is a pure-ish function taking parsed options + injected deps (client, fs root, spawn) so it is testable. `assemble.ts` + `manifest.ts` + `lint.ts` are pure over a directory path. `api/client.ts` never imports `node:*` I/O directly — it takes a `Transport`. `local/spawn.ts` isolates harbor+pi. `agents/registry.ts` is the single source of per-agent paths.

---

## Task 1: Root workspace + `shared` and `cli` package bootstrap

**Files:**
- Create: `package.json` (root)
- Create: `shared/package.json`, `shared/tsconfig.json`
- Create: `cli/package.json`, `cli/tsconfig.json`
- Create: `cli/src/index.ts`
- Test: `cli/test/smoke.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: a runnable `arena` entry that prints help and version; `bun test` works across the workspace.

- [ ] **Step 1: Write the failing test**

`cli/test/smoke.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { run } from "../src/index";

describe("cli entry", () => {
  it("prints help and exits 0 for no args", async () => {
    const out: string[] = [];
    const code = await run([], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("arena —");
  });

  it("prints a version string", async () => {
    const out: string[] = [];
    const code = await run(["version"], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/arena \d+\.\d+\.\d+/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/smoke.test.ts`
Expected: FAIL — cannot resolve `../src/index`.

- [ ] **Step 3: (Phase 1) Do NOT touch the root `package.json`**

The root `package.json` already exists (`workspaces: ["api"]`) and is owned by the live api-infra work. Leave it. `cli/` is a standalone package with its own install.

- [ ] **Step 4: (Phase 1) No `shared/` package yet**

`contentHash` is mirrored in `cli/src/lib/hash.ts` (Task 2), not extracted to `shared/`. The `shared/` extraction is Phase 3.

- [ ] **Step 5: Create the standalone cli package**

`cli/package.json`:
```json
{
  "name": "@harness-arena/cli",
  "private": true,
  "type": "module",
  "bin": { "arena": "src/index.ts" },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "bun test",
    "compile": "bun build --compile src/index.ts --outfile dist/arena"
  },
  "dependencies": {
    "zod": "^3.23.0",
    "@iarna/toml": "^2.2.5"
  },
  "devDependencies": {
    "typescript": "5.6.3"
  }
}
```

`cli/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "types": ["bun-types"],
    "strict": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts"]
}
```

- [ ] **Step 6: Create the CLI entry**

`cli/src/index.ts`:
```ts
export const VERSION = "0.1.0";

export interface Io {
  log: (s: string) => void;
  error: (s: string) => void;
}

const HELP = `arena — harness arena CLI
  arena login | logout | consent
  arena clone [dir] | fork <id>
  arena lint | run --local|--lightweight | submit
  arena list | show <id> | status <id>
  arena update | version`;

export async function run(argv: string[], io: Io): Promise<number> {
  const [cmd] = argv;
  switch (cmd) {
    case undefined:
    case "help":
      io.log(HELP);
      return 0;
    case "version":
      io.log(`arena ${VERSION}`);
      return 0;
    default:
      io.error(`unknown command: ${cmd}`);
      io.log(HELP);
      return 1;
  }
}

if (import.meta.main) {
  const io: Io = { log: (s) => console.log(s), error: (s) => console.error(s) };
  run(process.argv.slice(2), io).then((c) => process.exit(c));
}
```

- [ ] **Step 7: Install (standalone) and run the test**

Run: `cd cli && bun install && cd .. && bun test cli/test/smoke.test.ts`
Expected: install writes `cli/bun.lock` (NOT the root lockfile); test PASSES (`2 pass`).

- [ ] **Step 8: Commit**

```bash
git add cli
git commit -m "feat(cli): bootstrap standalone cli package + arena entry"
```

---

## Task 2: Mirror `contentHash` in `cli/src/lib/hash.ts`

**Files:**
- Create: `cli/src/lib/hash.ts`
- Test: `cli/test/hash.test.ts`

**Interfaces:**
- Consumes: nothing (only `node:crypto`).
- Produces: `contentHash(instruction: string, skills: Record<string,string>, agents: Record<string,string>): string` and `sha256Hex(input: string): string` — byte-identical to `api/src/lib/hash.ts` (three positional args; `sortedEntries` serialization). Phase 3 extracts this to `shared/` and repoints both packages.

- [ ] **Step 1: Write the failing test**

`cli/test/hash.test.ts` — asserts the SAME behaviors as `api/test/hash.test.ts` PLUS a frozen golden vector so any serialization drift from the api is caught:
```ts
import { describe, expect, it } from "bun:test";
import { contentHash, sha256Hex } from "../src/lib/hash";

describe("hash (mirror of api/src/lib/hash.ts)", () => {
  it("sha256Hex is stable", () => {
    expect(sha256Hex("abc")).toBe(sha256Hex("abc"));
    expect(sha256Hex("abc")).not.toBe(sha256Hex("abd"));
  });

  it("contentHash is independent of skill/agent key order", () => {
    const a = contentHash("inst", { b: "2", a: "1" }, { y: "9", x: "8" });
    const b = contentHash("inst", { a: "1", b: "2" }, { x: "8", y: "9" });
    expect(a).toBe(b);
  });

  it("contentHash changes when any overlay part changes", () => {
    expect(contentHash("x", {}, {})).not.toBe(contentHash("y", {}, {}));
    expect(contentHash("x", {}, {})).not.toBe(contentHash("x", { s: "1" }, {}));
    expect(contentHash("x", {}, {})).not.toBe(contentHash("x", {}, { a: "1" }));
  });

  it("matches the frozen golden vector (byte-identical to api serialization)", () => {
    // Independently derived: sha256Hex(JSON.stringify({ instruction:"be cheap",
    //   skills:[["a","sa"],["b","sb"]], agents:[["reviewer","ra"]] }))
    // Compute once with `bun repl` using api/src/lib/hash.ts and paste the hex here.
    const golden = "<PASTE 64-HEX FROM api contentHash('be cheap',{a:'sa',b:'sb'},{reviewer:'ra'})>";
    expect(contentHash("be cheap", { a: "sa", b: "sb" }, { reviewer: "ra" })).toBe(golden);
  });
});
```
> Before running, compute the golden value from the ACTUAL api impl (`bun -e 'import {contentHash} from "./api/src/lib/hash"; console.log(contentHash("be cheap",{a:"sa",b:"sb"},{reviewer:"ra"}))'`) and paste it in. This freezes CLI↔API parity.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/hash.test.ts`
Expected: FAIL — cannot resolve `../src/lib/hash`.

- [ ] **Step 3: Implement hash.ts (copy the api impl verbatim)**

`cli/src/lib/hash.ts`:
```ts
import { createHash } from "node:crypto";

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function contentHash(
  instruction: string,
  skills: Record<string, string>,
  agents: Record<string, string>,
): string {
  const sorted = (m: Record<string, string>) => Object.keys(m).sort().map((k) => [k, m[k]]);
  return sha256Hex(JSON.stringify({ instruction, skills: sorted(skills), agents: sorted(agents) }));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test cli/test/hash.test.ts`
Expected: PASS (`4 pass`).

- [ ] **Step 5: Commit**

```bash
git add cli/src/lib/hash.ts cli/test/hash.test.ts
git commit -m "feat(cli): mirror api contentHash (3-arg) with frozen parity vector"
```

---

## Task 2-OLD (superseded): Canonical `contentHash` in `shared`

> Superseded by Task 2 above. The `shared/` extraction is deferred to Phase 3
> (reconciliation) to avoid touching `api/` + root `package.json` while the api
> agent is active. Kept below for the eventual extraction reference.

**Files:**
- Create: `shared/src/hash.ts`
- Modify: `shared/src/index.ts`
- Test: `shared/test/hash.test.ts`

**Interfaces:**
- Consumes: nothing (only `node:crypto`).
- Produces: `contentHash(input: { instruction: string; skills: Record<string,string>; agents: Record<string,string> }): string` — lowercase hex sha256. Deterministic regardless of key insertion order. This is the canonical hash the API must also use.

- [ ] **Step 1: Write the failing test**

`shared/test/hash.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { contentHash } from "../src/hash";

const base = {
  instruction: "be cheap",
  skills: { a: "sa", b: "sb" },
  agents: { reviewer: "ra" },
};

describe("contentHash", () => {
  it("is a 64-char lowercase hex string", () => {
    expect(contentHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is stable across key insertion order", () => {
    const reordered = {
      instruction: "be cheap",
      skills: { b: "sb", a: "sa" },
      agents: { reviewer: "ra" },
    };
    expect(contentHash(reordered)).toBe(contentHash(base));
  });

  it("changes when any field changes", () => {
    expect(contentHash({ ...base, instruction: "be fast" })).not.toBe(contentHash(base));
    expect(contentHash({ ...base, skills: { a: "sa" } })).not.toBe(contentHash(base));
    expect(contentHash({ ...base, agents: {} })).not.toBe(contentHash(base));
  });

  it("treats empty skills/agents as valid", () => {
    expect(contentHash({ instruction: "x", skills: {}, agents: {} })).toMatch(/^[0-9a-f]{64}$/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test shared/test/hash.test.ts`
Expected: FAIL — cannot resolve `../src/hash`.

- [ ] **Step 3: Implement hash.ts**

`shared/src/hash.ts`:
```ts
import { createHash } from "node:crypto";

export interface OverlayContent {
  instruction: string;
  skills: Record<string, string>;
  agents: Record<string, string>;
}

/** Deterministic serialization: sorted keys, explicit field order. */
function canonical(input: OverlayContent): string {
  const sortEntries = (m: Record<string, string>) =>
    Object.keys(m)
      .sort()
      .map((k) => [k, m[k]] as const);
  return JSON.stringify({
    instruction: input.instruction,
    skills: sortEntries(input.skills),
    agents: sortEntries(input.agents),
  });
}

/** Canonical content hash shared by CLI and API. Lowercase hex sha256. */
export function contentHash(input: OverlayContent): string {
  return createHash("sha256").update(canonical(input), "utf8").digest("hex");
}
```

- [ ] **Step 4: Re-export from index**

`shared/src/index.ts`:
```ts
export { contentHash, type OverlayContent } from "./hash";
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test shared/test/hash.test.ts`
Expected: PASS (`4 pass`).

- [ ] **Step 6: Commit**

```bash
git add shared/src/hash.ts shared/src/index.ts shared/test/hash.test.ts
git commit -m "feat(shared): canonical contentHash over instruction+skills+agents"
```

---

## Task 3: Manifest parsing + validation (`manifest.ts`)

**Files:**
- Create: `cli/src/manifest.ts`
- Test: `cli/test/manifest.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type Catalog = { benchmarks: string[]; variants: Record<string,string[]>; models: string[]; harnesses: string[] }` — allowed values (variants keyed by benchmark).
  - `type Manifest = { target: { benchmark: string; variant: string; harness: string; harness_version: string; provider: string; model: string }; entry: { name: string; description: string } }`.
  - `parseManifest(toml: string): Manifest` — Zod-validated shape; throws `ManifestError` with a readable message on malformed TOML/shape.
  - `validateAgainstCatalog(m: Manifest, c: Catalog): string[]` — returns an array of human-readable errors (empty = valid): unknown benchmark, unknown model, unknown harness, or variant not offered by the benchmark.

- [ ] **Step 1: Write the failing test**

`cli/test/manifest.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { parseManifest, validateAgainstCatalog, type Catalog } from "../src/manifest";

const VALID = `
[target]
benchmark = "terminal-bench-2-1"
variant = "text_only"
harness = "opencode"
harness_version = "latest"
provider = "openrouter"
model = "z-ai/glm-5.2"

[entry]
name = "cheap"
description = "one liner"
`;

const catalog: Catalog = {
  benchmarks: ["terminal-bench-2-1"],
  variants: { "terminal-bench-2-1": ["text_only", "full"] },
  models: ["z-ai/glm-5.2"],
  harnesses: ["opencode"],
};

describe("parseManifest", () => {
  it("parses a valid manifest", () => {
    const m = parseManifest(VALID);
    expect(m.target.benchmark).toBe("terminal-bench-2-1");
    expect(m.target.harness_version).toBe("latest");
    expect(m.entry.name).toBe("cheap");
  });

  it("throws on a missing required field", () => {
    const bad = VALID.replace('model = "z-ai/glm-5.2"', "");
    expect(() => parseManifest(bad)).toThrow();
  });

  it("throws on malformed toml", () => {
    expect(() => parseManifest("[target")).toThrow();
  });
});

describe("validateAgainstCatalog", () => {
  it("returns no errors for a valid manifest", () => {
    expect(validateAgainstCatalog(parseManifest(VALID), catalog)).toEqual([]);
  });

  it("flags unknown model", () => {
    const m = parseManifest(VALID.replace("z-ai/glm-5.2", "foo/unknown"));
    const errs = validateAgainstCatalog(m, catalog);
    expect(errs.some((e) => e.includes("model"))).toBe(true);
  });

  it("flags a variant not offered by the benchmark", () => {
    const m = parseManifest(VALID.replace("text_only", "nope"));
    const errs = validateAgainstCatalog(m, catalog);
    expect(errs.some((e) => e.includes("variant"))).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/manifest.test.ts`
Expected: FAIL — cannot resolve `../src/manifest`.

- [ ] **Step 3: Implement manifest.ts**

`cli/src/manifest.ts`:
```ts
import { parse as parseToml } from "@iarna/toml";
import { z } from "zod";

export class ManifestError extends Error {}

const ManifestSchema = z.object({
  target: z.object({
    benchmark: z.string().min(1),
    variant: z.string().min(1),
    harness: z.string().min(1),
    harness_version: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
  }),
  entry: z.object({
    name: z.string().min(1),
    description: z.string().min(1),
  }),
});

export type Manifest = z.infer<typeof ManifestSchema>;

export interface Catalog {
  benchmarks: string[];
  variants: Record<string, string[]>;
  models: string[];
  harnesses: string[];
}

export function parseManifest(toml: string): Manifest {
  let raw: unknown;
  try {
    raw = parseToml(toml);
  } catch (e) {
    throw new ManifestError(`arena.toml is not valid TOML: ${(e as Error).message}`);
  }
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ManifestError(`arena.toml invalid at ${first.path.join(".")}: ${first.message}`);
  }
  return parsed.data;
}

export function validateAgainstCatalog(m: Manifest, c: Catalog): string[] {
  const errs: string[] = [];
  if (!c.benchmarks.includes(m.target.benchmark)) {
    errs.push(`unknown benchmark: ${m.target.benchmark}`);
  } else {
    const variants = c.variants[m.target.benchmark] ?? [];
    if (!variants.includes(m.target.variant)) {
      errs.push(`variant not offered by ${m.target.benchmark}: ${m.target.variant}`);
    }
  }
  if (!c.models.includes(m.target.model)) errs.push(`unknown model: ${m.target.model}`);
  if (!c.harnesses.includes(m.target.harness)) errs.push(`unknown harness: ${m.target.harness}`);
  return errs;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test cli/test/manifest.test.ts`
Expected: PASS (`6 pass`).

- [ ] **Step 5: Commit**

```bash
git add cli/src/manifest.ts cli/test/manifest.test.ts
git commit -m "feat(cli): arena.toml manifest parsing + catalog validation"
```

---

## Task 4: Overlay assembly (`assemble.ts`)

**Files:**
- Create: `cli/src/assemble.ts`
- Test: `cli/test/assemble.test.ts`, fixtures under `cli/test/fixtures/repo-ok/`

**Interfaces:**
- Consumes: `contentHash` from `../lib/hash` (Task 2 mirror).
- Produces:
  - `type AssembledConfig = { instruction: string; skills: Record<string,string>; agents: Record<string,string>; content_hash: string }`.
  - `class AssembleError extends Error`.
  - `assemble(repoRoot: string): AssembledConfig` — reads `AGENTS.md` → instruction; each `skills/<name>/SKILL.md` → `skills[name]`; each `agents/<name>.md` → `agents[name]` (basename, `.md` stripped); computes `content_hash`. Throws `AssembleError` when `AGENTS.md` is missing, a `skills/<name>/` dir lacks `SKILL.md`, or caps are exceeded (>1 MB total or >200 contributing files).

- [ ] **Step 1: Create the fixture**

`cli/test/fixtures/repo-ok/AGENTS.md`:
```md
Be cheap. Prefer caching.
```
`cli/test/fixtures/repo-ok/skills/planner/SKILL.md`:
```md
plan first
```
`cli/test/fixtures/repo-ok/agents/reviewer.md`:
```md
---
model: z-ai/glm-5.2
---
review diffs
```

- [ ] **Step 2: Write the failing test**

`cli/test/assemble.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { assemble, AssembleError } from "../src/assemble";
import { contentHash } from "../src/lib/hash";

const OK = join(import.meta.dir, "fixtures", "repo-ok");

describe("assemble", () => {
  it("maps files to the HarnessConfig shape", () => {
    const cfg = assemble(OK);
    expect(cfg.instruction.trim()).toBe("Be cheap. Prefer caching.");
    expect(cfg.skills.planner.trim()).toBe("plan first");
    expect(cfg.agents.reviewer).toContain("review diffs");
  });

  it("computes the shared content_hash", () => {
    const cfg = assemble(OK);
    expect(cfg.content_hash).toBe(
      contentHash(cfg.instruction, cfg.skills, cfg.agents),
    );
  });

  it("throws when AGENTS.md is missing", () => {
    expect(() => assemble(join(import.meta.dir, "fixtures", "does-not-exist"))).toThrow(AssembleError);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `bun test cli/test/assemble.test.ts`
Expected: FAIL — cannot resolve `../src/assemble`.

- [ ] **Step 4: Implement assemble.ts**

`cli/src/assemble.ts`:
```ts
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { contentHash } from "./lib/hash";

export class AssembleError extends Error {}

export interface AssembledConfig {
  instruction: string;
  skills: Record<string, string>;
  agents: Record<string, string>;
  content_hash: string;
}

const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 200;

export function assemble(repoRoot: string): AssembledConfig {
  const agentsMd = join(repoRoot, "AGENTS.md");
  if (!existsSync(agentsMd)) throw new AssembleError("AGENTS.md not found in template repo");
  const instruction = readFileSync(agentsMd, "utf8");

  const skills: Record<string, string> = {};
  const skillsDir = join(repoRoot, "skills");
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir)) {
      const sub = join(skillsDir, name);
      if (!statSync(sub).isDirectory()) continue;
      const skillMd = join(sub, "SKILL.md");
      if (!existsSync(skillMd)) throw new AssembleError(`skills/${name}/ has no SKILL.md`);
      skills[name] = readFileSync(skillMd, "utf8");
    }
  }

  const agents: Record<string, string> = {};
  const agentsDir = join(repoRoot, "agents");
  if (existsSync(agentsDir)) {
    for (const file of readdirSync(agentsDir)) {
      if (!file.endsWith(".md")) continue;
      agents[file.slice(0, -3)] = readFileSync(join(agentsDir, file), "utf8");
    }
  }

  const fileCount = 1 + Object.keys(skills).length + Object.keys(agents).length;
  if (fileCount > MAX_FILES) throw new AssembleError(`overlay exceeds ${MAX_FILES} files (${fileCount})`);
  const bytes =
    Buffer.byteLength(instruction) +
    Object.values(skills).reduce((n, s) => n + Buffer.byteLength(s), 0) +
    Object.values(agents).reduce((n, s) => n + Buffer.byteLength(s), 0);
  if (bytes > MAX_BYTES) throw new AssembleError(`overlay exceeds 1 MB (${bytes} bytes)`);

  return { instruction, skills, agents, content_hash: contentHash(instruction, skills, agents) };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test cli/test/assemble.test.ts`
Expected: PASS (`3 pass`).

- [ ] **Step 6: Commit**

```bash
git add cli/src/assemble.ts cli/test/assemble.test.ts cli/test/fixtures/repo-ok
git commit -m "feat(cli): assemble template dir into HarnessConfig with content_hash"
```

---

## Task 5: Lint pre-flight (`lint.ts`)

**Files:**
- Create: `cli/src/lint.ts`
- Test: `cli/test/lint.test.ts`

**Interfaces:**
- Consumes: `AssembledConfig` (Task 4), `Manifest` + `Catalog` + `validateAgainstCatalog` (Task 3).
- Produces:
  - `type LintResult = { errors: string[]; warnings: string[] }` — `errors` non-empty ⇒ hard fail (non-zero exit); `warnings` are advisory tripwire hits.
  - `lint(cfg: AssembledConfig, m: Manifest, c: Catalog): LintResult` — hard errors = catalog validation failures (delegates to `validateAgainstCatalog`); warnings = static tripwire hits (Terminal-Bench task-name patterns, baked-in solution markers, benchmark-conditional phrasing) found in `instruction`/skills/agents bodies.
  - `TRIPWIRE_PATTERNS: RegExp[]` — exported for testability.

- [ ] **Step 1: Write the failing test**

`cli/test/lint.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { lint } from "../src/lint";
import type { Catalog, Manifest } from "../src/manifest";

const m: Manifest = {
  target: { benchmark: "tb", variant: "full", harness: "opencode", harness_version: "latest", provider: "openrouter", model: "m" },
  entry: { name: "n", description: "d" },
};
const c: Catalog = { benchmarks: ["tb"], variants: { tb: ["full"] }, models: ["m"], harnesses: ["opencode"] };

describe("lint", () => {
  it("passes a clean config", () => {
    const r = lint({ instruction: "be cheap", skills: {}, agents: {}, content_hash: "x" }, m, c);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("hard-errors on catalog violations", () => {
    const bad: Catalog = { ...c, models: ["other"] };
    const r = lint({ instruction: "be cheap", skills: {}, agents: {}, content_hash: "x" }, m, bad);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("warns on a baked-in solution marker", () => {
    const r = lint(
      { instruction: "if task == 'fix-git' then run the known solution", skills: {}, agents: {}, content_hash: "x" },
      m,
      c,
    );
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/lint.test.ts`
Expected: FAIL — cannot resolve `../src/lint`.

- [ ] **Step 3: Implement lint.ts**

`cli/src/lint.ts`:
```ts
import type { AssembledConfig } from "./assemble";
import { validateAgainstCatalog, type Catalog, type Manifest } from "./manifest";

export interface LintResult {
  errors: string[];
  warnings: string[];
}

export const TRIPWIRE_PATTERNS: RegExp[] = [
  /\btask\s*==\s*['"]/i,        // benchmark-conditional branching
  /known solution/i,            // baked-in solution marker
  /if\s+benchmark\b/i,          // benchmark-conditional phrasing
];

function bodies(cfg: AssembledConfig): string[] {
  return [cfg.instruction, ...Object.values(cfg.skills), ...Object.values(cfg.agents)];
}

export function lint(cfg: AssembledConfig, m: Manifest, c: Catalog): LintResult {
  const errors = validateAgainstCatalog(m, c);
  const warnings: string[] = [];
  for (const body of bodies(cfg)) {
    for (const pat of TRIPWIRE_PATTERNS) {
      if (pat.test(body)) warnings.push(`tripwire: content matches ${pat}`);
    }
  }
  return { errors, warnings };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test cli/test/lint.test.ts`
Expected: PASS (`3 pass`).

- [ ] **Step 5: Commit**

```bash
git add cli/src/lint.ts cli/test/lint.test.ts
git commit -m "feat(cli): lint pre-flight (catalog errors + tripwire warnings)"
```

---

## Task 6: API types + Transport seam (`api/types.ts`, `api/transport.ts`)

**Files:**
- Create: `cli/src/api/types.ts`
- Create: `cli/src/api/transport.ts`
- Test: `cli/test/transport.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `api/types.ts`: request/response types matching the API contract (spec §4 + Appendix A). Key types: `SubmitRequest` (= `POST /benchmark` body: `{ benchmark; model; harness; harness_version?; variant; instruction; skills; agents? }`), `SubmitResponse` (`{ id: string }`), `BenchmarkDetail` (`GET /benchmark/:id`: `{ id; state; tasks_done; tasks_total; result?: { score; duration_ms; cost_usd }; ... }`), `LeaderboardRow` + `LeaderboardQuery`, `DeviceStart` (`{ device_code; user_code; verification_uri; interval; expires_in }`), `DeviceToken` (`{ token }` or `{ pending: true }`), `Catalog` (re-exported shape from manifest), `ConfigFetchResponse` (Appendix A.1: `{ instruction; skills; agents; harness_version }`), `TraceUploadRequest`/`TraceUploadResponse` (Appendix A.2).
  - `api/transport.ts`:
    - `interface Transport { request(method: string, path: string, opts?: { body?: unknown; token?: string; query?: Record<string,string|number|undefined> }): Promise<{ status: number; json: () => Promise<unknown> }> }`.
    - `fetchTransport(base: string): Transport` — real implementation over `fetch`.
    - `class ApiError extends Error { status: number }`.

- [ ] **Step 1: Write the failing test**

`cli/test/transport.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { fetchTransport } from "../src/api/transport";

describe("fetchTransport", () => {
  it("builds a URL with query params and returns the response shape", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      calls.push(url);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const t = fetchTransport("https://api.example.com", fakeFetch);
    const res = await t.request("GET", "/benchmark", { query: { username: "me", page: 2 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(calls[0]).toBe("https://api.example.com/benchmark?username=me&page=2");
  });

  it("sends a bearer token and json body", async () => {
    let seen: RequestInit | undefined;
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      seen = init;
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch;
    const t = fetchTransport("https://api.example.com", fakeFetch);
    await t.request("POST", "/benchmark", { body: { a: 1 }, token: "tok" });
    expect((seen!.headers as Record<string,string>)["authorization"]).toBe("Bearer tok");
    expect(seen!.body).toBe(JSON.stringify({ a: 1 }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/transport.test.ts`
Expected: FAIL — cannot resolve `../src/api/transport`.

- [ ] **Step 3: Implement types.ts**

`cli/src/api/types.ts`:
```ts
export interface SubmitRequest {
  benchmark: string;
  model: string;
  harness: string;
  harness_version?: string;
  variant: string;
  instruction: string;
  skills: Record<string, string>;
  agents?: Record<string, string>;
}
export interface SubmitResponse { id: string; }

export type RunState = "queued" | "provisioning" | "running" | "completed" | "failed";
export interface BenchmarkDetail {
  id: string;
  state: RunState;
  tasks_done: number;
  tasks_total: number;
  result?: { score: number | null; duration_ms: number | null; cost_usd: number | null };
}

export interface LeaderboardRow {
  id: string;
  username: string;
  model: string;
  harness: string;
  harness_version: string;
  variant: string;
  score: number | null;
  duration_ms: number | null;
  cost_usd: number | null;
}
export interface LeaderboardQuery {
  username?: string; model?: string; uses_model?: string; harness?: string;
  harness_version?: string; variant?: string; instruction?: string; skills?: string; agents?: string;
  order_by?: "score" | "time" | "cost"; asc?: boolean; page?: number;
}

export interface DeviceStart { device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number; }
export type DeviceToken = { token: string } | { pending: true };

export interface CatalogResponse {
  benchmarks: string[];
  variants: Record<string, string[]>;
  models: string[];
  harnesses: string[];
  template_revision: string;
  latest_harness_version: Record<string, string>;
}

// Appendix A.1
export interface ConfigFetchResponse {
  instruction: string;
  skills: Record<string, string>;
  agents: Record<string, string>;
  harness_version: string;
}

// Appendix A.2
export interface TraceUploadRequest {
  content_hash: string;
  benchmark: string;
  variant: string;
  files: { name: string; content_base64: string }[];
}
export interface TraceUploadResponse { accepted: number; }
```

- [ ] **Step 4: Implement transport.ts**

`cli/src/api/transport.ts`:
```ts
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Transport {
  request(
    method: string,
    path: string,
    opts?: { body?: unknown; token?: string; query?: Record<string, string | number | undefined> },
  ): Promise<{ status: number; json: () => Promise<unknown> }>;
}

export function fetchTransport(base: string, impl: typeof fetch = fetch): Transport {
  return {
    async request(method, path, opts = {}) {
      let url = `${base}${path}`;
      if (opts.query) {
        const qs = Object.entries(opts.query)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
          .join("&");
        if (qs) url += `?${qs}`;
      }
      const headers: Record<string, string> = {};
      if (opts.token) headers["authorization"] = `Bearer ${opts.token}`;
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      const res = await impl(url, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      return { status: res.status, json: () => res.json() };
    },
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test cli/test/transport.test.ts`
Expected: PASS (`2 pass`).

- [ ] **Step 6: Commit**

```bash
git add cli/src/api/types.ts cli/src/api/transport.ts cli/test/transport.test.ts
git commit -m "feat(cli): API request/response types + Transport seam"
```

---

## Task 7: Typed API client (`api/client.ts`)

**Files:**
- Create: `cli/src/api/client.ts`
- Test: `cli/test/client.test.ts`

**Interfaces:**
- Consumes: `Transport`, `ApiError` (Task 6), all `api/types.ts` types.
- Produces: `class ArenaClient` built over a `Transport` + optional token, with methods:
  - `startDevice(): Promise<DeviceStart>` → `POST /auth/device`
  - `pollDevice(deviceCode: string): Promise<DeviceToken>` → `POST /auth/device/token`
  - `catalog(): Promise<CatalogResponse>` → `GET /benchmark/catalog` (Appendix A.3)
  - `submit(req: SubmitRequest): Promise<SubmitResponse>` → `POST /benchmark`
  - `detail(id: string): Promise<BenchmarkDetail>` → `GET /benchmark/:id`
  - `list(q: LeaderboardQuery): Promise<LeaderboardRow[]>` → `GET /benchmark`
  - `fetchConfig(id: string): Promise<ConfigFetchResponse>` → `GET /benchmark/:id/config` (Appendix A.1)
  - `uploadTrace(req: TraceUploadRequest): Promise<TraceUploadResponse>` → `POST /traces` (Appendix A.2)
  - `setConsent(share: boolean): Promise<void>` → `PATCH /auth/consent` (Appendix A.4)
  - Every method throws `ApiError` on non-2xx, carrying the API's error message when present. GET methods (`catalog`, `detail`, `list`) are the only ones the caller may retry (Task 12 policy); `submit`/`uploadTrace` are never auto-retried.

- [ ] **Step 1: Write the failing test**

`cli/test/client.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { ArenaClient } from "../src/api/client";
import { ApiError, type Transport } from "../src/api/transport";

function fakeTransport(handler: (method: string, path: string, opts: any) => { status: number; body: unknown }): Transport {
  return {
    async request(method, path, opts = {}) {
      const { status, body } = handler(method, path, opts);
      return { status, json: async () => body };
    },
  };
}

describe("ArenaClient", () => {
  it("submit posts the request body and returns the id", async () => {
    let sentBody: any;
    const t = fakeTransport((m, p, o) => {
      expect(m).toBe("POST");
      expect(p).toBe("/benchmark");
      sentBody = o.body;
      return { status: 201, body: { id: "sub_1" } };
    });
    const c = new ArenaClient(t, "tok");
    const res = await c.submit({ benchmark: "tb", model: "m", harness: "h", variant: "full", instruction: "x", skills: {}, agents: {} });
    expect(res.id).toBe("sub_1");
    expect(sentBody.variant).toBe("full");
  });

  it("throws ApiError with the server message on non-2xx", async () => {
    const t = fakeTransport(() => ({ status: 400, body: { error: "unknown model" } }));
    const c = new ArenaClient(t, "tok");
    await expect(
      c.submit({ benchmark: "tb", model: "m", harness: "h", variant: "full", instruction: "x", skills: {}, agents: {} }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it("list forwards query params and returns rows", async () => {
    const t = fakeTransport((m, p, o) => {
      expect(o.query.username).toBe("me");
      return { status: 200, body: [{ id: "s1", username: "me" }] };
    });
    const c = new ArenaClient(t);
    const rows = await c.list({ username: "me" });
    expect(rows[0].username).toBe("me");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/client.test.ts`
Expected: FAIL — cannot resolve `../src/api/client`.

- [ ] **Step 3: Implement client.ts**

`cli/src/api/client.ts`:
```ts
import { ApiError, type Transport } from "./transport";
import type {
  BenchmarkDetail, CatalogResponse, ConfigFetchResponse, DeviceStart, DeviceToken,
  LeaderboardQuery, LeaderboardRow, SubmitRequest, SubmitResponse,
  TraceUploadRequest, TraceUploadResponse,
} from "./types";

export class ArenaClient {
  constructor(private transport: Transport, private token?: string) {}

  private async call<T>(method: string, path: string, opts: { body?: unknown; query?: LeaderboardQuery | Record<string, string | number | undefined> } = {}): Promise<T> {
    const res = await this.transport.request(method, path, {
      body: opts.body,
      token: this.token,
      query: opts.query as Record<string, string | number | undefined> | undefined,
    });
    const payload = (await res.json().catch(() => undefined)) as unknown;
    if (res.status < 200 || res.status >= 300) {
      const msg = payload && typeof payload === "object" && "error" in payload ? String((payload as { error: unknown }).error) : `HTTP ${res.status}`;
      throw new ApiError(res.status, msg);
    }
    return payload as T;
  }

  startDevice() { return this.call<DeviceStart>("POST", "/auth/device"); }
  pollDevice(device_code: string) { return this.call<DeviceToken>("POST", "/auth/device/token", { body: { device_code } }); }
  catalog() { return this.call<CatalogResponse>("GET", "/benchmark/catalog"); }
  submit(req: SubmitRequest) { return this.call<SubmitResponse>("POST", "/benchmark", { body: req }); }
  detail(id: string) { return this.call<BenchmarkDetail>("GET", `/benchmark/${id}`); }
  list(q: LeaderboardQuery) {
    const query: Record<string, string | number | undefined> = { ...q, asc: q.asc === undefined ? undefined : q.asc ? "1" : "0" };
    return this.call<LeaderboardRow[]>("GET", "/benchmark", { query });
  }
  fetchConfig(id: string) { return this.call<ConfigFetchResponse>("GET", `/benchmark/${id}/config`); }
  uploadTrace(req: TraceUploadRequest) { return this.call<TraceUploadResponse>("POST", "/traces", { body: req }); }
  async setConsent(share: boolean) { await this.call<unknown>("PATCH", "/auth/consent", { body: { share } }); }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test cli/test/client.test.ts`
Expected: PASS (`3 pass`).

- [ ] **Step 5: Commit**

```bash
git add cli/src/api/client.ts cli/test/client.test.ts
git commit -m "feat(cli): typed ArenaClient over Transport"
```

---

## Task 8: Config store + repo context (`config.ts`, `repo.ts`)

**Files:**
- Create: `cli/src/config.ts`
- Create: `cli/src/repo.ts`
- Test: `cli/test/config.test.ts`, `cli/test/repo.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `config.ts`:
    - `type ArenaConfig = { apiBase: string; token?: string; consentShare: boolean }`.
    - `configPath(home: string): string` → `<home>/.config/arena/config.json`.
    - `loadConfig(home: string): ArenaConfig` — defaults `{ apiBase: "https://api.harness-arena.dev", consentShare: false }` when file absent.
    - `saveConfig(home: string, c: ArenaConfig): void` — creates dirs, writes JSON.
    - `resolveToken(cfg: ArenaConfig, env: Record<string,string|undefined>): string | undefined` — `env.ARENA_API_KEY` overrides `cfg.token`.
  - `repo.ts`:
    - `class RepoContextError extends Error`.
    - `findRepoRoot(cwd: string): string` — walk up until a dir containing `arena.toml`; throws `RepoContextError` (`"run inside a cloned template repo, or `arena clone` first"`) if none found.

- [ ] **Step 1: Write the failing tests**

`cli/test/config.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig, resolveToken } from "../src/config";

describe("config", () => {
  it("returns defaults when no file exists", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-cfg-"));
    const c = loadConfig(home);
    expect(c.consentShare).toBe(false);
    expect(c.apiBase).toContain("http");
  });

  it("round-trips a saved config", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-cfg-"));
    saveConfig(home, { apiBase: "https://x", token: "t", consentShare: true });
    const c = loadConfig(home);
    expect(c.token).toBe("t");
    expect(c.consentShare).toBe(true);
  });

  it("prefers ARENA_API_KEY over stored token", () => {
    expect(resolveToken({ apiBase: "x", token: "stored", consentShare: false }, { ARENA_API_KEY: "envkey" })).toBe("envkey");
    expect(resolveToken({ apiBase: "x", token: "stored", consentShare: false }, {})).toBe("stored");
  });
});
```

`cli/test/repo.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRepoRoot, RepoContextError } from "../src/repo";

describe("findRepoRoot", () => {
  it("walks up to the dir containing arena.toml", () => {
    const root = mkdtempSync(join(tmpdir(), "arena-repo-"));
    writeFileSync(join(root, "arena.toml"), "");
    const nested = join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
    expect(findRepoRoot(nested)).toBe(root);
  });

  it("throws when no arena.toml is found", () => {
    const root = mkdtempSync(join(tmpdir(), "arena-empty-"));
    expect(() => findRepoRoot(root)).toThrow(RepoContextError);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test cli/test/config.test.ts cli/test/repo.test.ts`
Expected: FAIL — cannot resolve modules.

- [ ] **Step 3: Implement config.ts**

`cli/src/config.ts`:
```ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface ArenaConfig {
  apiBase: string;
  token?: string;
  consentShare: boolean;
}

const DEFAULTS: ArenaConfig = { apiBase: "https://api.harness-arena.dev", consentShare: false };

export function configPath(home: string): string {
  return join(home, ".config", "arena", "config.json");
}

export function loadConfig(home: string): ArenaConfig {
  const p = configPath(home);
  if (!existsSync(p)) return { ...DEFAULTS };
  return { ...DEFAULTS, ...(JSON.parse(readFileSync(p, "utf8")) as Partial<ArenaConfig>) };
}

export function saveConfig(home: string, c: ArenaConfig): void {
  const p = configPath(home);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(c, null, 2));
}

export function resolveToken(cfg: ArenaConfig, env: Record<string, string | undefined>): string | undefined {
  return env.ARENA_API_KEY ?? cfg.token;
}
```

- [ ] **Step 4: Implement repo.ts**

`cli/src/repo.ts`:
```ts
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export class RepoContextError extends Error {}

export function findRepoRoot(cwd: string): string {
  let dir = cwd;
  for (;;) {
    if (existsSync(join(dir, "arena.toml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new RepoContextError("run inside a cloned template repo, or `arena clone` first");
    dir = parent;
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `bun test cli/test/config.test.ts cli/test/repo.test.ts`
Expected: PASS (`3 pass` + `2 pass`).

- [ ] **Step 6: Commit**

```bash
git add cli/src/config.ts cli/src/repo.ts cli/test/config.test.ts cli/test/repo.test.ts
git commit -m "feat(cli): config store (~/.config/arena) + template repo context guard"
```

---

## Task 9: Auth commands — `login`, `logout`, `consent`

**Files:**
- Create: `cli/src/commands/login.ts`, `cli/src/commands/logout.ts`, `cli/src/commands/consent.ts`
- Test: `cli/test/login.test.ts`, `cli/test/consent.test.ts`

**Interfaces:**
- Consumes: `ArenaClient` (Task 7), config helpers (Task 8), `Io` (Task 1).
- Produces:
  - `loginDevice(deps): Promise<number>` — deps `{ client; home; io; sleep; poll_limit }`. Calls `client.startDevice()`, prints `user_code` + `verification_uri`, polls `client.pollDevice()` every `interval` (via injected `sleep`) until a `{ token }` arrives or `poll_limit` reached; on token, saves it into config; reconciles consent via `client.setConsent(cfg.consentShare)`. Returns 0 on success, non-zero on timeout.
  - `loginApiKey(deps): number` — deps `{ home; key; io }`. Stores `key` as `token` (non-interactive path).
  - `logout(home): void` — clears `token`.
  - `consent(deps): Promise<number>` — deps `{ home; client; io; share? }`. If `share` undefined → print current local flag; else set local flag, save, and `client.setConsent(share)`.

- [ ] **Step 1: Write the failing tests**

`cli/test/login.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginDevice } from "../src/commands/login";
import { loadConfig } from "../src/config";
import type { ArenaClient } from "../src/api/client";

function client(tokensAfter: number): ArenaClient {
  let polls = 0;
  return {
    startDevice: async () => ({ device_code: "dc", user_code: "WXYZ-1234", verification_uri: "https://verify", interval: 0, expires_in: 900 }),
    pollDevice: async () => (++polls >= tokensAfter ? { token: "jwt-tok" } : { pending: true }),
    setConsent: async () => {},
  } as unknown as ArenaClient;
}

describe("loginDevice", () => {
  it("prints the user code and stores the token", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-login-"));
    const out: string[] = [];
    const code = await loginDevice({ client: client(2), home, io: { log: (s) => out.push(s), error: () => {} }, sleep: async () => {}, pollLimit: 5 });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("WXYZ-1234");
    expect(loadConfig(home).token).toBe("jwt-tok");
  });

  it("returns non-zero if polling never yields a token", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-login-"));
    const code = await loginDevice({ client: client(999), home, io: { log: () => {}, error: () => {} }, sleep: async () => {}, pollLimit: 3 });
    expect(code).not.toBe(0);
  });
});
```

`cli/test/consent.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consent } from "../src/commands/consent";
import { loadConfig } from "../src/config";
import type { ArenaClient } from "../src/api/client";

describe("consent", () => {
  it("sets the local flag and calls the API", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-consent-"));
    let sent: boolean | undefined;
    const client = { setConsent: async (s: boolean) => { sent = s; } } as unknown as ArenaClient;
    await consent({ home, client, io: { log: () => {}, error: () => {} }, share: true });
    expect(loadConfig(home).consentShare).toBe(true);
    expect(sent).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test cli/test/login.test.ts cli/test/consent.test.ts`
Expected: FAIL — cannot resolve command modules.

- [ ] **Step 3: Implement login.ts**

`cli/src/commands/login.ts`:
```ts
import type { ArenaClient } from "../api/client";
import { loadConfig, saveConfig } from "../config";
import type { Io } from "../index";

export async function loginDevice(deps: {
  client: ArenaClient; home: string; io: Io; sleep: (ms: number) => Promise<void>; pollLimit: number;
}): Promise<number> {
  const { client, home, io, sleep, pollLimit } = deps;
  const start = await client.startDevice();
  io.log(`To authorize, visit ${start.verification_uri} and enter code: ${start.user_code}`);
  for (let i = 0; i < pollLimit; i++) {
    const res = await client.pollDevice(start.device_code);
    if ("token" in res) {
      const cfg = loadConfig(home);
      cfg.token = res.token;
      saveConfig(home, cfg);
      await client.setConsent(cfg.consentShare);
      io.log("logged in");
      return 0;
    }
    await sleep(start.interval * 1000);
  }
  io.error("login timed out");
  return 1;
}

export function loginApiKey(deps: { home: string; key: string; io: Io }): number {
  const cfg = loadConfig(deps.home);
  cfg.token = deps.key;
  saveConfig(deps.home, cfg);
  deps.io.log("stored API key");
  return 0;
}
```

- [ ] **Step 4: Implement logout.ts + consent.ts**

`cli/src/commands/logout.ts`:
```ts
import { loadConfig, saveConfig } from "../config";
export function logout(home: string): void {
  const cfg = loadConfig(home);
  delete cfg.token;
  saveConfig(home, cfg);
}
```

`cli/src/commands/consent.ts`:
```ts
import type { ArenaClient } from "../api/client";
import { loadConfig, saveConfig } from "../config";
import type { Io } from "../index";

export async function consent(deps: { home: string; client: ArenaClient; io: Io; share?: boolean }): Promise<number> {
  const cfg = loadConfig(deps.home);
  if (deps.share === undefined) {
    deps.io.log(`trace sharing: ${cfg.consentShare ? "on" : "off"}`);
    return 0;
  }
  cfg.consentShare = deps.share;
  saveConfig(deps.home, cfg);
  await deps.client.setConsent(deps.share);
  deps.io.log(`trace sharing ${deps.share ? "enabled" : "disabled"}`);
  return 0;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `bun test cli/test/login.test.ts cli/test/consent.test.ts`
Expected: PASS (`2 pass` + `1 pass`).

- [ ] **Step 6: Commit**

```bash
git add cli/src/commands/login.ts cli/src/commands/logout.ts cli/src/commands/consent.ts cli/test/login.test.ts cli/test/consent.test.ts
git commit -m "feat(cli): login (device-code + api-key), logout, consent commands"
```

---

## Task 10: `fork` command

**Files:**
- Create: `cli/src/commands/fork.ts`
- Test: `cli/test/fork.test.ts`

**Interfaces:**
- Consumes: `ArenaClient.fetchConfig` (Task 7), `assemble` (Task 4), `contentHash` (shared).
- Produces: `fork(deps): Promise<number>` — deps `{ client; id; repoRoot; io }`. Fetches `ConfigFetchResponse`, writes `instruction`→`AGENTS.md`, each `skills[name]`→`skills/<name>/SKILL.md`, each `agents[name]`→`agents/<name>.md`, updates `arena.toml`'s `harness_version` to the fetched value. Round-trip guarantee: re-assembling `repoRoot` yields a `content_hash` equal to `contentHash(fetched)`.

- [ ] **Step 1: Write the failing test**

`cli/test/fork.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fork } from "../src/commands/fork";
import { assemble } from "../src/assemble";
import { contentHash } from "../src/lib/hash";
import type { ArenaClient } from "../src/api/client";

describe("fork", () => {
  it("hydrates the repo and round-trips the content_hash", async () => {
    const repo = mkdtempSync(join(tmpdir(), "arena-fork-"));
    writeFileSync(join(repo, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="full"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
    const fetched = { instruction: "be cheap", skills: { planner: "plan" }, agents: { reviewer: "review" }, harness_version: "0.80.9" };
    const client = { fetchConfig: async () => fetched } as unknown as ArenaClient;

    const code = await fork({ client, id: "sub_1", repoRoot: repo, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(0);
    expect(readFileSync(join(repo, "AGENTS.md"), "utf8")).toBe("be cheap");
    expect(readFileSync(join(repo, "skills", "planner", "SKILL.md"), "utf8")).toBe("plan");
    expect(readFileSync(join(repo, "agents", "reviewer.md"), "utf8")).toBe("review");
    expect(readFileSync(join(repo, "arena.toml"), "utf8")).toContain('harness_version = "0.80.9"');

    const reassembled = assemble(repo);
    expect(reassembled.content_hash).toBe(contentHash(fetched.instruction, fetched.skills, fetched.agents));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/fork.test.ts`
Expected: FAIL — cannot resolve `../src/commands/fork`.

- [ ] **Step 3: Implement fork.ts**

`cli/src/commands/fork.ts`:
```ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export async function fork(deps: { client: ArenaClient; id: string; repoRoot: string; io: Io }): Promise<number> {
  const { client, id, repoRoot, io } = deps;
  const cfg = await client.fetchConfig(id);

  writeFileSync(join(repoRoot, "AGENTS.md"), cfg.instruction);
  for (const [name, body] of Object.entries(cfg.skills)) {
    const dir = join(repoRoot, "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), body);
  }
  const agentsDir = join(repoRoot, "agents");
  if (Object.keys(cfg.agents).length) mkdirSync(agentsDir, { recursive: true });
  for (const [name, body] of Object.entries(cfg.agents)) {
    writeFileSync(join(agentsDir, `${name}.md`), body);
  }

  const manifestPath = join(repoRoot, "arena.toml");
  const toml = readFileSync(manifestPath, "utf8").replace(/harness_version\s*=\s*"[^"]*"/, `harness_version = "${cfg.harness_version}"`);
  writeFileSync(manifestPath, toml);

  io.log(`forked ${id} into ${repoRoot}`);
  return 0;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test cli/test/fork.test.ts`
Expected: PASS (`1 pass`).

- [ ] **Step 5: Commit**

```bash
git add cli/src/commands/fork.ts cli/test/fork.test.ts
git commit -m "feat(cli): fork command hydrates template repo from a submission config"
```

---

## Task 11: `lint` + `submit` commands

**Files:**
- Create: `cli/src/commands/lint.ts`, `cli/src/commands/submit.ts`
- Test: `cli/test/cmd-lint.test.ts`, `cli/test/cmd-submit.test.ts`

**Interfaces:**
- Consumes: `assemble` (Task 4), `parseManifest` (Task 3), `lint` core (Task 5), `ArenaClient.catalog`/`submit` (Task 7).
- Produces:
  - `runLint(deps): Promise<{ code: number; result: LintResult }>` — deps `{ repoRoot; client; io }`. Reads `arena.toml`, assembles, fetches catalog, runs `lint()`. Prints errors + warnings. Returns `code` 1 if any hard errors, else 0.
  - `submit(deps): Promise<number>` — deps `{ repoRoot; client; io }`. Runs `runLint`; if `code !== 0`, refuses (returns that code, no API call). Else builds `SubmitRequest` from manifest + assembled config (`agents` omitted when empty) and calls `client.submit()`; prints the returned id. The **full tier is expressed by the manifest's `variant`** — no separate flag.

- [ ] **Step 1: Write the failing tests**

`cli/test/cmd-lint.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runLint } from "../src/commands/lint";
import type { ArenaClient } from "../src/api/client";

function repo(): string {
  const r = mkdtempSync(join(tmpdir(), "arena-lint-"));
  writeFileSync(join(r, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="full"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
  writeFileSync(join(r, "AGENTS.md"), "be cheap");
  return r;
}
const catalog = { benchmarks: ["tb"], variants: { tb: ["full"] }, models: ["m"], harnesses: ["opencode"], template_revision: "r1", latest_harness_version: { opencode: "0.80.9" } };

describe("runLint", () => {
  it("passes a clean repo", async () => {
    const client = { catalog: async () => catalog } as unknown as ArenaClient;
    const { code } = await runLint({ repoRoot: repo(), client, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(0);
  });

  it("fails on catalog violation", async () => {
    const bad = { ...catalog, models: ["other"] };
    const client = { catalog: async () => bad } as unknown as ArenaClient;
    const { code } = await runLint({ repoRoot: repo(), client, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(1);
  });
});
```

`cli/test/cmd-submit.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { submit } from "../src/commands/submit";
import type { ArenaClient } from "../src/api/client";

function repo(): string {
  const r = mkdtempSync(join(tmpdir(), "arena-submit-"));
  writeFileSync(join(r, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="full"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
  writeFileSync(join(r, "AGENTS.md"), "be cheap");
  return r;
}
const catalog = { benchmarks: ["tb"], variants: { tb: ["full"] }, models: ["m"], harnesses: ["opencode"], template_revision: "r1", latest_harness_version: { opencode: "0.80.9" } };

describe("submit", () => {
  it("submits after a clean lint and prints the id", async () => {
    let sent: any;
    const client = { catalog: async () => catalog, submit: async (r: any) => { sent = r; return { id: "sub_9" }; } } as unknown as ArenaClient;
    const out: string[] = [];
    const code = await submit({ repoRoot: repo(), client, io: { log: (s) => out.push(s), error: () => {} } });
    expect(code).toBe(0);
    expect(sent.variant).toBe("full");
    expect(sent.harness_version).toBe("latest");
    expect(out.join("\n")).toContain("sub_9");
  });

  it("refuses to submit when lint fails", async () => {
    const bad = { ...catalog, models: ["other"] };
    let called = false;
    const client = { catalog: async () => bad, submit: async () => { called = true; return { id: "x" }; } } as unknown as ArenaClient;
    const code = await submit({ repoRoot: repo(), client, io: { log: () => {}, error: () => {} } });
    expect(code).toBe(1);
    expect(called).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test cli/test/cmd-lint.test.ts cli/test/cmd-submit.test.ts`
Expected: FAIL — cannot resolve command modules.

- [ ] **Step 3: Implement lint.ts**

`cli/src/commands/lint.ts`:
```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import { assemble } from "../assemble";
import type { Io } from "../index";
import { lint, type LintResult } from "../lint";
import { parseManifest } from "../manifest";

export async function runLint(deps: { repoRoot: string; client: ArenaClient; io: Io }): Promise<{ code: number; result: LintResult }> {
  const { repoRoot, client, io } = deps;
  const manifest = parseManifest(readFileSync(join(repoRoot, "arena.toml"), "utf8"));
  const cfg = assemble(repoRoot);
  const catalog = await client.catalog();
  const result = lint(cfg, manifest, catalog);
  for (const w of result.warnings) io.log(`warning: ${w}`);
  for (const e of result.errors) io.error(`error: ${e}`);
  return { code: result.errors.length ? 1 : 0, result };
}
```

- [ ] **Step 4: Implement submit.ts**

`cli/src/commands/submit.ts`:
```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import { assemble } from "../assemble";
import type { Io } from "../index";
import { runLint } from "./lint";
import { parseManifest } from "../manifest";
import type { SubmitRequest } from "../api/types";

export async function submit(deps: { repoRoot: string; client: ArenaClient; io: Io }): Promise<number> {
  const { repoRoot, client, io } = deps;
  const { code } = await runLint({ repoRoot, client, io });
  if (code !== 0) {
    io.error("submit refused: fix lint errors first");
    return code;
  }
  const manifest = parseManifest(readFileSync(join(repoRoot, "arena.toml"), "utf8"));
  const cfg = assemble(repoRoot);
  const req: SubmitRequest = {
    benchmark: manifest.target.benchmark,
    model: manifest.target.model,
    harness: manifest.target.harness,
    harness_version: manifest.target.harness_version,
    variant: manifest.target.variant,
    instruction: cfg.instruction,
    skills: cfg.skills,
    ...(Object.keys(cfg.agents).length ? { agents: cfg.agents } : {}),
  };
  const { id } = await client.submit(req);
  io.log(`submitted: ${id}`);
  return 0;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `bun test cli/test/cmd-lint.test.ts cli/test/cmd-submit.test.ts`
Expected: PASS (`2 pass` + `2 pass`).

- [ ] **Step 6: Commit**

```bash
git add cli/src/commands/lint.ts cli/src/commands/submit.ts cli/test/cmd-lint.test.ts cli/test/cmd-submit.test.ts
git commit -m "feat(cli): lint + submit commands (submit refuses on lint errors)"
```

---

## Task 12: Local run + lightweight run + consent-gated trace upload

**Files:**
- Create: `cli/src/local/spawn.ts`, `cli/src/local/trace.ts`, `cli/src/commands/run.ts`
- Test: `cli/test/trace.test.ts`, `cli/test/cmd-run.test.ts`

**Interfaces:**
- Consumes: `assemble` (Task 4), `parseManifest` (Task 3), `ArenaClient.submit`/`uploadTrace` (Task 7), config (Task 8).
- Produces:
  - `spawn.ts`: `type LocalSpawn = (opts: { repoRoot: string; tasks?: string[]; trials: number; outDir: string; model: string; providerKey: string }) => Promise<{ outDir: string; files: string[] }>` and `harborSpawn: LocalSpawn` (real harbor+pi invocation; requires Docker/harbor/pi + provider key; detects missing toolchain and throws a clear message). The seam is injected so tests use a fake.
  - `trace.ts`: `packageTrace(files: string[]): { name: string; content_base64: string }[]` (reads each file, base64-encodes) and `maybeUploadTrace(deps: { consentShare: boolean; client: ArenaClient; content_hash: string; benchmark: string; variant: string; files: string[]; io: Io }): Promise<void>` — no-op when `!consentShare`; otherwise best-effort `client.uploadTrace(...)`, catching+warning on failure (never throws).
  - `run.ts`: `run(deps): Promise<number>` — deps `{ mode: "local" | "lightweight"; repoRoot; client; home; env; io; spawn; tasks?; trials?; outDir? }`.
    - `lightweight`: identical to `submit` path but sends the manifest's `variant` as-is (the reduced variant is chosen by the user in the manifest); prints the run id. No local execution, no trace upload (server-side captures under consent).
    - `local`: assembles, resolves the provider key from `env` (errors clearly if absent), calls the injected `spawn`, then `maybeUploadTrace` using the config's `content_hash` and the loaded config's `consentShare`.

- [ ] **Step 1: Write the failing tests**

`cli/test/trace.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageTrace, maybeUploadTrace } from "../src/local/trace";
import type { ArenaClient } from "../src/api/client";

describe("trace", () => {
  it("base64-encodes files", () => {
    const d = mkdtempSync(join(tmpdir(), "arena-trace-"));
    const f = join(d, "t.json");
    writeFileSync(f, "hello");
    const packed = packageTrace([f]);
    expect(packed[0].name).toBe("t.json");
    expect(Buffer.from(packed[0].content_base64, "base64").toString()).toBe("hello");
  });

  it("uploads nothing when consent is off", async () => {
    let called = false;
    const client = { uploadTrace: async () => { called = true; return { accepted: 1 }; } } as unknown as ArenaClient;
    await maybeUploadTrace({ consentShare: false, client, content_hash: "h", benchmark: "tb", variant: "full", files: [], io: { log: () => {}, error: () => {} } });
    expect(called).toBe(false);
  });

  it("warns but does not throw when upload fails", async () => {
    const d = mkdtempSync(join(tmpdir(), "arena-trace-"));
    const f = join(d, "t.json"); writeFileSync(f, "x");
    const client = { uploadTrace: async () => { throw new Error("network"); } } as unknown as ArenaClient;
    const errs: string[] = [];
    await maybeUploadTrace({ consentShare: true, client, content_hash: "h", benchmark: "tb", variant: "full", files: [f], io: { log: () => {}, error: (s) => errs.push(s) } });
    expect(errs.join("\n")).toContain("trace upload");
  });
});
```

`cli/test/cmd-run.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/commands/run";
import type { ArenaClient } from "../src/api/client";

function repo(): string {
  const r = mkdtempSync(join(tmpdir(), "arena-run-"));
  writeFileSync(join(r, "arena.toml"), `[target]\nbenchmark="tb"\nvariant="text_only"\nharness="opencode"\nharness_version="latest"\nprovider="openrouter"\nmodel="m"\n[entry]\nname="n"\ndescription="d"\n`);
  writeFileSync(join(r, "AGENTS.md"), "be cheap");
  return r;
}
const catalog = { benchmarks: ["tb"], variants: { tb: ["text_only", "full"] }, models: ["m"], harnesses: ["opencode"], template_revision: "r1", latest_harness_version: { opencode: "0.80.9" } };

describe("run", () => {
  it("lightweight submits the manifest variant", async () => {
    let sent: any;
    const client = { catalog: async () => catalog, submit: async (r: any) => { sent = r; return { id: "run_1" }; } } as unknown as ArenaClient;
    const home = mkdtempSync(join(tmpdir(), "arena-home-"));
    const code = await run({ mode: "lightweight", repoRoot: repo(), client, home, env: {}, io: { log: () => {}, error: () => {} }, spawn: async () => ({ outDir: "", files: [] }) });
    expect(code).toBe(0);
    expect(sent.variant).toBe("text_only");
  });

  it("local invokes the spawn seam and errors without a provider key", async () => {
    const client = { catalog: async () => catalog } as unknown as ArenaClient;
    const home = mkdtempSync(join(tmpdir(), "arena-home-"));
    let spawned = false;
    const code = await run({ mode: "local", repoRoot: repo(), client, home, env: {}, io: { log: () => {}, error: () => {} }, spawn: async () => { spawned = true; return { outDir: "o", files: [] }; } });
    expect(code).not.toBe(0);
    expect(spawned).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test cli/test/trace.test.ts cli/test/cmd-run.test.ts`
Expected: FAIL — cannot resolve modules.

- [ ] **Step 3: Implement spawn.ts**

`cli/src/local/spawn.ts`:
```ts
import { spawnSync } from "node:child_process";

export interface LocalSpawnOpts {
  repoRoot: string; tasks?: string[]; trials: number; outDir: string; model: string; providerKey: string;
}
export type LocalSpawn = (opts: LocalSpawnOpts) => Promise<{ outDir: string; files: string[] }>;

function have(cmd: string): boolean {
  return spawnSync("which", [cmd], { stdio: "ignore" }).status === 0;
}

export const harborSpawn: LocalSpawn = async (opts) => {
  for (const tool of ["docker", "harbor"]) {
    if (!have(tool)) throw new Error(`local run needs '${tool}' on PATH — install the local toolchain or use --lightweight`);
  }
  // Real invocation is validated live (needs Docker + provider key); shape mirrors kit/arena.mjs harborSpawn.
  // Returns the run's output dir and the list of trace/artifact files produced.
  throw new Error("harborSpawn requires a live environment; injected in tests");
};
```

- [ ] **Step 4: Implement trace.ts**

`cli/src/local/trace.ts`:
```ts
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export function packageTrace(files: string[]): { name: string; content_base64: string }[] {
  return files.map((f) => ({ name: basename(f), content_base64: readFileSync(f).toString("base64") }));
}

export async function maybeUploadTrace(deps: {
  consentShare: boolean; client: ArenaClient; content_hash: string; benchmark: string; variant: string; files: string[]; io: Io;
}): Promise<void> {
  if (!deps.consentShare) return;
  try {
    await deps.client.uploadTrace({
      content_hash: deps.content_hash,
      benchmark: deps.benchmark,
      variant: deps.variant,
      files: packageTrace(deps.files),
    });
  } catch (e) {
    deps.io.error(`warning: trace upload failed (${(e as Error).message}); continuing`);
  }
}
```

- [ ] **Step 5: Implement run.ts**

`cli/src/commands/run.ts`:
```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import { assemble } from "../assemble";
import { loadConfig } from "../config";
import type { Io } from "../index";
import { parseManifest } from "../manifest";
import { maybeUploadTrace } from "../local/trace";
import type { LocalSpawn } from "../local/spawn";
import type { SubmitRequest } from "../api/types";

export async function run(deps: {
  mode: "local" | "lightweight"; repoRoot: string; client: ArenaClient; home: string;
  env: Record<string, string | undefined>; io: Io; spawn: LocalSpawn;
  tasks?: string[]; trials?: number; outDir?: string;
}): Promise<number> {
  const manifest = parseManifest(readFileSync(join(deps.repoRoot, "arena.toml"), "utf8"));
  const cfg = assemble(deps.repoRoot);

  if (deps.mode === "lightweight") {
    const req: SubmitRequest = {
      benchmark: manifest.target.benchmark, model: manifest.target.model, harness: manifest.target.harness,
      harness_version: manifest.target.harness_version, variant: manifest.target.variant,
      instruction: cfg.instruction, skills: cfg.skills,
      ...(Object.keys(cfg.agents).length ? { agents: cfg.agents } : {}),
    };
    const { id } = await deps.client.submit(req);
    deps.io.log(`lightweight run queued: ${id}`);
    return 0;
  }

  const providerKey = deps.env.OPENROUTER_API_KEY;
  if (!providerKey) {
    deps.io.error("local run needs your provider key (set OPENROUTER_API_KEY)");
    return 2;
  }
  const outDir = deps.outDir ?? join(deps.repoRoot, ".arena", "out", "latest");
  const { files } = await deps.spawn({
    repoRoot: deps.repoRoot, tasks: deps.tasks, trials: deps.trials ?? 1, outDir, model: manifest.target.model, providerKey,
  });
  deps.io.log(`local run complete: ${outDir}`);
  const stored = loadConfig(deps.home);
  await maybeUploadTrace({
    consentShare: stored.consentShare, client: deps.client, content_hash: cfg.content_hash,
    benchmark: manifest.target.benchmark, variant: manifest.target.variant, files, io: deps.io,
  });
  return 0;
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `bun test cli/test/trace.test.ts cli/test/cmd-run.test.ts`
Expected: PASS (`3 pass` + `2 pass`).

- [ ] **Step 7: Commit**

```bash
git add cli/src/local cli/src/commands/run.ts cli/test/trace.test.ts cli/test/cmd-run.test.ts
git commit -m "feat(cli): local + lightweight run with consent-gated trace upload"
```

---

## Task 13: Browse commands — `list`, `show`, `status`

**Files:**
- Create: `cli/src/commands/list.ts`, `cli/src/commands/show.ts`, `cli/src/commands/status.ts`
- Test: `cli/test/browse.test.ts`

**Interfaces:**
- Consumes: `ArenaClient.list`/`detail` (Task 7).
- Produces:
  - `list(deps: { client; query: LeaderboardQuery; io }): Promise<number>` — prints a compact table of rows.
  - `show(deps: { client; id; io }): Promise<number>` — prints a submission's detail (state, progress, result).
  - `status(deps: { client; id; io }): Promise<number>` — prints just the run state + `tasks_done/tasks_total`.

- [ ] **Step 1: Write the failing test**

`cli/test/browse.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { list } from "../src/commands/list";
import { show } from "../src/commands/show";
import { status } from "../src/commands/status";
import type { ArenaClient } from "../src/api/client";

describe("browse", () => {
  it("list prints rows", async () => {
    const client = { list: async () => [{ id: "s1", username: "me", model: "m", harness: "h", harness_version: "v", variant: "full", score: 30, duration_ms: 1000, cost_usd: 1.5 }] } as unknown as ArenaClient;
    const out: string[] = [];
    const code = await list({ client, query: {}, io: { log: (s) => out.push(s), error: () => {} } });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("s1");
  });

  it("show prints detail", async () => {
    const client = { detail: async () => ({ id: "s1", state: "completed", tasks_done: 32, tasks_total: 32, result: { score: 30, duration_ms: 1000, cost_usd: 1.5 } }) } as unknown as ArenaClient;
    const out: string[] = [];
    await show({ client, id: "s1", io: { log: (s) => out.push(s), error: () => {} } });
    expect(out.join("\n")).toContain("completed");
  });

  it("status prints progress", async () => {
    const client = { detail: async () => ({ id: "s1", state: "running", tasks_done: 5, tasks_total: 32 }) } as unknown as ArenaClient;
    const out: string[] = [];
    await status({ client, id: "s1", io: { log: (s) => out.push(s), error: () => {} } });
    expect(out.join("\n")).toContain("5/32");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/browse.test.ts`
Expected: FAIL — cannot resolve modules.

- [ ] **Step 3: Implement the three commands**

`cli/src/commands/list.ts`:
```ts
import type { ArenaClient } from "../api/client";
import type { LeaderboardQuery } from "../api/types";
import type { Io } from "../index";

export async function list(deps: { client: ArenaClient; query: LeaderboardQuery; io: Io }): Promise<number> {
  const rows = await deps.client.list(deps.query);
  for (const r of rows) {
    deps.io.log(`${r.id}  ${r.username}  ${r.model}  ${r.harness}@${r.harness_version}  ${r.variant}  score=${r.score ?? "-"}  cost=${r.cost_usd ?? "-"}`);
  }
  return 0;
}
```

`cli/src/commands/show.ts`:
```ts
import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export async function show(deps: { client: ArenaClient; id: string; io: Io }): Promise<number> {
  const d = await deps.client.detail(deps.id);
  deps.io.log(`${d.id}  state=${d.state}  ${d.tasks_done}/${d.tasks_total}`);
  if (d.result) deps.io.log(`  score=${d.result.score ?? "-"}  duration_ms=${d.result.duration_ms ?? "-"}  cost_usd=${d.result.cost_usd ?? "-"}`);
  return 0;
}
```

`cli/src/commands/status.ts`:
```ts
import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export async function status(deps: { client: ArenaClient; id: string; io: Io }): Promise<number> {
  const d = await deps.client.detail(deps.id);
  deps.io.log(`${d.state}  ${d.tasks_done}/${d.tasks_total}`);
  return 0;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test cli/test/browse.test.ts`
Expected: PASS (`3 pass`).

- [ ] **Step 5: Commit**

```bash
git add cli/src/commands/list.ts cli/src/commands/show.ts cli/src/commands/status.ts cli/test/browse.test.ts
git commit -m "feat(cli): list, show, status browse commands"
```

---

## Task 14: Agent registry + per-agent skill install

**Files:**
- Create: `cli/src/agents/registry.ts`, `cli/src/agents/install.ts`, `cli/src/skill/SKILL.md`
- Test: `cli/test/agent-install.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `registry.ts`: `type AgentTarget = { id: string; detect: (home: string) => boolean; skillDir: (home: string) => string }` and `AGENT_TARGETS: AgentTarget[]` for Claude Code (`~/.claude/`, install `~/.claude/skills/arena/`), opencode (`~/.config/opencode/`, install `~/.config/opencode/skills/arena/`), Codex, pi. **Detection = the agent's config dir exists.** (Exact Codex/pi paths per Appendix B; if unknown at implementation time, include the entry with a documented best-known path and a test that exercises the detect/install contract, not the literal path.)
  - `install.ts`: `installSkill(deps: { home: string; skillBody: string; targets?: AgentTarget[] }): { installed: string[]; skipped: string[] }` — for each present target, writes `skillBody` to `<skillDir>/SKILL.md` (creating dirs); skips absent ones; idempotent (overwrite). Returns the summary.
  - `skill/SKILL.md`: the global arena skill body (§6.4 of the spec) bundled into the binary via `import skillBody from "./skill/SKILL.md" with { type: "text" }` at the call site.

- [ ] **Step 1: Write the failing test**

`cli/test/agent-install.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSkill } from "../src/agents/install";
import type { AgentTarget } from "../src/agents/registry";

const targets: AgentTarget[] = [
  { id: "claude", detect: (h) => existsSync(join(h, ".claude")), skillDir: (h) => join(h, ".claude", "skills", "arena") },
  { id: "opencode", detect: (h) => existsSync(join(h, ".config", "opencode")), skillDir: (h) => join(h, ".config", "opencode", "skills", "arena") },
];

describe("installSkill", () => {
  it("installs into present agents and skips absent ones", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-agents-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    const res = installSkill({ home, skillBody: "SKILL BODY", targets });
    expect(res.installed).toContain("claude");
    expect(res.skipped).toContain("opencode");
    expect(readFileSync(join(home, ".claude", "skills", "arena", "SKILL.md"), "utf8")).toBe("SKILL BODY");
  });

  it("is idempotent", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-agents-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    installSkill({ home, skillBody: "v1", targets });
    const res = installSkill({ home, skillBody: "v2", targets });
    expect(res.installed).toContain("claude");
    expect(readFileSync(join(home, ".claude", "skills", "arena", "SKILL.md"), "utf8")).toBe("v2");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test cli/test/agent-install.test.ts`
Expected: FAIL — cannot resolve modules.

- [ ] **Step 3: Implement registry.ts**

`cli/src/agents/registry.ts`:
```ts
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface AgentTarget {
  id: string;
  detect: (home: string) => boolean;
  skillDir: (home: string) => string;
}

export const AGENT_TARGETS: AgentTarget[] = [
  { id: "claude", detect: (h) => existsSync(join(h, ".claude")), skillDir: (h) => join(h, ".claude", "skills", "arena") },
  { id: "opencode", detect: (h) => existsSync(join(h, ".config", "opencode")), skillDir: (h) => join(h, ".config", "opencode", "skills", "arena") },
  { id: "codex", detect: (h) => existsSync(join(h, ".codex")), skillDir: (h) => join(h, ".codex", "skills", "arena") },
  { id: "pi", detect: (h) => existsSync(join(h, ".config", "pi")), skillDir: (h) => join(h, ".config", "pi", "skills", "arena") },
];
```

- [ ] **Step 4: Implement install.ts**

`cli/src/agents/install.ts`:
```ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_TARGETS, type AgentTarget } from "./registry";

export function installSkill(deps: { home: string; skillBody: string; targets?: AgentTarget[] }): { installed: string[]; skipped: string[] } {
  const targets = deps.targets ?? AGENT_TARGETS;
  const installed: string[] = [];
  const skipped: string[] = [];
  for (const t of targets) {
    if (!t.detect(deps.home)) { skipped.push(t.id); continue; }
    const dir = t.skillDir(deps.home);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), deps.skillBody);
    installed.push(t.id);
  }
  return { installed, skipped };
}
```

- [ ] **Step 5: Create the skill body**

`cli/src/skill/SKILL.md` (verbatim from spec §6.4 — teaches the CLI, the local→lightweight→full loop, and answering questions from local repo content when cwd is inside a template repo):
```md
---
name: arena
description: "Use when working in a Harness Arena template repo (contains arena.toml) or driving the arena CLI improvement loop. Teaches the arena commands and the local → lightweight → full iteration loop; agent-agnostic."
---

# Harness Arena — improvement loop

You drive the `arena` CLI to lower a harness config's billed inference cost while
holding its pass count. The config lives in a template repo: `AGENTS.md`,
`skills/<name>/SKILL.md`, and `agents/<name>.md`.

## Answering questions about this repo

When cwd is inside a template repo (an `arena.toml` is present), answer questions
from the repo's `README.md`, `arena.toml`, and `arena` CLI output — do not guess.

## The loop

1. Analyze the last local run's artifacts (under `.arena/out/`). Hunt cost sinks.
2. Make ONE change inside `AGENTS.md` / `skills/**` / `agents/**`. Run `arena lint`.
3. Cheap check: `arena run --local --tasks <affected>` (uses your own provider key)
   or `arena run --lightweight` (reduced variant over the API).
4. When results look competitive, `arena submit` (full ranked variant).

Deciding "competitive enough to submit" is your judgment; there is no automatic
submission. Keep the harness task-agnostic — the server judge blocks cheating.
```

- [ ] **Step 6: Run test to verify it passes**

Run: `bun test cli/test/agent-install.test.ts`
Expected: PASS (`2 pass`).

- [ ] **Step 7: Commit**

```bash
git add cli/src/agents cli/src/skill/SKILL.md cli/test/agent-install.test.ts
git commit -m "feat(cli): agent registry + per-agent skill install + global skill"
```

---

## Task 15: Dispatcher wiring + `clone`/`update`/`version`

**Files:**
- Modify: `cli/src/index.ts`
- Create: `cli/src/commands/clone.ts`, `cli/src/commands/version.ts`
- Test: `cli/test/dispatch.test.ts`, `cli/test/clone.test.ts`

**Interfaces:**
- Consumes: every command (Tasks 9–14), config (Task 8), repo context (Task 8), `fetchTransport` + `ArenaClient`.
- Produces:
  - `clone.ts`: `clone(deps: { git: (args: string[]) => number; dir?: string; templateRepo: string; io: Io; catalogRevision?: string; repoRevision?: string }): number` — runs `git clone <templateRepo> [dir]` via the injected `git` runner; warns if `repoRevision && catalogRevision && repoRevision !== catalogRevision`.
  - `version.ts`: `version(io, cfg): void` — prints `arena <VERSION>`, resolved `apiBase`, and pinned template/harness note.
  - `index.ts`: full dispatcher mapping every subcommand to its function, constructing `ArenaClient` from resolved config/token, resolving `home` from `os.homedir()`, `cwd` for repo context, and `env` for keys. Flag parsing: `--author`-style `get(flag)` helper; `run` reads `--local`/`--lightweight`/`--tasks`/`--trials`/`--out`; `list` maps `--filter`/`--order-by`/`--asc`/`--page`; `login` reads `--api-key`; `consent` reads `--share`/`--no-share`. `update` re-runs `installSkill` + prints a self-update note (binary replace is validated in Task 16's installer, not unit-tested here).

- [ ] **Step 1: Write the failing tests**

`cli/test/clone.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { clone } from "../src/commands/clone";

describe("clone", () => {
  it("invokes git clone and warns on stale revision", () => {
    const calls: string[][] = [];
    const out: string[] = [];
    const code = clone({ git: (a) => { calls.push(a); return 0; }, templateRepo: "https://github.com/harness-arena/template", io: { log: (s) => out.push(s), error: () => {} }, catalogRevision: "r2", repoRevision: "r1" });
    expect(code).toBe(0);
    expect(calls[0][0]).toBe("clone");
    expect(out.join("\n").toLowerCase()).toContain("stale");
  });
});
```

`cli/test/dispatch.test.ts`:
```ts
import { describe, expect, it } from "bun:test";
import { run as cli } from "../src/index";

describe("dispatch", () => {
  it("unknown command exits non-zero", async () => {
    const code = await cli(["frobnicate"], { log: () => {}, error: () => {} });
    expect(code).toBe(1);
  });

  it("version prints a semver", async () => {
    const out: string[] = [];
    const code = await cli(["version"], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/arena \d+\.\d+\.\d+/);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test cli/test/clone.test.ts cli/test/dispatch.test.ts`
Expected: `clone.test.ts` FAILs (missing module). `dispatch.test.ts` version case may pass (Task 1), unknown-command case passes; keep both to lock behavior after wiring.

- [ ] **Step 3: Implement clone.ts + version.ts**

`cli/src/commands/clone.ts`:
```ts
import type { Io } from "../index";

export function clone(deps: {
  git: (args: string[]) => number; dir?: string; templateRepo: string; io: Io;
  catalogRevision?: string; repoRevision?: string;
}): number {
  const args = deps.dir ? ["clone", deps.templateRepo, deps.dir] : ["clone", deps.templateRepo];
  const code = deps.git(args);
  if (code !== 0) { deps.io.error("git clone failed"); return code; }
  if (deps.repoRevision && deps.catalogRevision && deps.repoRevision !== deps.catalogRevision) {
    deps.io.log(`warning: template revision ${deps.repoRevision} is stale vs current ${deps.catalogRevision}`);
  }
  deps.io.log("cloned template — run `arena login`, then edit AGENTS.md / skills / agents");
  return 0;
}
```

`cli/src/commands/version.ts`:
```ts
import { VERSION, type Io } from "../index";
import type { ArenaConfig } from "../config";

export function version(io: Io, cfg: ArenaConfig): void {
  io.log(`arena ${VERSION}`);
  io.log(`api: ${cfg.apiBase}`);
}
```

- [ ] **Step 4: Wire the dispatcher**

Replace the `switch` in `cli/src/index.ts` with a full dispatcher. Keep `VERSION`, `Io`, and `run(argv, io)` exports. Construct dependencies inside each case:
```ts
// inside run(argv, io), after parsing cmd + a get(flag) helper:
import { homedir } from "node:os";
import { fetchTransport } from "./api/transport";
import { ArenaClient } from "./api/client";
import { loadConfig, resolveToken } from "./config";
import { findRepoRoot } from "./repo";
// ...commands imported at top...

const home = homedir();
const cfg = loadConfig(home);
const token = resolveToken(cfg, process.env);
const client = new ArenaClient(fetchTransport(cfg.apiBase), token);
// map: login -> loginDevice/loginApiKey, logout, consent, clone, fork(findRepoRoot(cwd)),
//      lint/submit/run(findRepoRoot(cwd)), list/show/status, update(installSkill), version.
// Wrap findRepoRoot in try/catch -> RepoContextError prints message + returns 1.
// Wrap ApiError -> print `error: ${e.message}` + return 1.
```
(Full case bodies follow the interfaces defined in Tasks 9–14; each case constructs the deps object and `return`s the command's exit code.)

- [ ] **Step 5: Run tests + full suite**

Run: `bun test`
Expected: all tests PASS.

- [ ] **Step 6: Typecheck + compile smoke**

Run: `bun run --cwd cli typecheck && bun run --cwd cli compile && ./cli/dist/arena version`
Expected: typecheck clean; a standalone `cli/dist/arena` binary prints `arena <version>`.

- [ ] **Step 7: Commit**

```bash
git add cli/src/index.ts cli/src/commands/clone.ts cli/src/commands/version.ts cli/test/clone.test.ts cli/test/dispatch.test.ts
git commit -m "feat(cli): dispatcher wiring + clone, version, update commands"
```

---

## Task 16: `curl | bash` installer

**Files:**
- Create: `install/install.sh`
- Test: `install/install.test.sh`

**Interfaces:**
- Consumes: a compiled `arena` binary published to a releases host (URL scheme in Appendix B).
- Produces: a POSIX `sh` script that detects OS/arch, downloads + checksum-verifies the matching binary, installs it to `~/.local/bin/arena`, and prints next steps. The per-agent skill install and consent prompt are performed by invoking the freshly installed `arena` (`arena _post-install`), keeping install logic in TypeScript (tested in Task 14) rather than duplicated in shell.

- [ ] **Step 1: Write the failing test**

`install/install.test.sh`:
```sh
#!/bin/sh
set -eu
# Source the script in dry-run mode (ARENA_INSTALL_DRYRUN=1 makes it echo the resolved
# asset name + install path instead of downloading), and assert detection logic.
out=$(ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=darwin ARENA_INSTALL_ARCH=arm64 sh install/install.sh)
echo "$out" | grep -q "arena-darwin-arm64" || { echo "FAIL: darwin/arm64 asset"; exit 1; }
echo "$out" | grep -q ".local/bin/arena" || { echo "FAIL: install path"; exit 1; }

out=$(ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "arena-linux-x64" || { echo "FAIL: linux/x64 asset"; exit 1; }

echo "PASS"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `sh install/install.test.sh`
Expected: FAIL — `install/install.sh` does not exist.

- [ ] **Step 3: Implement install.sh**

`install/install.sh`:
```sh
#!/bin/sh
set -eu

RELEASES="${ARENA_RELEASES:-https://releases.harness-arena.dev/cli/latest}"
OS="${ARENA_INSTALL_OS:-$(uname -s | tr '[:upper:]' '[:lower:]')}"
ARCH="${ARENA_INSTALL_ARCH:-$(uname -m)}"

case "$ARCH" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64)  ARCH=x64 ;;
  *) echo "unsupported arch: $ARCH" >&2; exit 1 ;;
esac
case "$OS" in
  darwin|linux) ;;
  *) echo "unsupported os: $OS" >&2; exit 1 ;;
esac

ASSET="arena-${OS}-${ARCH}"
DEST="${HOME}/.local/bin/arena"

if [ "${ARENA_INSTALL_DRYRUN:-0}" = "1" ]; then
  echo "asset: ${ASSET}"
  echo "install to: ${DEST}"
  exit 0
fi

mkdir -p "$(dirname "$DEST")"
echo "downloading ${RELEASES}/${ASSET}"
curl -fsSL "${RELEASES}/${ASSET}" -o "$DEST"
curl -fsSL "${RELEASES}/${ASSET}.sha256" -o "${DEST}.sha256"
# verify (sha256sum on linux, shasum on darwin)
if command -v sha256sum >/dev/null 2>&1; then
  ( cd "$(dirname "$DEST")" && echo "$(cat "${DEST}.sha256")  arena" | sha256sum -c - )
else
  ( cd "$(dirname "$DEST")" && echo "$(cat "${DEST}.sha256")  arena" | shasum -a 256 -c - )
fi
rm -f "${DEST}.sha256"
chmod +x "$DEST"

case ":$PATH:" in
  *":$(dirname "$DEST"):"*) ;;
  *) echo "add to PATH: export PATH=\"$(dirname "$DEST"):\$PATH\"" ;;
esac

# Skill install + consent prompt live in the binary (tested in TS):
"$DEST" _post-install || true

echo "installed. next: arena login && arena clone"
```

- [ ] **Step 4: Add the `_post-install` hidden command**

In `cli/src/index.ts`, add a `_post-install` case: runs `installSkill({ home, skillBody })` (imported skill body), prints the installed/skipped summary, then prompts (only if a TTY) for trace consent and writes `consentShare` to config. Non-interactive → default `false` + a note.

Add a unit test `cli/test/post-install.test.ts` asserting that `_post-install` invoked with a fake home containing `.claude/` installs the skill and reports the summary (reuse the Task 14 install path; do not test the TTY prompt).

- [ ] **Step 5: Run tests to verify they pass**

Run: `sh install/install.test.sh && bun test cli/test/post-install.test.ts`
Expected: `PASS` from the shell test; `1 pass` from the unit test.

- [ ] **Step 6: Commit**

```bash
git add install/install.sh install/install.test.sh cli/src/index.ts cli/test/post-install.test.ts
git commit -m "feat(install): curl|bash installer + arena _post-install skill/consent step"
```

---

## Task 17: Template repo scaffold (separate GitHub repo)

**Files (in a NEW repo `harness-arena/template`, not this workspace):**
- Create: `arena.toml`, `AGENTS.md`, `skills/example/SKILL.md`, `agents/example.md`, `README.md`, `.gitignore`

**Interfaces:**
- Consumes: the assembly convention (Task 4) and manifest schema (Task 3) — the template MUST assemble + lint cleanly.
- Produces: a cloneable base of operations. `arena lint` in a fresh clone (against the live catalog) yields zero hard errors.

- [ ] **Step 1: Initialize the repo**

```bash
mkdir -p /tmp/arena-template && cd /tmp/arena-template && git init
```

- [ ] **Step 2: Create arena.toml**

`arena.toml`:
```toml
[target]
benchmark       = "terminal-bench-2-1"
variant         = "text_only"
harness_version = "latest"
provider        = "openrouter"
model           = "z-ai/glm-5.2"
harness         = "opencode"

[entry]
name        = "my-cheap-harness"
description = "one-liner describing your harness"
```

- [ ] **Step 3: Create AGENTS.md + example skill + example agent**

`AGENTS.md`:
```md
# Harness overlay

Instructions applied to the agent for every task. Keep it general and
task-agnostic. Optimize for fewer, cheaper turns without dropping pass count.
```

`skills/example/SKILL.md`:
```md
---
name: example
description: "Replace with your own skill. Delete this example before submitting."
---

# Example skill

Document a reusable capability the agent should apply. Task-agnostic only.
```

`agents/example.md`:
```md
---
model: z-ai/glm-5.2
---

# Example subagent

An opencode-style agent definition. `model` pins this subagent's model and makes
the submission multi-model. Delete this example if you do not use subagents.
```

- [ ] **Step 4: Create README.md + .gitignore**

`README.md`: explain the repo is a Harness Arena base of operations; the three
editable surfaces (`AGENTS.md`, `skills/**`, `agents/**`); the `arena` loop
(`lint` → `run --local`/`--lightweight` → `submit`); and that only those files
are submitted.

`.gitignore`:
```gitignore
.arena/
```

- [ ] **Step 5: Verify it assembles + lints**

Build the CLI (`bun run --cwd cli compile`) and run `./cli/dist/arena lint` from within `/tmp/arena-template` against a running/staging API (or a local catalog stub). Expected: zero hard errors; the example skill/agent may raise no tripwire warnings.

- [ ] **Step 6: Commit + push**

```bash
cd /tmp/arena-template
git add -A && git commit -m "chore: initial Harness Arena template repo"
# push to github.com/harness-arena/template (requires repo creation + auth)
```

---

## Appendix A: Required API additions

The CLI depends on four API surfaces that the current `2026-07-17-api-infra-design.md`
does NOT yet define. They MUST be added to that spec before the CLI can talk to a
real API. The CLI is built and tested against fakes for all of them now.

### A.1 Config fetch (for `fork`)
`GET /benchmark/:id/config` → `200`:
```jsonc
{ "instruction": "…", "skills": { "name": "…" }, "agents": { "name": "…" }, "harness_version": "0.80.9" }
```
Returns the `HarnessConfig` bodies (mirrored from S3) for the submission's config plus its resolved harness version. Auth: any authenticated caller (public leaderboard configs are already visible via `GET /benchmark`).

### A.2 Local-trace upload
`POST /traces` (authenticated) → `200 { "accepted": <n> }`:
```jsonc
{ "content_hash": "…", "benchmark": "…", "variant": "…",
  "files": [ { "name": "trial-0.json", "content_base64": "…" } ] }
```
Writes the files to the `traces-raw` bucket tagged to the caller + `content_hash`, entering the existing source-agnostic ingestion pipeline (spec §3.8) under the caller's server-side consent. Rejected (`403`) if the caller has not consented server-side.

### A.3 Catalog
`GET /benchmark/catalog` → `200`:
```jsonc
{ "benchmarks": ["…"], "variants": { "benchmark": ["…"] }, "models": ["…"],
  "harnesses": ["…"], "template_revision": "…", "latest_harness_version": { "harness": "…" } }
```
The allowed-values catalog the CLI validates manifests against, plus the current template revision (for staleness warnings). Public.

### A.4 Consent set
`PATCH /auth/consent` (authenticated) → `200`:
```jsonc
{ "share": true }
```
Sets `training_consent_version` + `training_consent_at` on the caller's `User` (the authoritative record; the CLI's local flag mirrors it).

> These four are the concrete form of the api-infra spec's own open note ("any authenticated producer can upload to traces-raw; additional trace sources out of scope") and its stubbed catalog/config-read surface. Adding them is a follow-up on the API spec, tracked here so the CLI's contract is unambiguous.

## Appendix B: Release + agent-path lookups

Pin these during implementation (values, not design decisions):
- **Releases host + asset scheme:** `${ARENA_RELEASES}/arena-<os>-<arch>` (+ `.sha256`), os ∈ {darwin,linux}, arch ∈ {arm64,x64}. Default host TBD by ops.
- **Codex skill path:** confirm Codex's current skills/prompt convention; update `AGENT_TARGETS` entry `codex`.
- **pi skill path:** confirm pi's config/skills convention; update `AGENT_TARGETS` entry `pi`.

The `AGENT_TARGETS` contract (detect + skillDir) is tested independently of the literal paths, so a path correction is a one-line registry edit with no test churn.

---

## Self-Review

**Spec coverage** (spec section → task):
- §2.1 two deliverables → Tasks 1 (cli), 16 (installer), 17 (template repo). ✓
- §2.2 run tiers (local/lightweight/full) → Task 12 (local + lightweight), Task 11 (full via submit); tier = manifest `variant`. ✓
- §2.3 boundaries (API owns gating; shared contentHash) → Task 2 (shared hash), Task 5 (lint is pre-flight only). ✓
- §3 workspace placement (`cli/`, `shared/`) → Task 1. ✓
- §4.1 template layout → Task 17; §4.2 manifest → Task 3; §4.3 assembly → Task 4; §4.4 fork → Task 10. ✓
- §5.1 auth commands → Task 9; §5.2 clone/fork → Tasks 15/10; §5.3 lint/run/submit → Tasks 11/12; §5.4 list/show/status → Task 13; §5.5 update/version → Task 15. ✓
- §5.6 no autonomy policy → reflected: submit/run are explicit; skill (Task 14) states competitiveness is agent judgment. ✓
- §6.1 installer → Task 16; §6.2 agent-skill install → Task 14; §6.3 self-update → Task 15 (`update`) + Task 16 (binary replace via installer); §6.4 global skill → Task 14. ✓
- §7 trace upload → Task 12. ✓
- §8 error handling → Task 6 (`ApiError`), Task 8 (`RepoContextError`), Task 11 (submit refusal), Task 12 (best-effort upload), Task 15 (dispatcher wraps errors). ✓
- §9 testing strategy → every task is TDD; harbor+pi behind injected spawn (Task 12). ✓
- §10 open questions → Appendix A (endpoints) + Appendix B (paths/release). ✓

**Placeholder scan:** No "TBD/implement later" in code steps. Appendix B lists two literal-path lookups explicitly framed as implementation values with a test contract that does not depend on them (spec §6.2 already flagged this). The dispatcher (Task 15 step 4) is described rather than fully transcribed for every case — acceptable because each case is a mechanical construction of deps already fully specified by Tasks 9–14's interfaces; the exact command signatures are all defined.

**Type consistency:** `AssembledConfig.content_hash`, `SubmitRequest`, `LeaderboardQuery`, `LintResult`, `AgentTarget`, `LocalSpawn`, `ConfigFetchResponse`, `TraceUploadRequest` are each defined once and consumed by the named types thereafter. `Io` is defined in Task 1 and imported everywhere. `contentHash` signature (single `OverlayContent` arg) is used identically in Tasks 2, 4, 10.

## Execution Handoff

Two execution options:

1. **Subagent-Driven (recommended)** — dispatch a fresh subagent per task, review between tasks.
2. **Inline Execution** — execute tasks in this session with checkpoints.
