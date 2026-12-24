"""Independent quality evaluator: how good a timetable is, not whether it is allowed.

Like the feasibility checker, this file imports nothing from the project outside this folder. It
reads a finished website semester and measures it from the raw data, so that a mistake in the
solver's own score cannot hide here. Hard rules are the business of feasibility_checker.py and
exam_checker.py; a plan that breaks one is still measured.

* exam_quality(state, enrolment=None): students, grading, midterms, rooms and proctors of an exam plan.
  `enrolment` maps a student to the names of their exams. Without it, daily loads are measured on
  the confirmed student groups and on the course plans that the shared_students rows name.
* course_quality(state, before=None): preferences, soft rules and rooms of a course timetable.
* exam_score(quality, weights), course_score(quality, weights): one number, lower is better.
"""

import datetime
from collections import Counter, defaultdict
from itertools import combinations

from feasibility_checker import WEEK, _active_sections, _calendar, _hm, _rows, _Section

SHORT_BREAK = 60  # minutes: a shorter break between two exams (or two duties) is back to back
NOON = 12 * 60 + 40  # recitations and labs should not start earlier
EXAM_WEIGHTS = dict(unplaced=1000, same_day=5, next_day=1, back_to_back=3, grading=0.25, room=1, empty_seats=0.01, crowding=1, wrong_type=1,
                    same_week=0.5, week_load=2, missed_class=10)
COURSE_WEIGHTS = dict(unplaced=1000, moved=10, room_change=5, faculty_hour=3, morning_rec=2, instructor_pref=0.1,
                      empty_seats=0.01, order=1, samecode=1, spread_lec=0.5, spread_other=0.2)


def fairness(loads):
    """Jain's index (1 = everybody the same, 1/n = one person does it all) and the Gini index (0 = the same)."""
    n, total = len(loads), sum(loads)
    if not total:
        return dict(jain=None, gini=None)
    ranked = sorted(loads)
    return dict(jain=round(total * total / (n * sum(v * v for v in loads)), 4),
                gini=round(sum((2 * i - n + 1) * v for i, v in enumerate(ranked)) / (n * total), 4))


# ----------------------------------------------------------------------------------- exams
def _name(e):
    return e.get("sourceExam") or e["course"]


def _day(e):
    return datetime.date.fromisoformat(e["date"])


def _rooms_of(e):
    return [e["classroom"], *(e.get("extraRooms") or [])]


def _close(a, b):
    """Two sittings on one day with only a short break between them, whichever comes first."""
    if a["date"] != b["date"]:
        return False
    return 0 <= _hm(b["start"]) - _hm(a["end"]) < SHORT_BREAK or 0 <= _hm(a["start"]) - _hm(b["end"]) < SHORT_BREAK


def _overlap(a, b):
    return a["date"] == b["date"] and _hm(a["start"]) < _hm(b["end"]) and _hm(b["start"]) < _hm(a["end"])


def _daily_loads(members, sittings):
    """members: {student or cohort: names of exams}. Everything is counted per person and day."""
    days, tight, tight_pairs, clashes, count = Counter(), set(), 0, 0, 0
    for who, names in members.items():
        mine = [e for n in names for e in sittings.get(n, ())]
        count += bool(mine)
        by_day = defaultdict(list)
        for e in mine:
            by_day[e["date"]].append(e)
        for held in by_day.values():
            days[len(held)] += 1
            for a, b in combinations(held, 2):
                clashes += _overlap(a, b)
                if _close(a, b):
                    tight.add(who)
                    tight_pairs += 1
    return dict(count=count, days=dict(sorted(days.items())), most=max(days, default=0),
                twoOrMore=sum(n for k, n in days.items() if k >= 2), threeOrMore=sum(n for k, n in days.items() if k >= 3),
                backToBack=len(tight), backToBackPairs=tight_pairs, overlapPairs=clashes)


def exam_quality(state, enrolment=None):
    inputs = state.get("modelInputs") or {}
    tables = (inputs.get("exam") or {}).get("tables") or {}
    live = [e for e in state["exams"] if all(e.get(k) for k in ("date", "start", "end", "classroom"))]
    sittings = defaultdict(list)
    for e in live:
        sittings[_name(e)].append(e)

    shared = {}
    for r in tables.get("shared_students") or []:
        pair = frozenset((r["exam_a"], r["exam_b"]))
        if len(pair) == 2:
            shared[pair] = max(shared.get(pair, 0), r["shared_students"])
    out = dict(exams=len(state["exams"]), placed=len(live), unplaced=len(state["exams"]) - len(live),
               unplacedStudents=sum(e["demand"] for e in state["exams"]) - sum(e["demand"] for e in live),
               overlap=0, sameDay=0, backToBack=0, nextDay=0)
    for pair, n in shared.items():
        one, two = sorted(pair)
        for a in sittings[one]:
            for b in sittings[two]:
                gap = abs((_day(a) - _day(b)).days)
                if _overlap(a, b):
                    out["overlap"] += n
                elif gap == 0:
                    out["sameDay"] += n
                    out["backToBack"] += n * _close(a, b)
                out["nextDay"] += n * (gap == 1)

    groups, plans = defaultdict(set), defaultdict(set)
    for name, members in (inputs.get("confirmedExamGroups") or {}).items():
        for g in members:
            groups[str(g)].add(name)
    for e in state["exams"]:
        for g in str(e.get("confirmedGroups") or "").split(","):
            if g.strip():
                groups[g.strip()].add(_name(e))
    for r in tables.get("shared_students") or []:
        if r.get("block"):
            plans[r["block"]] |= {r["exam_a"], r["exam_b"]}
    out["groups"], out["cohorts"] = _daily_loads(groups, sittings), _daily_loads(plans, sittings)
    if enrolment is not None:
        out["students"] = _daily_loads(enrolment, sittings)

    # Grading can only start after the exam: papers of finals wait from the first day of the finals.
    # Midterms are to be spread over the term, so a late one costs nothing.
    finals = [e for e in live if e["type"] == "Final"]
    first = min([w["date"] for w in state["examWindows"] if w["type"] == "Final"] or [e["date"] for e in finals], default=None)
    out["gradingDelay"] = round(sum((e.get("gradingLoad") or 0) / 40 * (_day(e) - datetime.date.fromisoformat(first)).days for e in finals), 4)
    out["midterms"] = _midterms(state, live, shared, enrolment)
    out["rooms"] = _exam_rooms(state, tables, live)
    out["proctors"] = _proctors(state, live)
    return out


def _week_of(state):
    """The function that gives the first date of the university's week of an exam."""
    named = ((state.get("modelInputs") or {}).get("university") or {}).get("days") or ["Monday"]
    begins = WEEK.index(named[0].upper())
    return lambda e: _day(e) - datetime.timedelta(days=(_day(e).weekday() - begins) % 7)


def _midterms(state, live, shared, enrolment):
    """How midterms are spread over the weeks of the term, and the classes that students miss for them."""
    held, week_of = [e for e in live if e["type"] == "Midterm"], _week_of(state)
    weeks = Counter(week_of(e).isoformat() for e in held)
    on_date = Counter(e["date"] for e in held)
    # a pair on one date counts twice: the days of a week are to be filled evenly too
    pairs = sum(n * (n - 1) // 2 for n in [*weeks.values(), *on_date.values()])
    same_week = sum(shared.get(frozenset((_name(a), _name(b))), 0) for a, b in combinations(held, 2) if week_of(a) == week_of(b))
    out = dict(placed=len(held), weeks=dict(sorted(weeks.items())), most=max(weeks.values(), default=0),
               weekPairs=pairs, sameWeek=same_week, missedClass=_missed_classes(state, held, shared))
    if enrolment is not None:  # known students: how many have a week with two midterms or more
        when = defaultdict(list)
        for e in held:
            when[_name(e)].append(week_of(e))
        out["studentsWithTwoInAWeek"] = sum(max(Counter(w for n in set(names) for w in when.get(n, ())).values(), default=0) > 1
                                            for names in enrolment.values())
    return out


def _missed_classes(state, held, shared):
    """Shared students of each midterm and each other course whose only lecture meets during it."""
    if not held:
        return 0
    emails = {f"{p['name']} {p['surname']}": p["email"] for p in state["instructors"]}
    lectures, exam_names = defaultdict(list), defaultdict(set)
    for course, kind, row in _active_sections(state):
        sec = _Section(course, kind, row, emails, defaultdict(set))
        if sec.lecture and any(m.get("day") for m in _rows(row)):
            lectures[sec.course].append([(WEEK.index(m["day"]), _hm(m["start"]), _hm(m["end"]), _calendar(sec, WEEK.index(m["day"])))
                                         for m in _rows(row) if m.get("day") and m.get("start") and m.get("end")])
    for e in state["exams"]:
        exam_names[e["course"]].add(_name(e))
    total = 0
    for code, placed in lectures.items():
        if len(placed) != 1:
            continue  # the students can be in another lecture of the course
        for e in held:
            students = max((shared.get(frozenset((_name(e), n)), 0) for n in exam_names[code]), default=0)
            if code != e["course"] and students and any(
                    day == _day(e).weekday() and lo < _hm(e["end"]) and _hm(e["start"]) < hi and (dates is None or _day(e) in dates)
                    for day, lo, hi, dates in placed[0]):
                total += students
    return total


def _exam_rooms(state, tables, live):
    rooms = {r["code"]: r for r in state["classrooms"]}
    seats = {c: r["examCapacity"] if isinstance(r.get("examCapacity"), int) else r["capacity"] for c, r in rooms.items()}
    usable = sorted(seats[c] for c, r in rooms.items() if seats[c] > 0 and (not tables.get("exam_rooms") or isinstance(r.get("examCapacity"), int)))
    booked = empty = avoidable = other_type = 0
    for e in live:
        used = _rooms_of(e)
        have = sum(seats.get(c, 0) for c in used)
        spare = max(0, have - e["demand"])
        # the smallest room that would do, in use at that hour or not: a lower bound of the waste
        best = next((s - e["demand"] for s in usable if s >= e["demand"]), None)
        booked += have
        empty += spare
        avoidable += max(0, spare - best) if best is not None else 0
        want = e.get("preferredClassroomType")
        other_type += sum(bool(want and rooms[c]["type"] != want) for c in used if c in rooms)
    bookings = sum(len(_rooms_of(e)) for e in live)
    # Rooms in use at the start of each exam: every one of them needs somebody at that hour.
    at_once = max((sum(len(_rooms_of(o)) for o in live if o is e or o["date"] == e["date"] and _hm(o["start"]) <= _hm(e["start"]) < _hm(o["end"])) for e in live), default=0)
    pairs = sum(len(_rooms_of(a)) * len(_rooms_of(b)) for a, b in combinations(live, 2) if _overlap(a, b))
    return dict(bookings=bookings, atOnce=at_once, roomPairs=pairs, extraRooms=bookings - len(live), emptySeats=empty, avoidableSeats=avoidable,
                seatUse=round((booked - empty) / booked, 4) if booked else None, otherType=other_type)


def _proctors(state, live):
    duties, needed, named = defaultdict(list), 0, 0
    for e in live:
        by_room = {d.get("room"): d.get("staff") for d in e.get("roomDetails") or []}
        watching = [e.get("invigilator"), *(by_room.get(c) for c in _rooms_of(e)[1:])]
        needed += len(watching)
        for p in filter(None, watching):
            named += 1
            duties[p].append(e)
    everybody = {p["email"] for p in state["instructors"]} | set(duties)
    loads = [len(duties.get(p, ())) for p in everybody]
    hours = [sum(_hm(e["end"]) - _hm(e["start"]) for e in duties.get(p, ())) / 60 for p in everybody]
    pairs = [(a, b) for held in duties.values() for a, b in combinations(held, 2)]
    return dict(needed=needed, unassigned=needed - named, people=len(everybody), most=max(loads, default=0), least=min(loads, default=0),
                spread=max(loads, default=0) - min(loads, default=0), mostHours=round(max(hours, default=0), 2),
                backToBack=sum(_close(a, b) for a, b in pairs), overlap=sum(_overlap(a, b) for a, b in pairs), **fairness(loads))


def exam_score(q, weights=None):
    w = dict(EXAM_WEIGHTS, **(weights or {}))
    return (w["unplaced"] * q["unplaced"] + (w["same_day"] * q["sameDay"] + w["next_day"] * q["nextDay"] + w["back_to_back"] * q["backToBack"]) / 100
            + w["grading"] * q["gradingDelay"] + w["room"] * q["rooms"]["bookings"] + w["empty_seats"] * q["rooms"]["emptySeats"]
            + w["crowding"] * q["rooms"]["roomPairs"] / 100 + w["wrong_type"] * q["rooms"]["otherType"]
            + (w["same_week"] * q["midterms"]["sameWeek"] + w["week_load"] * q["midterms"]["weekPairs"] + w["missed_class"] * q["midterms"]["missedClass"]) / 100)


# ----------------------------------------------------------------------------------- courses
def _chains(rows):
    """Courses and everything they build on, however far back."""
    needs = defaultdict(set)
    for r in rows:
        needs[r["course"]].add(r["prerequisite"])
    out = set()
    for course in list(needs):
        seen, todo = set(), [course]
        while todo:
            for p in needs.get(todo.pop(), ()):
                if p not in seen:
                    seen.add(p)
                    todo.append(p)
        out |= {frozenset((course, p)) for p in seen}
    return out


def course_quality(state, before=None, assistants_teach=False):
    """assistants_teach: the site's setting that the lead of a lab is not in the room."""
    tables = ((state.get("modelInputs") or {}).get("course") or {}).get("tables") or {}
    starts = sorted({_hm(s["start"]) for s in state["timeStructure"]})
    grid = {(r["day"], r["slot"]): _hm(r["label"].split("-")[0]) for r in tables.get("time_grid") or [] if r.get("label")}
    at = lambda day, slot: grid.get((day, slot), starts[slot] if 0 <= slot < len(starts) else None)

    emails, by_code = {}, {}
    for p in state["instructors"]:
        full = f"{p['name']} {p['surname']}"
        emails[full] = p["email"]
        for code in (p["email"].split("@")[0].upper(), full, p["name"], p.get("code")):
            if code:
                by_code[str(code)] = p["email"]
    wishes = defaultdict(float)
    for r in tables.get("instructor_preferences") or []:
        if str(r["instructor"]) in by_code:
            wishes[by_code[str(r["instructor"])], r["day"], at(r["day"], r["slot"])] += r["penalty"]
    meetings_of_faculty = {(r["faculty"], r["day"], at(r["day"], r["slot"])) for r in tables.get("faculty_hours") or []}

    rooms = {r["code"]: r for r in state["classrooms"]}
    types = {t["name"] for t in state["classroomTypes"]}
    out = dict(sections=0, placed=0, unplaced=0, morning=0, facultyHours=0, beforeLecture=0, sameCode=0, spreadLecture=0, spreadOther=0)
    points, other_points, bad_meetings = defaultdict(float), 0, 0
    have = used = empty = avoidable = count = 0
    held, spans, info = defaultdict(set), defaultdict(list), {}
    for course, kind, row in _active_sections(state):
        sec = _Section(course, kind, row, emails, defaultdict(set), assistants_teach)
        out["sections"] += 1
        placed = [m for m in _rows(row) if m.get("day") and m.get("start") and m.get("end")]
        out["placed"] += bool(placed) and len(placed) == len(_rows(row)) and all(m.get("classroom") for m in placed)
        activity = "lecture" if sec.lecture else str(row.get("activityType") or row.get("sourceType") or "Lab").strip().lower()
        info[sec.name] = (sec.course, activity)
        for m in placed:
            lo, hi, day = _hm(m["start"]), _hm(m["end"]), WEEK.index(m["day"])
            hours = [s for s in starts if lo <= s < hi]
            short = m["day"].title()[:3]
            held[sec.name] |= {(day, h) for h in hours}
            spans[sec.name].append((day * 1440 + lo, day * 1440 + hi))
            out["morning"] += not sec.lecture and lo < NOON
            out["facultyHours"] += sum((course.get("faculty") or row.get("faculty"), short, h) in meetings_of_faculty for h in hours)
            asked = {p: sum(wishes.get((p, short, h), 0) for h in hours) for p in sec.staff}
            if sec.lecture:
                bad_meetings += any(asked.values())
                for p, n in asked.items():
                    points[p] += n
            else:
                other_points += sum(asked.values())
            room = rooms.get(m.get("classroom"))
            if room:
                fits = [r["capacity"] for r in rooms.values() if r["capacity"] >= sec.demand and (sec.room_type not in types or r["type"] == sec.room_type)
                        and sec.equipment <= {e for e in str(r.get("equipment") or "").split(";") if e}]
                spare = max(0, room["capacity"] - sec.demand)
                count += 1
                have += room["capacity"] * len(hours)
                used += min(room["capacity"], sec.demand) * len(hours)
                empty += spare * len(hours)
                avoidable += max(0, spare - (min(fits) - sec.demand)) * len(hours) if fits else 0
    out["unplaced"] = out["sections"] - out["placed"]
    out["preferences"] = dict(points=sum(points.values()), otherPoints=other_points, meetings=bad_meetings, people=sum(v > 0 for v in points.values()),
                              askedPeople=len({w[0] for w in wishes}), worst=max(points.values(), default=0))
    out["rooms"] = dict(meetings=count, emptySeatHours=empty, avoidableSeatHours=avoidable, seatUse=round(used / have, 4) if have else None)

    # Lectures of one department at one hour, except a course and what it builds on.
    related = _chains(tables.get("prerequisites") or [])
    lectures = [n for n, (_, kind) in info.items() if kind == "lecture"]
    for a, b in combinations(lectures, 2):
        x, y = info[a][0], info[b][0]
        if x != y and x.split()[0] == y.split()[0] and frozenset((x, y)) not in related:
            out["sameCode"] += len(held[a] & held[b])
    together = Counter((info[n], cell) for n, cells in held.items() for cell in cells)
    for ((_, kind), _), n in together.items():
        out["spreadLecture" if kind == "lecture" else "spreadOther"] += n - 1
    skip = {r["course"] for name in ("order_exceptions", "order_required") for r in tables.get(name) or []}
    by_course = defaultdict(list)
    for n in lectures:
        by_course[info[n][0]].append(n)
    for n, (course, kind) in info.items():
        if kind in ("recitation", "lab") and course not in skip:
            out["beforeLecture"] += sum(bool(spans[l]) and any(all(end > lo for _, end in spans[l]) for lo, _ in spans[n]) for l in by_course[course])

    if before is not None:
        was = {row["name"]: _rows(row) for _, _, row in _active_sections(before)}
        out["moved"] = out["roomChanged"] = 0
        for _, _, row in _active_sections(state):
            for new, old in zip(_rows(row), was.get(row["name"], ())):
                if old.get("day") and new.get("day"):
                    out["moved"] += (old["day"], old["start"]) != (new["day"], new["start"])
                    out["roomChanged"] += bool(old.get("classroom")) and old["classroom"] != new.get("classroom")
    return out


def course_score(q, weights=None):
    w = dict(COURSE_WEIGHTS, **(weights or {}))
    return (w["unplaced"] * q["unplaced"] + w["moved"] * q.get("moved", 0) + w["room_change"] * q.get("roomChanged", 0)
            + w["faculty_hour"] * q["facultyHours"] + w["morning_rec"] * q["morning"] + w["instructor_pref"] * q["preferences"]["points"]
            + w["empty_seats"] * q["rooms"]["emptySeatHours"] + w["order"] * q["beforeLecture"] + w["samecode"] * q["sameCode"]
            + w["spread_lec"] * q["spreadLecture"] + w["spread_other"] * q["spreadOther"])
