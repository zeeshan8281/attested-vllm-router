#!/bin/sh
set -eu
# Dry-run assertions for install.sh (no network). ARENA_INSTALL_DRYRUN=1 makes the
# script echo the resolved asset name + install path instead of downloading.
out=$(ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=darwin ARENA_INSTALL_ARCH=arm64 sh install/install.sh)
echo "$out" | grep -q "arena-darwin-arm64" || { echo "FAIL: darwin/arm64 asset"; exit 1; }
echo "$out" | grep -q ".local/bin/arena" || { echo "FAIL: install path"; exit 1; }

out=$(ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "arena-linux-x64" || { echo "FAIL: linux/x64 asset"; exit 1; }

# default releases host must be GitHub Releases
out=$(ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "releases: https://github.com/mcclurejt/harness-arena/releases/latest/download" || { echo "FAIL: default releases host"; exit 1; }

# ARENA_RELEASES override must win
out=$(ARENA_INSTALL_DRYRUN=1 ARENA_RELEASES=https://example.test/dl ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "releases: https://example.test/dl" || { echo "FAIL: ARENA_RELEASES override"; exit 1; }

# unsupported arch must fail
if ARENA_INSTALL_DRYRUN=1 ARENA_INSTALL_OS=linux ARENA_INSTALL_ARCH=mips sh install/install.sh >/dev/null 2>&1; then
  echo "FAIL: expected unsupported arch to error"; exit 1
fi

echo "PASS"
