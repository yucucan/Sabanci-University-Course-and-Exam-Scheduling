"""Solves small random instances to proven optimality and writes the optimum, so that two versions of the
model can be compared: the best objective, and the least weight of classes left out when they do not all fit.

    python verification/same_optimum.py --out now.json [--root folder of another version] [--count 400]
    python verification/same_optimum.py --compare before.json now.json
"""

import argparse
import contextlib
import io
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def rich(seed):
    """A small instance with several lectures and practice classes a course, one or two subjects, and groups."""
    import random

    from synthetic import room, sec

    r = random.Random(seed)
    days, slots = ("Mon", "Tue", "Wed")[: r.randint(1, 3)], r.randint(2, 4)
    rooms = [room(f"R{i}", r.choice((20, 40))) for i in range(r.randint(1, 4))]
    rows, courses = [], [f"{r.choice(('CS', 'EE'))} {i}" for i in range(r.randint(1, 4))]
    for c in dict.fromkeys(courses):
        for i in range(r.choice((1, 1, 2, 3))):
            rows.append(sec(f"{c}-{i}", c, staff=f"T{r.randint(0, 4)}", size=r.choice((10, 20)), dist=r.choice(("1", "1", "2", "1+1"))))
        for i in range(r.choice((0, 0, 2, 3))):
            rows.append(sec(f"{c}-R{i}", c, r.choice(("recitation", "lab", "discussion")), staff=f"A{r.randint(0, 3)}", size=10))
    t = dict(time_grid=[dict(slot=h, start=f"{8 + h:02d}:40") for h in range(slots)], rooms=rooms, sections=rows,
             common_hours=[dict(day=d, slot=h) for d in ("Mon", "Tue", "Wed", "Thu", "Fri") if d not in days for h in range(slots)])
    if len(set(courses)) > 1 and r.random() < 0.7:
        t["academic_blocks"] = [dict(block="B", course=c) for c in dict.fromkeys(courses)]
    if r.random() < 0.3:
        t["order_required"] = [dict(course=courses[0])]
    return t


def solve(seed):
    import comet_sighted as M
    import pandas as pd

    tables = {k: pd.DataFrame(v) for k, v in rich(seed).items() if v}
    out = dict(seed=seed)
    M.VERBOSE, M.EXPLAIN, M.TIME_LIMIT, M.MIP_GAP, M.THREADS, M.WARM_START, M.DEADLINE = False, False, 60, 0.0, 1, None, None
    for leave_out in (False, True):
        M.LEAVE_OUT = leave_out
        with contextlib.redirect_stdout(io.StringIO()):
            try:
                D = M.prepare_data(tables)
                _, _, value = M.solve_stage1(D)
                out["objective"], out["gap"] = round(value, 6), D["stage1_gap"]
            except M.LeftOut as left:
                out["leftOut"], out["proven"] = len(left.sections), left.proven
            except ValueError as exc:
                out["objective" if not leave_out else "leftOut"] = type(exc).__name__
    M.LEAVE_OUT = False
    return out


def compare(a, b):
    a, b = ({r["seed"]: r for r in json.load(open(p, encoding="utf-8"))["instances"]} for p in (a, b))
    different = [(a[s], b[s]) for s in a if any(a[s].get(k) != b[s].get(k) and not (isinstance(a[s].get(k), float) and isinstance(b[s].get(k), float) and abs(a[s][k] - b[s][k]) < 1e-5)
                                                for k in ("objective", "leftOut", "proven"))]
    kinds = [sum(isinstance(r.get("objective"), float) for r in a.values()), sum((r.get("leftOut") or 0) > 0 for r in a.values() if isinstance(r.get("leftOut"), int))]
    print(f"{len(a)} instances: {kinds[0]} with an optimum, {kinds[1]} where classes must stay out, {len(different)} different")
    for pair in different[:10]:
        print("  ", *pair)
    return len(different)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--root", default=os.path.join(HERE, ".."))
    ap.add_argument("--count", type=int, default=400)
    ap.add_argument("--compare", nargs=2)
    a = ap.parse_args()
    if a.compare:
        sys.exit(compare(*a.compare) > 0)
    sys.path[:0] = [os.path.join(a.root, "model"), HERE]
    from provenance import about

    made = about()
    rows = [solve(seed) for seed in range(a.count)]
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(dict(made, model=os.path.abspath(a.root), instances=rows), f, indent=0)


if __name__ == "__main__":
    main()
