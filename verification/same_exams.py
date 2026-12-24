"""Plans random exam semesters with one version of the planner and writes every plan, so that two versions can
be compared exam by exam. The planner draws from a fixed seed, so a rewrite that changes nothing gives equal files;
one that only searches in another order should at least cost the same (cost: 1000 for each exam without a place).

    python verification/same_exams.py --out now.json [--root folder of another version] [--count 600]
    python verification/same_exams.py --compare before.json now.json
"""

import argparse
import datetime as dt
import json
import os
import random
import sys
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"


def semester(seed):
    """(state, settings) with up to 16 exams of both kinds, few rooms, groups, proctors, classes and earlier places."""
    from synthetic import exam, period, room, workspace

    r = random.Random(seed)
    some = lambda values, n: r.sample(values, min(n, len(values)))
    rooms = [f"R {i}" for i in range(r.randint(1, 5))]
    state = workspace(6, [room(c, r.choice((20, 40, 80))) for c in rooms], [])
    for x in state["classrooms"]:
        x["type"] = r.choice(("Classroom", "Laboratory"))
        if r.random() < 0.1:
            x["availability"] = {f"{r.randint(0, 4)}-{h}": "Unavailable" for h in range(8, 12)}
    state["instructors"] = [dict(name=f"T{i}", surname="X", code=f"T{i}", email=f"t{i}@x.invalid", min=0, max=24) for i in range(r.randint(2, 6))]
    people = [p["email"] for p in state["instructors"]]
    for p in state["instructors"]:
        if r.random() < 0.3:
            p["availability"] = {f"{r.randint(0, 4)}-{h}": "Unavailable" for h in range(8, 14)}
    day = lambda n: (dt.date(2027, 1, 4) + dt.timedelta(n)).isoformat()
    state["examWindows"] = [period(day(n), clock(a), clock(a + 170), **({"workbookPeriod": True} if r.random() < 0.5 else {})) for n in some(range(8), r.randint(1, 5)) for a in some((540, 720, 900), r.randint(1, 3))]
    state["examWindows"] += [dict(period(day(-n), "08:40", "19:30"), type="Midterm") for n in some(range(10, 70), r.randint(2, 12)) if dt.date.fromisoformat(day(-n)).weekday() < 5]
    codes = [f"{s} {i}" for s in ("CS", "MATH") for i in range(1, r.randint(2, 6))]
    names = []
    for c in codes:
        for kind in ["Final"] * r.randint(0, 1) + ["Midterm"] * r.randint(0, 2):
            name = f"{c} {kind} {len(names)}"
            names.append(name)
            more = {}
            if r.random() < 0.15:
                w = r.choice([w for w in state["examWindows"] if w["type"] == kind] or state["examWindows"])
                more = dict(date=w["date"], start=w["start"], end=clock(int(w["start"][:2]) * 60 + int(w["start"][3:]) + 60), duration=60, classroom=r.choice(rooms), extraRooms=[], roomDetails=[])
            state["exams"].append(exam(c, **{**dict(type=kind, sourceExam=name, demand=r.choice((5, 15, 30, 70)), duration=r.choice((60, 100, 120)), gradingLoad=r.choice((0, 8, 40)),
                                                    invigilator=r.choice(("", "", *people)), confirmedGroups=r.choice(("", "", "G1", "G1, G2")), preferredClassroomType=r.choice(("", "", "Laboratory")),
                                                    taCount=r.choice(("", 1, 3)), minGradingDays=r.choice(("", "", 2))), **more}))
    clash = lambda i, a: (("MONDAY", "TUESDAY", "WEDNESDAY")[i % 3], clock(a), clock(a + 50))
    for i, c in enumerate(codes):
        d, a, b = clash(i, r.choice((520, 580, 760)))
        placed = r.random() < 0.7
        section = lambda n: dict(name=f"{c}-{n}", instructor=r.choice(people), demand=20, blocks=1, scheduleStatus="On", **(dict(day=d, start=a, end=b, classroom=r.choice(rooms)) if placed else dict(day="", start="", end="", classroom="")))
        state["courses"].append(dict(code=c, name=c, department="CS", patterns="", sections=[section(n) for n in range(r.choice((1, 1, 2)))], labs=[], distributions=[], scheduleStatus="On"))
    tables = dict(shared_students=[dict(exam_a=a, exam_b=b, shared_students=r.randint(1, 30)) for i, a in enumerate(names) for b in names[i + 1:] if r.random() < 0.3])
    state["modelInputs"] = dict(exam=dict(tables=tables, **(dict(gradingDeadline=day(9), maxGradingLoad=r.choice((5, 20))) if r.random() < 0.3 else {})))
    settings = dict(seconds=60, avoidTeaching=r.random() < 0.7, reschedule=r.random() < 0.3)
    if r.random() < 0.5:
        settings["examType"] = r.choice(("Final", "Midterm"))
    if r.random() < 0.2:
        settings["relaxations"] = dict(ignoreUnavailability=True)
    return state, settings


def solve(seed):
    import time

    from room_stage import refine
    from scenario_report import add_report
    from semester import exam_run

    state, settings = semester(seed)
    old = deepcopy(state)
    out = exam_run(state, settings, time.monotonic() + 60)
    keep = ("sourceExam", "date", "start", "end", "classroom", "extraRooms", "roomDetails")
    plan = [{k: e.get(k) for k in keep} for e in out["candidate"]["exams"]]
    searched = {k: out["metrics"][k] for k in ("exams", "placed", "unplaced")}
    rooms = refine("exams", out["candidate"], old, settings, out["weights"], time.monotonic() + 60)  # its cost: several choices of rooms can be equally good
    add_report("exams", out, old)
    return dict(seed=seed, exams=plan, cost=out["metrics"]["weightedCost"], metrics=searched, changes=out["changes"], findings=out["findings"], rooms=[rooms.get(k) for k in ("status", "inputRoomCost", "proposedRoomCost", "roomCostLowerBound")])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--root", default=os.path.join(HERE, ".."))
    ap.add_argument("--count", type=int, default=600)
    ap.add_argument("--compare", nargs=2)
    a = ap.parse_args()
    if a.compare:
        x, y = (json.load(open(p, encoding="utf-8"))["instances"] for p in a.compare)
        different = [p["seed"] for p, q in zip(x, y, strict=True) if p != q]
        count = lambda key: sum(r["metrics"][key] for r in x)
        print(f"{len(x)} semesters, {count('exams')} exams, {count('unplaced')} of them without a place: {len(different)} different {different[:20]}")
        gap = [q["cost"] - p["cost"] for p, q in zip(x, y)]
        print(f"cost before {sum(r['cost'] for r in x):.1f}, after {sum(r['cost'] for r in y):.1f}; lower in {sum(g < -1e-3 for g in gap)}, higher in {sum(g > 1e-3 for g in gap)}")
        sys.exit(bool(different))
    sys.path[:0] = [os.path.join(a.root, "prototype"), os.path.join(a.root, "model"), HERE]
    from provenance import about

    made = about()
    with ProcessPoolExecutor(os.cpu_count()) as pool:
        rows = list(pool.map(solve, range(a.count), chunksize=4))
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(dict(made, planner=os.path.abspath(a.root), instances=rows), f, indent=0)


if __name__ == "__main__":
    main()
