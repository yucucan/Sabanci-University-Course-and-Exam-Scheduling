"""What a result file must say about itself: code, solver, computer and command."""

import os
import platform
import subprocess
import sys
from datetime import datetime, timezone
from importlib.metadata import version

HERE = os.path.dirname(os.path.abspath(__file__))


def _git(*args):
    try:
        return subprocess.run(["git", *args], cwd=HERE, capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


def _cpu():
    try:
        with open("/proc/cpuinfo", encoding="utf-8") as f:
            return next(line.split(":", 1)[1].strip() for line in f if line.startswith("model name"))
    except (OSError, StopIteration):
        return platform.processor() or platform.machine()


def about():
    """commit ends in "+changes" when a tracked file outside the results differs from that commit."""
    changed = _git("status", "--porcelain", "--untracked-files=no", "--", "..", ":!results", ":!../docs")
    return dict(
        commit=(_git("rev-parse", "HEAD") or "unknown") + ("+changes" if changed else ""),
        command=" ".join([os.path.relpath(os.path.abspath(sys.argv[0]), os.path.dirname(HERE)).replace(os.sep, "/"), *sys.argv[1:]]),
        solver=f"HiGHS {version('highspy')}",
        python=platform.python_version(),
        hardware=f"{_cpu()}, {os.cpu_count()} cores, {platform.system()}",
        date=datetime.now(timezone.utc).date().isoformat(),
    )
