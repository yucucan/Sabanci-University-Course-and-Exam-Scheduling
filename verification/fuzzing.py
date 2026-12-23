"""Random semesters for Hypothesis: small, hostile, and always ones the website would accept.

`semesters()` and `exam_semesters()` build whole website states, already broken in random ways
(rooms and people booked twice, meetings of one section on top of each other, places outside the
grid, a handful of proctors, days at both ends of the clock, dates around a clock change and New
Year, empty and single-record tables, names in many scripts). `accepted(state)` asks the website's
own import rules (frontend/workspace-schema.js), so that a failure is one a planner can reach.
"""

import atexit
import json
import os
import re
import shutil
import subprocess
from functools import cache

from hypothesis import assume, strategies as st

from synthetic import random_small

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
WEEK = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")
TABLES = ("campuses buildings faculties departments buildingScores classroomTypes courseTypes timeStructure campusTravel buildingTravel "
          "campusBuildingTravel instructors classrooms courses standardRules orderRules exams examWindows hardConstraints softConstraints").split()
# Look-alikes, dotted and dotless i, combining marks, right-to-left, emoji, JavaScript's own names, a formula, long text.
CODES = ("MATH 101", "ÇĞİ 101", "ÇĞI 101", "çği 101", "数学 101", "E\u0301T 1", "\u00c9T 1", "عرب 5", "🧪 1", "__proto__", "constructor",
         "=1+1", "A/B 1", "A  1", "A 1", "X" * 90 + " 1", "None", "0")
PEOPLE = (("Ayşe", "Yılmaz"), ("Ayse", "Yilmaz"), ("İ", "I"), ("ı", "i"), ("李", "四"), ("O'Neil", "von der X"), ("None", "nan"))
DATES = ("2026-12-31", "2027-01-01", "2027-01-04", "2027-01-09", "2027-03-28", "2027-10-31", "2028-02-29")
clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"


@cache
def _gate():
    node = shutil.which("node")
    if not node:
        raise RuntimeError("The fuzz tests need Node.js for the website's import rules.")
    code = """const {validateWorkspaceImport}=require('./frontend/workspace-schema.js');
      require('node:readline').createInterface({input:process.stdin}).on('line',l=>{let r='';
      try{validateWorkspaceImport(JSON.parse(l))}catch(e){r=e.message||'refused'}console.log(JSON.stringify(r))})"""
    p = subprocess.Popen([node, "-e", code], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
    atexit.register(p.kill)
    return p


def refusal(state):
    """'' when the website accepts this semester, otherwise its message."""
    p = _gate()
    p.stdin.write(json.dumps(state) + "\n")
    p.stdin.flush()
    return json.loads(p.stdout.readline())


def accepted(state):
    assume(refusal(state) == "")
    return state


rarely = lambda draw, n=5: draw(st.integers(0, n)) == n  # shrinks to "no"


@st.composite
def frame(draw, days=WEEK, most_slots=5):
    """Rooms, people and hours, without courses."""
    state = {k: [] for k in TABLES}
    state.update(campuses=[dict(name="Main")], buildings=[dict(name=b, campus="Main") for b in ("B1", "B2")], faculties=[dict(name="F")],
                 departments=[dict(name="D", abbreviation="D", faculty="F")], classroomTypes=[dict(name="Classroom"), dict(name="Laboratory")],
                 courseTypes=[dict(name="Course")])
    slots = draw(st.integers(1, most_slots))
    minute = draw(st.sampled_from((40, 0)))
    first = draw(st.sampled_from((8, 0, 24 - slots - (minute == 40))))  # morning, just after midnight, up to the end of the day
    used = draw(st.lists(st.sampled_from(days), min_size=0 if rarely(draw, 20) else 1, max_size=3, unique=True))
    state["timeStructure"] = draw(st.permutations([dict(day=d.title(), start=clock((first + h) * 60 + minute), end=clock((first + h) * 60 + minute + 50))
                                                   for d in used for h in range(slots)]))
    calendar = st.dictionaries(st.builds("{}-{}".format, st.integers(0, 6), st.integers(first, first + slots - 1)),
                               st.sampled_from(("Unavailable", "Preferred", "Available")), max_size=2)
    for i in range(0 if rarely(draw, 20) else draw(st.integers(1, 3))):
        lab = rarely(draw)
        state["classrooms"].append(dict(code=("R1", "Ş-2", "r1")[i], name=f"R{i}", capacity=draw(st.sampled_from((30, 1, 60))), campus="Main",
                                        building=draw(st.sampled_from(("B1", "B2"))), type="Laboratory" if lab else "Classroom",
                                        gap=15 if rarely(draw) else 0, equipment="lab" if lab else "", availability=draw(calendar)))
    for i, (name, surname) in enumerate(draw(st.lists(st.sampled_from(PEOPLE), min_size=1, max_size=3, unique=True))):
        state["instructors"].append(dict(name=name, surname=surname, email=f"p{i}@x.invalid", role="Instructor", faculty="F", department="D", min=0,
                                         max=draw(st.sampled_from((24, 1, 0))) if rarely(draw) else 24, availability=draw(calendar)))
    if rarely(draw):
        state["buildingTravel"] = [{"from": "B1", "to": "B2", "minutes": draw(st.sampled_from((30, 0, 5)))}]
    return state


@st.composite
def semesters(draw, days=WEEK, most=5, placed=None):
    """A semester with up to `most` classes. placed: every class has a place, none has, or (None) some.
    Half of them are calm: classes that fit, each at its own hour, so that a single fault stands alone."""
    calm = draw(st.booleans())
    state = draw(frame(days))
    grid = state["timeStructure"]
    codes = draw(st.lists(st.sampled_from(CODES), min_size=0 if rarely(draw, 20) else 1, max_size=3, unique=True))
    people = state["instructors"]
    rooms = [r["code"] for r in state["classrooms"]]
    by_day = {}
    for s in grid:
        by_day.setdefault(s["day"].upper(), []).append(s["start"])

    free = draw(st.permutations([(d, i) for d in sorted(by_day) for i in range(len(by_day[d]))])) if calm and by_day else []

    def place(n):
        """n teaching blocks somewhere on the grid, or now and then beside it."""
        if free and n == 1 and not rarely(draw, 8):
            day, i = free.pop()
            at = int(sorted(by_day[day])[i][:2]) * 60 + int(grid[0]["start"][3:])
            return dict(day=day, start=clock(at), end=clock(at + 50), classroom=draw(st.sampled_from(rooms)))
        day = draw(st.sampled_from(sorted(by_day)))
        starts = sorted(by_day[day])
        at = int(starts[draw(st.integers(0, len(starts) - 1))][:2]) * 60 + int(starts[0][3:])
        if rarely(draw, 15):
            at += draw(st.sampled_from((60, -60, 10, -40)))
        end = at + 60 * n - 10
        assume(0 <= at and end < 24 * 60)
        return dict(day=day, start=clock(at), end=clock(end), classroom=draw(st.sampled_from(rooms)))

    left = draw(st.integers(0 if rarely(draw, 20) else 1, most)) if codes else 0
    for code in codes:
        state["courses"].append(dict(code=code, name=code, department="D", patterns="", scheduleStatus="Off" if rarely(draw, 12) else "On",
                                     sections=[], labs=[], distributions=[]))
    for i in range(left):
        course = draw(st.sampled_from(state["courses"]))
        lab = rarely(draw, 3)
        lengths = draw(st.sampled_from(((1,), (1, 1)) if calm else ((1,), (2,), (1, 1), (2, 1), (3,), (1, 1, 1))))
        lead = draw(st.sampled_from(people))
        row = dict(name=f"{course['code']}-{'L' if lab else ''}{i}", demand=draw(st.sampled_from((1, 0) if calm and not rarely(draw, 8) else (10, 0, 1, 30, 31, 60))),
                   instructor=f"{lead['name']} {lead['surname']}", teachingAssistant="", learningAssistant="", sourceType="lab" if lab else "lecture",
                   equipment="lab" if rarely(draw, 9) else "", pattern="+".join(map(str, lengths)), fixedTime=False)
        if rarely(draw):
            row["teachingAssistant"] = draw(st.sampled_from(people))["email"]
        if rarely(draw, 8):
            row["staffPolicy"] = draw(st.sampled_from(("Coordinator Only", "Team-Taught Pool", "Check Conflicts")))
        if rarely(draw, 8):
            row.update(zip(("fromDate", "toDate"), sorted(draw(st.tuples(st.sampled_from(DATES), st.sampled_from(DATES))))))
        if lab:
            row.update(activityType="Lab", scheduleType="Weekly")
            if rarely(draw):
                row.update(scheduleType="Biweekly", weekAnchor=draw(st.sampled_from(DATES)))
        here = by_day and rooms and (placed if placed is not None else draw(st.booleans()))
        spots = [dict(place(n) if here else dict(day="", start="", end="", classroom=""), blocks=n) for n in lengths]
        row.update(spots[0], additionalMeetings=[dict(x, fixedTime=False) for x in spots[1:]])
        if here and rarely(draw, 8):
            row["fixedTime"] = True
        course["labs" if lab else "sections"].append(row)
    if calm and draw(st.booleans()):
        _course_near_miss(draw, state)
    names = [c["code"] for c in state["courses"]] + [r["name"] for c in state["courses"] for r in c["sections"] + c["labs"]]
    if len(names) > 1 and rarely(draw):
        some = st.lists(st.sampled_from(names), min_size=2, max_size=3, unique=True).map(", ".join)
        strength = dict(enforcement=draw(st.sampled_from(("Hard", "Soft"))), importance=50)
        if draw(st.booleans()):
            state["standardRules"].append(dict(name="r", type=draw(st.sampled_from(("Different Time", "Same Time", "Same Day", "Different Day"))),
                                               elements=draw(some), blockPolicy=draw(st.sampled_from(("All-Pairs", "Multi-Section Choice", "Lectures Only", "Off"))), **strength))
        else:
            a, b = draw(st.lists(st.sampled_from(names), min_size=2, max_size=2, unique=True))
            state["orderRules"].append(dict(name="o", before=a, after=b, **strength))
    tables = {}
    if len(codes) > 1 and rarely(draw, 3):
        tables["academic_blocks"] = [dict(block="Yıl 1", course=c) for c in codes]
        if draw(st.booleans()):
            tables["block_enrollment"] = [dict(block="Yıl 1", section=r["name"], students=draw(st.sampled_from((1, 0, 5))))
                                          for c in state["courses"] for r in c["sections"]]
    if codes and rarely(draw):
        tables["order_required"] = [dict(course=draw(st.sampled_from(codes)))]
    if tables:
        state["modelInputs"] = dict(course=dict(tables=tables))
    return accepted(state)


CELLS = st.one_of(st.sampled_from((None, "", " ", 0, -1, 1, 2.5, 10**9, True, "none", "nan", "1", "1+1", "2+1", "0", "9", "Mon", "Sun", "mon", "lecture", "lab",
                                    "08:40-09:30", "8:40", "25:00", "=1+1", "T1;T2;T3;T4", ";", ";;T2", "R1", "A 1", "A 1-0", "2026-10-05", "\u00a0", *CODES)),
                  st.text(max_size=8).filter(lambda s: not re.search("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]", s)))


@st.composite
def books(draw):
    """The sheets of a course workbook, the registrar's or the team model's, correct except for some
    cells, rows, columns or whole sheets."""
    if draw(st.booleans()):
        return _spoiled(draw, {k: v for k, v in random_small(draw(st.integers(0, 10**6))).items() if v})
    codes = draw(st.lists(st.sampled_from(CODES), min_size=1, max_size=3, unique=True))
    days = ("Mon", "Tue")
    tables = dict(
        time_grid=[dict(day=d, slot=h, label=f"{8 + h:02d}:40-{9 + h:02d}:30") for d in days for h in range(3)],
        rooms=[dict(room=r, capacity=30, capacity_source="registrar", equipment="none") for r in ("R1", "Ş-2")],
        sections=[dict(section=f"{c}-{i}", codes=c, course=c, type=draw(st.sampled_from(("lecture", "lab"))), instructor=draw(st.sampled_from(("T1", "Ayşe Yılmaz", "T1;İ I"))),
                       dist_of_hours=draw(st.sampled_from(("1", "1+1", "2"))), expected_enrollment=10, enrollment_source="registrar", class_req="none") for i, c in enumerate(codes)],
        published_meetings=[dict(section=f"{codes[0]}-0", part=0, day="Mon", start_slot=0, length=1, room="R1")] if draw(st.booleans()) else [],
        academic_blocks=[dict(block="Yıl 1", course=c) for c in codes],
        instructor_unavailability=[dict(instructor="T1", day="Mon", slot=2)],
        instructor_preferences=[dict(instructor="T1", day="Tue", slot=0, penalty=3)],
        common_hours=[dict(day="Tue", slot=2)],
        fixed_times=[dict(section=f"{codes[0]}-0", part=0, day="Mon", start_slot=0)] if draw(st.booleans()) else [],
        weights=[dict(name="room", weight=1)],
    )
    return _spoiled(draw, tables)


@st.composite
def exam_books(draw):
    """The same for the registrar's exam workbook."""
    codes = draw(st.lists(st.sampled_from(CODES), min_size=1, max_size=3, unique=True))
    return _spoiled(draw, dict(
        exams=[dict(exam=c, students=draw(st.integers(1, 60)), hours=draw(st.sampled_from((1, 2, 2.5))), grading_load=5.5, teaching_assistants=draw(st.integers(0, 2)))
               for c in codes],
        exam_rooms=[dict(room=r, capacity=30, capacity_source="list") for r in ("R1", "Ş-2")],
        exam_slots=[dict(date="2027-01-04", weekday="Mon", start=s) for s in ("09:00", "11:50")] + [dict(date="2027-01-05", weekday="Tue", start="09:00")],
        shared_students=[dict(exam_a=codes[0], exam_b=codes[-1], shared_students=4)] if len(codes) > 1 else [],
        model_schedule=[dict(exam=codes[0], date="2027-01-04", start="09:00", rooms="R1, Ş-2", students=30)],
        comparison=[dict(schedule="model")],
        real_2025_schedule=[dict(course=codes[0])],
        weights=[dict(name="same_day", weight=5)],
    ))


def _spoiled(draw, tables):
    for _ in range(draw(st.integers(0, 3))):
        name = draw(st.sampled_from(sorted(tables)))
        rows, how = tables[name], draw(st.sampled_from(("cell", "cell", "cell", "cell", "row twice", "no rows", "no column", "no sheet")))
        if how == "no sheet":
            del tables[name]
        elif how == "no rows" or not rows:
            tables[name] = []
        elif how == "row twice":
            rows.append(dict(rows[0]))
        else:
            column = draw(st.sampled_from(sorted(rows[0])))
            if how == "no column" and len(rows[0]) > 1:
                tables[name] = [{k: v for k, v in r.items() if k != column} for r in rows]
            else:
                draw(st.sampled_from(rows))[column] = draw(CELLS)
        if not tables:
            break
    return tables


def _second_room(state, code):
    """A room like `code` in the same building, so that the two classes in them can only clash over people."""
    room = next(r for r in state["classrooms"] if r["code"] == code)
    state["classrooms"].append(dict(room, code="R9", name="R9"))
    return "R9"


def _course_near_miss(draw, state):
    """Two classes, or one, right at the edge of a rule that chance seldom reaches on its own."""
    rows = [(c, r) for c in state["courses"] if c["scheduleStatus"] == "On" for r in c["sections"] if r["day"]]
    if not rows:
        return
    (course, a), kind = rows[0], draw(st.sampled_from(("together", "order", "unstaffed")))
    if kind == "unstaffed":
        a["instructor"] = ""
    elif len(rows) > 1:
        other, b = rows[1]
        for r in (a, b):
            r.update(additionalMeetings=[], pattern=str(a["blocks"]), teachingAssistant="")
        # Both at one hour, in two rooms: one course with one teacher (a pool, or a clash), or two teachers and an order.
        b.update({k: a[k] for k in ("day", "start", "end", "blocks")}, classroom=_second_room(state, a["classroom"]))
        if kind == "order":
            state["instructors"].append(dict(state["instructors"][0], name="Second", surname="Teacher", email="second@x.invalid", max=24, availability={}))
            b["instructor"] = "Second Teacher"
            first, then = draw(st.permutations((a["name"], b["name"])))
            state["orderRules"].append(dict(name="near", before=first, after=then, enforcement="Hard", importance=50))
            return
        if other is not course:
            other["sections"].remove(b)
            course["sections"].append(b)
        b["instructor"] = a["instructor"]
        for r in (a, b):
            r["staffPolicy"] = draw(st.sampled_from(("Team-Taught Pool", "Check Conflicts")))


def _exam_near_miss(draw, state):
    """Three short exams of one group on one day, or two at one hour with one proctor."""
    rows = [e for e in state["exams"] if e["date"]]
    if len(rows) < 2:
        return
    a, together = rows[0], draw(st.booleans())
    if together:
        rows[1].update({k: a[k] for k in ("type", "duration", "date", "start", "end", "invigilator")},
                       classroom=_second_room(state, a["classroom"]), extraRooms=[], roomDetails=[])
        rows[1].pop("confirmedGroups", None)
        return
    begin = int(a["start"][:2]) * 60 + int(a["start"][3:])
    for i, e in enumerate(rows[:3]):
        e.update(type=a["type"], duration=1, date=a["date"], start=clock(begin + i), end=clock(begin + i + 1), confirmedGroups="g")
    for w in state["examWindows"]:
        w.pop("workbookPeriod", None)


@st.composite
def exam_semesters(draw, most=5, placed=None):
    """A semester with up to `most` exams, few periods and very few proctors."""
    calm = draw(st.booleans())
    state = draw(semesters(most=2))
    assume(state["courses"])
    if len(state["instructors"]) > 1 and draw(st.booleans()):
        for p in state["instructors"][1:]:
            p["role"] = "Teaching Assistant"
    codes, rooms = [c["code"] for c in state["courses"]], state["classrooms"]
    for r in rooms:
        if rarely(draw):
            r["examCapacity"] = draw(st.sampled_from((0, 15, 80)))
    kinds = st.sampled_from(("Final", "Midterm"))
    for _ in range(draw(st.integers(0 if rarely(draw, 20) else 1, 3))):
        lo, hi = draw(st.sampled_from((("09:00", "11:00"), ("00:00", "02:00"), ("21:30", "23:59"), ("10:00", "16:00"), ("08:59", "09:00"))))
        state["examWindows"].append(dict(type=draw(kinds), date=draw(st.sampled_from(DATES)), start=lo, end=hi,
                                         **(dict(workbookPeriod=True) if draw(st.booleans()) else {})))
    pool = [p["email"] for p in state["instructors"]]
    for i in range(draw(st.integers(0 if rarely(draw, 20) else 1, most))):
        e = dict(course=draw(st.sampled_from(codes)), type=draw(kinds), duration=draw(st.sampled_from((1, 60) if calm else (120, 1, 60, 149, 360))), demand=draw(st.sampled_from((1,) if calm and not rarely(draw, 8) else (10, 1, 30, 31, 90))),
                 date="", start="", end="", classroom="", invigilator=draw(st.sampled_from(["", *pool])))
        if draw(st.booleans()):
            e["sourceExam"] = f"{e['course']} #{i}"
        if rarely(draw, 3):
            e["confirmedGroups"] = draw(st.sampled_from(("g", "g, ğ", " g ,", "ğ")))
        if rarely(draw):
            e.update(taCount=draw(st.integers(0, 2)), minGradingDays=draw(st.integers(0, 3)))
        if state["examWindows"] and rooms and (placed if placed is not None else rarely(draw, 2)):
            w = draw(st.sampled_from([w for w in state["examWindows"] if not calm or w["type"] == e["type"]] or state["examWindows"]))
            at = int(w["start"][:2]) * 60 + int(w["start"][3:]) + (0 if calm and w.get("workbookPeriod") else draw(st.sampled_from((0, 0, 0, 15, 60))))
            assume(at + e["duration"] < 24 * 60)
            booked = draw(st.lists(st.sampled_from([r["code"] for r in rooms]), min_size=1, max_size=1 if calm and not rarely(draw, 3) else 2, unique=True))
            e.update(date=w["date"], start=clock(at), end=clock(at + e["duration"]), classroom=booked[0], extraRooms=booked[1:],
                     roomDetails=[dict(room=r, staff=draw(st.sampled_from(["", *pool])), range="") for r in booked[1:]])
        state["exams"].append(e)
    if calm and draw(st.booleans()):
        _exam_near_miss(draw, state)
    labels = [e.get("sourceExam") or e["course"] for e in state["exams"]]
    inputs = state.setdefault("modelInputs", {})
    if len(set(labels)) > 1 and rarely(draw, 2):
        a, b = draw(st.lists(st.sampled_from(labels), min_size=2, max_size=2, unique=True))
        inputs["exam"] = dict(tables=dict(shared_students=[dict(exam_a=a, exam_b=b, shared_students=draw(st.integers(0, 3)))]))
    if rarely(draw):
        inputs.setdefault("exam", {}).update(gradingDeadline=draw(st.sampled_from(("", *DATES))), maxGradingLoad=draw(st.sampled_from(("", 5, 0.5))))
    return accepted(state)
