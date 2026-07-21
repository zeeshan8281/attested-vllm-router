# CLI Release Binary Publishing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a tag-triggered GitHub Actions workflow that cross-compiles the CLI for all four supported targets, generates checksums, and publishes them to a GitHub Release, so `install/install.sh` works end-to-end.

**Architecture:** A single POSIX build script (`cli/scripts/build-release.sh`) is the source of truth for the four-target build + checksum loop. Two workflows call it: `cli-release.yml` (on `cli-v*` tag → publish) and `cli-ci.yml` (on PR → compile-all-four, no publish). `install.sh` is repointed at GitHub Releases; the binary's version is injected from the tag at build time via Bun `--define`.

**Tech Stack:** Bun 1.3.13 (`bun build --compile --target=...`), GitHub Actions, `gh` CLI, POSIX `sh`.

## Global Constraints

- Bun version pinned to `1.3.13` in all workflows (matches existing `cli-ci.yml`).
- Four targets only: `bun-darwin-arm64`, `bun-darwin-x64`, `bun-linux-arm64`, `bun-linux-x64` → assets `arena-darwin-arm64`, `arena-darwin-x64`, `arena-linux-arm64`, `arena-linux-x64`.
- Scripts are POSIX `sh` (run under dash on ubuntu); no bashisms.
- Repo slug is `mcclurejt/harness-arena`.
- Checksum files contain raw hex only (installer supplies the `  arena` suffix during `-c`).
- Version define expression: `--define 'process.env.ARENA_CLI_VERSION="<version>"'` (verified: replaces at compile time; absent → falls back to `0.0.0-dev`).
- Work happens in worktree `/private/tmp/harness-arena-p3b` on branch `feat/cli-phase3-pt2` (already created off `origin/main`).
- All shell commands below run from the repo root (`/private/tmp/harness-arena-p3b`) unless noted.

---

### Task 1: Version constant reads injected define

**Files:**
- Modify: `cli/src/index.ts:27`

**Interfaces:**
- Consumes: nothing.
- Produces: `export const VERSION: string` in `cli/src/index.ts` — now `process.env.ARENA_CLI_VERSION ?? "0.0.0-dev"`. `cli/src/commands/version.ts` already imports and prints `VERSION`; no change there.

- [ ] **Step 1: Verify the current `version` test expectation**

Run: `cd cli && bun test test/version.test.ts 2>&1 | tail -5 || bun test 2>&1 | grep -i version`
Expected: locate any existing assertion on the printed version string. If a test asserts exactly `arena 0.1.0`, note it — Step 3 updates it to the dev fallback.

- [ ] **Step 2: Change the constant**

In `cli/src/index.ts`, replace line 27:

```ts
export const VERSION = process.env.ARENA_CLI_VERSION ?? "0.0.0-dev";
```

(was `export const VERSION = "0.1.0";`)

- [ ] **Step 3: Update any test that pinned the literal version**

If Step 1 found a test asserting `arena 0.1.0`, change that expectation to `arena 0.0.0-dev` (the fallback when no define is passed, which is how `bun test` runs). If no such test exists, skip.

- [ ] **Step 4: Run typecheck + tests**

Run: `cd cli && bun run typecheck && bun test`
Expected: PASS (0 fail). `typecheck` clean.

- [ ] **Step 5: Verify define injection produces the tag version**

Run:
```bash
cd cli && bun build --compile --define 'process.env.ARENA_CLI_VERSION="9.9.9"' src/index.ts --outfile /tmp/arena-vtest && /tmp/arena-vtest version
```
Expected: first line `arena 9.9.9`. Then confirm fallback:
```bash
cd cli && bun build --compile src/index.ts --outfile /tmp/arena-vtest2 && /tmp/arena-vtest2 version
```
Expected: first line `arena 0.0.0-dev`. Clean up: `rm -f /tmp/arena-vtest /tmp/arena-vtest2`.

- [ ] **Step 6: Commit**

```bash
git add cli/src/index.ts cli/test 2>/dev/null; git add cli/src/index.ts
git commit -m "feat(cli): read version from ARENA_CLI_VERSION define, default 0.0.0-dev"
```

---

### Task 2: `build-release.sh` — four-target build + checksum loop

**Files:**
- Create: `cli/scripts/build-release.sh`

**Interfaces:**
- Consumes: `VERSION` define wiring from Task 1.
- Produces: an executable POSIX script. Usage: `sh cli/scripts/build-release.sh [OUTDIR]`. Reads `ARENA_CLI_VERSION` env (default `0.0.0-dev`), `OUTDIR` arg (default `dist/release`). Emits, into `OUTDIR`, four binaries `arena-<os>-<arch>` and four `arena-<os>-<arch>.sha256` (raw hex). Exits non-zero on any target failure. Must be run from the repo root (it `cd`s into `cli`).

- [ ] **Step 1: Write the script**

Create `cli/scripts/build-release.sh`:

```sh
#!/bin/sh
# Cross-compile the arena CLI for all four supported targets and emit sha256
# checksums. Single source of truth for the release build matrix, called by
# both .github/workflows/cli-release.yml (publish) and cli-ci.yml (verify).
#
# Usage: sh cli/scripts/build-release.sh [OUTDIR]
#   OUTDIR              output directory for binaries + checksums (default dist/release)
#   ARENA_CLI_VERSION   version baked into the binary (default 0.0.0-dev)
#
# Run from the repo root.
set -eu

OUTDIR="${1:-dist/release}"
VERSION="${ARENA_CLI_VERSION:-0.0.0-dev}"

# Bun target -> published asset suffix. install.sh requests arena-<os>-<arch>.
TARGETS="bun-darwin-arm64:darwin-arm64 bun-darwin-x64:darwin-x64 bun-linux-arm64:linux-arm64 bun-linux-x64:linux-x64"

mkdir -p "$OUTDIR"

# checksum helper: prints raw hex for a file
sha_hex() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

for pair in $TARGETS; do
  target="${pair%%:*}"
  asset="arena-${pair#*:}"
  echo "building ${asset} (${target}) version=${VERSION}"
  bun build --compile --target="$target" \
    --define "process.env.ARENA_CLI_VERSION=\"${VERSION}\"" \
    cli/src/index.ts --outfile "${OUTDIR}/${asset}"
  sha_hex "${OUTDIR}/${asset}" > "${OUTDIR}/${asset}.sha256"
done

echo "release artifacts in ${OUTDIR}:"
ls -1 "$OUTDIR"
```

Note: `bun build` resolves `cli/src/index.ts` and the `@harness-arena/shared` workspace dep from the repo root; do not `cd` into `cli` (workspace root install lives at repo root). If `bun install` was only run in `cli/`, the script still works because the compile bundles the symlinked dep.

- [ ] **Step 2: Make it executable**

Run: `chmod +x cli/scripts/build-release.sh`

- [ ] **Step 3: Run it and verify all four assets + checksums exist**

Run:
```bash
ARENA_CLI_VERSION=1.2.3 sh cli/scripts/build-release.sh /tmp/relout && ls -1 /tmp/relout
```
Expected 8 files: `arena-darwin-arm64`, `arena-darwin-arm64.sha256`, `arena-darwin-x64`, `arena-darwin-x64.sha256`, `arena-linux-arm64`, `arena-linux-arm64.sha256`, `arena-linux-x64`, `arena-linux-x64.sha256`.

- [ ] **Step 4: Verify binary types and injected version**

Run:
```bash
file /tmp/relout/arena-linux-x64 | grep -q "ELF 64-bit" && echo "linux-x64 ELF ok"
file /tmp/relout/arena-darwin-arm64 | grep -q "Mach-O" && echo "darwin-arm64 Mach-O ok"
/tmp/relout/arena-darwin-arm64 version 2>/dev/null | head -1   # on Apple Silicon dev host
```
Expected: both `ok` lines; on an arm64 macOS dev host the last line prints `arena 1.2.3` (skip if not runnable on the current host — CI proves compile, not darwin execution).

- [ ] **Step 5: Verify checksum content is raw hex matching the binary**

Run:
```bash
a=$(cat /tmp/relout/arena-linux-x64.sha256); b=$(shasum -a 256 /tmp/relout/arena-linux-x64 | cut -d' ' -f1); [ "$a" = "$b" ] && echo "checksum matches"
```
Expected: `checksum matches`. Clean up: `rm -rf /tmp/relout`.

- [ ] **Step 6: Commit**

```bash
git add cli/scripts/build-release.sh
git commit -m "build(cli): add build-release.sh cross-compile + checksum script"
```

---

### Task 3: `cli-ci.yml` — compile-all-four on PR (no publish)

**Files:**
- Modify: `.github/workflows/cli-ci.yml`

**Interfaces:**
- Consumes: `cli/scripts/build-release.sh` from Task 2.
- Produces: a CI job that builds all four targets + checksums on every PR / push to main touching `cli/**` or `install/**`. No release.

- [ ] **Step 1: Replace the single compile step**

In `.github/workflows/cli-ci.yml`, replace the line:

```yaml
      - run: cd cli && bun run compile
```

with:

```yaml
      - run: sh cli/scripts/build-release.sh
```

Leave the surrounding steps (`bun install`, `typecheck`, `bun test`, and the `sh install/install.test.sh` step) unchanged. The `paths` trigger already includes `cli/**` (which now covers `cli/scripts/**`) and `install/**`.

- [ ] **Step 2: Add the workflow file itself to the path trigger (guard)**

Confirm the `on.pull_request.paths` list includes `.github/workflows/cli-ci.yml` (it already does per the current file). No change if present.

- [ ] **Step 3: Validate the workflow YAML locally**

Run: `bun -e "const y=require('js-yaml'); y.load(require('fs').readFileSync('.github/workflows/cli-ci.yml','utf8')); console.log('yaml ok')"` — if `js-yaml` is unavailable, run: `python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/cli-ci.yml')); print('yaml ok')"`
Expected: `yaml ok`.

- [ ] **Step 4: Locally reproduce the CI compile step**

Run: `sh cli/scripts/build-release.sh`
Expected: 8 files under `dist/release/`. Then clean the untracked output: `rm -rf dist/release`.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/cli-ci.yml
git commit -m "ci(cli): build all four release targets on PR via build-release.sh"
```

---

### Task 4: `cli-release.yml` — tag-triggered publish

**Files:**
- Create: `.github/workflows/cli-release.yml`

**Interfaces:**
- Consumes: `cli/scripts/build-release.sh` from Task 2.
- Produces: a workflow that, on push of a `cli-v*` tag, builds all four targets with the tag's version injected and publishes the 8 assets to a GitHub Release (idempotent, prerelease-aware).

- [ ] **Step 1: Write the workflow**

Create `.github/workflows/cli-release.yml`:

```yaml
name: CLI Release
on:
  push:
    tags: ['cli-v*']

permissions:
  contents: write

jobs:
  release:
    runs-on: ubuntu-latest
    env:
      GH_TOKEN: ${{ github.token }}
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: '1.3.13'
      - run: cd cli && bun install
      - name: Derive version from tag
        run: |
          tag='${{ github.ref_name }}'
          version="${tag#cli-v}"
          echo "ARENA_CLI_VERSION=${version}" >> "$GITHUB_ENV"
          case "$version" in
            *-*) echo "PRERELEASE=--prerelease" >> "$GITHUB_ENV" ;;
            *)   echo "PRERELEASE=" >> "$GITHUB_ENV" ;;
          esac
      - name: Build release binaries
        run: sh cli/scripts/build-release.sh dist/release
      - name: Publish to GitHub Release
        run: |
          tag='${{ github.ref_name }}'
          gh release create "$tag" dist/release/* --title "$tag" $PRERELEASE \
            || gh release upload "$tag" dist/release/* --clobber
```

Note: all `${{ }}` literals use single quotes around the value (per repo gotcha: a double-quoted expression literal aborts YAML parsing of the whole file).

- [ ] **Step 2: Validate the workflow YAML locally**

Run: `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/cli-release.yml')); print('yaml ok')"` (or the `js-yaml` variant from Task 3 Step 3)
Expected: `yaml ok`.

- [ ] **Step 3: Verify version-derivation logic in isolation**

Run:
```bash
for tag in cli-v0.1.0 cli-v0.2.0-rc1; do
  version="${tag#cli-v}"; case "$version" in *-*) pr="--prerelease";; *) pr="";; esac
  echo "$tag -> version=$version prerelease='$pr'"
done
```
Expected:
```
cli-v0.1.0 -> version=0.1.0 prerelease=''
cli-v0.2.0-rc1 -> version=0.2.0-rc1 prerelease='--prerelease'
```

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/cli-release.yml
git commit -m "ci(cli): add tag-triggered release publishing workflow"
```

---

### Task 5: Repoint `install.sh` at GitHub Releases

**Files:**
- Modify: `install/install.sh`

**Interfaces:**
- Consumes: nothing.
- Produces: `install.sh` whose default `ARENA_RELEASES` is the GitHub Releases download base. Asset-name logic unchanged. Override via `ARENA_RELEASES` preserved.

- [ ] **Step 1: Change the default and add the deferral comment**

In `install/install.sh`, replace:

```sh
RELEASES="${ARENA_RELEASES:-https://releases.harness-arena.dev/cli/latest}"
```

with:

```sh
# Assets are published to GitHub Releases (see .github/workflows/cli-release.yml).
# `releases/latest/download` resolves to the newest non-prerelease release.
# releases.harness-arena.dev is the eventual canonical host: point it at the
# release assets via redirect/CNAME later. Override anytime with ARENA_RELEASES.
RELEASES="${ARENA_RELEASES:-https://github.com/mcclurejt/harness-arena/releases/latest/download}"
```

- [ ] **Step 2: Verify the dry-run still resolves asset names**

Run:
```bash
ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=darwin ARENA_INSTALL_ARCH=arm64 sh install/install.sh
```
Expected output contains `asset: arena-darwin-arm64` and `install to: ` ending in `.local/bin/arena`.

- [ ] **Step 3: Commit**

```bash
git add install/install.sh
git commit -m "feat(install): default to GitHub Releases download URL"
```

---

### Task 6: Assert the new default URL in `install.test.sh`

**Files:**
- Modify: `install/install.test.sh`

**Interfaces:**
- Consumes: the repointed `install.sh` from Task 5.
- Produces: a dry-run assertion guarding the GitHub Releases default. Note: the current script only echoes `asset:` and `install to:` in dry-run — Task 6 Step 1 adds a `RELEASES:` echo so the URL is assertable.

- [ ] **Step 1: Echo the resolved base URL in dry-run mode**

In `install/install.sh`, inside the `if [ "${ARENA_INSTALL_DRYRUN:-0}" = "1" ]; then` block, add a line so the base URL is observable:

```sh
if [ "${ARENA_INSTALL_DRYRUN:-0}" = "1" ]; then
  echo "asset: ${ASSET}"
  echo "install to: ${DEST}"
  echo "releases: ${RELEASES}"
  exit 0
fi
```

- [ ] **Step 2: Add the assertion**

In `install/install.test.sh`, after the existing linux/x64 assertion block and before the unsupported-arch check, add:

```sh
# default releases host must be GitHub Releases
out=$(ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "releases: https://github.com/mcclurejt/harness-arena/releases/latest/download" || { echo "FAIL: default releases host"; exit 1; }

# ARENA_RELEASES override must win
out=$(ARENA_INSTALL_DRYRUN=1 ARENA_RELEASES=https://example.test/dl ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "releases: https://example.test/dl" || { echo "FAIL: ARENA_RELEASES override"; exit 1; }
```

- [ ] **Step 3: Run the installer test**

Run: `sh install/install.test.sh`
Expected: final line `PASS`.

- [ ] **Step 4: Commit**

```bash
git add install/install.sh install/install.test.sh
git commit -m "test(install): assert default GitHub Releases URL and override"
```

---

### Task 7: Full-surface verification

**Files:** none (verification only).

**Interfaces:**
- Consumes: all prior tasks.
- Produces: green local reproduction of every CI step this plan touches.

- [ ] **Step 1: CLI typecheck + tests**

Run: `cd cli && bun run typecheck && bun test`
Expected: PASS, 0 fail.

- [ ] **Step 2: Full release build (dev version)**

Run: `sh cli/scripts/build-release.sh && ls -1 dist/release`
Expected: 8 artifacts. Then `rm -rf dist/release`.

- [ ] **Step 3: Installer test**

Run: `sh install/install.test.sh`
Expected: `PASS`.

- [ ] **Step 4: Both workflow files parse**

Run:
```bash
for f in .github/workflows/cli-ci.yml .github/workflows/cli-release.yml; do python3 -c "import yaml,sys; yaml.safe_load(open('$f')); print('$f ok')"; done
```
Expected: both `ok`.

- [ ] **Step 5: Confirm no stray untracked build output is committed**

Run: `git status --porcelain`
Expected: empty (all changes already committed; `dist/` not tracked — confirm `dist` is git-ignored or not present).

- [ ] **Step 6: Push branch and open PR**

```bash
git push -u origin feat/cli-phase3-pt2
gh pr create --title "ci(cli): release binary publishing" --body "Implements docs/superpowers/specs/2026-07-21-cli-release-publishing-design.md. Adds tag-triggered cli-release.yml + shared build-release.sh, compile-all-four on PR, repoints install.sh at GitHub Releases with version injection. See spec for accepted non-CI gaps (tag-publish path, darwin execution, signing)."
```
Expected: PR URL. Then poll `gh pr checks <n>` until `static`, both `test` jobs (api-ci unaffected, cli-ci), and `harness-judge` pass.

---

## Self-Review

**Spec coverage:**
- Trigger `cli-v*` → Task 4. ✓
- GitHub Releases host + `install.sh` URL → Tasks 5, 6. ✓
- Four-target cross-compile on ubuntu → Task 2 (script), Tasks 3/4 (callers). ✓
- PR compile-all-four no publish → Task 3. ✓
- Version injected from tag → Task 1 (constant), Task 2 (`--define`), Task 4 (derive). ✓
- `build-release.sh` shared source of truth → Task 2, consumed by 3 & 4. ✓
- Idempotent publish + prerelease detection → Task 4. ✓
- Custom-domain-later comment → Task 5. ✓
- Checksum raw hex → Task 2. ✓
- `install.test.sh` new-URL assertion → Task 6. ✓
- Stated non-CI gaps → Task 7 PR body. ✓

**Placeholder scan:** none — every code/YAML step contains complete content.

**Type/name consistency:** `ARENA_CLI_VERSION` (env + define), `RELEASES`, `ASSET`, asset names `arena-<os>-<arch>`, `dist/release`, `cli/scripts/build-release.sh`, tag prefix `cli-v` — all identical across Tasks 1–7. `VERSION` constant defined in Task 1 matches `version.ts` consumer (unchanged).
