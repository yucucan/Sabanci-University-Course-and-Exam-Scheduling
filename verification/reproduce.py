"""Repeats the main results of docs/evidence/ on this computer and says where they differ from the saved ones.

    python verification/reproduce.py            (the main results; about 25 minutes with 4 cores)
    python verification/reproduce.py --long     (also the past terms, baselines, weights and scaling; several hours)
    python verification/reproduce.py --only synthetic,optimum

New files go to verification/results/reproduced/, which git ignores; the saved ones are never touched. What must be
the same: which instances have a timetable, that nothing breaks a rule, the proven optima. Scores after a time limit and
seconds depend on the computer, so they are printed next to the saved ones and not judged.
"""

import argparse
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SAVED, EVIDENCE, NEW = (os.path.join(ROOT, *p) for p in (("verification", "results"), ("docs", "evidence", "results"), ("verification", "results", "reproduced")))


def read(*path):
    with open(os.path.join(*path), encoding="utf-8") as f:
        return json.load(f)


def synthetic(old, new):
    was, now = ({r["id"]: (r["expect"], len(r["notes"])) for r in d["instances"]} for d in (old, new))
    yield "instances", len(was), len(now), was.keys() == now.keys()
    yield "instances with a disagreement", sum(n > 0 for _, n in was.values()), sum(n > 0 for _, n in now.values()), not any(n for _, n in now.values())


def universities(old, new):
    good = lambda d: sum(not t["problems"] for t in d["terms"])
    yield "terms as they should be", f"{good(old)} of {len(old['terms'])}", f"{good(new)} of {len(new['terms'])}", good(new) == len(new["terms"])


def optimum(old, new):
    was, now = ({r["seed"]: (r["objective"] if isinstance(r["objective"], str) else round(r["objective"], 4), r["leftOut"]) for r in d["instances"]} for d in (old, new))
    different = [k for k in now if was.get(k) != now[k]]
    yield "proven optima that differ", 0, len(different), not different


def tiny(old, new):
    count = lambda d: (d["possible"], d["impossible"])
    yield "semesters with and without a timetable", count(old), count(new), count(old) == count(new)
    yield "semesters where the planner is wrong", len(old["wrong"]), len(new["wrong"]), not new["wrong"]


def varied(old, new):
    yield "semesters tried", old["semesters"], new["semesters"], old["semesters"] == new["semesters"]
    yield "semesters where the planner is wrong", len(old["wrong"]), len(new["wrong"]), not new["wrong"]
    yield "semesters with more left out than needed", len(old["more"]), len(new["more"]), None


def past(old, new):
    count = lambda d: (sum(t["placed"] for t in d["terms"]), sum(t["violations"] + t.get("independentViolations", 0) for t in d["terms"]))
    (a, x), (b, y) = count(old), count(new)
    yield "classes placed (depends on the computer)", a, b, None
    yield "violations", x, y, not y


def scores(old, new):
    broken = sum(bool(r.get("violations")) for r in new["rows"])
    yield "runs", len(old["rows"]), len(new["rows"]), len(old["rows"]) == len(new["rows"])
    yield "runs with a violation", sum(bool(r.get("violations")) for r in old["rows"]), broken, None


# name: (command, the saved file, how to compare, long)
STEPS = dict(
    synthetic=("run_synthetic.py --jobs {jobs}", (SAVED, "synthetic.json"), synthetic, False),
    universities=("run_universities.py --jobs {jobs}", (EVIDENCE, "universities-open.json"), universities, False),
    heldout=("run_universities.py --held-out --jobs {jobs}", (EVIDENCE, "universities-held-out.json"), universities, False),
    optimum=("same_optimum.py", (EVIDENCE, "optimum-after.json"), optimum, False),
    small=("small_semesters.py 0 1500 --jobs {jobs}", (EVIDENCE, "small-semesters.json"), tiny, False),
    varied=("varied_semesters.py 1000 1600 --jobs {jobs}", (EVIDENCE, "varied-semesters.json"), varied, False),
    leftout=("varied_semesters.py 20000 20600 --leave --jobs {jobs}", (EVIDENCE, "varied-semesters-left-out.json"), varied, False),
    heldoutfull=("run_universities.py --held-out --seeds 1 --scale 1 --kinds feasible,tight,infeasible --seconds 60 --jobs 2", (EVIDENCE, "universities-held-out-full.json"), universities, True),
    past=("run_past_semesters.py --site --seconds 60 --jobs {jobs} --threads 1", (SAVED, "past-semesters.json"), past, True),
    baselines=("baselines.py --seconds 60 --jobs {jobs}", (SAVED, "baselines.json"), scores, True),
    exams=("sweep.py university-exams --jobs {jobs} --seconds 60 --seeds 1", (SAVED, "sweep-university-exams.json"), scores, True),
    courses=("sweep.py universities --jobs {jobs} --threads 1 --seconds 30 --seeds 1", (SAVED, "sweep-universities.json"), scores, True),
)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--long", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2)))
    a = ap.parse_args()
    os.makedirs(NEW, exist_ok=True)
    names, wrong = [n for n in STEPS if (n in a.only.split(",") if a.only else a.long or not STEPS[n][3])], 0
    for name in names:
        command, saved, compare, _ = STEPS[name]
        out, t = os.path.join(NEW, saved[1]), time.monotonic()
        run = subprocess.run([sys.executable, *("verification/" + command.format(jobs=a.jobs)).split(), "--out", out], cwd=ROOT, capture_output=True, text=True, env=dict(os.environ, PYTHONUTF8="1"))
        print(f"\n{name} ({time.monotonic() - t:.0f} s): python verification/{command.format(jobs=a.jobs)}")
        if run.returncode:
            wrong += 1
            print("  FAILED", (run.stderr or run.stdout)[-800:])
            continue
        for what, was, now, right in compare(read(*saved), read(out)):
            wrong += right is False
            print(f"  {what}: saved {was}, now {now}" + ("" if right is None else "  ok" if right else "  DIFFERENT"), flush=True)
    print("\nEverything that must be the same is the same." if not wrong else f"\n{wrong} differences.")
    sys.exit(bool(wrong))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
