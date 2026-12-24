"""Size of the Stage 1 model, rule by rule, without solving it.

    python verification/model_size.py [--terms 80,320] [--semesters 202401] [--out file]
    python verification/model_size.py --root /path/to/another/checkout --out before.json
"""

import argparse
import contextlib
import io
import json
import os
import sys
import time
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(sys.argv[sys.argv.index("--root") + 1]) if "--root" in sys.argv else os.path.join(HERE, "..")
sys.path[:0] = [HERE, os.path.join(ROOT, "prototype"), os.path.join(ROOT, "model"), ROOT]

import comet_sighted as M  # noqa: E402
import team_model  # noqa: E402
from provenance import about  # noqa: E402


class Built(Exception):
    pass


def kind(name):
    name = name[0] if isinstance(name, tuple) else str(name or "")
    return name.split("[")[0] or "(no name)"


def size(state=None, tables=None, leave_out=False, room_classes=None):
    """The model that would be solved: totals, and rows and columns by the first word of their names."""
    found = {}

    def stop(m, **_):
        found.update(seconds=round(time.perf_counter() - begun, 2), variables=m.NumVars, constraints=m.NumConstrs, nonzeros=m.NumNZs,
                     variablesBy=dict(Counter(kind(v) for v in m._names).most_common()),
                     constraintsBy=dict(Counter(kind(c) for c in m.row_names).most_common()))
        raise Built

    solve, M.solve = M.solve, stop
    M.VERBOSE, M.WARM_START, M.LEAVE_OUT, M.MAY_LEAVE_OUT, M.START_PROVEN, M.MAX_ROOM_CLASSES, M.DEADLINE = False, None, leave_out, False, False, room_classes, None
    M.REPAIR_MAX_VARS = 10**9
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            if state is not None:
                tables = team_model.build_tables(state, {})[0]
            D = M.prepare_data(tables)
            begun = time.perf_counter()
            M.solve_stage1(D)
    except Built:
        return dict(sections=len(D["S"]), **found)
    finally:
        M.solve, M.LEAVE_OUT, M.REPAIR_MAX_VARS = solve, False, 400_000


def cases(planted_sizes, semesters):
    import pandas as pd
    from synthetic import planted
    from universities import HELD_OUT, SPECS, term

    for n in planted_sizes:
        yield f"planted {n}", dict(tables={k: pd.DataFrame(v) for k, v in planted(0, n).items() if v})
    for name in SPECS:
        if name not in HELD_OUT:
            yield f"university {name}, tight", dict(state=term(name, 0, 1.0, "tight")[0])
    for code in semesters:
        with open(os.path.join(HERE, "..", "local-imports", "past-semesters", "defterdar", f"semester-{code}.json"), encoding="utf-8") as f:
            yield f"Sabancı {code}, without left-out classes", dict(state=json.load(f), leave_out=False, room_classes=8)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--planted", default="80,320")
    ap.add_argument("--semesters", default="202401")
    ap.add_argument("--leave-out", action="store_true", help="the model that may leave classes out")
    ap.add_argument("--root", help="the checkout whose model is measured; this one without it")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    rows, made = {}, about()
    if a.root:
        import subprocess

        made["measuredCommit"] = subprocess.run(["git", "-C", a.root, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    listed = lambda text: [v for v in text.split(",") if v]
    for name, what in cases([int(v) for v in listed(a.planted)], listed(a.semesters)):
        if a.leave_out:
            what["leave_out"] = True
        r = rows[name] = size(**what)
        print(f"{name}: {r['sections']} classes, {r['variables']:,} variables, {r['constraints']:,} constraints, {r['nonzeros']:,} nonzeros, built in {r['seconds']} s")
        print("   variables  ", ", ".join(f"{k} {v:,}" for k, v in r["variablesBy"].items()))
        print("   constraints", ", ".join(f"{k} {v:,}" for k, v in r["constraintsBy"].items()))
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(dict(made, leaveOut=a.leave_out, models=rows), f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
