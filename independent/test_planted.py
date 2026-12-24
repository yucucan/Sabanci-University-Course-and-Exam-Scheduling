"""Planted violations: 99 valid plans, each damaged in one way, at least one for every rule C1 to C26 and E1 to E15.

Written by the reviewer of phase 8, who wrote neither the planner nor the checker. A plan is checked before it is
damaged (nothing may be reported) and after it (the rule of the damage must be). A new field in a row is no
damage: the specification allows it."""

import unittest
from copy import deepcopy

from independent import checker as C

D5 = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]


def slots(days, n=1, first=540, length=60, pause=0):
    f = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    return [dict(day=d, start=f(first + i * (length + pause)), end=f(first + i * (length + pause) + length)) for d in days for i in range(n)]


def room(code, cap=50, **k):
    return {**dict(code=code, capacity=cap, examCapacity="", type="Room", building="B", campus="Main", equipment="", gap=0, availability={}), **k}


def who(n, **k):
    return {**dict(name=n, surname="X", email=n.lower() + "@x", max=24, availability={}, accessRoomType="", department="D", faculty="F"), **k}


def cl(name, p="A", demand=10, **k):
    ls = [int(x) for x in (k.get("pattern", "1") or "1").split("+")]
    k.setdefault("blocks", ls[0])
    k.setdefault("additionalMeetings", [dict(day="", start="", end="", classroom="", blocks=n, fixedTime=False) for n in ls[1:]])
    return {
        **dict(
            name=name,
            demand=demand,
            instructor=p + " X" if p else "",
            teachingAssistant="",
            learningAssistant="",
            staffPolicy="Check Conflicts",
            equipment="",
            pattern="1",
            codes="",
            day="",
            start="",
            end="",
            classroom="",
            fixedTime=False,
            additionalMeetings=[],
        ),
        **k,
    }


def course(code, sections=(), labs=(), **k):
    return {
        **dict(
            code=code, name=code, scheduleStatus="On", department="D", patterns="", classRequirements="", roomRequest="", distributions=[], sections=list(sections), labs=list(labs)
        ),
        **k,
    }


def state(ts, rooms, people, courses, days=D5, tables=None, rules=None, **k):
    s = dict(
        timeStructure=ts,
        classroomTypes=[dict(name="Room")],
        classrooms=rooms,
        instructors=people,
        courses=courses,
        campusTravel=[],
        buildingTravel=[],
        campusBuildingTravel=[],
        standardRules=[],
        orderRules=[],
        exams=[],
        examWindows=[],
        departments=[dict(name="D", abbreviation="D", faculty="F")],
        faculties=[dict(name="F")],
        modelInputs=dict(
            university=dict(name="U", campus="Main", days=list(days), rules={**dict(max_break_minutes=0), **(rules or {})}), course=dict(tables=tables or {}), exam=dict(tables={})
        ),
    )
    s.update(k)
    return s


def put(s, where):
    """where: class -> [(day,start,end,room)]"""
    s = deepcopy(s)
    for c in s["courses"]:
        for r in c["sections"] + c["labs"]:
            if r["name"] in where:
                w = where[r["name"]]
                if len(w) > 1 + len(r["additionalMeetings"]):
                    r["additionalMeetings"] += [{} for _ in range(len(w) - 1 - len(r["additionalMeetings"]))]
                for m, (d, a, b, q) in zip([r] + r["additionalMeetings"], w):
                    m.update(day=d, start=a, end=b, classroom=q)
    return s


def ex(c, **k):
    return {
        **dict(
            course=c,
            sourceExam=c,
            type="Final",
            number="",
            duration=60,
            demand=10,
            date="",
            start="",
            end="",
            classroom="",
            extraRooms=[],
            invigilator="",
            roomDetails=[],
            confirmedGroups="",
            taCount="",
            assistantCount="",
            minGradingDays="",
            gradingLoad=0,
            preferredClassroomType="",
        ),
        **k,
    }


def win(d, a, b, t="Final", **k):
    return dict(type=t, date=d, start=a, end=b, **k)


def es(exams, wins, rooms=None, people=(), courses=(), **k):
    return state(slots(["Monday"], 3), rooms or [room("R1")], list(people), list(courses), days=D5, exams=exams, examWindows=wins, **k)


rows = []
H = lambda d, h, q="R1", n=1, m=0: (d, f"{h:02d}:{m:02d}", f"{h + n:02d}:{m:02d}", q)
MO, TU, WE = "MONDAY", "TUESDAY", "WEDNESDAY"


def note(rule, label, base, v):
    got = sorted({x.rule for x in v})
    rows.append((rule, label, got, [str(x) for x in base]))


def P(rule, label, s, good, bad, mut=None, engine="team", unplaced=None, **st):
    g = put(s, good)
    base = C.check_courses(s, g, st, engine=engine)
    b = put(g, bad) if bad else deepcopy(g)
    if mut:
        mut(b)
    note(rule, label, base, C.check_courses(s, b, st, engine=engine, unplaced=unplaced))


def cls(s, n):
    return next(r for c in s["courses"] for r in c["sections"] + c["labs"] if r["name"] == n)


RR = [room("R1"), room("R2", 60, gap=30), room("R3", 20, building="B2", campus="North", type="Hall", equipment="lab")]
PP = [who(x) for x in "ABCDE"]


def S(cs, tables=None, n=5, **k):
    return state(slots(D5, n), deepcopy(k.pop("rooms", RR)), deepcopy(k.pop("people", PP)), cs, tables=tables, **k)


two = lambda a={}, b={}: S([course("X 1", [cl("X1", "A", **a)]), course("Y 1", [cl("Y1", "B", **b)])])
g0 = {"X1": [H(MO, 9)], "Y1": [H(MO, 10)]}
P("C1", "room blank", two(), g0, {"Y1": [H(MO, 10, "")]})
P("C1", "room that does not exist", two(), g0, {"Y1": [H(MO, 10, "R99")]})
P("C1", "second meeting has no day", two(b=dict(pattern="1+1")), {"X1": [H(MO, 9)], "Y1": [H(MO, 10), H(TU, 10)]}, {"Y1": [H(MO, 10), ("", "", "", "")]})
P("C2", "starts between two slots", two(), g0, {"Y1": [H(MO, 10, m=30)]})
P("C2", "one block too long", two(), g0, {"Y1": [H(MO, 10, n=2)]})
P("C2", "on a day without slots", two(), g0, {"Y1": [H("SATURDAY", 10)]})
P("C3", "two meetings on one day", two(b=dict(pattern="1+1")), {"X1": [H(MO, 9)], "Y1": [H(MO, 10), H(TU, 10)]}, {"Y1": [H(MO, 10), H(MO, 12)]})
P(
    "C3",
    "two meetings overlap, sameDayParts",
    two(b=dict(pattern="1+1")),
    {"X1": [H(MO, 9)], "Y1": [H(MO, 10), H(MO, 11)]},
    {"Y1": [H(MO, 10), H(MO, 10, "R2")]},
    relaxations=dict(sameDayParts=True),
)
P("C4", "room too small", two(b=dict(demand=30)), g0, {"Y1": [H(MO, 10, "R3")]})
P("C4", "too small only with the margin", two(b=dict(demand=19)), g0, {"Y1": [H(MO, 10, "R3")]}, capacityMargin=10)
P("C5", "equipment missing", two(b=dict(equipment="lab")), {"X1": [H(MO, 9)], "Y1": [H(MO, 10, "R3")]}, {"Y1": [H(MO, 10)]})
s = two()
s["classroomTypes"].append(dict(name="Hall"))
s["courses"][1]["classRequirements"] = "Hall"
P("C6", "wrong room type", s, {"X1": [H(MO, 9)], "Y1": [H(MO, 10, "R3")]}, {"Y1": [H(MO, 10)]})
P("C7", "one room twice", two(), g0, {"Y1": [H(MO, 9)]})
P("C7", "one room twice, biweekly beside weekly", two(b=dict(scheduleType="Biweekly", weekAnchor="2026-09-07")), g0, {"Y1": [H(MO, 9)]})
P("C8", "no pause in a room that needs one", two(), {"X1": [H(MO, 9, "R2")], "Y1": [H(MO, 11, "R2")]}, {"Y1": [H(MO, 10, "R2")]})
P("C9", "lead unknown in the input", two(b=dict(instructor="Nobody Z")), {"X1": [H(MO, 9)]}, {"Y1": [H(MO, 10)]})
sa = S([course("X 1", [cl("X1", "A")]), course("Y 1", [cl("Y1", "A")])])
P("C10", "one lead, two classes", sa, g0, {"Y1": [H(MO, 9, "R3")]})
P("C10", "an assistant in two classes", two(a=dict(teachingAssistant="C X"), b=dict(teachingAssistant="C X")), g0, {"Y1": [H(MO, 9, "R3")]})
P(
    "C10",
    "half terms that share one week",
    S([course("X 1", [cl("X1", "A", fromDate="2026-09-07", toDate="2026-10-30")]), course("Y 1", [cl("Y1", "A", fromDate="2026-10-26", toDate="2026-12-18")])]),
    g0,
    {"Y1": [H(MO, 9, "R3")]},
)
s11 = S([course("X 1", [cl("X1", "A"), cl("X2", "A")])])
P("C11", "teamLectures: twice at once, start had 1", s11, {"X1": [H(MO, 9)], "X2": [H(MO, 10)]}, {"X2": [H(MO, 9, "R3")]}, teamLectures=True)
s = two()
s["instructors"][1]["availability"] = {"0-10": "Unavailable"}
P("C12", "person closed", s, {"X1": [H(MO, 9)], "Y1": [H(MO, 11)]}, {"Y1": [H(MO, 10)]})
s = S([course("X 1", [cl("X1", "A")]), course("Y 1", [cl("Y1", "B")])], rooms=[room("R1", availability={"0-10": "Unavailable"}), RR[1]])
P("C12", "room closed", s, {"X1": [H(MO, 9)], "Y1": [H(MO, 11)]}, {"Y1": [H(MO, 10)]})
s = S([course("X 1", [cl("X1", "A"), cl("X2", "A")]), course("Y 1", [cl("Y1", "A")])], people=[who("A", max=2)])
P("C13", "three hours a day, at most two", s, {"X1": [H(MO, 9)], "X2": [H(MO, 10)], "Y1": [H(TU, 11)]}, {"Y1": [H(MO, 11)]})
s = deepcopy(sa)
s["campusTravel"] = [{"from": "Main", "to": "North", "minutes": 30}]
P("C14", "no time between campuses", s, {"X1": [H(MO, 9)], "Y1": [H(MO, 11, "R3")]}, {"Y1": [H(MO, 10, "R3")]})
s = deepcopy(sa)
s["buildingTravel"] = [{"from": "B2", "to": "B", "minutes": 10}]
P("C14", "building time, other direction only", s, {"X1": [H(MO, 9)], "Y1": [H(MO, 11, "R3")]}, {"Y1": [H(MO, 10, "R3")]})
s = deepcopy(sa)
s["campusBuildingTravel"] = [{"campus": "Main", "building": "B2", "minutes": 10, "from": "Main", "to": "B2"}]
P("C14", "campus-to-building time", s, {"X1": [H(MO, 9)], "Y1": [H(MO, 11, "R3")]}, {"Y1": [H(MO, 10, "R3")]})
s = S([course("X 1", [cl("X1", "A")], [cl("X1L", "B", activityType="Lab")])])
P("C15", "lab on a lecture of its course", s, {"X1": [H(MO, 9)], "X1L": [H(MO, 10)]}, {"X1L": [H(MO, 9, "R3")]})
s = S([course("X 1", [cl("X1", "A")]), course("Y 1", [], [cl("Y1L", "B", activityType="Lab", linkedSection="X1")])])
P("C15", "lab on its linkedSection in another course", s, {"X1": [H(MO, 9)], "Y1L": [H(MO, 10)]}, {"Y1L": [H(MO, 9, "R3")]})
G = lambda *cs, **k: dict(academic_blocks=[dict(block="G", course=c, **k) for c in cs])
P("C16", "two single lectures of a group", S([course("X 1", [cl("X1", "A")]), course("Y 1", [cl("Y1", "B")])], G("X 1", "Y 1")), g0, {"Y1": [H(MO, 9, "R3")]})
s = S([course("X 1", [cl("X1", "A")], [cl("X1L", "C", activityType="Lab")]), course("Y 1", [cl("Y1", "B")])], G("X 1", "Y 1"))
P("C16", "single lab on a single lecture", s, {**g0, "X1L": [H(MO, 11)]}, {"X1L": [H(MO, 10, "R3")]})
s = S([course("X 1", [cl("X1a", "A"), cl("X1b", "C")]), course("Y 1", [cl("Y1a", "B"), cl("Y1b", "D")])], G("X 1", "Y 1"))
P(
    "C16",
    "strict: one of several pairs",
    s,
    {"X1a": [H(MO, 9)], "X1b": [H(MO, 10)], "Y1a": [H(MO, 11)], "Y1b": [H(MO, 12)]},
    {"Y1b": [H(MO, 9, "R3")]},
    academicBlocks="strict",
    engine="builtin",
    relaxations=dict(academicBlocks="strict"),
)
s = S([course("X 1", [cl("X1a", "A"), cl("X1b", "C")]), course("Y 1", [cl("Y1", "B")])], G("X 1", "Y 1"))
gg = {"X1a": [H(MO, 9)], "X1b": [H(MO, 10)], "Y1": [H(MO, 11)]}
P(
    "C17",
    "both lectures on the only one (builtin)",
    s,
    gg,
    {"X1a": [H(MO, 11, "R2")], "X1b": [H(MO, 11, "R3")]},
    engine="builtin",
    relaxations=dict(academicBlocks="lectures_single"),
)
P("C18", "estimate: seats missing", s, gg, {"X1a": [H(MO, 11, "R2")]})
s2 = deepcopy(s)
s2["modelInputs"]["course"]["tables"]["block_enrollment"] = [
    dict(block="G", section="X1a", students=8),
    dict(block="G", section="X1b", students=2),
    dict(block="G", section="Y1", students=10),
]
P("C18", "given enrolment: seats missing", s2, gg, {"X1a": [H(MO, 11, "R2")]})
for rt, bad in (("Same Day", H(TU, 9, "R3")), ("Different Day", H(MO, 11)), ("Same Time", H(MO, 10, "R3")), ("Different Time", H(MO, 9, "R3"))):
    s = two()
    s["standardRules"] = [dict(name="r", type=rt, elements="X 1, Y 1", enforcement="Hard")]
    good = {"Same Day": H(MO, 10), "Different Day": H(TU, 9), "Same Time": H(MO, 9, "R3"), "Different Time": H(MO, 10)}[rt]
    P("C19", rt, s, {"X1": [H(MO, 9)], "Y1": [good]}, {"Y1": [bad]})
s = S([course("X 1", [cl("X1a", "A"), cl("X1b", "C")]), course("Y 1", [cl("Y1a", "B"), cl("Y1b", "D")])])
s["standardRules"] = [dict(name="r", type="Different Time", elements="X 1, Y 1", enforcement="Hard", blockPolicy="Multi-Section Choice")]
s["classrooms"] = RR + [room("R4")]
P(
    "C20",
    "no free choice left",
    s,
    {"X1a": [H(MO, 9)], "X1b": [H(MO, 10)], "Y1a": [H(MO, 11)], "Y1b": [H(MO, 12)]},
    {"X1b": [H(MO, 9, "R2")], "Y1a": [H(MO, 9, "R3")], "Y1b": [H(MO, 9, "R4")]},
)
s = two()
s["standardRules"] = [dict(name="r", type="Different Time", elements="X 1, Y 1")]
P("C19", "Different Time, enforcement blank", s, g0, {"Y1": [H(MO, 9, "R3")]})
s = S([course("X 1", [cl("X1", "A")]), course("Y 1", [], [cl("Y1L", "B", activityType="Lab")])])
s["standardRules"] = [dict(name="r", type="Different Time", elements="X1, Y1L", enforcement="Hard", blockPolicy="All-Pairs")]
P("C19", "Different Time by class names, lab", s, {"X1": [H(MO, 9)], "Y1L": [H(MO, 10)]}, {"Y1L": [H(MO, 9, "R3")]})
s = two()
s["orderRules"] = [dict(name="o", before="X 1", after="Y 1", enforcement="Hard")]
P("C21", "after class first", s, {"X1": [H(MO, 9)], "Y1": [H(TU, 9)]}, {"X1": [H(WE, 9)]})
s = S([course("X 1", [cl("X1", "A")], [cl("X1L", "B", activityType="Lab")])], dict(order_required=[dict(course="X 1")]))
P("C22", "lab before the lecture", s, {"X1": [H(MO, 9)], "X1L": [H(TU, 9)]}, {"X1": [H(WE, 9)]})
s = two(b=dict(day=MO, start="10:00", end="11:00", classroom="R1", fixedTime=True))
P("C23", "fixed time moved", s, g0, {"Y1": [H(MO, 11)]})
s = two(b=dict(day=MO, start="10:00", end="11:00", classroom="R1"))
P("C23", "freezeTimes: moved", s, g0, {"Y1": [H(MO, 11)]}, freezeTimes=True)
s = two(b=dict(fromDate="2026-09-07", toDate="2026-09-09"))
P("C24", "weekday outside the dates", s, g0, {"Y1": [H("FRIDAY", 10)]})
P(
    "C24",
    "biweekly: its only Monday is in the week it does not meet",
    two(b=dict(scheduleType="Biweekly", weekAnchor="2026-09-07", fromDate="2026-09-09", toDate="2026-09-16")),
    {"X1": [H(MO, 9)], "Y1": [H("THURSDAY", 10)]},
    {"Y1": [H(MO, 10)]},
)
for l, m in (
    ("demand lowered", lambda b: cls(b, "Y1").update(demand=1)),
    ("lead changed", lambda b: cls(b, "Y1").update(instructor="C X")),
    ("class removed", lambda b: b["courses"][1]["sections"].clear()),
    ("room capacity raised", lambda b: b["classrooms"][0].update(capacity=99)),
    ("teaching limit of a person raised", lambda b: b["instructors"][0].update(max=99)),
    ("rule deleted", lambda b: b["modelInputs"]["university"]["rules"].clear()),
    ("fixedTime switched on", lambda b: cls(b, "Y1").update(fixedTime=True)),
    ("known key added where the input had none (linkedSection)", lambda b: cls(b, "Y1").update(linkedSection="X1")),
    ("class added", lambda b: b["courses"][1]["sections"].append(cl("Y2", "C"))),
):
    P("C25", l, two(), g0, None, m)
P("C26", "left out, not reported", two(), g0, {"Y1": [("", "", "", "")]}, unplaced=[])
P("C26", "placed, but reported as left out", two(), g0, None, unplaced=["Y1"])
# ---- exams
F = "2027-01-04"
F2 = "2027-01-05"
N1, N2 = "2026-11-02", "2026-11-09"


def XS(ex_=None, **k):
    e = ex_ or [ex("X 1"), ex("Y 1")]
    return es(
        e,
        [
            win(F, "09:00", "12:00"),
            win(F2, "09:00", "10:00", officialPeriod=True),
            win(F2, "10:00", "12:00", officialPeriod=True),
            win(N1, "09:00", "12:00", "Midterm"),
            win(N2, "09:00", "12:00", "Midterm"),
        ],
        k.pop("rooms", [room("R1"), room("R2", 30), room("R3", examCapacity=5)]),
        k.pop("people", [who("A"), who("B")]),
        **k,
    )


def at(d, h, r="R1", n=1, x=(), **k):
    return dict(date=d, start=f"{h:02d}:00", end=f"{h + n:02d}:00", classroom=r, extraRooms=list(x), **k)


def XP(rule, label, s, good, bad, mut=None, unplaced=None, pre=None, **st):
    g = deepcopy(s)
    for e, p in zip(g["exams"], good):
        e.update(deepcopy(p))
    if pre:
        s = deepcopy(s)
        for e, p in zip(s["exams"], pre):
            e.update(deepcopy(p))
    b = deepcopy(g)
    for i, p in (bad or {}).items():
        b["exams"][i].update(deepcopy(p))
    if mut:
        mut(b)
    note(
        rule,
        label,
        C.check_exams(s, g, {**dict(reschedule=True), **st}),
        C.check_exams(s, b, {**dict(reschedule=True), **st}, unplaced=unplaced) if unplaced is not None else C.check_exams(s, b, {**dict(reschedule=True), **st}),
    )


ok = [at(F, 9), at(F, 10)]
XP("E1", "no room", XS(), ok, {1: dict(classroom="")})
XP("E1", "unknown room", XS(), ok, {1: dict(classroom="R99")})
XP("E1", "same room twice", XS(), ok, {1: dict(extraRooms=["R1"])})
XP("E1", "too few exam seats (examCapacity 5)", XS(), ok, {1: dict(classroom="R3")})
XP("E2", "one hour too long", XS(), ok, {1: dict(end="12:00")})
XP("E2", "outside every window", XS(), ok, {1: at(F, 13)})
XP("E2", "final in a midterm window", XS(), ok, {1: at(N1, 9)})
XP("E2", "official period, late start", XS(), ok, {1: at(F2, 11)})
XP("E3", "shared main and extra room", XS(), ok, {1: at(F, 9, "R2", x=["R1"])})
XP("E4", "one invigilator twice at once", XS([ex("X 1", invigilator="a@x"), ex("Y 1", invigilator="a@x")]), ok, {1: at(F, 9, "R2")})
XP(
    "E4",
    "invigilator also in roomDetails of the other",
    XS([ex("X 1", invigilator="a@x"), ex("Y 1")]),
    ok,
    {1: {**at(F, 9, "R2", x=["R3"]), "roomDetails": [dict(room="R3", staff="a@x")]}},
)
XP("E5", "two exams of one course at once", XS([ex("X 1"), ex("X 1", sourceExam="X 1 b")]), ok, {1: at(F, 9, "R2")})
s = XS()
s["modelInputs"]["exam"]["tables"]["shared_students"] = [dict(exam_a="X 1", exam_b="Y 1", shared_students=1)]
XP("E6", "one shared student", s, ok, {1: at(F, 9, "R2")})
s = XS([ex("X 1", confirmedGroups="g"), ex("Y 1", confirmedGroups="h; g")])
s["modelInputs"]["university"]["rules"]["exams_per_group_per_day"] = 3
XP("E6", "common confirmed group", s, ok, {1: at(F, 9, "R2")})
s = XS([ex(c, confirmedGroups="g") for c in ("X 1", "Y 1", "Z 1")])
s["modelInputs"]["university"]["rules"]["exams_per_group_per_day"] = 2
XP("E7", "three of a group on one day", s, ok + [at(F2, 9)], {2: at(F, 11)})
s = XS(rooms=[room("R1", availability={"0-11": "Unavailable"}), room("R2", 30)])
XP("E8", "room closed", s, ok, {1: at(F, 11)})
s = XS([ex("X 1"), ex("Y 1", invigilator="a@x")], people=[who("A", availability={"0-11": "Unavailable"})])
XP("E8", "proctor closed", s, ok, {1: at(F, 11)})
ME = dict(type="Midterm")
CL = lambda **k: [course("X 1", [cl("X1", "A", day=MO, start="11:00", end="12:00", classroom="R1", **k)])]
for l, e, b, k in (
    ("same course", ex("X 1", **ME), at(N1, 11, "R2"), {}),
    ("room of a class", ex("Y 1", **ME), at(N1, 11, "R1"), {}),
    ("proctor teaches", ex("Y 1", invigilator="a@x", **ME), at(N1, 11, "R2"), {}),
    ("biweekly class in its week", ex("X 1", **ME), at(N1, 11, "R2"), dict(scheduleType="Biweekly", weekAnchor="2026-09-07")),
):
    XP("E9", "midterm, avoidTeaching off: " + l, XS([e], courses=CL(**k)), [at(N1, 9)], {0: b}, avoidTeaching=False)
XP("E9", "final, avoidTeaching on", XS([ex("X 1")], courses=CL()), [at(F, 9)], {0: at(F, 11, "R2")}, avoidTeaching=True)
two_ = [at(F, 9, x=["R2"]), at(F, 10)]
XP("E10", "row for a room not booked", XS(), two_, {0: dict(roomDetails=[dict(room="R3", staff="a@x")])})
XP("E10", "room named twice", XS(), two_, {0: dict(roomDetails=[dict(room="R2", staff="a@x"), dict(room="R2", staff="b@x")])})
XP("E10", "staff for the main room", XS(), two_, {0: dict(roomDetails=[dict(room="R1", staff="a@x")])})
XP("E10", "one person twice", XS([ex("X 1", invigilator="a@x"), ex("Y 1")]), two_, {0: dict(roomDetails=[dict(room="R2", staff="a@x")])})
XP("E11", "after the deadline", XS(), [at(F, 9), at(F, 10)], {1: at(F2, 9)}, gradingDeadline=F)
XP("E11", "too few grading days", XS([ex("X 1", minGradingDays=2), ex("Y 1")]), ok, {0: at(F2, 9)}, gradingDeadline="2027-01-06")
XP("E11", "too many papers a day", XS([ex("X 1", demand=30, taCount=1), ex("Y 1")]), ok, {0: at(F2, 9)}, gradingDeadline="2027-01-07", maxGradingLoad=10)
XP("E12", "moved without reschedule", XS(), ok, {1: at(F, 11)}, pre=ok, reschedule=False)
XP("E12", "other room without reschedule", XS(), ok, {1: dict(classroom="R2")}, pre=ok, reschedule=False)
XP("E13", "demand changed", XS(), ok, {1: dict(demand=9)})
XP("E13", "class of the timetable moved", XS(courses=CL()), ok, None, lambda b: b["courses"][0]["sections"][0].update(day=TU))
XP("E13", "left out, not reported", XS(), ok, {1: dict(date="", start="", end="", classroom="")}, unplaced=[])
mm_ = [ex("X 1", **ME), ex("X 1", sourceExam="X 1 M2", number=2, **ME)]
s = XS(mm_)
s["modelInputs"]["university"]["rules"]["midterm_gap_days"] = 7
XP("E14", "two midterms of a course on one day", s, [at(N1, 9), at(N2, 9)], {1: at(N1, 10)})
XP("E15", "examType Midterm: a final moved", XS([ex("X 1"), ex("Y 1", **ME)]), [at(F, 9), at(N1, 9)], {0: at(F, 10)}, pre=[at(F, 9)], examType="Midterm")
XP("E15", "examType Midterm: an open final placed", XS([ex("X 1"), ex("Y 1", **ME)]), [{}, at(N1, 9)], {0: at(F, 10)}, examType="Midterm")
s = S([course("X 1", [cl("X1a", "A"), cl("X1b", "C")], [cl("X1L", "E", activityType="Lab", linkedSection="X1a")]), course("Y 1", [cl("Y1", "B")])])
s["standardRules"] = [dict(name="r", type="Different Time", elements="X 1, Y 1", enforcement="Hard", blockPolicy="Multi-Section Choice")]
P("C20", "free lecture has no free linked lab", s, {"X1a": [H(MO, 9)], "X1b": [H(MO, 10)], "X1L": [H(MO, 11)], "Y1": [H(MO, 12)]}, {"Y1": [H(MO, 9, "R3")]})
s = S([course("X 1", [cl("X1", "A", codes="X 1/Z 1")]), course("Y 1", [cl("Y1", "B")])], G("Z 1", "Y 1"))
P("C16", "group reached only through codes", s, g0, {"Y1": [H(MO, 9, "R3")]})
s = XS()
s["modelInputs"]["exam"]["confirmedExamGroups"] = {"Y 1": ["g"], "X 1": ["g"]}
s["modelInputs"]["confirmedExamGroups"] = {"Y 1": ["g"], "X 1": ["g"]}
XP("E6", "group given in confirmedExamGroups", s, ok, {1: at(F, 9, "R2")})
s = XS([ex("X 1", invigilator="a@x")], courses=[course("Z 1", [cl("Z1", "B", teachingAssistant="A X", day=MO, start="11:00", end="12:00", classroom="R3")])])
XP("E9", "proctor is an assistant of the class", s, [at(F, 9)], {0: at(F, 11)}, avoidTeaching=True)


class Planted(unittest.TestCase):
    def test_every_rule_has_a_plant(self):
        self.assertEqual({r[0] for r in rows}, {f"C{i}" for i in range(1, 27)} | {f"E{i}" for i in range(1, 16)})
        self.assertEqual(len(rows), 99)

    def test_the_plans_are_valid_before_and_reported_after(self):
        for rule, label, found, before in rows:
            with self.subTest(rule=rule, plan=label):
                self.assertEqual(before, [])
                self.assertIn(rule, found)


if __name__ == "__main__":
    unittest.main()
