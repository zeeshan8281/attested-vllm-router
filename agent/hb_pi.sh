#!/usr/bin/env bash
# harness-bench adapter wrapper (WP-HB, docs/harness-bench-integration.md §4.3).
#
# HB's `generic_cli` adapter invokes this per task, exporting:
#   HARNESSBENCH_PROMPT_FILE     rendered prompt for this round
#   HARNESSBENCH_WORKSPACE       the agent's read/write workspace (cwd for pi)
#   HARNESSBENCH_SANDBOX         per-task sandbox root (we retain pi evidence here)
#   HARNESSBENCH_SESSION_ID      HB session id
#   HARNESSBENCH_LLM_PROXY_URL   base url of HB's usage-proxy (egress chokepoint, D8)
#   HARNESSBENCH_LLM_PROXY_ROUTES path to the proxy routes.json to register {prefix->upstream}
#
# The competition injects (into the container env only — never the management key):
#   PI_RUN_KEY   the per-run CAPPED OpenRouter key (inference; cost of record via ledger, D1)
#   PI_MODEL     provider/model slug for this run (e.g. z-ai/glm-5.2)
#
# Routing (D1/D8): we point pi at the usage-proxy whose upstream is OpenRouter, so all pi
# LLM traffic exits through the one allowlisted endpoint and is billed on the capped key.
# Cost of record is the OpenRouter ledger, read by runner.mjs after the run — NOT the proxy
# log. Scoring is oracle-only (D5); the run also sets HARNESSBENCH_SKIP_PROCESS_GRADE=1 so
# the LLM rubric never runs.
#
# pi is pre-installed in the pinned HB container image (D7/D9, vendored tarball + checksum);
# this wrapper does NOT install pi and assumes no network fetch is needed at runtime.
set -eu

PROMPT_FILE="${HARNESSBENCH_PROMPT_FILE:?HARNESSBENCH_PROMPT_FILE is required}"
PROXY_URL="${HARNESSBENCH_LLM_PROXY_URL:?HARNESSBENCH_LLM_PROXY_URL is required}"
ROUTES_FILE="${HARNESSBENCH_LLM_PROXY_ROUTES:?HARNESSBENCH_LLM_PROXY_ROUTES is required}"
WORKSPACE="${HARNESSBENCH_WORKSPACE:?HARNESSBENCH_WORKSPACE is required}"
SANDBOX="${HARNESSBENCH_SANDBOX:?HARNESSBENCH_SANDBOX is required}"
RUN_KEY="${PI_RUN_KEY:?PI_RUN_KEY is required (capped per-run OpenRouter key)}"
MODEL="${PI_MODEL:?PI_MODEL is required}"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PREFIX="/or"

# 1) Register the proxy route: HB's proxy forwards <prefix>/* to OpenRouter and logs usage.
python3 - "$ROUTES_FILE" "$PREFIX" <<'PY'
import json, sys, pathlib
routes_file, prefix = pathlib.Path(sys.argv[1]), sys.argv[2]
routes = {}
if routes_file.is_file():
    try:
        routes = json.loads(routes_file.read_text())
    except Exception:
        routes = {}
routes[prefix] = {
    "upstream": "https://openrouter.ai/api/v1",
    "framework": "pi",
    "provider": "openrouter",
}
routes_file.parent.mkdir(parents=True, exist_ok=True)
routes_file.write_text(json.dumps(routes, indent=2))
PY

# 2) Point pi at the proxy. pi loads custom providers from its config dir; use a per-run
#    config dir so we never mutate any shared/global pi config and cleanup is a dir removal.
PI_CFG_DIR="$(mktemp -d)"
cleanup() { rm -rf "$PI_CFG_DIR"; }
trap cleanup EXIT
mkdir -p "$PI_CFG_DIR/agent"
cat > "$PI_CFG_DIR/agent/providers.json" <<JSON
{
  "providers": {
    "orproxy": {
      "baseUrl": "${PROXY_URL}${PREFIX}",
      "apiKey": "${RUN_KEY}",
      "api": "openai-completions"
    }
  }
}
JSON
export PI_CODING_AGENT_DIR="$PI_CFG_DIR/agent"

# 3) Retain pi evidence under the sandbox so the runner backend can read response ids for
#    OpenRouter ledger reconciliation (hb-results.mjs re-exports the same extractor the
#    Harbor path uses). session.jsonl = full logical transcript; pi-output.jsonl = bounded
#    ledger metadata via the shared filter.
OUT_DIR="${SANDBOX}/pi-evidence"
mkdir -p "$OUT_DIR"
SESSION="${OUT_DIR}/session.jsonl"
JSON_OUT="${OUT_DIR}/pi-output.jsonl"
FILTER="${HERE}/filter-pi-output.mjs"

cd "$WORKSPACE"
# set -o pipefail so a pi/provider failure is not masked by tee succeeding.
set -o pipefail
pi --print --mode json \
   --session "$SESSION" \
   --provider orproxy --model "$MODEL" \
   --approve \
   "@${PROMPT_FILE}" \
   | node "$FILTER" | tee "$JSON_OUT"
