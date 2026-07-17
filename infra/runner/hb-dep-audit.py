#!/usr/bin/env python3
"""Audit third-party imports across in-scope harness-bench task oracles/hooks/rubrics.

Ensures the HB run container (infra/runner/harness-bench.Dockerfile) bakes every dependency
the in-scope tasks need, so a scored run performs NO network fetch at run time (D9).

Re-run whenever the pinned vendor/harness-bench checkout is bumped:

    python3 infra/runner/hb-dep-audit.py path/to/harness-bench

Exits non-zero and lists any third-party module that is imported but not in KNOWN_BAKED, so a
new dependency in an updated task set fails CI loudly instead of silently fetching at run time.
"""
from __future__ import annotations

import ast
import os
import sys
from glob import glob

# Multimodal tasks excluded from the scored subset (docs/harness-bench-integration.md D3).
EXCLUDE = {"008-image-recognize", "013-image-edit"}

# Third-party modules baked into the HB run image. Keep in sync with the pip install in
# infra/runner/harness-bench.Dockerfile. `yaml` is PyYAML; the rest cover pytest-based
# verification, xlsx tasks, and dotenv config.
KNOWN_BAKED = {"yaml", "pytest", "openpyxl", "dotenv", "tomli"}
LOCAL_PREFIXES = ("harness_bench", "harnessbench")
AUDITED_FILES = ("oracle_grade.py", "hooks.py", "llm_rubric.py")


def audit(hb_root: str) -> int:
    stdlib = set(sys.stdlib_module_names)
    task_dirs = sorted(
        os.path.basename(os.path.dirname(f)) for f in glob(os.path.join(hb_root, "tasks", "*", "task.yaml"))
    )
    imports: dict[str, list[str]] = {}
    n_files = 0
    for tid in task_dirs:
        if tid in EXCLUDE:
            continue
        for name in AUDITED_FILES:
            p = os.path.join(hb_root, "tasks", tid, name)
            if not os.path.isfile(p):
                continue
            n_files += 1
            tree = ast.parse(open(p, encoding="utf-8").read())
            for node in ast.walk(tree):
                mods = []
                if isinstance(node, ast.Import):
                    mods = [a.name.split(".")[0] for a in node.names]
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    mods = [node.module.split(".")[0]]
                for m in mods:
                    if m in stdlib or m.startswith(LOCAL_PREFIXES):
                        continue
                    imports.setdefault(m, []).append(tid)

    print(f"audited {n_files} files across {len(task_dirs) - len(EXCLUDE)} in-scope tasks")
    missing = sorted(m for m in imports if m not in KNOWN_BAKED)
    for m in sorted(imports):
        flag = "  MISSING FROM IMAGE" if m in missing else ""
        print(f"  {m}: {len(imports[m])} task(s){flag}")
    if missing:
        print(f"\nERROR: {len(missing)} third-party import(s) not baked into the image: {missing}", file=sys.stderr)
        print("Add them to infra/runner/harness-bench.Dockerfile and KNOWN_BAKED, then rebuild.", file=sys.stderr)
        return 1
    print("\nOK: every third-party import is baked into the HB run image.")
    return 0


if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "vendor/harness-bench"
    raise SystemExit(audit(root))
