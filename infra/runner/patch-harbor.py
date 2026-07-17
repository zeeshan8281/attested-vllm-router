#!/usr/bin/env python3
"""Patch Harbor 0.18.0 task compose templates for eval-box egress isolation.

The upstream runtime now includes the old ``upload_dir`` fix. We only replace its
two compose templates, after sha256 verification, so every task joins the
internal-only arena network and receives the task-only proxy configuration.
"""

import hashlib
import shutil
import sys
from pathlib import Path

import harbor.environments.docker as docker_mod

TEMPLATE_DIR = Path(docker_mod.__file__).parent
PATCHED_TEMPLATE_DIR = Path(__file__).parent / "compose-templates"

# sha256 of the pristine harbor==0.18.0 compose templates (verified from PyPI).
ORIGINALS = {
    "docker-compose-build.yaml": "e363cbb606a6a2b9781b8e7c26fb31a83140536d4d55c4a3cb937e3d176b762f",
    "docker-compose-prebuilt.yaml": "1dfdd58a598685bb60fb90ca11c4fc16024b5cb1cdf73d83f8f84a2a4978e4d4",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    for name, expected in ORIGINALS.items():
        actual = sha256(TEMPLATE_DIR / name)
        if actual != expected:
            sys.exit(
                f"REFUSING: {name} is not pristine harbor 0.18.0 "
                f"(expected {expected}, got {actual}) — harbor version drift? "
                "Re-derive the patches against the installed version."
            )

    # Compose templates -> arena-internal + task-proxy wiring.
    for name in ("docker-compose-build.yaml", "docker-compose-prebuilt.yaml"):
        src = PATCHED_TEMPLATE_DIR / name
        if not src.exists():
            sys.exit(f"REFUSING: patched template missing: {src}")
        shutil.copyfile(src, TEMPLATE_DIR / name)

    # Verify the replacement templates carry the isolation wiring.
    for name in ("docker-compose-build.yaml", "docker-compose-prebuilt.yaml"):
        t = (TEMPLATE_DIR / name).read_text()
        assert "arena-internal" in t and "HARBOR_TASK_HTTP_PROXY" in t, f"{name} patch did not take"
    print("harbor patched: arena-internal/task-proxy compose templates")


if __name__ == "__main__":
    main()
