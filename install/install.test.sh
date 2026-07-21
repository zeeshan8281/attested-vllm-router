#!/bin/sh
set -eu
# Dry-run assertions for install.sh (no network). HA_INSTALL_DRYRUN=1 makes the
# script echo the resolved asset name + install path instead of downloading.
out=$(HA_INSTALL_DRYRUN=1 HA_INSTALL_OS=darwin HA_INSTALL_ARCH=arm64 sh install/install.sh)
echo "$out" | grep -q "arena-darwin-arm64" || { echo "FAIL: darwin/arm64 asset"; exit 1; }
echo "$out" | grep -q ".local/bin/ha" || { echo "FAIL: install path"; exit 1; }

out=$(HA_INSTALL_DRYRUN=1 HA_INSTALL_OS=linux HA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "arena-linux-x64" || { echo "FAIL: linux/x64 asset"; exit 1; }

# default releases host must be GitHub Releases
out=$(HA_INSTALL_DRYRUN=1 HA_INSTALL_OS=linux HA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "releases: https://github.com/mcclurejt/harness-arena/releases/latest/download" || { echo "FAIL: default releases host"; exit 1; }

# HA_RELEASES override must win
out=$(HA_INSTALL_DRYRUN=1 HA_RELEASES=https://example.test/dl HA_INSTALL_OS=linux HA_INSTALL_ARCH=x86_64 sh install/install.sh)
echo "$out" | grep -q "releases: https://example.test/dl" || { echo "FAIL: HA_RELEASES override"; exit 1; }

# unsupported arch must fail
if HA_INSTALL_DRYRUN=1 HA_INSTALL_OS=linux HA_INSTALL_ARCH=mips sh install/install.sh >/dev/null 2>&1; then
  echo "FAIL: expected unsupported arch to error"; exit 1
fi

echo "PASS"
