# Harness-Bench run container (docs/harness-bench-integration.md §5, D7/D9).
#
# Unlike TerminalBench (where Harbor spins per-task containers), harness-bench runs its own
# CLI on a filesystem sandbox. To get Harbor-equivalent isolation we run the WHOLE HB run
# inside this one pinned image: HB's CLI, the vendored pi coding agent, and our hb_pi.sh
# wrapper. All dependencies are baked at build time so a run needs NO network fetch (D9); the
# only outbound the container is permitted at run time is HB's usage-proxy, whose upstream is
# OpenRouter under the per-run capped key (D8, enforced by the Docker network, not this image).
#
# Cost of record stays the OpenRouter ledger (D1); scoring is oracle-only (D5), so the run
# sets HARNESSBENCH_SKIP_PROCESS_GRADE=1 and the LLM rubric never runs.
#
# Build from the REPO ROOT (paths below are repo-relative):
#   docker build -f infra/runner/harness-bench.Dockerfile -t arena-hb-run:<tag> .
# Pin the resulting digest where the runner backend spawns it.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

# System tools the in-scope task oracles/agents invoke via subprocess (audited: 23 tasks use
# subprocess — git, curl; verification uses pytest). node runs pi + the pi-output filter.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        git curl ca-certificates xz-utils \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# HB runtime deps, BAKED (D9): the audit of all 104 in-scope task oracles+hooks+rubrics found
# only `yaml` imported directly, but tasks invoke pytest for verification and the xlsx tasks
# expect openpyxl available in the workspace; python-dotenv matches upstream's own image. No
# runtime pip is expected — if a task fails for a missing dep, add it here and rebuild (the
# dependency audit must be re-run whenever the pinned HB checkout is bumped).
RUN pip install pytest openpyxl "PyYAML>=6.0" python-dotenv "tomli>=2.0.1"

# Vendored pi coding agent (D20 / SEC C2b): install from the checksum-verified tarball ONLY,
# never the npm registry. The build arg is the sha256 of vendor/pi/pi.tgz (competition.toml
# [pi].sha256); the build fails closed if it is absent or mismatched.
ARG PI_VENDOR_SHA256
COPY vendor/pi/pi.tgz /opt/pi/pi.tgz
RUN test -n "$PI_VENDOR_SHA256" \
      || (echo "ERROR: PI_VENDOR_SHA256 build arg is required (D20 fail-closed)" >&2; exit 1) \
    && echo "${PI_VENDOR_SHA256}  /opt/pi/pi.tgz" | sha256sum -c - \
    && npm install -g /opt/pi/pi.tgz \
    && pi --help > /dev/null

# The pinned harness-bench checkout + our adapter wrapper and its HB config entry.
#   /opt/harness-bench        : the vendored HB repo (src/, tasks/, grading/, config/)
#   /opt/harness-arena/agent  : hb_pi.sh + filter-pi-output.mjs (referenced by config/harness.yaml)
# HB is vendored as a checksum-gated tarball (D11, mirroring vendor/pi/pi.tgz). The build arg
# is the sha256 of vendor/harness-bench/harness-bench.tgz (competition.toml [harness_bench].sha256);
# the build fails closed if it is absent or mismatched.
ARG HB_VENDOR_SHA256
COPY vendor/harness-bench/harness-bench.tgz /tmp/harness-bench.tgz
RUN test -n "$HB_VENDOR_SHA256" \
      || (echo "ERROR: HB_VENDOR_SHA256 build arg is required (D11 fail-closed)" >&2; exit 1) \
    && echo "${HB_VENDOR_SHA256}  /tmp/harness-bench.tgz" | sha256sum -c - \
    && tar -xzf /tmp/harness-bench.tgz -C /opt \
    && rm /tmp/harness-bench.tgz
COPY agent/hb_pi.sh agent/filter-pi-output.mjs /opt/harness-arena/agent/
COPY agent/hb-harness.json /opt/harness-bench/config/harness.yaml
RUN chmod +x /opt/harness-arena/agent/hb_pi.sh \
    && pip install -e /opt/harness-bench

WORKDIR /opt/harness-bench
# Oracle-only scoring (D5): skip the LLM process/security rubric everywhere in this image.
ENV HARNESSBENCH_SKIP_PROCESS_GRADE=1 \
    PYTHONPATH=/opt/harness-bench/src

# The runner backend invokes `harnessbench.cli run-suite --harness pi --mode live ...` inside
# a container from this image, injecting PI_RUN_KEY (capped) + PI_MODEL, on the egress-
# restricted Docker network (D8). No ENTRYPOINT: the backend supplies the exact command.
