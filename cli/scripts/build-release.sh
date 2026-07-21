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
