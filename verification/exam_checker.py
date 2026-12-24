"""Independent feasibility checker and exact search for exam timetables.

Like feasibility_checker.py, this file imports nothing from the project outside this folder.
The rules come from docs/LOCAL_IMPLEMENTATION.md (X1-X7) and the site's Help and Exams pages; those of
midterms from docs/MODEL_SPEC.md (E9, E14, E15).

* plan_problems(state, settings): everything wrong with the placed exams of a semester.
* check_exams(before, after, settings): the violations of an exam run (empty = feasible). Exams that a
  run must leave where they are may keep the problems they already had.
* all_exams_fit(state, settings): exact answer for small instances, by trying everything.
"""

import datetime
from collections import defaultdict
from itertools import combinations

from feasibility_checker import WEEK, Violation, _active_sections, _calendar, _closed_minutes, _hm, _rows, _Section

ASSIGNED = {"date", "start", "end", "classroom", "extraRooms", "roomDetails"}


def _name(exam):
    return exam.get("sourceExam") or exam["course"]


def _rooms_of(exam):
    return [exam["classroom"], *(exam.get("extraRooms") or [])] if exam.get("classroom") else []


def _watching(exam):
    named = [exam.get("invigilator")] + [d.get("staff") for d in exam.get("roomDetails") or []]
    return [p for p in named if p]


def _spot(exam):
    """Where an exam is: what a run may not change when it has to leave the exam alone."""
    return tuple(exam.get(k) or "" for k in ("date", "start", "end", "classroom")), frozenset(exam.get("extraRooms") or [])


def _left_alone(exam, settings):
    """A run for one type of exam does not touch the other type."""
    return settings.get("examType") in ("Final", "Midterm") and exam["type"] != settings["examType"]


def _number(value):
    return None if value in (None, "") else float(value)


class _Rules:
    """Everything of the semester that decides whether one or two sittings are allowed."""

    def __init__(self, state, settings):
        self.state, self.settings = state, settings
        info = (state.get("modelInputs") or {}).get("exam") or {}
        tables = info.get("tables") or {}
        self.rooms = {r["code"]: r for r in state["classrooms"]}
        self.listed = bool(tables.get("exam_rooms"))
        hourly = any(s["start"].endswith(":40") for s in state["timeStructure"])
        self.closed_rooms = {c: _closed_minutes(r, hourly) for c, r in self.rooms.items()}
        self.closed_people = {p["email"]: _closed_minutes(p, hourly) for p in state["instructors"]}
        self.shared = {frozenset((r["exam_a"], r["exam_b"])) for r in tables.get("shared_students") or [] if r["shared_students"] > 0}
        self.groups = defaultdict(set)
        for name, members in ((state.get("modelInputs") or {}).get("confirmedExamGroups") or {}).items():
            self.groups[name] |= set(members)
        for e in state["exams"]:
            self.groups[_name(e)] |= {g.strip() for g in (e.get("confirmedGroups") or "").split(",") if g.strip()}
        self.deadline = settings.get("gradingDeadline") or info.get("gradingDeadline")
        own = _number(settings.get("maxGradingLoad"))  # 0: no limit in this run
        self.most_load = _number(info.get("maxGradingLoad")) if own is None else own
        rules = ((state.get("modelInputs") or {}).get("university") or {}).get("rules") or {}
        gap, most = _number(rules.get("midterm_gap_days")), _number(rules.get("exams_per_group_per_day"))
        self.midterm_gap, self.most_a_day = 21 if gap is None else gap, 2 if most is None else most
        self.classes = []
        emails = {f"{p['name']} {p['surname']}": p["email"] for p in state["instructors"]}
        for course, kind, row in _active_sections(state):
            sec = _Section(course, kind, row, emails, defaultdict(set))
            staff = sec.staff | {emails.get(row.get("instructor"))} - {None}  # also a lead who only coordinates
            for m in _rows(row):
                if m.get("day") and m.get("start"):
                    day = WEEK.index(m["day"])
                    self.classes.append((sec, day, _hm(m["start"]), _hm(m["end"]), m.get("classroom"), _calendar(sec, day), staff))

    def seats(self, code):
        room = self.rooms[code]
        return room["examCapacity"] if isinstance(room.get("examCapacity"), int) else room["capacity"]

    def grading(self, exam):
        """The reason why a final this late cannot be graded in time, or None."""
        if exam["type"] != "Final":
            return None
        helpers = _number(exam.get("taCount"))
        helpers = _number(exam.get("assistantCount")) if helpers is None else helpers
        least = _number(exam.get("minGradingDays")) or 0
        if self.deadline:
            days = (datetime.date.fromisoformat(self.deadline) - datetime.date.fromisoformat(exam["date"])).days
            if days < least:
                return f"{days} grading days instead of {least:g}"
        elif least:
            days = least
        else:
            return None  # neither a deadline nor a number of days: there is no load to measure
        if self.most_load and helpers and exam["demand"]:
            if days <= 0 or exam["demand"] / (helpers * days) > self.most_load + 1e-9:
                return f"{exam['demand']} papers for {helpers:g} assistants in {days:g} days"
        return None

    def alone(self, e):
        """Violations of one sitting by itself, as (code, text)."""
        name, out = _name(e), []
        day = datetime.date.fromisoformat(e["date"]).weekday()
        lo, hi = _hm(e["start"]), _hm(e["end"])
        booked = _rooms_of(e)
        if hi - lo != e["duration"]:
            out.append(("exam-length", f"{name} takes {hi - lo} minutes instead of {e['duration']}"))
        fits = [w for w in self.state["examWindows"] if w["type"] == e["type"] and w["date"] == e["date"]
                and _hm(w["start"]) <= lo and hi <= _hm(w["end"])
                and (lo == _hm(w["start"]) or not (w.get("workbookPeriod") or w.get("officialPeriod")))]
        if not fits:
            out.append(("exam-period", f"{name} on {e['date']} {e['start']} is in no {e['type']} period"))
        if not booked or len(set(booked)) != len(booked):
            out.append(("exam-rooms", f"{name} has no room, or one twice: {booked}"))
        known = [r for r in dict.fromkeys(booked) if r in self.rooms]
        if len(known) != len(set(booked)):
            out.append(("exam-rooms", f"{name} is in an unknown room"))
        if sum(self.seats(r) for r in known) < e["demand"]:
            out.append(("exam-seats", f"{name}: {e['demand']} students in {known}"))
        closed_counts = not self.settings.get("ignoreUnavailability")
        if closed_counts and any(not self.closed_rooms[r][day].isdisjoint(range(lo, hi)) for r in known):
            out.append(("exam-room-closed", f"{name}: a room is unavailable"))
        people = _watching(e)
        if len(set(people)) != len(people):
            out.append(("exam-proctor", f"{name}: one proctor in two rooms"))
        if {d.get("room") for d in e.get("roomDetails") or []} - set(booked):
            out.append(("exam-proctor", f"{name}: a proctor for a room that is not used"))
        if closed_counts and any(not self.closed_people.get(p, defaultdict(set))[day].isdisjoint(range(lo, hi)) for p in people):
            out.append(("exam-proctor", f"{name}: a proctor is unavailable"))
        late = self.grading(e)
        if late:
            out.append(("exam-grading", f"{name}: {late}"))
        date = datetime.date.fromisoformat(e["date"])
        # Midterms are held while classes go on, so the setting is about finals only.
        beside = e["type"] == "Midterm" or self.settings.get("avoidTeaching", True)
        for sec, d, start, end, room, dates, staff in self.classes if beside else ():
            if d == day and start < hi and lo < end and (dates is None or date in dates):
                if sec.course == e["course"] or room in booked or staff & set(people):
                    out.append(("exam-teaching", f"{name} meets the class {sec.name}"))
        return out

    def together(self, a, b):
        """Violations of two sittings, as (code, text)."""
        if a["type"] == b["type"] == "Midterm" and a["course"] == b["course"]:
            apart = abs((datetime.date.fromisoformat(a["date"]) - datetime.date.fromisoformat(b["date"])).days)
            if apart < self.midterm_gap:
                return [("exam-midterm-gap", f"{_name(a)} on {a['date']} and {_name(b)} on {b['date']} are {apart} days apart, at least {self.midterm_gap:g} are needed"),
                        *self.at_once(a, b)]
        return self.at_once(a, b)

    def at_once(self, a, b):
        """Violations of two sittings that overlap."""
        if a["date"] != b["date"] or _hm(a["start"]) >= _hm(b["end"]) or _hm(b["start"]) >= _hm(a["end"]):
            return []
        x, y = _name(a), _name(b)
        out = []
        if set(_rooms_of(a)) & set(_rooms_of(b)):
            out.append(("exam-room-clash", f"{x} and {y} share a room"))
        if a["course"] == b["course"]:
            out.append(("exam-students", f"{x} and {y} are exams of one course at one time"))
        if frozenset((x, y)) in self.shared or self.groups[x] & self.groups[y]:
            out.append(("exam-students", f"{x} and {y} have students in common"))
        if set(_watching(a)) & set(_watching(b)):
            out.append(("exam-proctor", f"{x} and {y} have one proctor"))
        return out

    def busy_days(self, exams):
        count = defaultdict(int)
        for e in exams:
            for g in self.groups[_name(e)]:
                count[g, e["date"]] += 1
        return [("exam-daily", f"{g} has {n} exams on {d}") for (g, d), n in count.items() if n > self.most_a_day]


def check_exams(before, after, settings=None, claimed=None):
    settings, out = settings or {}, []
    found = lambda code, text: out.append(Violation(code, text))
    for key in before:
        if key != "exams" and before[key] != after.get(key):
            found("changed-input", f"the run changed '{key}'")
    if [_name(e) for e in before["exams"]] != [_name(e) for e in after["exams"]]:
        found("changed-input", "the run added, removed or reordered exams")
    for old, new in zip(before["exams"], after["exams"]):
        for key in (old.keys() | new.keys()) - ASSIGNED:
            if old.get(key) != new.get(key):
                found("changed-input", f"{_name(new)}: the run changed '{key}'")
        if old.get("date") and old.get("classroom") and not settings.get("reschedule"):
            if any((old.get(k) or "") != (new.get(k) or "") for k in ("date", "start", "end", "classroom")) or \
                    set(old.get("extraRooms") or []) != set(new.get("extraRooms") or []):
                found("exam-moved", f"{_name(new)} had a place and was moved")
        if _left_alone(old, settings) and _spot(old) != _spot(new):
            found("exam-other-type", f"{_name(new)} is a {old['type']} and was changed by a run for {settings['examType']} exams")
    # placed exams that stay may keep their old problems
    stay = [e for e in before["exams"] if not settings.get("reschedule") or _left_alone(e, settings)]
    known = plan_problems(dict(before, exams=stay), settings)
    for code, text in plan_problems(after, settings) - known:
        found(code, text)
    live = [e for e in after["exams"] if all(e.get(k) for k in ("date", "start", "end", "classroom"))]
    if claimed:
        truth = dict(exams=len(after["exams"]), placed=len(live), unplaced=len(after["exams"]) - len(live),
                     multiRoom=sum(len(_rooms_of(e)) > 1 for e in live), roomBookings=sum(len(_rooms_of(e)) for e in live))
        waiting = sum(not e.get("date") and not _left_alone(e, settings) for e in after["exams"])
        for key, value in truth.items():
            if key == "unplaced" and claimed.get(key) == waiting:
                continue  # exams of the other type need not be reported
            if key in claimed and claimed[key] != value:
                found("metrics", f"the run reports {key}={claimed[key]}, the timetable has {value}")
    return out


def plan_problems(state, settings):
    """Every (code, text) that is wrong with the placed exams of one semester."""
    rules, live, out = _Rules(state, settings), [], set()
    for e in state["exams"]:
        filled = [bool(e.get(k)) for k in ("date", "start", "end", "classroom")]
        if all(filled):
            live.append(e)
            out |= set(rules.alone(e))
        elif any(filled):
            out.add(("exam-partial", f"{_name(e)} is only partly placed"))
    for a, b in combinations(live, 2):
        out |= set(rules.together(a, b))
    return out | set(rules.busy_days(live))


class GaveUp(Exception):
    pass


def all_exams_fit(state, settings=None, limit=300_000):
    """True when every exam can be placed at once. Starts are tried every 15 minutes."""
    settings = settings or {}
    rules, choices, nodes = _Rules(state, settings), [], [0]
    usable = [c for c, r in rules.rooms.items() if rules.seats(c) > 0 and (not rules.listed or isinstance(r.get("examCapacity"), int))]
    for exam in state["exams"]:
        kept = _left_alone(exam, settings)
        if exam.get("date") and exam.get("classroom") and (kept or not settings.get("reschedule")):
            choices.append([exam])
            continue
        if kept:
            continue  # it stays without a place
        mine = []
        for w in state["examWindows"]:
            if w["type"] != exam["type"]:
                continue
            starts = range(_hm(w["start"]), _hm(w["end"]) - exam["duration"] + 1, 15)
            for lo in starts[:1] if w.get("workbookPeriod") or w.get("officialPeriod") else starts:
                hi = lo + exam["duration"]
                for n in range(1, len(usable) + 1):
                    for some in combinations(usable, n):
                        if sum(map(rules.seats, some)) < exam["demand"] or n > 1 and any(
                                sum(rules.seats(r) for r in some if r != x) >= exam["demand"] for x in some):
                            continue  # too few seats, or a room too many
                        e = dict(exam, date=w["date"], start=f"{lo // 60:02d}:{lo % 60:02d}", end=f"{hi // 60:02d}:{hi % 60:02d}",
                                 classroom=some[0], extraRooms=list(some[1:]), roomDetails=[])
                        if not rules.alone(e):
                            mine.append(e)
        choices.append(mine)
    choices.sort(key=len)

    def go(i, chosen):
        nodes[0] += 1
        if nodes[0] > limit:
            raise GaveUp
        if i == len(choices):
            return True
        return any(not any(rules.together(e, o) for o in chosen) and not rules.busy_days([*chosen, e]) and go(i + 1, [*chosen, e])
                   for e in choices[i])

    return go(0, [])
