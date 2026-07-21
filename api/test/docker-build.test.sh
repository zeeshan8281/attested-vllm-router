#!/usr/bin/env bash
set -euo pipefail
# Build the API image from the repo root context and assert it boots far enough
# to fail ONLY on missing env (proving the runtime + entrypoint are wired).
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
docker build -f "$ROOT/api/Dockerfile" -t arena-api:test "$ROOT"
# With no env, loadEnv() must throw (Zod). We assert a non-zero exit + a Zod-ish message.
set +e
OUT="$(docker run --rm arena-api:test 2>&1)"
CODE=$?
set -e
echo "$OUT"
test "$CODE" -ne 0
echo "$OUT" | grep -qiE "DATABASE_URL|invalid|required"
echo "docker-build smoke: OK"
