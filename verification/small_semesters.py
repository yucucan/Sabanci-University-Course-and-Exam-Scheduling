"""The planner against every timetable of a tiny semester.

A random semester of two to five classes mixes what real ones have and what the review of the solver found missing in
the other generators: halves of a term and alternate weeks, cross-listed codes, linked classes, a lab and a recitation of
one course, groups, given student counts, pools, daily limits, rules, uneven hours. All its timetables are tried, and
the independent checker and evaluator say which are valid and what they cost. The planner must find one exactly when there
is one, at the lowest cost.

    python verification/small_semesters.py 0 500 --out result.json"""

import argparse
import contextlib
import io
import json
import multiprocessing
import os
import random
import sys
from collections import Counter
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [HERE, os.path.join(ROOT, "prototype"), os.path.join(ROOT, "model"), ROOT]

from independent import checker, evaluator  # noqa: E402
from run_job import process  # noqa: E402

DAYS = ["Monday", "Tuesday", "Wednesday"]
HALVES = [dict(fromDate="2026-09-07", toDate="2026-10-25"), dict(fromDate="2026-10-26", toDate="2026-12-18"), dict(fromDate="2026-09-07", toDate="2026-10-27"),
          dict(fromDate="2026-10-27", toDate="2026-12-18")]
LATE = ("C11", "C17", "C18", "C20", "C22")  # rules that a class placed later can still satisfy


def semester(seed):
    r = random.Random(seed)
    some = lambda p: r.random() < p
    days, slots = r.choice((1, 2, 2, 3)), r.choice((1, 2, 2, 3))
    # Dates that change in the middle of a week only without practice classes: there the model asks for the order of a
    # lecture and its lab although they may share no week (MODEL_SPEC, section 5).
    midweek = some(0.25)
    halves = HALVES if midweek else HALVES[:2]
    clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    lengths = [r.choice((60, 60, 60, 90)) for _ in range(slots)]
    grid = [(540 + sum(lengths[:i]), 540 + sum(lengths[: i + 1])) for i in range(slots)]
    shut = lambda p: {f"{d}-{h}": "Unavailable" for d in range(days) for h in range(8, 15) if some(p)}
    people = [dict(name=n, surname="X", email=n.lower() + "@x", max=r.choice((1, 2, 3, 24)), availability=shut(0.15) if some(0.4) else {}, accessRoomType="", department="D", faculty="F") for n in "ABC"]
    rooms = [dict(code=f"R{i + 1}", capacity=r.choice((10, 30)), examCapacity="", type="Room", building="B", campus="Main", equipment="", gap=0, availability=shut(0.1) if some(0.2) else {})
             for i in range(r.choice((1, 2, 2)))]
    names = r.sample(["X 1", "X 2", "Y 1", "Z 1"], r.choice((1, 2, 2, 3)))
    courses = [dict(code=c, name=c, scheduleStatus="On", department="D", patterns="", classRequirements="", roomRequest="", distributions=[], sections=[], labs=[],
                    **(r.choice(halves) if some(0.15) else {})) for c in names]
    listed = []
    for i in range(r.randint(2, 4 if days * slots * len(rooms) > 9 else 5)):
        c = r.choice(courses)
        blocks = 2 if slots > 1 and some(0.15) else 1
        lecture = midweek or some(0.55)
        s = dict(name=f"{c['code']}.{i}", demand=r.choice((5, 10, 20)), instructor=r.choice("ABC") + " X", teachingAssistant=r.choice("abc") + "@x" if some(0.15) else "", learningAssistant="",
                 staffPolicy="Team-Taught Pool" if some(0.15) else "Check Conflicts", equipment="", pattern=str(blocks), blocks=blocks, codes="", day="", start="", end="", classroom="",
                 fixedTime=False, additionalMeetings=[])
        if lecture and some(0.25):
            s["codes"] = c["code"] + "/" + r.choice(["Q 1", *names])
        if some(0.35):
            s.update(r.choice(halves))
        if not lecture:
            s["activityType"] = r.choice(("Lab", "Lab", "Recitation", "Studio"))
            if some(0.3):
                s.update(scheduleType="Biweekly", weekAnchor=r.choice(("2026-09-07", "2026-09-14")))
            if listed and some(0.4):
                s["linkedSection"] = r.choice(listed)
        listed.append(s["name"])
        c["sections" if lecture else "labs"].append(s)
        if some(0.15):  # already has a place, which may be kept or not
            a, b = r.choice(grid)
            if blocks == 1:
                s.update(day=r.choice(DAYS[:days]).upper(), start=clock(a), end=clock(b), classroom=r.choice(["", *(x["code"] for x in rooms)]))
    tables = {}
    if some(0.6):
        members = r.sample([*names, "Q 1"], r.randint(1, len(names) + 1))
        tables["academic_blocks"] = [dict(block="G", course=c) for c in members]
        if some(0.4):
            tables["block_enrollment"] = [dict(block="G", section=s["name"], students=r.choice((0, 5, 10))) for c in courses for s in c["sections"]]
    if some(0.3):
        tables["order_required"] = [dict(course=r.choice(names))]
    rules, orders = [], []
    if some(0.35):
        kind = r.choice(("Different Time", "Different Time", "Same Day", "Different Day", "Same Time"))
        rule = dict(name="rule", type=kind, elements=", ".join(r.sample([*names, *listed], 2)), importance=50, blockPolicy=r.choice(("", "All-Pairs", "Lectures Only", "Multi-Section Choice")))
        rules.append(rule if some(0.3) else dict(rule, enforcement="Hard"))
    if some(0.2):
        orders.append(dict(name="order", before=r.choice(listed), after=r.choice(names), enforcement="Hard", importance=50))
    inputs = dict(tables=tables)
    if some(0.3):
        inputs["blockPolicies"] = dict(G=r.choice(("All-Pairs", "Lectures Only", "Multi-Section Choice", "Soft (Weighted)", "Off")))
    return dict(
        timeStructure=[dict(day=d, start=clock(a), end=clock(b)) for d in DAYS[:days] for a, b in grid], classroomTypes=[dict(name="Room")], classrooms=rooms, instructors=people,
        courses=[c for c in courses if c["sections"] or c["labs"]], campusTravel=[], buildingTravel=[], campusBuildingTravel=[], standardRules=rules, orderRules=orders, exams=[], examWindows=[],
        departments=[dict(name="D", abbreviation="D", faculty="F")], faculties=[dict(name="F")],
        modelInputs=dict(university=dict(name="U", campus="Main", days=DAYS[:days], rules=dict(max_break_minutes=0, morning_until="10:00")), course=inputs, exam=dict(tables={}))), relaxed(r)


def relaxed(r):
    out = {}
    if r.random() < 0.15:
        out["academicBlocks"] = r.choice(("soft", "strict"))
    for name in ("allowOverflow", "ignoreUnavailability", "nonLectureStaff", "teamLectures"):
        if r.random() < 0.08:
            out[name] = True
    return out


def every_timetable(state, settings):
    """(timetables, the cheapest valid one with its cost), by placing one class after the other."""
    codes = lambda s: {v.rule for v in checker.check_courses(state, s, settings, engine="team")}
    trial = deepcopy(state)
    classes = [s for c in trial["courses"] for s in c["sections"] + c["labs"]]
    slots = {}
    for t in state["timeStructure"]:
        slots.setdefault(t["day"].upper(), []).append((t["start"], t["end"]))
    for s in classes:
        s.update(day="", start="", end="", classroom="")
    valid, best = 0, None

    def go(i):
        nonlocal valid, best
        if i == len(classes):
            if not codes(trial):
                valid += 1
                cost = evaluator.course_objective((state, trial), settings=settings)["total"]
                if best is None or cost < best[0] - 1e-9:
                    best = (cost, {s["name"]: (s["day"], s["start"], s["classroom"]) for s in classes})
            return
        s = classes[i]
        for day, hours in slots.items():
            for h in range(len(hours) - s["blocks"] + 1):
                for room in state["classrooms"]:
                    s.update(day=day, start=hours[h][0], end=hours[h + s["blocks"] - 1][1], classroom=room["code"])
                    if codes(trial) <= set(LATE):
                        go(i + 1)
        s.update(day="", start="", end="", classroom="")

    go(0)
    return valid, best


def one(seed):
    state, rel = semester(seed)
    settings = dict(seconds=10, engine="team", leaveOut=False, relaxations=rel)
    valid, best = every_timetable(state, settings)
    row = dict(seed=seed, timetables=valid, cost=best and round(best[0], 6))
    with contextlib.redirect_stdout(io.StringIO()):
        try:
            out = process(dict(kind="courses", state=deepcopy(state), settings=deepcopy(settings)))
        except ValueError as error:
            return dict(row, planned=None, wrong=f"a timetable exists, but: {error}"[:300] if valid else None)
    if out["metrics"]["unplaced"]:
        return dict(row, planned=None, wrong="a timetable exists, but classes were left out: " + "; ".join(out["findings"])[:300] if valid else None)
    broken = [str(v) for v in checker.check_courses(state, out["candidate"], settings, engine="team")]
    cost = round(evaluator.course_objective((state, out["candidate"]), settings=settings)["total"], 6)
    wrong = "; ".join(broken)[:300] or (f"checked itself: {out['violations'][:2]}" if out["violations"] else None)
    if not wrong and not rel.get("allowOverflow"):  # a missing seat has a price of its own there (MODEL_SPEC, section 6)
        if cost > row["cost"] + 1e-5:
            wrong = f"costs {cost}, the cheapest {row['cost']}: {best[1]}"
        elif abs(cost - (out["teamModel"]["objective"] or 0)) > 2e-3 and out["teamModel"]["gap"] is not None:
            wrong = f"costs {cost}, the planner says {out['teamModel']['objective']}"
    return dict(row, planned=cost, wrong=wrong)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("first", type=int)
    parser.add_argument("last", type=int)
    parser.add_argument("--jobs", type=int, default=3)
    parser.add_argument("--out")
    args = parser.parse_args()
    with multiprocessing.Pool(args.jobs) as pool:
        rows = pool.map(one, range(args.first, args.last), chunksize=4)
    wrong = [r for r in rows if r["wrong"]]
    said = Counter("possible" if r["timetables"] else "impossible" for r in rows)
    print(f"{len(rows)} semesters: {said['possible']} have a timetable, {said['impossible']} have none; the planner is wrong in {len(wrong)}")
    for r in wrong[:20]:
        print(" ", r["seed"], r["wrong"])
    if args.out:
        from provenance import about
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(dict(about(), semesters=len(rows), **said, wrong=wrong, rows=rows), f, ensure_ascii=False, indent=0)
    return bool(wrong)


if __name__ == "__main__":
    sys.exit(main())
