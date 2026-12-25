"""Seven invented universities that differ in their week, hours, campuses, rooms, terms and rules.

    python verification/universities.py              writes a summary of each
    python verification/universities.py --fixture    writes the timetables that the website tests read
    term(name, seed, scale=1.0, kind="feasible")    a website semester, or None if it could not be built

Each university is only data (SPECS): the numbers its planner would enter in a configuration file, and
the shape of its terms. A feasible term is made by placing every class and exam first; `planted(...)`
returns that timetable, so a checker can confirm it, and `term(...)` the same semester without places.
kinds: feasible, tight (hardly a free room hour), infeasible (one contradiction, `why` says which and
why it is one), empty (no course or exam), singleton (one class, one exam).

HELD_OUT are not to be run before the model has its final, configurable form (Phase 4 of the plan), so
that they show what a university nobody tuned for would get.
"""

import datetime as dt
import json
import os
import random
import sys
from collections import defaultdict
from copy import deepcopy

from synthetic import exam, period, room, sec, web, workspace

HELD_OUT = ("kiyose", "brannoch")
WEEK = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")
clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
at = lambda text: int(text[:2]) * 60 + int(text[3:])

# days: numbers in WEEK. first, slots, length, pause: the teaching day; longer: slot -> extra pause before it.
# patterns: hours per meeting of a lecture and how often; practice: kind -> share of courses.
SPECS = dict(
    anadolu=dict(name="Anadolu Bilim Üniversitesi", days=(0, 1, 2, 3, 4), first="09:00", slots=9, length=50, pause=10,
                 campuses=("Ana Yerleşke",), types=("Derslik", "Laboratuvar"), courses=60, rooms=14, people=48,
                 subjects=("ÇEV", "İKT", "MAT", "FİZ", "ŞBP"), patterns={"2+1": 5, "3": 3, "2+2": 1}, practice={"lab": 0.15, "recitation": 0.2},
                 names=("Ayşe", "Çağrı", "Işıl", "Ömer", "Şule", "Uğur"), surnames=("Yılmaz", "Öztürk", "İnce", "Güneş"),
                 rules={}, closed=((2, 4),), periods=("09:30", "13:00", "16:30"), exam=(90, 120), exam_days=8, plans=8),
    lakeside=dict(name="Lakeside College", days=(0, 1, 2, 3, 4), first="08:00", slots=6, length=75, pause=15,
                  campuses=("North", "Harbor"), travel=30, types=("Seminar", "Lecture Hall", "Studio"), courses=45, rooms=12, people=40,
                  subjects=("ENGL", "BIOL", "HIST", "ART"), patterns={"1+1": 8, "2": 2}, practice={"discussion": 0.3},
                  names=("Ann", "Bill", "Cora", "Dee"), surnames=("Abel", "Brook", "Cole", "Dunn", "O'Hara"),
                  rules=dict(block_minutes=90, max_break_minutes=15, morning_until="11:00", midterm_gap_days=35), halves=0.3,
                  periods=("08:00", "12:00", "16:00"), exam=(180,), exam_days=5, plans=5),
    alnoor=dict(name="جامعة النور", days=(6, 0, 1, 2, 3), first="08:00", slots=8, length=60, pause=0,
                campuses=("الرئيسي",), types=("قاعة", "مختبر"), courses=50, rooms=12, people=42,
                subjects=("هند", "طبب", "علم"), patterns={"1+1+1": 5, "2+1": 4}, practice={"lab": 0.25},
                names=("أحمد", "ليلى", "عمر", "سارة"), surnames=("النجار", "حداد", "الخطيب"),
                rules=dict(max_break_minutes=0, morning_until="10:00"), closed=((6, 4), (0, 4), (1, 4), (2, 4), (3, 4)),
                periods=("09:00", "13:00"), exam=(120,), exam_days=10, plans=6),
    nordhavn=dict(name="Nordhavn Handelshøjskole", days=(0, 1, 2, 3, 4, 5), first="08:15", slots=12, length=45, pause=0, longer={2: 15, 4: 15, 6: 30, 8: 15, 10: 15},
                  campuses=("Havnen", "Byen", "Øen"), travel=40, types=("Auditorium", "Klasse"), courses=40, rooms=12, people=36,
                  subjects=("FIN", "MKT", "ØKO"), patterns={"2+2": 5, "2": 3}, practice={"recitation": 0.3},
                  names=("Søren", "Åse", "Jørgen", "Mette"), surnames=("Ørsted", "Bæk", "Ågård", "Holm"),
                  rules=dict(block_minutes=45, max_break_minutes=0, morning_until="12:00", exams_per_group_per_day=1), room_gap=10,
                  periods=("09:00", "14:00"), exam=(120, 240), exam_days=12, plans=5),
    delsol=dict(name="Universidad del Sol (nocturna)", days=(0, 1, 2, 3, 5), first="16:30", slots=14, length=25, pause=5,
                campuses=("Centro",), types=("Aula", "Taller"), courses=36, rooms=8, people=30,
                subjects=("DER", "CON", "PSI"), patterns={"3+3": 5, "4": 3, "2+2": 2}, practice={"lab": 0.2},
                names=("Íñigo", "Begoña", "José", "Lucía"), surnames=("Núñez", "Peña", "García"),
                rules=dict(block_minutes=30, max_break_minutes=5, morning_until="17:00", short_break_minutes=90, midterm_gap_days=14),
                periods=("17:00", "20:30"), exam=(100, 150), exam_days=9, plans=5),
    kiyose=dict(name="清瀬工科大学", days=(0, 1, 2, 3, 4), first="09:00", slots=5, length=100, pause=15, longer={2: 45},
                campuses=("本部", "駅前"), travel=25, types=("教室", "実験室"), courses=55, rooms=14, people=44,
                subjects=("情報", "機械", "数学"), patterns={"1": 7, "1+1": 4}, practice={"lab": 0.25},
                names=("太郎", "花子", "健", "美咲"), surnames=("佐藤", "鈴木", "高橋"),
                rules=dict(block_minutes=115, max_break_minutes=15, morning_until="13:00"), halves=0.5, closed=((2, 4),),
                periods=("09:00", "11:00", "13:30", "15:30"), exam=(60, 90), exam_days=5, plans=8),
    brannoch=dict(name="St. Brannoch University", days=(0, 1, 2, 3, 4), first="09:05", slots=9, length=50, pause=10,
                  campuses=("Old Town", "Science Park", "Infirmary"), travel=45, types=("Theatre", "Tutorial", "Wet Lab"), courses=60, rooms=16, people=52,
                  subjects=("CHEM", "MED", "GAEL", "LAW"), patterns={"1+1+1": 4, "1+1": 5, "2": 2}, practice={"lab": 0.2, "discussion": 0.3},
                  names=("Ailsa", "Ruaridh", "Fiona", "Iain"), surnames=("MacLeod", "Ní Bhriain", "Stewart"),
                  rules=dict(morning_until="10:00", exams_per_group_per_day=1), biweekly=0.4, closed=((2, 5), (2, 6), (2, 7), (2, 8)),
                  periods=("09:30", "14:30"), exam=(120, 180), exam_days=14, plans=7),
)
TERM = ("2026-09-07", "2026-12-18")
MIDDLE = ("2026-10-28", "2026-10-29")


def hours(spec):
    """The (start, end) of each teaching slot of a day."""
    now, out = at(spec["first"]), []
    for h in range(spec["slots"]):
        now += spec.get("longer", {}).get(h, 0) if h else 0
        out.append((now, now + spec["length"]))
        now += spec["length"] + spec["pause"]
    return out


def planted(name, seed, scale=1.0, tight=False):
    """The semester with every class and exam at a place that breaks no rule."""
    spec, r = SPECS[name], random.Random(f"{name} {seed} {scale} {tight}")
    day_hours, breaks = hours(spec), set()
    pause = spec["rules"].get("max_break_minutes", 10)
    for h in range(1, len(day_hours)):
        if day_hours[h][0] - day_hours[h - 1][1] > pause:
            breaks.add(h)
    closed = set(spec.get("closed", ()))
    count = lambda n: max(2, round(n * scale))
    campuses, types = spec["campuses"], spec["types"]
    rooms = []
    for i in range(max(4, count(spec["rooms"]))):  # the fourth is a laboratory
        lab = i % 4 == 3
        rooms.append(dict(room(f"{types[-1] if lab else types[0]} {i + 1}", r.choice((24, 30, 40)) if lab else r.choice((30, 40, 60, 90, 150)), "lab" if lab else "none", f"{campuses[i % len(campuses)]} {i % 3 + 1}"),
                          web=dict(campus=campuses[i % len(campuses)], type=types[-1] if lab else types[i % max(1, len(types) - 1)], gap=spec.get("room_gap", 0))))
    rooms[0]["capacity"] = 200
    staff = [f"{r.choice(spec['names'])}{i}" for i in range(count(spec["people"]))]
    place_of = {x["room"]: (x["web"]["campus"], x["building"]) for x in rooms}
    travel = spec.get("travel", 0)
    gap = spec.get("room_gap", 0)
    room_at, staff_at, rows, groups = defaultdict(list), defaultdict(list), [], defaultdict(list)

    def meets(a, b):  # half terms and alternate weeks
        return not (a.get("half") and b.get("half") and a["half"] != b["half"] or a.get("week") and b.get("week") and a["week"] != b["week"])

    def add(label, course, kind, pattern, size, lab, group=None, against=(), calendar=None):
        lengths = [int(v) for v in pattern.split("+")]
        fits = sorted((x for x in rooms if (x["equipment"] == "lab") == lab and x["capacity"] >= size), key=lambda x: x["capacity"])
        for _ in range(300):
            who = r.choice(staff)
            got = []
            for d, n in zip(r.sample(spec["days"], len(lengths)), lengths):
                h = r.randrange(len(day_hours) - n + 1)
                x = fits[min(len(fits) - 1, int(r.random() ** 2 * len(fits)))]
                if any((d, i) in closed for i in range(h, h + n)) or any(i in breaks for i in range(h + 1, h + n)):
                    break
                a, b = day_hours[h][0], day_hours[h + n - 1][1]
                me = dict(calendar or {}, day=d, a=a, b=b, room=x["room"])
                clear = lambda others, need: all(o["day"] != d or not meets(me, o) or a >= o["b"] + need(o) or o["a"] >= b + need(o) for o in others)
                if not (clear(room_at[x["room"]], lambda o: gap)
                        and clear(staff_at[who], lambda o: travel if place_of[o["room"]][0] != place_of[x["room"]][0] else 0)
                        and clear(against, lambda o: 0) and clear(groups[group] if group is not None else (), lambda o: 0)):
                    break
                got.append(me)
            if len(got) == len(lengths):
                break
        else:
            return None
        for m in got:
            room_at[m["room"]].append(m)
            staff_at[who].append(m)
            if group is not None:
                groups[group].append(m)
        cells = [dict(day=WEEK[m["day"]], start=clock(m["a"]), end=clock(m["b"]), classroom=m["room"], blocks=n, fixedTime=False) for m, n in zip(got, lengths)]
        dates = {}
        if (calendar or {}).get("half"):
            dates = dict(zip(("fromDate", "toDate"), (TERM[0], MIDDLE[0]) if calendar["half"] == 1 else (MIDDLE[1], TERM[1])))
        if (calendar or {}).get("week"):
            dates = dict(scheduleType="Biweekly", weekAnchor=("2026-09-07", "2026-09-14")[calendar["week"] - 1])
        rows.append(web(sec(label, course, kind, who, size, "lab" if lab else "none", pattern), **cells[0], additionalMeetings=cells[1:], **dates))
        return got

    blocks, courses = [], []
    for i in range(count(spec["courses"])):
        course = f"{r.choice(spec['subjects'])} {101 + i}"
        many = r.choices((1, 2, 3), (75, 18, 7))[0]
        plan = r.randrange(count(spec["plans"])) if many == 1 and r.random() < 0.4 else None
        half = r.choice((1, 2)) if r.random() < spec.get("halves", 0) else 0
        size, met = min(190, max(4, int(r.lognormvariate(3.2, 0.6)))), []
        pattern = r.choices(list(spec["patterns"]), list(spec["patterns"].values()))[0]
        for k in range(many):
            met += add(f"{course}.{k + 1}", course, "lecture", pattern, size, False, plan, (), dict(half=half)) or []
        if not met:
            continue
        courses.append((course, size * many, plan))
        if plan is not None:
            blocks.append(dict(block=f"P{plan}", course=course))
        for kind, share in spec["practice"].items():
            if r.random() < share:
                for k in range(max(2, many)):
                    week = r.choice((1, 2)) if kind == "lab" and r.random() < spec.get("biweekly", 0) else 0
                    add(f"{course}.{kind[0].upper()}{k + 1}", course, kind, r.choice(("1", "2")) if 2 not in breaks else "1", max(3, min(24, size * many // 2)), kind == "lab", None, met,
                        dict(half=half, week=week))
    if tight:  # more one-hour classes until hardly a room hour is left
        for i in range(10_000):
            if add(f"X {900 + i}.1", f"X {900 + i}", "lecture", "1", 10, False) is None:
                break

    state = workspace(1, rooms, rows, days=())
    state["timeStructure"] = [dict(day=WEEK[d].title(), start=clock(a), end=clock(b)) for d in spec["days"] for h, (a, b) in enumerate(day_hours) if (d, h) not in closed]
    state["classroomTypes"] = [dict(name=t) for t in types]
    state["campuses"] = [dict(name=c) for c in campuses]
    state["campusTravel"] = [{"from": a, "to": b, "minutes": travel} for i, a in enumerate(campuses) for b in campuses[i + 1:]] if travel else []
    for p in state["instructors"]:
        p["surname"] = r.choice(spec["surnames"])
    full = {p["name"]: f"{p['name']} {p['surname']}" for p in state["instructors"]}
    mail = {p["name"]: f"p{i}@{name}.invalid" for i, p in enumerate(state["instructors"])}
    for c in state["courses"]:
        c.update(fromDate=TERM[0], toDate=TERM[1])  # classes end before the exams start
        for s in c["sections"] + c["labs"]:
            s["instructor"] = full[s["instructor"][:-2]]
    busy = {p: {(WEEK[m["day"]], clock(m["a"])) for m in staff_at[p]} for p in full}
    for p in state["instructors"]:  # hours away that the planted timetable respects
        p["email"] = mail[p["name"]]
        for _ in range(r.choice((0, 0, 1, 3))):
            d, (a, b) = r.choice(spec["days"]), r.choice(day_hours)
            cell = (a // 60) if a % 60 != 40 else a // 60
            if not any(m["day"] == d and m["a"] < 60 * cell + 100 and 60 * cell < m["b"] for m in staff_at[p["name"]]):
                p["availability"][f"{d}-{cell}"] = "Unavailable"
    # What the website's own tables ask for besides.
    state["faculties"] = [dict(name="Faculty")]
    state["departments"] = [dict(name=s, abbreviation=s, faculty="Faculty") for s in sorted({c["department"] for c in state["courses"]} | {"Z"})]
    state["buildings"] = [dict(name=b, campus=c) for b, c in dict(sorted((x["building"], x["campus"]) for x in state["classrooms"])).items()]
    for i, p in enumerate(state["instructors"]):
        p.update(faculty="Faculty", department=state["departments"][i % len(state["departments"])]["abbreviation"])
    state["exams"], state["examWindows"], shared = plan_exams(spec, r, courses, rooms)
    for old, new in zip((state["exams"], state["examWindows"], shared), plan_midterms(spec, r, courses, rooms, state)):
        old += new
    state["modelInputs"] = dict(
        university=dict(name=spec["name"], campus=campuses[0], days=[WEEK[d].title() for d in spec["days"]], rules=dict(spec["rules"])),
        course=dict(tables=dict(academic_blocks=blocks)), exam=dict(tables=dict(shared_students=shared)))
    return state


def plan_exams(spec, r, courses, rooms):
    """Finals with places: no shared room, student or group clash, and the daily limit of a group."""
    dates = [f"2027-01-{d:02d}" for d in range(4, 31) if not (d - 4) % 7 >= 6][: spec["exam_days"]]
    longest = max(spec["exam"])
    windows = [period(d, s, clock(at(s) + longest), workbookPeriod=True) for d in dates for s in spec["periods"]]
    limit = spec["rules"].get("exams_per_group_per_day", 2)
    used, sat, exams, shared = defaultdict(set), defaultdict(list), [], []
    for course, size, plan in courses:
        length = r.choice(spec["exam"])
        for w in r.sample(windows, len(windows)):
            a, b = at(w["start"]), at(w["start"]) + length
            if plan is not None and (len([1 for d, *_ in sat[plan] if d == w["date"]]) >= limit or any(d == w["date"] and a < y and x < b for d, x, y in sat[plan])):
                continue
            clash = {code for (d, x, y, code) in used["rooms"] if d == w["date"] and a < y and x < b}
            free, chosen, seats = sorted((x for x in rooms if x["room"] not in clash), key=lambda x: -x["capacity"]), [], 0
            for x in free:
                if seats < size:
                    chosen.append(x["room"])
                    seats += x["capacity"]
            if seats < size or len(chosen) > 4:
                continue
            used["rooms"] |= {(w["date"], a, b, code) for code in chosen}
            if plan is not None:
                sat[plan].append((w["date"], a, b))
            exams.append(exam(course, size, minutes=length, assistantCount=r.randint(0, 3), date=w["date"], start=w["start"], end=clock(b), classroom=chosen[0], extraRooms=chosen[1:],
                              **(dict(confirmedGroups=f"P{plan}") if plan is not None else {})))
            break
    by_plan = defaultdict(list)
    for course, size, plan in courses:
        if plan is not None and any(e["course"] == course for e in exams):
            by_plan[plan].append((course, size))
    for plan, members in by_plan.items():
        for i, (a, n) in enumerate(members):
            shared += [dict(exam_a=a, exam_b=b, shared_students=max(1, min(n, m) // 2), block=f"P{plan}", basis="synthetic") for b, m in members[i + 1:]]
    return exams, windows, shared


def plan_midterms(spec, r, courses, rooms, state):
    """One or two midterms a course on teaching days of the term, beside the classes, at any hour up to three hours after the last class."""
    rules, slots = spec["rules"], hours(spec)
    gap, limit, step = rules.get("midterm_gap_days", 21), rules.get("exams_per_group_per_day", 2), rules.get("block_minutes", 60)
    first, last = (dt.date.fromisoformat(d) for d in TERM)
    days = [d for i in range(21, (last - first).days - 13) if (d := first + dt.timedelta(i)).weekday() in spec["days"]]
    windows = [period(d.isoformat(), clock(slots[0][0]), clock(min(slots[-1][1] + 180, 1430)), "Midterm") for d in days]
    classes = [(m["day"], at(m["start"]), at(m["end"]), m["classroom"], c["code"]) for c in state["courses"] for s in c["sections"] + c["labs"] for m in [s, *s["additionalMeetings"]]]
    exams, sat, by_plan, length = [], defaultdict(list), defaultdict(list), min(spec["exam"])
    for course, size, plan in courses:
        mine = []
        for number in range(1, r.choice((1, 1, 2)) + 1):
            for _ in range(200):
                w = r.choice(windows)
                day, a = dt.date.fromisoformat(w["date"]), r.randrange(at(w["start"]), at(w["end"]) - length + 1, step)
                b = a + length
                busy = [(room_, code) for d, x, y, room_, code in classes if d == WEEK[day.weekday()] and a < y and x < b]
                busy += [(room_, "") for e in exams if e["date"] == w["date"] and a < at(e["end"]) and at(e["start"]) < b for room_ in [e["classroom"], *e["extraRooms"]]]
                if any(code == course for _, code in busy) or any(abs((day - d).days) < gap for d in mine):
                    continue
                if plan is not None and (sum(d == w["date"] for d, _, _ in sat[plan]) >= limit or any(d == w["date"] and a < y and x < b for d, x, y in sat[plan])):
                    continue
                free, chosen, seats = sorted((x for x in rooms if x["room"] not in {code for code, _ in busy}), key=lambda x: -x["capacity"]), [], 0
                for x in free:
                    if seats < size:
                        chosen.append(x["room"])
                        seats += x["capacity"]
                if seats < size or len(chosen) > 4:
                    continue
                name = f"{course} midterm {number}"
                exams.append(exam(course, size, "Midterm", length, sourceExam=name, number=number, date=w["date"], start=clock(a), end=clock(b), classroom=chosen[0], extraRooms=chosen[1:],
                                  **(dict(confirmedGroups=f"P{plan}") if plan is not None else {})))
                mine.append(day)
                if plan is not None:
                    sat[plan].append((w["date"], a, b))
                    by_plan[plan].append((name, size))
                break
    shared = [dict(exam_a=a, exam_b=b, shared_students=max(1, min(n, m) // 2), block=f"P{plan}", basis="synthetic")
              for plan, members in by_plan.items() for i, (a, n) in enumerate(members) for b, m in members[i + 1:]]
    return exams, windows, shared


def without_places(state):
    state = deepcopy(state)
    for c in state["courses"]:
        for s in c["sections"] + c["labs"]:
            for m in [s, *s["additionalMeetings"]]:
                m.update(day="", start="", end="", classroom="")
    for e in state["exams"]:
        for k in ("date", "start", "end", "classroom", "extraRooms"):
            e.pop(k, None)
    return state


def term(name, seed, scale=1.0, kind="feasible"):
    """(semester without places, why)."""
    state = without_places(planted(name, seed, scale, kind == "tight"))
    why = "placed by the generator"
    if kind == "empty":
        state.update(courses=[], exams=[])
        state["modelInputs"]["course"]["tables"]["academic_blocks"] = []
        state["modelInputs"]["exam"]["tables"]["shared_students"] = []
        why = "nothing to place"
    elif kind == "singleton":
        state["courses"] = state["courses"][:1]
        for k in ("sections", "labs"):
            state["courses"][0][k] = state["courses"][0][k][: k == "sections"]
        state["exams"] = state["exams"][:1]
        state["modelInputs"]["course"]["tables"]["academic_blocks"] = []
        state["modelInputs"]["exam"]["tables"]["shared_students"] = []
        why = "one class and one exam"
    elif kind == "infeasible":
        # One lead teacher gets one class more than the week has slots: at most one at a time, so one stays out.
        who = state["instructors"][0]
        state["courses"].append(dict(code="Z 1", name="Z 1", department="Z", patterns="", labs=[], distributions=[], scheduleStatus="On", sections=[]))
        for i in range(len(state["timeStructure"]) + 1):
            state["courses"][-1]["sections"].append(dict(name=f"Z 1.{i}", demand=5, instructor=f"{who['name']} {who['surname']}", teachingAssistant="", learningAssistant="", equipment="",
                                                         pattern="1", blocks=1, additionalMeetings=[], day="", start="", end="", classroom="", fixedTime=False))
        why = f"{len(state['timeStructure']) + 1} one-slot classes of one person in a week of {len(state['timeStructure'])} slots (pigeonhole)"
    return state, why


FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "src", "test", "universities.json")


def fixture():
    """A small timetable of each open university, for the tests of the website."""
    return json.dumps({name: planted(name, 1, 0.12) for name in SPECS if name not in HELD_OUT}, ensure_ascii=False, separators=(",", ":")) + "\n"


def main():
    if "--fixture" in sys.argv:
        with open(FIXTURE, "w", encoding="utf-8") as f:
            f.write(fixture())
        return
    from independent.checker import check_courses, check_exams

    for name in SPECS:
        for seed in range(2):
            state = planted(name, seed)
            rows = [s for c in state["courses"] for s in c["sections"] + c["labs"]]
            bad = check_courses(state, state, engine="team") + check_exams(state, state)
            print(json.dumps(dict(university=name, heldOut=name in HELD_OUT, seed=seed, classes=len(rows), meetings=sum(1 + len(s["additionalMeetings"]) for s in rows),
                                  exams=len(state["exams"]), rooms=len(state["classrooms"]), violationsOfThePlantedPlan=len(bad)), ensure_ascii=False))
            for v in bad[:4]:
                print("   ", v)


if __name__ == "__main__":
    import os

    sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    sys.stdout.reconfigure(encoding="utf-8")
    main()
