"""Synthetic terms of the size and shape of Fall 2026, for the weight sweep.

The counts (rooms, section types, weekly hours, enrolments, sections per person) follow the totals of
that term; every name, student and choice is invented. A seed always gives the same term.

* fall_exams(seed): an exam period without places, and who takes which exam. As in the workbook, the
  planner is only told the shared students of the course plans, not the electives.
* fall_courses(seed): a complete timetable without a broken rule, to plan again.
"""

import random
from datetime import date, timedelta
from collections import Counter, defaultdict
from itertools import combinations

from synthetic import DAYS, FULL, exam, exam_term, period, room, sec, web, workspace

SEATS = [10, 20, 20, 20, 20, 25, 25, 25, 25, 25, 25, 30, 30, 30, 35, 35, 35, 35, 35, 35, 40, 40, 40, 40, 45, 45, 50, 50, 50, *[55] * 8, *[60] * 8, *[65] * 8,
         *[70] * 5, *[75] * 6, 80, 90, 90, 100, 100, 100, 100, 110, 125, 135, 150, 150, 160, 200, 250, 370, 385]
SUBJECTS = "CS EE IE ME MAT BIO MATH PHYS ECON POLS PSY HIST LIT VA MGMT FIN MKTG ACC".split()
PLANS = 27  # course plans (program and semester) that the workbook knows


def _rooms(labs):
    """82 rooms; `labs` of them are laboratories, spread over the small and middle sizes."""
    seats = [*SEATS, 5][:82]
    lab_at = set(range(3, 3 + 4 * labs, 4))
    return [room(f"R{i:02d}", n, "lab" if i in lab_at else "none", f"B{i % 6}") for i, n in enumerate(sorted(seats))]


def fall_exams(seed):
    r = random.Random(70_000 + seed)
    names = [f"{r.choice(SUBJECTS)} {100 + i}" for i in range(296)]
    common, core, rest = names[:14], names[14:90], names[90:]
    # Each plan: a few courses that everybody of a year takes and a few of the program itself.
    plans = [r.sample(common, r.choice((1, 2, 2, 3))) + r.sample(core, r.choice((1, 2, 2))) for _ in range(PLANS)]
    popular = [1 / (1 + i) ** 0.55 for i in range(len(rest))]
    students = {}
    for n in range(4700):
        plan = plans[r.randrange(PLANS)] if r.random() < 0.72 else []
        mine = [c for c in plan if r.random() < 0.85]
        for c in r.choices(rest, popular, k=r.choice((1, 2, 2, 3))) + r.choices(core, k=r.choice((0, 1, 1))):
            if c not in mine and len(mine) < 6:
                mine.append(c)
        students[f"S{n:04d}"] = mine
    size = Counter(c for mine in students.values() for c in mine)
    for i, c in enumerate(c for c in names if not size[c]):
        students[f"S{i:04d}"].append(c)
        size[c] = 1
    exams = []
    for c in names:
        helpers = min(8, size[c] // 35 + r.choice((0, 0, 1)))
        exams.append(exam(c, size[c], minutes=150, gradingLoad=round(min(35, size[c] / (1 + helpers)), 1), assistantCount=helpers))
    days = [f"2027-01-{d:02d}" for d in range(4, 14)]
    periods = [period(d, a, b, workbookPeriod=True) for d in days for a, b in (("09:00", "11:30"), ("11:50", "14:20"), ("14:40", "17:10"), ("17:30", "20:00"))]
    together, rows = Counter(), []
    for mine in students.values():
        together.update(frozenset(p) for p in combinations(sorted(mine), 2))
    for i, plan in enumerate(plans):
        for a, b in combinations(sorted(plan), 2):
            rows.append(dict(exam_a=a, exam_b=b, shared_students=together[frozenset((a, b))], block=f"PLAN_{i}", basis="synthetic course plan"))
    state = exam_term(_rooms(0), exams, periods, people={f"P{i:03d}": {} for i in range(238)}, exam_rooms=True)
    for x in state["classrooms"]:
        x["examCapacity"] = x["capacity"]
    state["modelInputs"]["exam"]["tables"]["shared_students"] = [x for x in rows if x["shared_students"] > 0]
    return state, students


def fall_courses(seed):
    r = random.Random(80_000 + seed)
    rooms = _rooms(16)
    seats = {x["room"]: x["capacity"] for x in rooms}
    slots = 11
    lunch = ("Fri", 4)  # closed for everybody
    staff = [f"T{i:03d}" for i in range(238)]
    # Most people teach one or two sections, a few many.
    pull = [1 / (1 + i) ** 0.35 for i in range(238)]
    in_room, with_person, rows, blocks = defaultdict(set), defaultdict(set), [], []

    def place(name, course, kind, pattern, size, lab, avoid, blocked=frozenset()):
        lengths = [int(v) for v in pattern.split("+")]
        fits = [x["room"] for x in rooms if (x["equipment"] == "lab") == lab and x["capacity"] >= size]
        fits.sort(key=seats.get)
        for attempt in range(400):
            who = r.choices(staff, pull)[0]
            # As people really book: often a room that is larger than needed.
            code = fits[min(len(fits) - 1, int(r.random() ** 1.5 * (12 + attempt // 10)))]
            spots, cells = [], set()
            for day, n in zip(r.sample(DAYS, len(lengths)), lengths):
                h = r.randrange(slots - 1 - n) if r.random() < 0.9 else r.randrange(slots - n + 1)
                spots.append((day, h, n))
                cells |= {(day, h + i) for i in range(n)}
            if lunch in cells or cells & (in_room[code] | with_person[who] | avoid | blocked):
                continue
            in_room[code] |= cells
            with_person[who] |= cells
            at = [dict(day=FULL[d], start=f"{8 + h:02d}:40", end=f"{8 + h + n:02d}:30", classroom=code, blocks=n, fixedTime=False) for d, h, n in spots]
            rows.append(web(sec(name, course, kind, who, size, "lab" if lab else "none", pattern), **at[0], additionalMeetings=at[1:]))
            return cells
        return None

    def enrolment():
        return max(3, min(250, int(r.lognormvariate(3.2, 0.75))))

    index = 0
    group = {}  # single-lecture courses that share a block: their hours must not meet
    while len(rows) < 780:
        course = f"{r.choice(SUBJECTS)} {100 + index}"
        index += 1
        many = r.choices((1, 2, 3, 5), (70, 18, 8, 4))[0]
        size, met = enrolment(), set()
        member = many == 1 and r.random() < 0.3
        block = r.randrange(24) if member else None
        taken = group.setdefault(block, set()) if member else frozenset()
        for i in range(many):
            pattern = r.choices(("2+1", "1+2", "3", "2", "2+2", "4"), (32, 27, 38, 8, 2, 1))[0]
            met |= place(f"{course}-LEC-{i}", course, "lecture", pattern, size, False, set(), taken) or set()
        if not met:
            continue
        if member:
            taken |= met
            blocks.append(dict(block=f"PLAN_{block}", course=course))
        if r.random() < 0.38:
            kind = r.choices(("recitation", "discussion", "lab"), (55, 27, 18))[0]
            groups = max(2 if member else 1, min(12, many * r.choice((1, 2, 2, 3, 4))))  # one group alone would be part of the block
            for i in range(groups):
                small = max(3, min(60, size * many // groups))
                place(f"{course}-{kind[:3].upper()}-{i}", course, kind, r.choice(("1", "2", "2")), small, kind == "lab", met)
    state = workspace(slots, rooms, rows)
    wishes = [dict(instructor=p, day=d, slot=h, penalty=3) for p in r.sample([p["name"] for p in state["instructors"]], 54)
              for h in [r.choice((0, 0, 0, 8, 9))] for d in DAYS]
    state["modelInputs"] = dict(course=dict(tables=dict(academic_blocks=blocks, instructor_preferences=wishes, common_hours=[dict(day=lunch[0], slot=lunch[1])])))
    return state


def fall_term(seed):
    """Both at once, for the browser tests: over 1,000 weekly meetings and 320 exams of the same courses."""
    state, (plan, _) = fall_courses(seed), fall_exams(seed)
    code = {e["course"]: c["code"] for e, c in zip(plan["exams"], state["courses"])}
    size = {c["code"]: min(385, max(1, sum(s["demand"] for s in c["sections"]))) for c in state["courses"]}
    finals = [dict(e, course=code[e["course"]], sourceExam=code[e["course"]], demand=size[code[e["course"]]]) for e in plan["exams"] if e["course"] in code]
    largest = sorted(finals, key=lambda e: -e["demand"])[: 320 - len(finals)]
    midterms = [dict(e, type="Midterm", number=1, duration=120) for e in largest]
    state["exams"] = finals + midterms
    state["examWindows"] = plan["examWindows"] + [
        dict(type="Midterm", date=day.isoformat(), start="08:40", end="21:40") for i in range(70)
        for day in [date(2026, 10, 19) + timedelta(i)] if day.weekday() < 5]
    seats = {r["code"]: r["capacity"] for r in state["classrooms"]}
    for r in state["classrooms"]:
        r["examCapacity"] = seats[r["code"]]
    shared = [dict(x, exam_a=code[x["exam_a"]], exam_b=code[x["exam_b"]], shared_students=min(x["shared_students"], size[code[x["exam_a"]]], size[code[x["exam_b"]]]))
              for x in plan["modelInputs"]["exam"]["tables"]["shared_students"] if x["exam_a"] in code and x["exam_b"] in code]
    state["modelInputs"]["exam"] = dict(tables=dict(shared_students=shared))
    # What a workbook import adds around it, which the site asks for.
    subject = {}
    for c in state["courses"]:
        for s in c["sections"]:
            s["sourceType"] = "lecture"
        for s in c["labs"]:
            s.update(sourceType={"LAB": "lab", "REC": "recitation", "DIS": "discussion"}[s["name"].split("-")[-2]], linkedSection="", scheduleType="Weekly")
            s["activityType"] = "Lab" if s["sourceType"] == "lab" else "Recitation"
        for s in c["sections"] + c["labs"]:
            subject.setdefault(s["instructor"], c["department"])
    state["campuses"] = [dict(name="Main")]
    state["buildings"] = [dict(name=b, campus="Main") for b in sorted({r["building"] for r in state["classrooms"]})]
    state["faculties"] = [dict(name="Imported subjects")]
    state["departments"] = [dict(name=d, abbreviation=d, faculty="Imported subjects") for d in sorted({c["department"] for c in state["courses"]})]
    for p in state["instructors"]:
        p.update(faculty="Imported subjects", department=subject.get(p["name"] + " " + p["surname"], "CS"))
    return state


if __name__ == "__main__":  # python verification/scale.py [seed]: the whole term as JSON
    import json
    import sys

    json.dump(fall_term(int(sys.argv[1]) if len(sys.argv) > 1 else 1), sys.stdout)
