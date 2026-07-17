#!/usr/bin/env python3
"""Static oracle-reachability classifier for the in-scope Harness-Bench tasks.

Companion to hb-dep-audit.py. Addresses docs/harness-bench-integration.md §6 risk #1 and the
PR's "per-task oracle-reachability spot check" item: under oracle-only scoring (D5) a task can
only be a PASS when its oracle's outcome_score reaches 1.0 (>= 1 - 1e-4 in scoring/hb-results.mjs).
An oracle that structurally cannot emit 1.0 for a correct solution makes that task permanently
unscorable-as-pass — the parser fails it closed (safe, but the task is dead weight).

Deciding the exact maximum of arbitrary Python is undecidable, so this does NOT execute oracles.
It statically buckets each in-scope oracle's outcome_score computation into:

  BINARY_SUM   outcome_score = (sum of weights of PASSED binary checks) / total_weight, or a
               `1.0 if ok else 0.0`. Reachable to 1.0 iff every check can pass and the weights
               sum to the divisor. LOW risk — flagged only if a rounding boundary could keep a
               full solve below 1 - 1e-4.

  CONTINUOUS   outcome_score mixes a CONTINUOUS sub-score (e.g. csv_score, quality, a ratio)
               into the total, or gates a check on a threshold like `>= 0.75` while contributing
               a scaled amount. Whether 1.0 is reachable depends on the sub-scorer maxing out —
               NEEDS A LIVE SPOT-CHECK against a known-correct solution.

  UNKNOWN      outcome_score assembled in a shape this classifier does not recognize — review.

Exit code is always 0 (this is an advisory triage, not a gate); the summary lists the CONTINUOUS
and UNKNOWN tasks that the live spot-check must cover. Re-run whenever the pinned HB checkout is
bumped.

  python3 infra/runner/hb-oracle-reachability.py [--hb-root <extracted HB checkout>]
"""
from __future__ import annotations

import argparse
import re
import sys
import tarfile
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
TASK_IDS = REPO_ROOT / "competition" / "anti-abuse" / "hb-task-ids.txt"
VENDORED_TGZ = REPO_ROOT / "vendor" / "harness-bench" / "harness-bench.tgz"

# outcome_score := 1.0 if <cond> else 0.0  (a clean binary oracle)
BINARY_LITERAL = re.compile(r'outcome_score"?\s*[:=]\s*1\.0\s+if\b')

# A hard cap that pins the score BELOW 1.0. `min(total, 0.69)` etc. Only an UNCONDITIONAL cap
# (not guarded by an `if` on sub-scores just above it) is a true ceiling that blocks 1.0 even
# for a correct solve; a guarded cap is only a penalty branch a correct solve avoids. We detect
# the pattern here and decide guarded/unconditional in classify().
CAP_BELOW_ONE = re.compile(r'min\(\s*(?:total|score|outcome\w*)\s*,\s*0\.\d+\s*\)')


def _has_unconditional_cap(src: str) -> bool:
    """True if a min(total, <1.0) cap appears NOT guarded by an if/elif within the 3 lines
    above it (i.e. it applies on the main path, capping even a fully-correct solve)."""
    lines = src.splitlines()
    for i, line in enumerate(lines):
        if CAP_BELOW_ONE.search(line):
            guarded = any(re.match(r"\s*(if|elif)\b", lines[j]) for j in range(max(0, i - 3), i))
            if not guarded:
                return True
    return False

# The discriminating signal is how the FINAL score (the value assigned to `total`/`score` and
# returned as outcome_score) is assembled — NOT incidental threshold use elsewhere. A threshold
# like `>= 0.75` that only decides a binary check's `pass` (which then contributes its full
# weight) is BINARY_SUM; a term that multiplies a continuous sub-score into the total is
# CONTINUOUS (reachability of 1.0 then depends on that sub-scorer maxing out).
SCORE_ASSIGN = re.compile(
    r'^\s*(?:\w*total\w*|\w*score\w*|outcome(?:_score)?)\s*=\s*(?P<rhs>.+)$', re.MULTILINE
)


def _score_rhs_blob(src: str) -> str:
    """Concatenate the right-hand sides of every score-assembly line. Handles multi-line
    parenthesized RHS (`total = (\\n  a*w1 +\\n  b*w2\\n)`) by consuming through the balanced
    closing paren, so folded continuous sub-scores inside the parens are seen."""
    lines = src.splitlines()
    out: list[str] = []
    for i, line in enumerate(lines):
        m = SCORE_ASSIGN.match(line)
        if not m:
            continue
        rhs = m.group("rhs")
        depth = rhs.count("(") - rhs.count(")")
        j = i
        while depth > 0 and j + 1 < len(lines):
            j += 1
            rhs += "\n" + lines[j]
            depth += lines[j].count("(") - lines[j].count(")")
        out.append(rhs)
    return "\n".join(out)
# a continuous sub-score multiplied/divided into a score-assembly RHS
CONTINUOUS_IN_TOTAL = (
    re.compile(r'\b\w*score\b\s*\*'),          # csv_score * weight
    re.compile(r'\*\s*\b\w*score\b'),          # weight * csv_score
    re.compile(r'\b\w*score\b\s*/'),           # ratio contribution
    re.compile(r'\bmin\(\s*1\.0\s*,'),         # min(1.0, <continuous accumulator>)
)
# passed-weight / total-weight (or sum of passed binary weights) shapes
BINARY_SUM_HINTS = (
    re.compile(r'passed_weight\s*/\s*total_weight'),
    re.compile(r'sum\(\s*c\["weight"\]\s*for'),
    re.compile(r'sum\(\s*1\s+for\s+c\s+in\s+checks\s+if\s+c\["pass"\]\)'),
    re.compile(r'sum\([^)]*if\s+c(?:heck)?\[?["\']?pass'),
    re.compile(r'sum\(\s*c\["pass"\]\s*for[^)]*\)\s*/\s*len\('),   # sum(c["pass"] ...) / len(checks)
    re.compile(r'sum\(\s*\w+\s*\*\s*c\["pass"\]'),
)


def load_task_ids() -> list[str]:
    ids: list[str] = []
    for raw in TASK_IDS.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if s and not s.startswith("#"):
            ids.append(s)
    return ids


def resolve_hb_root(arg: str | None) -> tuple[Path, tempfile.TemporaryDirectory | None]:
    if arg:
        return Path(arg), None
    if not VENDORED_TGZ.is_file():
        sys.exit(f"vendored HB tarball not found at {VENDORED_TGZ}; pass --hb-root")
    tmp = tempfile.TemporaryDirectory(prefix="hb-oracle-")
    with tarfile.open(VENDORED_TGZ, "r:gz") as tf:
        tf.extractall(tmp.name)
    root = Path(tmp.name) / "harness-bench"
    if not (root / "tasks").is_dir():
        # some archives may not carry the prefix dir
        root = Path(tmp.name)
    return root, tmp


def classify(src: str) -> tuple[str, str]:
    """Return (bucket, reason) for one oracle_grade.py source."""
    if BINARY_LITERAL.search(src):
        return "BINARY_SUM", "outcome_score = 1.0 if <cond> else 0.0 (clean binary)"

    if _has_unconditional_cap(src):
        return "CAPPED", "score is min()-capped below 1.0 on the main path — 1.0 is UNREACHABLE for any solve"

    # Look only at the score-assembly RHS lines (what actually forms outcome_score), so a
    # threshold that merely sets a binary check's pass does not misclassify the oracle.
    rhs_blob = _score_rhs_blob(src)
    continuous = [p.pattern for p in CONTINUOUS_IN_TOTAL if p.search(rhs_blob)]
    if continuous:
        capped = " (has a GUARDED sub-1.0 cap a correct solve must avoid)" if CAP_BELOW_ONE.search(src) else ""
        return "CONTINUOUS", f"score total folds a continuous sub-score ({len(continuous)} signal(s)){capped}"

    binary = [p.pattern for p in BINARY_SUM_HINTS if p.search(src)]
    if binary:
        return "BINARY_SUM", "passed-weight / total-weight over binary checks"
    return "UNKNOWN", "no recognized outcome_score shape"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--hb-root", help="path to an extracted HB checkout (defaults to the vendored tarball)")
    args = ap.parse_args()

    hb_root, _tmp = resolve_hb_root(args.hb_root)
    tasks_dir = hb_root / "tasks"
    if not tasks_dir.is_dir():
        sys.exit(f"no tasks/ under {hb_root}")

    ids = load_task_ids()
    buckets: dict[str, list[tuple[str, str]]] = {"BINARY_SUM": [], "CONTINUOUS": [], "CAPPED": [], "UNKNOWN": [], "MISSING": []}
    for tid in ids:
        oracle = tasks_dir / tid / "oracle_grade.py"
        if not oracle.is_file():
            buckets["MISSING"].append((tid, "no oracle_grade.py"))
            continue
        bucket, reason = classify(oracle.read_text(encoding="utf-8"))
        buckets[bucket].append((tid, reason))

    total = len(ids)
    print(f"Harness-Bench oracle-reachability triage — {total} in-scope tasks\n")
    for name in ("BINARY_SUM", "CONTINUOUS", "CAPPED", "UNKNOWN", "MISSING"):
        rows = buckets[name]
        print(f"== {name}: {len(rows)} ==")
        for tid, reason in rows:
            print(f"  {tid}: {reason}")
        print()

    need_live = buckets["CONTINUOUS"] + buckets["CAPPED"] + buckets["UNKNOWN"]
    print(f"LIVE SPOT-CHECK REQUIRED for {len(need_live)} task(s): a known-correct solution must "
          f"drive each of these oracles to outcome_score >= 1 - 1e-4, else the task is unscorable "
          f"as a pass (parser fails it closed).")
    if buckets["CAPPED"]:
        print(f"PRIORITY: {len(buckets['CAPPED'])} task(s) hard-cap the score below 1.0 in some "
              f"branch — verify a correct solve does NOT take the capped branch.")
    if buckets["MISSING"]:
        print(f"WARNING: {len(buckets['MISSING'])} in-scope task(s) have no oracle_grade.py — "
              f"the vendored checkout may be out of sync with hb-task-ids.txt.")
    # Advisory only — never fails the build.
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
