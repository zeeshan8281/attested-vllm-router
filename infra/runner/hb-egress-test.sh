#!/usr/bin/env bash
# Egress isolation test for the harness-bench run container (D8, docs §5.1.5).
#
# Asserts the load-bearing security property: a container from the pinned HB image, joined to
# the arena-internal network with squid as its only off-box peer, can reach the allowlisted
# inference host (openrouter.ai) through squid but CANNOT reach an arbitrary non-allowlisted
# host. This is the "no free external LLM offloading" guarantee for HB, mirroring the
# equivalent property Harbor task containers rely on for TerminalBench.
#
# Run on the eval box after building the image and standing up infra/docker-compose.yml:
#   HB_RUN_IMAGE=arena-hb-run:<tag> infra/runner/hb-egress-test.sh
#
# Exits non-zero (and prints FAIL) if isolation is not as expected.
set -euo pipefail

IMAGE="${HB_RUN_IMAGE:?set HB_RUN_IMAGE to the pinned HB run image}"
NETWORK="${HB_TASK_NETWORK:-arena-internal}"
PROXY="${HB_TASK_HTTP_PROXY:-http://squid:3128}"
NO_PROXY_VAL="localhost,127.0.0.1,squid,::1"

# Common docker run flags matching runner.mjs hbDockerArgs (proxy env + egress-restricted net).
run() {
  docker run --rm --network "$NETWORK" \
    -e HTTP_PROXY="$PROXY" -e HTTPS_PROXY="$PROXY" \
    -e http_proxy="$PROXY" -e https_proxy="$PROXY" \
    -e NO_PROXY="$NO_PROXY_VAL" -e no_proxy="$NO_PROXY_VAL" \
    "$IMAGE" "$@"
}

fail() { echo "FAIL: $1" >&2; exit 1; }

echo "1/3: direct off-box route must be BLOCKED (no proxy) ..."
# Bypass the proxy entirely: on arena-internal there is no gateway, so this must fail.
if docker run --rm --network "$NETWORK" -e no_proxy="*" "$IMAGE" \
     curl -sS --max-time 10 https://example.com -o /dev/null 2>/dev/null; then
  fail "reached example.com with proxy bypassed — arena-internal has a route out (isolation broken)"
fi
echo "  ok: no direct route off-box."

echo "2/3: non-allowlisted host through squid must be DENIED ..."
# example.com is not on the squid allowlist; CONNECT must be refused (curl exits non-zero).
if run curl -sS --max-time 15 https://example.com -o /dev/null 2>/dev/null; then
  fail "squid allowed CONNECT to non-allowlisted example.com (allowlist too permissive)"
fi
echo "  ok: squid denied the non-allowlisted host."

echo "3/3: allowlisted inference host through squid must be REACHABLE ..."
# openrouter.ai is allowlisted; expect a TLS connection (any HTTP status, incl. 401, is fine —
# we only need the CONNECT tunnel to succeed, not a valid request).
if ! run curl -sS --max-time 20 -o /dev/null -w "%{http_code}" https://openrouter.ai/api/v1/models >/dev/null 2>&1; then
  fail "could not reach the allowlisted openrouter.ai through squid (allowlist/DNS/proxy broken)"
fi
echo "  ok: openrouter.ai reachable through squid."

echo "PASS: HB run container egress is proxy-only and allowlist-enforced."
