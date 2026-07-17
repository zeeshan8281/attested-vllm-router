#!/usr/bin/env bash
# cpu-sampler.sh — background CPU/load time-series sampler for eval-host probes.
#
# Motivation: the ranked baseline profile (baseline-probe run 29590253504) could
# only hand-catch a single mid-run peak, because the run finished during ad-hoc
# `ps` sampling. This script captures the FULL startup-vs-steady-state series so
# a probe's CPU story is rigorous instead of a lucky snapshot.
#
# It writes two artifacts under $SAMPLE_DIR (default: cpu-samples/):
#   summary.csv  — one row per interval: epoch, load1/5/15, running containers,
#                  mem used/avail MiB, disk-used%, and the summed %CPU of the top
#                  process buckets (qemu, pip, uv, python, node, other).
#   top.log      — periodic `ps --sort=-pcpu` head, timestamped, for drill-down.
#
# Gotchas honored (see project memory / baseline profile notes):
#   - `docker stats` HANGS under heavy load on this box → never called here; we
#     use `docker ps -q | wc -l` for the running-container count instead.
#   - Runs as an ordinary workflow step on the runner (not via SSM), so there is
#     no dash-quoting hazard; still kept POSIX-portable and dependency-free.
#
# Lifecycle:
#   infra/runner/cpu-sampler.sh start   # backgrounds itself, writes .pid
#   ... run the probe ...
#   infra/runner/cpu-sampler.sh stop    # stops via .pid, flushes final row
#
# Env:
#   SAMPLE_DIR       output directory            (default: cpu-samples)
#   SAMPLE_INTERVAL  seconds between samples     (default: 5)
#   SAMPLE_TOP_N     rows kept in each top.log   (default: 15)
set -eu

SAMPLE_DIR="${SAMPLE_DIR:-cpu-samples}"
SAMPLE_INTERVAL="${SAMPLE_INTERVAL:-5}"
SAMPLE_TOP_N="${SAMPLE_TOP_N:-15}"
PID_FILE="$SAMPLE_DIR/.pid"
SUMMARY="$SAMPLE_DIR/summary.csv"
TOPLOG="$SAMPLE_DIR/top.log"

now_epoch() { date +%s; }

# Sum the RSS-weighted %CPU column for processes whose command matches a pattern.
# Reads a pre-captured `ps` snapshot on stdin to keep one sample internally
# consistent (all buckets computed from the same instant).
sum_cpu() {
  # $1 = snapshot file, $2 = awk regex over the command field
  awk -v pat="$2" '
    NR > 1 {
      cpu = $3
      cmd = ""
      for (i = 11; i <= NF; i++) cmd = cmd (i > 11 ? " " : "") $i
      if (cmd ~ pat) total += cpu
    }
    END { printf "%.1f", total + 0 }
  ' "$1"
}

sample_loop() {
  mkdir -p "$SAMPLE_DIR"
  if [ ! -f "$SUMMARY" ]; then
    echo "epoch,load1,load5,load15,containers,mem_used_mib,mem_avail_mib,disk_used_pct,cpu_qemu,cpu_pip,cpu_uv,cpu_python,cpu_node,cpu_all" > "$SUMMARY"
  fi
  while :; do
    epoch="$(now_epoch)"
    snap="$SAMPLE_DIR/.ps.$$"
    ps -eo pid,ppid,pcpu,pmem,rss,etimes,stat,user,comm,args --sort=-pcpu > "$snap" 2>/dev/null || \
      ps -eo pid,ppid,pcpu,pmem,rss,etime,stat,user,comm,command > "$snap" 2>/dev/null || true

    read -r load1 load5 load15 <<EOF
$(uptime | sed 's/.*load average[s]*: //' | tr ',' ' ')
EOF

    containers="$(docker ps -q 2>/dev/null | wc -l | tr -d ' ')"

    # Memory (MiB). Prefer `free`; fall back to 0 if unavailable.
    mem_used="0"; mem_avail="0"
    if command -v free >/dev/null 2>&1; then
      mem_used="$(free -m | awk '/^Mem:/ {print $3}')"
      mem_avail="$(free -m | awk '/^Mem:/ {print $7}')"
      mem_used="${mem_used:-0}"; mem_avail="${mem_avail:-0}"
    fi

    disk_pct="$(df -P / 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5}')"
    disk_pct="${disk_pct:-0}"

    cpu_qemu="$(sum_cpu "$snap" 'qemu')"
    cpu_pip="$(sum_cpu "$snap" '(^|/)pip( |$)|pip3')"
    cpu_uv="$(sum_cpu "$snap" '(^|/)uv( |$)')"
    cpu_python="$(sum_cpu "$snap" 'python')"
    cpu_node="$(sum_cpu "$snap" '(^|/)node( |$)')"
    cpu_all="$(awk 'NR>1 {t+=$3} END {printf "%.1f", t+0}' "$snap")"

    printf '%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s\n' \
      "$epoch" "${load1:-0}" "${load5:-0}" "${load15:-0}" \
      "$containers" "$mem_used" "$mem_avail" "$disk_pct" \
      "$cpu_qemu" "$cpu_pip" "$cpu_uv" "$cpu_python" "$cpu_node" "$cpu_all" >> "$SUMMARY"

    {
      echo "===== $(date -u +%Y-%m-%dT%H:%M:%SZ) load=${load1:-?} containers=${containers} ====="
      head -n "$((SAMPLE_TOP_N + 1))" "$snap"
    } >> "$TOPLOG"

    rm -f "$snap"
    sleep "$SAMPLE_INTERVAL"
  done
}

case "${1:-}" in
  start)
    mkdir -p "$SAMPLE_DIR"
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
      echo "cpu-sampler already running (pid $(cat "$PID_FILE"))" >&2
      exit 0
    fi
    sample_loop &
    echo $! > "$PID_FILE"
    echo "cpu-sampler started (pid $(cat "$PID_FILE"), interval ${SAMPLE_INTERVAL}s, dir ${SAMPLE_DIR})"
    ;;
  stop)
    if [ -f "$PID_FILE" ]; then
      pid="$(cat "$PID_FILE")"
      kill "$pid" 2>/dev/null || true
      # brief grace, then hard kill
      sleep 1
      kill -9 "$pid" 2>/dev/null || true
      rm -f "$PID_FILE"
      echo "cpu-sampler stopped"
    else
      echo "cpu-sampler not running (no pid file)" >&2
    fi
    ;;
  *)
    echo "usage: $0 {start|stop}" >&2
    exit 2
    ;;
esac
