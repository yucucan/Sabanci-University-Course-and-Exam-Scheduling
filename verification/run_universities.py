"""Runs the invented universities (universities.py) through the website's whole course and exam run and
judges the results with the independent checker (the older one knows Sabancı's numbers only).

    python verification/run_universities.py [--only alnoor,delsol] [--held-out] [--seeds 2] [--scale 0.3] [--seconds 10] [--jobs 4]

Feasible and tight terms must come back complete and without a violation, impossible ones must leave
something out, and nothing may break a rule. Writes results/universities.json.
"""

import argparse
import contextlib
import io
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

from independent import checker as independent  # noqa: E402
from provenance import about  # noqa: E402
from universities import HELD_OUT, SPECS, term  # noqa: E402

KINDS = ("feasible", "tight", "infeasible", "empty", "singleton")


def one(job):
    name, seed, scale, kind, seconds = job
    from run_job import process

    row = dict(university=name, seed=seed, scale=scale, kind=kind)
    built = term(name, seed, scale, kind)
    if built is None or built[0] is None:
        return dict(row, skipped="no such term could be built")
    state, why = built
    row.update(why=why, heldOut=name in HELD_OUT)
    for part in ("courses", "exams"):
        settings = dict(seconds=seconds, engine="team", leaveOut=True) if part == "courses" else dict(seconds=seconds)
        t = time.monotonic()
        if part == "exams" and "error" not in row["courses"]:
            state = placed  # the midterms go beside the classes that were just placed
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                out = process(dict(kind=part, state=deepcopy(state), settings=settings))
        except Exception as exc:
            row[part] = dict(error=f"{type(exc).__name__}: {exc}"[:400])
            continue
        m, after = out["metrics"], out["candidate"]
        placed = after
        found = independent.check_courses(state, after, settings, engine="team") if part == "courses" else independent.check_exams(state, after, settings)
        team = out.get("teamModel") or {}
        row[part] = dict(
            total=len([1 for c in after["courses"] for _ in c["sections"] + c["labs"]]) if part == "courses" else len(after["exams"]),
            placed=m["placed"], findings=out["findings"][:6], seconds=round(time.monotonic() - t, 1),
            objective=team.get("objective"), gap=team.get("gap"), violations=[str(v)[:250] for v in found][:20],
        )
    return row


def bad(row):
    out = []
    for part in ("courses", "exams"):
        r = row.get(part)
        if not r:
            continue
        if "error" in r:
            out.append(f"{part}: {r['error']}")
            continue
        out += [f"{part}: {v}" for v in r["violations"]]
        if row["kind"] in ("feasible", "tight", "singleton") and r["placed"] != r["total"]:
            out.append(f"{part}: {r['placed']} of {r['total']} placed")
        if row["kind"] == "infeasible" and part == "courses" and r["placed"] == r["total"]:
            out.append("courses: every class is placed, although one has no room in the week of its teacher")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--held-out", action="store_true")
    ap.add_argument("--seeds", type=int, default=2)
    ap.add_argument("--scale", type=float, default=0.3)
    ap.add_argument("--kinds", default=",".join(KINDS))
    ap.add_argument("--seconds", type=float, default=10)
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--out", default=os.path.join(HERE, "results", "universities.json"))
    a = ap.parse_args()
    made = about()
    names = [n for n in SPECS if (n in a.only.split(",") if a.only else (n in HELD_OUT) == a.held_out)]
    jobs = [(n, seed, a.scale, k, a.seconds) for n in names for seed in range(a.seeds) for k in a.kinds.split(",")]
    with ProcessPoolExecutor(a.jobs) as pool:
        rows = list(pool.map(one, jobs))
    for r in rows:
        r["problems"] = bad(r)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(dict(made, seconds=a.seconds, terms=rows), f, ensure_ascii=False, indent=1)
    for r in rows:
        c, e = r.get("courses", {}), r.get("exams", {})
        print(r["university"], r["seed"], r["kind"], r.get("skipped", ""), f"classes {c.get('placed')}/{c.get('total')} exams {e.get('placed')}/{e.get('total')}", *r["problems"][:6], sep=" | ")
    print(sum(not r["problems"] for r in rows), "of", len(rows), "without a problem")
    return any(r["problems"] for r in rows)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
