# CLI Release Binary Publishing — Design

**Date:** 2026-07-21
**Status:** Approved (design)
**Scope:** Phase 3 (remaining item 1 of 2): publish per-platform CLI binaries so `install/install.sh` works end-to-end. (The other deferred Phase 3 item — real `harborSpawn` in `cli/src/local/spawn.ts` — is out of scope for this spec.)

## Problem

`install/install.sh` downloads `arena-<os>-<arch>` binaries plus `<asset>.sha256` checksums from a releases host, verifies the checksum, and installs to `~/.local/bin/arena`. Nothing currently builds or publishes those assets, and the default host (`releases.harness-arena.dev/cli/latest`) is not served by any infrastructure. The installer therefore cannot succeed against the real world.

## Goal

A tag-triggered GitHub Actions workflow that cross-compiles the CLI for all four supported targets, generates checksums, and publishes the assets to a GitHub Release — with `install.sh` pointed at GitHub Releases so the full install path works without custom infrastructure. PR-time CI proves all four targets compile without publishing.

## Decisions (from brainstorming)

- **Trigger:** push of a git tag matching `cli-v*` (e.g. `cli-v0.1.0`).
- **Host:** GitHub Releases now (`github.com/mcclurejt/harness-arena/releases/latest/download/<asset>`); custom domain `releases.harness-arena.dev` deferred, reachable later via the `ARENA_RELEASES` override / redirect.
- **Build matrix:** all four targets cross-compiled on a single `ubuntu-latest` runner via `bun build --compile --target=bun-<os>-<arch>`. No native runners, no code-signing/notarization.
- **PR verification:** compile-all-four + generate checksums (no publish) in `cli-ci.yml`; plus the existing `install.test.sh` dry-run. The actual `gh release` publish path only runs on a real tag.
- **Embedded version:** the binary's reported version is injected from the tag at build time.

## Targets & asset naming

Four targets, Bun target → published asset name:

| Bun `--target`      | Published asset      | `file` output          |
| ------------------- | -------------------- | ---------------------- |
| `bun-darwin-arm64`  | `arena-darwin-arm64` | Mach-O arm64           |
| `bun-darwin-x64`    | `arena-darwin-x64`   | Mach-O x86_64          |
| `bun-linux-arm64`   | `arena-linux-arm64`  | ELF aarch64            |
| `bun-linux-x64`     | `arena-linux-x64`    | ELF x86-64             |

Verified: all four cross-compile from a single macOS/ubuntu machine and bundle the `@harness-arena/shared` workspace dependency; the native binary runs (`arena version` → `arena 0.1.0`).

`install.sh` normalizes `x86_64→x64`, `aarch64→arm64`, and only allows `darwin`/`linux`, so the four asset names line up exactly with what the installer requests. No installer OS/arch logic changes are needed beyond the download URL.

## Components

### 1. `cli/scripts/build-release.sh` (new, POSIX `sh`) — single source of truth for the matrix

Both workflows call this so the build/checksum steps never drift.

- Args/env: output directory (arg `$1`, default `dist/release`); version via `ARENA_CLI_VERSION` env (default `0.0.0-dev`).
- For each of the four targets:
  - `bun build --compile --target=bun-<os>-<arch> --define 'process.env.ARENA_CLI_VERSION="<version>"' cli/src/index.ts --outfile <outdir>/arena-<os>-<arch>` (verified: `--define 'process.env.ARENA_CLI_VERSION="9.9.9"'` replaces the expression at compile time; absent it falls back to `0.0.0-dev`)
  - Generate `<outdir>/arena-<os>-<arch>.sha256` containing the raw hex digest (matching what `install.sh` verifies: `echo "<hex>  arena" | sha256sum -c`).
- Fail-fast: any target compile failure exits non-zero (nothing partially published).
- Checksum tool: `sha256sum` if present else `shasum -a 256`, mirroring installer logic (workflow runs on ubuntu → `sha256sum`).

### 2. `.github/workflows/cli-release.yml` (new) — tag-triggered publish

- `on: push: tags: ['cli-v*']`.
- Single `ubuntu-latest` job:
  1. `actions/checkout@v4`.
  2. `oven-sh/setup-bun@v2` pinned `1.3.13` (matches `cli-ci.yml`).
  3. `cd cli && bun install`.
  4. Derive version from tag: strip leading `cli-v` → `ARENA_CLI_VERSION`.
  5. Run `sh cli/scripts/build-release.sh dist/release` with `ARENA_CLI_VERSION` exported.
  6. Publish: idempotent and fail-transparent —
     if `gh release view <tag>` finds an existing release, re-assert its
     prerelease flag (`gh release edit <tag> --prerelease=<bool>`) and re-upload
     assets (`gh release upload <tag> dist/release/* --clobber`); otherwise
     `gh release create <tag> dist/release/* --title <tag> --prerelease=<bool>`.
     The `release view` guard (rather than `create || upload`) keeps a genuine
     `create` failure surfacing as itself instead of being masked by a
     follow-on upload error, and re-asserting the flag on re-runs keeps release
     metadata idempotent, not just assets.
- **Prerelease detection:** the derive step sets `PRERELEASE=true` if the version contains `-` (e.g. `0.2.0-rc1`), else `false`, and passes it to `--prerelease=<bool>` so `releases/latest/download` (which skips prereleases) keeps serving the last stable build.
- Permissions: `contents: write` (create release / upload assets). Uses `GITHUB_TOKEN` via `gh`.

### 3. `.github/workflows/cli-ci.yml` (edit) — PR-time compile-all-four, no publish

Replace the single `cd cli && bun run compile` step with:

- `sh cli/scripts/build-release.sh dist/release` (defaults version to `0.0.0-dev`) — proves all four targets cross-compile and the checksum step works, the exact operations the tag workflow performs minus `gh release`.

Everything else in `cli-ci.yml` is unchanged (`bun install`, `typecheck`, `bun test`, `install.test.sh`).

### 4. `install/install.sh` (edit) — point at GitHub Releases

- Change default: `RELEASES="${ARENA_RELEASES:-https://github.com/mcclurejt/harness-arena/releases/latest/download}"`.
- Add a short comment: `releases.harness-arena.dev` is the eventual canonical host; point it at the release assets via redirect/CNAME later; override with `ARENA_RELEASES`.
- No other installer logic changes.

### 5. `install/install.test.sh` (edit) — assert the new default URL

- Add one dry-run assertion that the resolved download base is the GitHub Releases URL (guards against `ARENA_RELEASES` default regressions). Existing asset-name/path/unsupported-arch assertions retained.

### 6. `cli/src/index.ts` (edit) — version constant reads injected define

- `export const VERSION = process.env.ARENA_CLI_VERSION ?? "0.0.0-dev";`
- Bun replaces `process.env.ARENA_CLI_VERSION` at compile time via `--define` in `build-release.sh`; unset (plain `bun run` / local dev) falls back to `0.0.0-dev`.
- `cli/src/commands/version.ts` is unchanged (already prints `VERSION`).

## Data flow

```
git tag cli-v0.2.0 ──push──▶ cli-release.yml
   └─ version = 0.2.0
   └─ build-release.sh (ARENA_CLI_VERSION=0.2.0)
        └─ 4× bun build --compile --define ... ▶ arena-<os>-<arch> (+ .sha256)
   └─ gh release create cli-v0.2.0 dist/release/*   (or upload --clobber)

user ──curl install.sh──▶ github.com/.../releases/latest/download/arena-<os>-<arch>
   └─ + .sha256 ▶ verify ▶ ~/.local/bin/arena ▶ arena _post-install
```

## Error handling & edge cases

- **Cross-compile failure:** build step exits non-zero; no release created (fail-fast, no partial publish).
- **Re-running a tag:** the `gh release view` guard makes publish idempotent for both assets (`upload --clobber`) and metadata (`edit --prerelease=<bool>`); a genuine `create` failure surfaces as itself rather than being masked by a follow-on upload error.
- **Prerelease tags (`-rcN`):** `--prerelease=true`; `/latest` keeps serving last stable, and the flag is re-asserted on re-runs.
- **Checksum format:** raw hex emitted; installer supplies the `  arena` suffix during `-c` verification. Tool selection mirrors installer.
- **`@harness-arena/shared`:** bundled into each compiled binary (verified); no special handling.
- **Local `bun run compile` / dev:** `VERSION` falls back to `0.0.0-dev` when the define is absent.

## Testing

- `install/install.test.sh` — dry-run (no network): asset-name resolution for darwin/arm64 + linux/x64, unsupported-arch error, **new**: GitHub Releases default URL. Runs in `cli-ci`.
- `cli-ci.yml` — real cross-compile of all four targets + checksum generation via `build-release.sh` (no publish). Runs on every PR / push to main touching `cli/**` or `install/**`.
- `bun test` (existing CLI suite) — unchanged, still green.

**Stated non-CI gaps (accepted):** the `gh release` publish path runs only on a real `cli-v*` tag; darwin binaries are not executed (cannot run on ubuntu); no code-signing/notarization (macOS Gatekeeper may warn on unsigned binaries).

## Change surface

- New: `.github/workflows/cli-release.yml`
- New: `cli/scripts/build-release.sh`
- Edit: `.github/workflows/cli-ci.yml`
- Edit: `install/install.sh`
- Edit: `install/install.test.sh`
- Edit: `cli/src/index.ts`

## Out of scope

- Real `harborSpawn` live invocation (`cli/src/local/spawn.ts`) — separate Phase 3 item.
- Custom-domain (`releases.harness-arena.dev`) infrastructure / DNS.
- Code-signing / notarization.
- Homebrew / other package-manager distribution.
