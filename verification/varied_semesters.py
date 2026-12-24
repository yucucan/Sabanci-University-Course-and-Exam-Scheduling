"""The planner against every timetable of small semesters with what `small_semesters.py` does not have: classes with two
meetings, travel times, room gaps, equipment, uneven days with breaks, locks, several rules, clash weights, a seat margin
and, with --leave, classes that must be left out (then as few as possible). Written by the second reviewer of phase 8,
who had written none of the planner.

    python verification/varied_semesters.py 1000 1400 [--leave] [--jobs 3] [--out result.json]"""

import argparse
import contextlib
import io
import itertools
import json
import multiprocessing
import os
import random
import sys
import time
import traceback
from collections import Counter
from copy import deepcopy
from functools import partial

import small_semesters as S
from small_semesters import checker, evaluator, process


def gen(seed, leave):
    st, rel = S.semester(seed)
    r = random.Random(seed * 7919 + 13)
    some = lambda p: r.random() < p
    clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    mins = lambda t: int(t[:2]) * 60 + int(t[3:])
    rules = st["modelInputs"]["university"]["rules"]
    days = list(dict.fromkeys(t["day"] for t in st["timeStructure"]))
    settings = dict(seconds=10, engine="team", leaveOut=leave, relaxations=rel)
    # grid with breaks
    if some(0.6):
        rules["max_break_minutes"] = r.choice((0, 10, 20))
        n = len(st["timeStructure"]) // len(days)
        t = 540
        grid = []
        for i in range(n):
            L = r.choice((50, 50, 60, 80))
            grid.append((t, t + L))
            t += L + r.choice((0, 10, 10, 30))
        st["timeStructure"] = [dict(day=d, start=clock(a), end=clock(b)) for d in days for a, b in grid if not (some(0.12))] or [
            dict(day=d, start=clock(a), end=clock(b)) for d in days for a, b in grid
        ]
        for c in st["courses"]:
            for s in c["sections"] + c["labs"]:
                s.update(day="", start="", end="", classroom="")
    grid = {}
    for t in st["timeStructure"]:
        grid.setdefault(t["day"], []).append((t["start"], t["end"]))
    pause = rules["max_break_minutes"]

    def options(b):
        out = []
        for d, h in grid.items():
            for i in range(len(h) - b + 1):
                if all(0 <= mins(h[j + 1][0]) - mins(h[j][1]) <= pause for j in range(i, i + b - 1)):
                    out.append((d.upper(), h[i][0], h[i + b - 1][1]))
        return out

    rooms = st["classrooms"]
    if some(0.3):
        for x in rooms:
            x["equipment"] = r.choice(("", "lab", "lab;projector"))
    if some(0.25):
        for x in rooms:
            x["gap"] = r.choice((0, 10, 30))
    if some(0.35) and len(rooms) > 1:
        rooms[1]["building"] = "B2"
        if some(0.4):
            rooms[1]["campus"] = "C2"
            st["campusTravel"] = [{"from": "Main", "to": "C2", "minutes": r.choice((20, 70))}]
        else:
            st["buildingTravel"] = [{"from": "B", "to": "B2", "minutes": r.choice((5, 20, 70))}]
    if some(0.2):
        st["classroomTypes"].append(dict(name="Aud"))
        rooms[0]["type"] = "Aud"
        r.choice(st["courses"])["classRequirements"] = r.choice(("Aud", "Room", "Nope"))
    allc = [(c, s) for c in st["courses"] for s in c["sections"] + c["labs"]]
    for c, s in allc:
        if some(0.2) and len(days) > 1:
            s["additionalMeetings"] = [dict(day="", start="", end="", classroom="", fixedTime=False, blocks=1)]
            s["blocks"] = 1 if not s["day"] else s["blocks"]
            s["pattern"] = f"{s['blocks']}+1"
        if some(0.12):
            s["equipment"] = r.choice(("lab", "projector", "lab;projector"))
        for m in [s] + s["additionalMeetings"]:
            o = options(m["blocks"])
            if some(0.35) and o:
                d, a, b = r.choice(o)
                m.update(day=d, start=a, end=b, classroom=r.choice([x["code"] for x in rooms] + [""]))
                if some(0.35):
                    m["fixedTime"] = True
    names = [s["name"] for _, s in allc]
    codes = [c["code"] for c in st["courses"]]
    if some(0.4):
        pol = r.choice(("", "All-Pairs", "Lectures Only", "Multi-Section Choice", "Soft (Weighted)", "Off"))
        st["standardRules"].append(
            dict(
                name="rule2",
                type=r.choice(("Different Time", "Different Time", "Same Day", "Different Day", "Same Time")),
                elements=", ".join(r.sample(codes if some(0.5) and len(codes) > 1 else names + codes, 2)),
                importance=50,
                blockPolicy=pol,
                enforcement="Hard",
            )
        )
    if some(0.25):
        st["orderRules"].append(dict(name="o2", before=r.choice(names), after=r.choice(names), enforcement=r.choice(("Hard", "Soft", "")), importance=50))
    ci = st["modelInputs"]["course"]
    tb = ci["tables"]
    if some(0.2) and len(codes) > 1:
        ci["clashWeights"] = [dict(courseA=codes[0], courseB=codes[1], weight=r.choice((20, 100)))]
    if some(0.3):
        ci["blockWeights"] = dict(G=r.choice((0, 30, 100)))
    if some(0.2):
        tb["prerequisites"] = [dict(course="X 2", prerequisite="X 1")]
    if some(0.2) and tb.get("academic_blocks"):
        tb["academic_blocks"] += [dict(block="H", course=c) for c in r.sample(codes, min(2, len(codes)))]
    if some(0.15):
        tb["order_required"] = [dict(course=c) for c in codes]
    if some(0.15):
        settings["relaxations"]["sameDayParts"] = True
    if some(0.15):
        settings["relaxations"]["teamLectures"] = True
    if some(0.1):
        settings["freezeTimes"] = True
    if some(0.15):
        settings["capacityMargin"] = r.choice((10, 50))
    if some(0.15):
        settings["weights"] = dict(moved=r.choice((0, 3)), spread_lec=2, order=3, samecode=2)
    # "Same ..." for a class with two meetings can mean two things: a decision for the owner (D23).
    two = any(x["additionalMeetings"] for _, x in allc)
    st["standardRules"] = [x for x in st["standardRules"] if not (x["type"].startswith("Same") and two)]
    # Dates that change in the middle of a week: the model asks for an order that the days may not need (MODEL_SPEC, section 5).
    if any(d.get("toDate") == "2026-10-27" or d.get("fromDate") == "2026-10-27" for c in st["courses"] for d in (c, *c["sections"], *c["labs"])):
        st["orderRules"] = []
    # easier semesters
    if r.random() < 0.75:
        for x in rooms:
            x["capacity"] = 30
        for p in st["instructors"]:
            if some(0.6):
                p["availability"] = {}
            if some(0.5):
                p["max"] = 24
        for x in rooms:
            if some(0.7):
                x["availability"] = {}
        if len(rooms) == 1:
            rooms.append(dict(rooms[0], code="R9"))
        if r.random() < 0.6:
            tb.pop("order_required", None)
        for i, (c, x) in enumerate(allc):
            if some(0.5):
                x["instructor"] = "ABC"[i % 3] + " X"
            if some(0.7):
                x["equipment"] = ""
    if settings["leaveOut"] and tb.get("academic_blocks") and not tb.get("block_enrollment"):
        # Estimated students depend on which lectures are placed (MODEL_SPEC, section 6), so the counts are given here.
        tb["block_enrollment"] = [dict(block=g, section=s["name"], students=5) for g in ("G", "H") for c in st["courses"] for s in c["sections"]]
    return st, settings, options


def brute(st, settings, options, leave, limit=8):
    codes = lambda s: {v.rule for v in checker.check_courses(st, s, settings, engine="team")}
    trial = deepcopy(st)
    cl = [s for c in trial["courses"] for s in c["sections"] + c["labs"]]
    old = {s["name"]: (any(m["day"] for m in [s] + s["additionalMeetings"]), any((m["fixedTime"] or settings.get("freezeTimes")) and m["day"] for m in [s] + s["additionalMeetings"])) for s in cl}
    ms = {s["name"]: [s] + s["additionalMeetings"] for s in cl}
    orig = {s["name"]: [dict(m, additionalMeetings=None) for m in ms[s["name"]]] for s in cl}
    clear = lambda s: [m.update(day="", start="", end="", classroom="") for m in ms[s["name"]]]
    for s in cl:
        clear(s)
    n = 0
    best = None
    t0 = time.time()
    per = {}
    rooms = [x["code"] for x in st["classrooms"]]
    late = set(S.LATE)
    for s in cl:  # places valid alone
        ok = []
        for p in itertools.product(*[[(o, x) for o in options(m["blocks"]) for x in rooms] for m in ms[s["name"]]]):
            for m, ((d, a, b), x) in zip(ms[s["name"]], p):
                m.update(day=d, start=a, end=b, classroom=x)
            if codes(trial) <= late:
                ok.append(p)
        clear(s)
        per[s["name"]] = ok

    def go(i, left):
        nonlocal n, best
        if time.time() - t0 > limit:
            raise TimeoutError
        if best and left > best[0] + 1e-9:
            return
        if i == len(cl):
            if not codes(trial):
                n += 1
                c = evaluator.course_objective((st, trial), settings=settings)["total"]
                if best is None or (left, c) < (best[0], best[1] - 1e-9):
                    best = (left, c, {s["name"]: [(m["day"], m["start"], m["classroom"]) for m in ms[s["name"]]] for s in cl})
            return
        s = cl[i]
        for p in per[s["name"]]:
            for m, ((d, a, b), x) in zip(ms[s["name"]], p):
                m.update(day=d, start=a, end=b, classroom=x)
            if codes(trial) <= late:
                go(i + 1, left)
        clear(s)
        if leave:
            go(i + 1, left + 1 + 0.5 * old[s["name"]][0] + old[s["name"]][1])

    go(0, 0)
    return n, best, old


def one(leave, seed):
    """(seed, what came out, why when it is wrong)"""
    st, settings, options = gen(seed, leave)
    try:
        n, best, old = brute(st, settings, options, leave)
    except TimeoutError:
        return seed, "too many timetables to try", None
    if best is None:
        n = 0
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            out = process(dict(kind="courses", state=deepcopy(st), settings=deepcopy(settings)))
    except ValueError as e:
        if "Team model" not in str(e):
            return seed, "refused", str(e)[:150]
        return (seed, "impossible", None) if not n else (seed, "wrong", f"impossible although {best}: {e}"[:600])
    except Exception:
        return seed, "wrong", "crash " + traceback.format_exc()[-500:]
    left = [s["name"] for c in out["candidate"]["courses"] for s in c["sections"] + c["labs"] if not s["day"]]
    broken = [str(v) for v in checker.check_courses(st, out["candidate"], settings, engine="team")] + out["violations"]
    if not leave and left:
        return (seed, "impossible", None) if not n and not broken else (seed, "wrong", f"left {left} {broken} {best}"[:600])
    if broken:
        return seed, "wrong", "; ".join(broken)[:500]
    cost, said, gap = evaluator.course_objective((st, out["candidate"]), settings=settings)["total"], out["teamModel"]["objective"], out["teamModel"]["gap"]
    missing = sum(1 + 0.5 * old[u][0] + old[u][1] for u in left)
    if missing > best[0] + 1e-9:
        return seed, "valid, but more left out than needed", f"left out {left} = {missing}, best {best}"[:600]
    if missing < best[0] - 1e-9:
        return seed, "wrong", f"left out {left} = {missing}, best {best}"[:600]
    if settings["relaxations"].get("allowOverflow"):  # missing seats have a cost of their own
        return seed, "right", None
    close = 0.05 if settings.get("capacityMargin") else 2e-3  # the margin is rounded to whole seats
    if gap is not None and abs(cost - (said or 0)) > close:
        return seed, "wrong", f"says {said}, costs {cost}"
    if gap is not None and not left and cost * (1 - gap) > best[1] + close:
        return seed, "wrong", f"costs {cost} with gap {gap}, best {best[1:]}"[:600]
    if gap is None and not left and cost > best[1] + close:
        return seed, "right, dearer than the best, and no gap given", None
    return seed, "right", None


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("first", type=int)
    parser.add_argument("last", type=int)
    parser.add_argument("--leave", action="store_true")
    parser.add_argument("--jobs", type=int, default=3)
    parser.add_argument("--out")
    args = parser.parse_args()
    with multiprocessing.Pool(args.jobs) as pool:
        rows = pool.map(partial(one, args.leave), range(args.first, args.last), chunksize=4)
    said = Counter(kind for _, kind, _ in rows)
    print(f"{len(rows)} semesters: {dict(said)}")
    for seed, kind, why in rows:
        if why:
            print(" ", seed, kind, why)
    if args.out:
        from provenance import about

        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(dict(about(), semesters=len(rows), said=said, wrong=[r for r in rows if r[1] == "wrong"], refused=[r for r in rows if r[1] == "refused"], more=[r for r in rows if "more left out" in r[1]]), f, ensure_ascii=False, indent=1)
    return bool(said["wrong"])


if __name__ == "__main__":
    sys.exit(main())
