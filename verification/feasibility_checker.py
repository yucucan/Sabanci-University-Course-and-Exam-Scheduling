"""Independent feasibility checker for course timetables.

This file must not import anything from the project (test_verification.py enforces it): it is
written from the documented rules (model/README.md, docs/LOCAL_IMPLEMENTATION.md), so that a
mistake in the solver, its adapter or prototype/semester_check.py is not repeated here.

Two entry points, both returning a list of violations (empty = feasible):

* check_workspace(before, after, unplaced_ok=True): a website run (site_settings=True: with the
  settings of the Create timetable button, where assistants teach the labs and one person may
  teach as many lectures of a course at once as the published timetable shows). `before` is the semester
  that was sent to the solver, `after` the candidate it returned.
* check_kept(before, after): what a run that keeps the timetable (fill, fix) moved without need.
* check_tables(tables, timetable): the team model alone. `tables` maps a sheet name to a list
  of rows, `timetable` is a list of dicts(section, meeting (from 1), day, start_slot, room).

objective(tables, timetable) recomputes the team model's weighted cost.
"""

import datetime
from collections import defaultdict

WEEK = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")
WORKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri")
MODEL_WEIGHTS = dict(moved=10, room=5, fac=3, morning=2, pref=0.1, empty=0.01, order=1,
                     samecode=1, spread_lec=0.5, spread_other=0.2, soft_block=1)


class Violation(str):
    """A readable message that also carries the rule's short code."""

    def __new__(cls, code, text):
        self = super().__new__(cls, f"[{code}] {text}")
        self.code = code
        return self


# ---------------------------------------------------------------------------------------------
# Website workspaces
# ---------------------------------------------------------------------------------------------
def _hm(text):
    h, m = str(text).split(":")
    return int(h) * 60 + int(m)


class _Meeting:
    __slots__ = ("sec", "part", "day", "lo", "hi", "room", "dates")


class _Section:
    def __init__(self, course, kind, row, name_to_email, blocks_of, lab_assistants=False):
        self.row, self.course, self.kind = row, course["code"], kind
        self.name = row["name"]
        self.lecture = kind == "sections"
        self.demand = row["demand"]
        self.pool = row.get("staffPolicy") == "Team-Taught Pool"
        assistants = [row.get("teachingAssistant"), row.get("learningAssistant")]
        lead = name_to_email.get(row.get("instructor"))
        lead_absent = row.get("staffPolicy") == "Coordinator Only" or lab_assistants and not self.lecture
        listed = assistants if lead_absent else [lead, *assistants]
        self.staff = {p for p in listed if p}
        self.has_staff = bool(self.staff or lead)
        self.equipment = {e for e in str(row.get("equipment") or "").split(";") if e}
        self.room_type = (course.get("classRequirements") or "") if self.lecture else ""
        self.blocks = set()
        for code in {course["code"], *str(row.get("codes") or "").split("/")}:
            self.blocks |= blocks_of.get(code.strip(), set())
        siblings = course[kind]
        if self.lecture:
            self.required = len(siblings) == 1
        else:
            def activity(r):
                return str(r.get("activityType") or r.get("sourceType") or "Lab").strip().lower()

            self.activity = activity(row)
            self.required = [activity(r) for r in siblings].count(self.activity) == 1
        self.first = row.get("fromDate") or course.get("fromDate")
        self.last = row.get("toDate") or course.get("toDate")
        self.anchor = row.get("weekAnchor") if row.get("scheduleType") == "Biweekly" else None
        self.meetings = []


def _rows(record):
    return [record] + list(record.get("additionalMeetings") or [])


def _active_sections(state):
    for course in state["courses"]:
        if course.get("scheduleStatus") != "Off":
            for kind in ("sections", "labs"):
                for row in course[kind]:
                    yield course, kind, row


def _calendar(section, weekday):
    """The set of dates a weekly (or biweekly) meeting happens on; None = every week."""
    if not (section.first or section.last or section.anchor):
        return None
    # An open end is cut one year from the known end: long enough for any two terms to meet.
    lo = datetime.date.fromisoformat(section.first) if section.first else None
    hi = datetime.date.fromisoformat(section.last) if section.last else None
    anchor = datetime.date.fromisoformat(section.anchor) if section.anchor else None
    base = lo or hi or anchor
    lo = lo or base - datetime.timedelta(days=366)
    hi = hi or base + datetime.timedelta(days=366)
    day = lo + datetime.timedelta(days=(weekday - lo.weekday()) % 7)
    out = set()
    while day <= hi:
        if anchor is None:
            out.add(day)
        else:
            monday = day - datetime.timedelta(days=day.weekday())
            origin = anchor - datetime.timedelta(days=anchor.weekday())
            if ((monday - origin).days // 7) % 2 == 0:
                out.add(day)
        day += datetime.timedelta(days=7)
    return out


def _share_date(a, b):
    if a.dates is None and b.dates is None:
        return True
    if a.dates is None:
        return bool(b.dates)
    if b.dates is None:
        return bool(a.dates)
    return not a.dates.isdisjoint(b.dates)


def _share_week(a, b):
    """For rules that compare different days: do the two sections ever run in the same week?"""
    if a.dates is None or b.dates is None:
        return bool(a.dates is None or a.dates) and bool(b.dates is None or b.dates)
    weeks = {d.isocalendar()[:2] for d in a.dates}
    return any(d.isocalendar()[:2] in weeks for d in b.dates)


def _share_term(a, b):
    """Whether the dates of two sections have a day in common (an open end has no limit)."""
    return max(a.first or "", b.first or "") <= min(a.last or "9999", b.last or "9999")


def _teaching_chains(state):
    """{weekday: {start minute: {number of blocks: end minute}}} of back-to-back blocks."""
    by_day = defaultdict(set)
    for slot in state["timeStructure"]:
        by_day[slot["day"].upper()].add((_hm(slot["start"]), _hm(slot["end"])))
    chains = {}
    for day, slots in by_day.items():
        table = chains.setdefault(day, defaultdict(dict))
        follow = defaultdict(list)
        for lo, hi in slots:
            for lo2, hi2 in slots:
                if 0 <= lo2 - hi <= 10:
                    follow[lo, hi].append((lo2, hi2))
        for lo, hi in slots:
            reach, n = {(lo, hi)}, 1
            while reach:
                table[lo].setdefault(n, set()).update(e for _, e in reach)
                reach = {nxt for cur in reach for nxt in follow[cur]}
                n += 1
    return chains


def _closed_minutes(resource, sabanci_clock):
    """{weekday number: set of minutes} marked Unavailable (cells are 'weekday-hour')."""
    out = defaultdict(set)
    for cell, value in (resource.get("availability") or {}).items():
        if value == "Unavailable":
            day, hour = map(int, cell.split("-"))
            lo = hour * 60 + (40 if sabanci_clock else 0)
            out[day].update(range(lo, lo + (50 if sabanci_clock else 60)))
    return out


def _travel_minutes(state, a, b):
    def longest(table, *pairs):
        return max((r["minutes"] for r in state.get(table) or [] if (r["from"], r["to"]) in pairs), default=0)

    x, y = a["building"], b["building"]
    p, q = a.get("campus"), b.get("campus")
    need = longest("buildingTravel", (x, y), (y, x)) if x != y else 0
    if p != q:
        need = max(need, longest("campusTravel", (p, q), (q, p)), longest("campusBuildingTravel", (p, y), (q, x)))
    return need


def _input_lengths(course, row, sabanci_blocks=60):
    """The number of blocks each meeting must have, or None when the input does not say."""
    out = []
    pattern = str(row.get("pattern") or course.get("patterns") or "").split(",")[0].split("+")
    pattern = [int(v) for v in pattern if v.strip().isdigit()]
    rows = _rows(row)
    for i, m in enumerate(rows):
        if m.get("blocks"):
            out.append(m["blocks"])
        elif m.get("start") and m.get("end"):
            out.append(max(1, round((_hm(m["end"]) - _hm(m["start"]) + 10) / sabanci_blocks)))
        elif i < len(pattern):
            out.append(pattern[i])
        else:
            return None
    if not any(m.get("day") or m.get("blocks") for m in rows) and len(pattern) > len(rows):
        return pattern  # nothing placed yet: the pattern (2+1) decides the number of meetings
    return out


PLACEMENT_FIELDS = {"day", "start", "end", "classroom", "blocks", "additionalMeetings"}


def _block_seats(tables, sections, found):
    """The team model's rule for two courses of a block, at least one with several lectures: the block's
    students in a lecture find enough of the block's seats in the other course at hours without a clash.
    The seats come from block_enrollment, else the smallest course's students are spread by enrollment."""
    members = defaultdict(list)
    for row in tables.get("academic_blocks") or []:
        members[row["block"]].append(row["course"])
    given = {(r["block"], r["section"]): int(r["students"]) for r in tables.get("block_enrollment") or []}
    lectures = defaultdict(list)
    for s in sections:
        if s.lecture:
            lectures[s.course].append(s)

    def meets(a, b):
        return any(x.day == y.day and x.lo < y.hi and y.lo < x.hi and _share_date(x, y) for x in a.meetings for y in b.meetings)

    for block, codes in members.items():
        here = {c: [s for s in lectures[c] if s.meetings] for c in dict.fromkeys(codes)}
        here = {c: v for c, v in here.items() if v}
        if len(here) < 2:
            continue
        seats = {s.name: given.get((block, s.name), 0) for v in here.values() for s in v}
        sums = {c: sum(seats[s.name] for s in v) for c, v in here.items()}
        fits = all(seats[s.name] <= sums[c2] for c, v in here.items() for s in v for c2 in here if c2 != c)
        if not (fits and any((block, name) in given for name in seats)):
            size = {c: sum(s.demand for s in v) for c, v in here.items()}
            smallest = min(size.values())
            seats = {s.name: -(-smallest * s.demand // size[c]) if size[c] else 0 for c, v in here.items() for s in v}
        for c, own in here.items():
            for c2, others in here.items():
                if c == c2 or len(lectures[c]) < 2 and len(lectures[c2]) < 2:
                    continue
                for s in own:
                    free = sum(seats[r.name] for r in others if not meets(s, r))
                    if free < seats[s.name]:
                        found("block-seats", f"{block}: {seats[s.name]} students of {s.name} find {free} seats in {c2}")


def _check_untouched(before, after, found):
    """A run may only change placements: everything else must come back exactly as sent."""
    for key in before:
        if key != "courses" and before[key] != after.get(key):
            found("changed-input", f"the run changed '{key}'")
    old = {c["code"]: c for c in before["courses"]}
    new = {c["code"]: c for c in after["courses"]}
    if list(old) != list(new):
        found("changed-input", "the run added, removed or reordered courses")
    for code in old.keys() & new.keys():
        a, b = old[code], new[code]
        for key in a.keys() | b.keys():
            if key not in ("sections", "labs") and a.get(key) != b.get(key):
                found("changed-input", f"{code}: the run changed '{key}'")
        for kind in ("sections", "labs"):
            if [r["name"] for r in a[kind]] != [r["name"] for r in b[kind]]:
                found("changed-input", f"{code}: the run changed the list of {kind}")
                continue
            for r, s in zip(a[kind], b[kind]):
                if a.get("scheduleStatus") == "Off" and r != s:
                    found("changed-input", f"{r['name']}: an Off course was changed")
                for x, y in zip(_rows(r), _rows(s)):
                    for key in (x.keys() | y.keys()) - PLACEMENT_FIELDS:
                        if x.get(key) != y.get(key) and (x.get(key) or y.get(key)):
                            found("changed-input", f"{r['name']}: the run changed '{key}'")


def _parallel_lectures(state):
    """{(course, person): how many lectures of the course they teach at once in this timetable}."""
    emails = {f"{p['name']} {p['surname']}": p["email"] for p in state["instructors"]}
    count = defaultdict(int)
    for course, kind, row in _active_sections(state):
        if kind != "sections":
            continue
        staff = _Section(course, kind, row, emails, defaultdict(set)).staff
        for m in _rows(row):
            if m.get("day") and m.get("start") and m.get("end"):
                for minute in range(_hm(m["start"]), _hm(m["end"])):
                    for p in staff:
                        count[course["code"], p, m["day"], minute] += 1
    most = defaultdict(lambda: 1)
    for (code, p, _, _), n in count.items():
        most[code, p] = max(most[code, p], n)
    return most


def check_kept(before, after):
    """Placed classes that break no rule must keep their day, time and room."""
    clashes, out = check_workspace(before, before), []
    now = {(c["code"], k, r["name"]): r for c, k, r in _active_sections(after)}
    for course, kind, row in _active_sections(before):
        old, new = _rows(row), _rows(now[course["code"], kind, row["name"]])
        if any(row["name"] in v or course["code"] in v for v in clashes):
            continue
        for i, m in enumerate(old):
            place = [m.get(f) for f in ("day", "start", "end", "classroom")]
            if all(place) and (i >= len(new) or place != [new[i].get(f) for f in ("day", "start", "end", "classroom")]):
                out.append(Violation("kept", f"{row['name']} meeting {i + 1} had a good place and was moved"))
    return out


def check_workspace(before, after, capacity_margin=0, unplaced_ok=True, claimed=None, site_settings=False, team=False):
    """Violations of the default hard rules in a website candidate. `claimed` is the run's
    metrics dict; its counts are recomputed. `team`: also the workbook's lecture-first rule
    (order_required) and the seats of academic blocks, which only the team model promises to keep."""
    out = []

    def found(code, text):
        out.append(Violation(code, text))

    _check_untouched(before, after, found)
    people = {p["email"]: p for p in after["instructors"]}
    emails = {f"{p['name']} {p['surname']}": p["email"] for p in after["instructors"]}
    rooms = {r["code"]: r for r in after["classrooms"]}
    room_types = {t["name"] for t in after["classroomTypes"]}
    course_input = (after.get("modelInputs") or {}).get("course") or {}
    tables = course_input.get("tables") or {}
    policies = course_input.get("blockPolicies") or {}
    blocks_of = defaultdict(set)
    for row in tables.get("academic_blocks") or []:
        blocks_of[row["course"]].add(row["block"])
    chains = _teaching_chains(after)
    sabanci_clock = any(s["start"].endswith(":40") for s in after["timeStructure"])
    closed_people = {e: _closed_minutes(p, sabanci_clock) for e, p in people.items()}
    closed_rooms = {c: _closed_minutes(r, sabanci_clock) for c, r in rooms.items()}
    source = {(c["code"], k, r["name"]): (c, r) for c, k, r in _active_sections(before)}

    sections, meetings, placed, total = [], [], 0, 0
    for course, kind, row in _active_sections(after):
        total += 1
        sec = _Section(course, kind, row, emails, blocks_of, site_settings)
        sections.append(sec)
        rows = _rows(row)
        filled = [all(m.get(f) for f in ("day", "start", "end", "classroom")) for m in rows]
        if not any(m.get("day") for m in rows):
            if any(m.get(f) for m in rows for f in ("start", "end", "classroom")):
                found("partial", f"{sec.name} has a time or room but no day")
            if not unplaced_ok:
                found("unplaced", f"{sec.name} is not placed")
            continue
        placed += 1
        if not all(filled):
            found("partial", f"{sec.name} is only partly placed")
            continue
        if not sec.has_staff:
            found("no-staff", f"{sec.name} is placed without any teaching staff")
        old_course, old_row = source.get((sec.course, kind, sec.name), (None, None))
        want = _input_lengths(old_course, old_row) if old_row else None
        old_rows = _rows(old_row) if old_row else []
        if want is not None and len(rows) != len(want):
            found("lengths", f"{sec.name} has {len(rows)} meetings instead of {len(want)}")
        for i, m in enumerate(rows):
            e = _Meeting()
            e.sec, e.part, e.day = sec, i, WEEK.index(m["day"])
            e.lo, e.hi, e.room = _hm(m["start"]), _hm(m["end"]), m["classroom"]
            e.dates = _calendar(sec, e.day)
            meetings.append(e)
            sec.meetings.append(e)
            what = f"{sec.name} meeting {i + 1}"
            fits = [n for n, ends in chains.get(m["day"], {}).get(e.lo, {}).items() if e.hi in ends]
            if not fits:
                found("grid", f"{what} ({m['day']} {m['start']}-{m['end']}) is not on teaching blocks")
            elif want is not None and i < len(want) and want[i] not in fits:
                found("lengths", f"{what} takes {fits} block(s) instead of {want[i]}")
            if m.get("blocks") and fits and m["blocks"] not in fits:
                found("lengths", f"{what} says {m['blocks']} block(s) but takes {fits}")
            room = rooms.get(e.room)
            if room is None:
                found("room", f"{what} is in unknown room {e.room}")
            else:
                if room["capacity"] < sec.demand * (1 + capacity_margin / 100) - 1e-9:
                    found("capacity", f"{what}: {sec.demand} students in {e.room} ({room['capacity']} seats)")
                if not sec.equipment <= set(str(room.get("equipment") or "").split(";")):
                    found("equipment", f"{what}: {e.room} lacks {sorted(sec.equipment)}")
                if sec.room_type in room_types and room.get("type") != sec.room_type:
                    found("room-type", f"{what}: {e.room} is not a {sec.room_type}")
                if not closed_rooms[e.room][e.day].isdisjoint(range(e.lo, e.hi)):
                    found("room-closed", f"{what}: {e.room} is unavailable")
            if e.dates is not None and not e.dates:
                found("dates", f"{what} never happens between its dates")
            for p in sec.staff:
                if p in people and not closed_people[p][e.day].isdisjoint(range(e.lo, e.hi)):
                    found("staff-closed", f"{what}: {p} is unavailable")
            if i < len(old_rows) and old_rows[i].get("fixedTime") and old_rows[i].get("day"):
                old = tuple(old_rows[i].get(k) for k in ("day", "start", "end"))
                if old != (m["day"], m["start"], m["end"]):
                    found("fixed-time", f"{what} moved from its fixed time {old}")

    # Room and staff clashes: sweep every resource's meetings in time order.
    _resource_rules(meetings, people, rooms, after, found, _parallel_lectures(before) if site_settings else {})
    _section_rules(sections, meetings, policies, found)
    _named_rules(after, sections, found)
    if team:
        first = {r["course"] for r in tables.get("order_required") or []} - {r["course"] for r in tables.get("order_exceptions") or []}
        for lab in sections:
            if lab.lecture or "discussion" in (lab.activity, str(lab.row.get("sourceType") or "").lower()) or lab.course not in first or not lab.meetings:
                continue
            starts = min((e.day, e.lo) for e in lab.meetings)
            for lec in sections:
                if lec.lecture and lec.course == lab.course and lec.meetings and min((e.day, e.hi) for e in lec.meetings) > starts:
                    found("order", f"{lab.name} starts before {lec.name} has met")
        # The Rules page can give a block another rule, which has no seats in it.
        own_rule = {b for b, p in policies.items() if p in ("Off", "All-Pairs", "Lectures Only", "Soft (Weighted)")}
        _block_seats(dict(tables, academic_blocks=[r for r in tables.get("academic_blocks") or [] if r["block"] not in own_rule]), sections, found)
    if claimed:
        for key, value in (("sections", total), ("placed", placed), ("unplaced", total - placed)):
            if key in claimed and claimed[key] != value:
                found("metrics", f"the run reports {key}={claimed[key]}, the timetable has {value}")
        if claimed.get("hardViolations") and not [v for v in out if v.code != "metrics"]:
            found("metrics", f"the run reports {claimed['hardViolations']} violations, none were found here")
    return out


def _resource_rules(meetings, people, rooms, state, found, parallel):
    by_room, by_person = defaultdict(list), defaultdict(list)
    for e in meetings:
        by_room[e.room, e.day].append(e)
        for p in e.sec.staff:
            by_person[p, e.day].append(e)
    for (code, _), group in by_room.items():
        gap = (rooms.get(code) or {}).get("gap") or 0
        group.sort(key=lambda e: (e.lo, e.hi))
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                if b.lo >= a.hi + gap:
                    break
                if _share_date(a, b):
                    kind = "room-clash" if b.lo < a.hi else "room-gap"
                    found(kind, f"{a.sec.name} and {b.sec.name} in {code} on {WEEK[a.day]}")
    routes = any(state.get(k) for k in ("buildingTravel", "campusTravel", "campusBuildingTravel"))
    for (person, _), group in by_person.items():
        group.sort(key=lambda e: (e.lo, e.hi))
        for a in group:
            most = parallel.get((a.sec.course, person), 1)
            at_once = [b for b in group if b.sec.course == a.sec.course and b.sec.lecture and b.lo <= a.lo < b.hi and _share_date(a, b)]
            if most > 1 and a.sec.lecture and len(at_once) > most:
                found("staff-clash", f"{person} teaches {len(at_once)} lectures of {a.sec.course} at once, {most} were published")
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                if b.lo < a.hi:
                    same = a.sec.course == b.sec.course
                    pooled = same and (a.sec.pool and b.sec.pool or a.sec.lecture and b.sec.lecture
                                       and parallel.get((a.sec.course, person), 1) > 1)
                    if not pooled and _share_date(a, b):
                        found("staff-clash", f"{person}: {a.sec.name} and {b.sec.name} on {WEEK[a.day]}")
                elif routes and a.room in rooms and b.room in rooms and _share_date(a, b):
                    if b.lo - a.hi < _travel_minutes(state, rooms[a.room], rooms[b.room]):
                        found("travel", f"{person}: no time to go from {a.room} to {b.room}")
        limit = (people.get(person) or {}).get("max", 24) * 60
        for probe in group:
            together = set()
            for e in group:
                if _share_date(probe, e):
                    together.update(range(e.lo, e.hi))
            if len(together) > limit:
                found("daily-limit", f"{person} teaches {len(together)} minutes on {WEEK[probe.day]}")
                break


def _overlap(a, b):
    return a.day == b.day and a.lo < b.hi and b.lo < a.hi and _share_date(a, b)


def _section_rules(sections, meetings, policies, found):
    by_course, by_block = defaultdict(list), defaultdict(list)
    for s in sections:
        by_course[s.course].append(s)
        for b in s.blocks:
            by_block[b].append(s)
        days = [e.day for e in s.meetings]
        if len(days) != len(set(days)):
            found("same-day", f"{s.name} meets twice on one day")
    for course, group in by_course.items():
        for a in group:
            for b in group:
                if a.lecture and not b.lecture and any(_overlap(x, y) for x in a.meetings for y in b.meetings):
                    found("own-lecture", f"{b.name} overlaps the lecture {a.name}")
    for s in sections:
        for other in sections if not s.lecture and s.row.get("linkedSection") else ():
            if other.name == s.row["linkedSection"] and other.course != s.course and any(_overlap(x, y) for x in other.meetings for y in s.meetings):
                found("own-lecture", f"{s.name} overlaps its linked section {other.name}")
    reported = set()
    for block, group in by_block.items():
        policy = policies.get(block)
        if policy in ("Off", "Soft (Weighted)"):
            continue
        live = [s for s in group if s.meetings]
        for i, a in enumerate(live):
            for b in live[i + 1:]:
                if a.course == b.course:
                    continue
                apart = (
                    True if policy == "All-Pairs"
                    else a.lecture and b.lecture if policy == "Lectures Only"
                    else a.required and b.required
                )
                if apart and any(_overlap(x, y) for x in a.meetings for y in b.meetings):
                    key = frozenset((a.name, b.name))
                    if key not in reported:
                        reported.add(key)
                        found("block", f"{a.name} and {b.name} overlap in block {block}")
        # A course with several lecture sections keeps one clear of every single-lecture course.
        lectures = defaultdict(list)
        for s in group:
            if s.lecture:
                lectures[s.course].append(s)
        for one, only in lectures.items():
            if len([s for s in by_course[one] if s.lecture]) != 1 or not only[0].meetings:
                continue
            for many, options in lectures.items():
                options = [s for s in options if s.meetings]
                if many == one or len([s for s in by_course[many] if s.lecture]) < 2 or not options:
                    continue
                if all(any(_overlap(x, y) for x in only[0].meetings for y in s.meetings) for s in options):
                    found("block-choice", f"{block}: every section of {many} overlaps {only[0].name}")


def _free_choice(rule, sections, found):
    """A student of the group takes one lecture and one lab of every course: some choice of them
    must be free of clashes. Only what has a place counts."""
    names = {t.strip() for t in str(rule["elements"]).split(",") if t.strip()}
    menu = {}
    for s in sections:
        if s.meetings and s.course in names:
            menu.setdefault(s.course, ([], []))[0 if s.lecture else 1].append(s)
    picks = []
    for lectures, labs in menu.values():
        picks.append([[x for x in (one, other) if x] for one in lectures or [None] for other in labs or [None]
                      if not (one and other and other.row.get("linkedSection") not in (None, "", one.name))])
    apart = lambda a, b: not any(_overlap(x, y) and _share_date(x, y) for x in a.meetings for y in b.meetings)

    def complete(i, taken):
        if i == len(picks):
            return True
        for pick in picks[i]:
            if all(apart(a, b) for a in pick for b in taken) and (len(pick) < 2 or apart(*pick)) and complete(i + 1, taken + pick):
                return True
        return False

    picks.sort(key=len)
    if len(picks) > 1 and not complete(0, []):
        found("group", f"{rule['name']}: no choice of sections of {', '.join(sorted(menu))} is free of clashes")


def _named_rules(state, sections, found):
    def picked(text):
        names = {t.strip() for t in str(text).split(",") if t.strip()}
        return {n: [e for s in sections if n in (s.name, s.course) for e in s.meetings] for n in names}

    for rule in state.get("standardRules") or []:
        kind, policy = rule["type"], rule.get("blockPolicy") or "All-Pairs"
        if rule.get("enforcement", "Hard") != "Hard":
            continue
        if kind == "Different Time" and policy in ("Off", "Soft (Weighted)"):
            continue
        if kind == "Different Time" and policy == "Multi-Section Choice":
            _free_choice(rule, sections, found)
            continue
        groups = sorted(picked(rule["elements"]).items())
        for i, (n1, left) in enumerate(groups):
            for n2, right in groups[i + 1:]:
                for a in left:
                    for b in right:
                        if a is b or not (_share_date(a, b) if a.day == b.day else _share_week(a, b)):
                            continue
                        bad = {
                            "Same Day": a.day != b.day,
                            "Different Day": a.day == b.day,
                            "Same Time": (a.day, a.lo) != (b.day, b.lo),
                            "Different Time": _overlap(a, b)
                            and (policy != "Lectures Only" or a.sec.lecture and b.sec.lecture),
                        }.get(kind)
                        if bad:
                            found("rule", f"{kind}: {a.sec.name} and {b.sec.name}")
    week = ((state.get("modelInputs") or {}).get("university") or {}).get("days") or ["Monday"]
    begins = WEEK.index(str(week[0]).upper())  # the day that begins the university's week
    since = lambda e, minute: ((e.day - begins) % 7, minute)
    for rule in state.get("orderRules") or []:
        if rule.get("enforcement", "Hard") != "Hard":
            continue
        for a in (e for group in picked(rule["before"]).values() for e in group):
            for b in (e for group in picked(rule["after"]).values() for e in group):
                if a is not b and since(a, a.hi) > since(b, b.lo) and _share_week(a, b) and _share_term(a.sec, b.sec):
                    found("rule", f"Order: {a.sec.name} should end before {b.sec.name}")


# ---------------------------------------------------------------------------------------------
# The team model's own sheets
# ---------------------------------------------------------------------------------------------
class Problem:
    """The team model's sheets, read independently. Meeting ids are (section, index from 0)."""

    def __init__(self, tables):
        def rows(name):
            return tables.get(name) or []

        self.slots = len(rows("time_grid"))
        self.rooms = {r["room"]: (int(r["capacity"]), str(r.get("equipment") or "none").strip().lower() or "none")
                      for r in rows("rooms")}
        self.sections = {}
        for r in rows("sections"):
            self.sections[r["section"]] = dict(
                course=r["course"], type=r["type"], size=int(r["enrollment"]),
                staff=frozenset(p.strip() for p in str(r["instructor"]).split(";") if p.strip()),
                need=str(r.get("room_req") or "none").strip().lower() or "none",
                lengths=[int(v) for v in str(r["distribution"]).split("+")], faculty=r.get("faculty"),
            )
        self.closed = {(r["day"], r["slot"]) for r in rows("common_hours")}
        self.away = {(r["instructor"], r["day"], r["slot"]) for r in rows("instructor_unavailability")}
        self.wish = {(r["instructor"], r["day"], r["slot"]): float(r["penalty"]) for r in rows("instructor_preferences")}
        self.fixed = {(r["section"], r["meeting"] - 1): (r["day"], r["slot"]) for r in rows("fixed_times")}
        self.faculty_hours = {(r["faculty"], r["day"], r["slot"]) for r in rows("faculty_hours")}
        self.published = {(r["section"], r["meeting"] - 1): (r["day"], r["slot"], r.get("room") or "")
                          for r in rows("published_meetings")}
        self.lectures, self.practice = defaultdict(list), defaultdict(list)
        for name, s in self.sections.items():
            (self.lectures if s["type"] == "lecture" else self.practice)[s["course"]].append(name)
        self.blocks = defaultdict(list)
        for r in rows("academic_blocks"):
            if r["course"] not in self.blocks[r["block"]]:
                self.blocks[r["block"]].append(r["course"])
        # Soft blocks leave the hard rules; overlaps of their required sections cost weight / 100 an hour.
        self.soft = {r["block"]: (self.blocks.pop(r["block"]), float(r["weight"])) for r in rows("soft_blocks")}
        self.exempt = {r["course"] for r in rows("order_exceptions")}
        self.strict_order = {r["course"] for r in rows("order_required")} - self.exempt
        self.prerequisite = self._chains([(r["prerequisite"], r["course"]) for r in rows("prerequisites")])
        self.weights = dict(MODEL_WEIGHTS, **{r["name"]: float(r["weight"]) for r in rows("weights")
                                              if r["name"] in MODEL_WEIGHTS})
        self.must_attend, self.seats = {}, {}
        given = {(r["block"], r["section"]): int(r["students"]) for r in rows("block_enrollment")}
        for block, courses in self.blocks.items():
            taught = [c for c in courses if self.lectures.get(c)]
            self.must_attend[block] = self._required(taught)
            self.seats[block] = self._block_seats(block, taught, given)

    def _required(self, courses):
        """The only section of its course and kind: every student of the block sits in it."""
        must = [self.lectures[c][0] for c in courses if len(self.lectures.get(c, [])) == 1]
        for c in courses:
            per_type = defaultdict(list)
            for name in self.practice.get(c, []) if self.lectures.get(c) else []:
                per_type[self.sections[name]["type"]].append(name)
            must += [v[0] for v in per_type.values() if len(v) == 1]
        return must

    @staticmethod
    def _chains(pairs):
        reach = defaultdict(set)
        for a, b in pairs:
            reach[a].add(b)
        changed = True
        while changed:
            changed = False
            for a in list(reach):
                more = set().union(*(reach.get(b, set()) for b in reach[a])) - reach[a]
                if more:
                    reach[a] |= more
                    changed = True
        return {frozenset((a, b)) for a, bs in reach.items() for b in bs if a != b}

    def _block_seats(self, block, taught, given):
        """{course: {lecture section: block students in it}}; without data the block is as large
        as its smallest course, spread over that course's sections by enrolment (rounded up)."""
        names = [n for c in taught for n in self.lectures[c]]
        if any((block, n) in given for n in names):
            return {c: {n: given.get((block, n), 0) for n in self.lectures[c]} for c in taught}
        sums = {c: sum(self.sections[n]["size"] for n in self.lectures[c]) for c in taught}
        size = min(sums.values(), default=0)
        return {c: {n: -((-size * self.sections[n]["size"]) // sums[c]) if sums[c] else 0
                    for n in self.lectures[c]} for c in taught}

    def fits_room(self, name, room):
        s, (seats, equipment) = self.sections[name], self.rooms[room]
        return seats >= s["size"] and s["need"] in ("none", equipment)

    def hours(self, name, k, day, slot):
        return {(day, h) for h in range(slot, slot + self.sections[name]["lengths"][k])}


def check_tables(tables, timetable):
    p, out = tables if isinstance(tables, Problem) else Problem(tables), []

    def found(code, text):
        out.append(Violation(code, text))

    where = {}
    for row in timetable:
        key = (row["section"], int(row["meeting"]) - 1)
        if key[0] not in p.sections or not 0 <= key[1] < len(p.sections[key[0]]["lengths"]):
            found("unknown", f"{key} is not a meeting of the input")
        elif key in where:
            found("twice", f"{key} is placed more than once")
        else:
            where[key] = (row["day"], int(row["start_slot"]), row["room"])
    busy = defaultdict(set)          # section -> its (day, slot) cells
    room_cells, staff_cells = defaultdict(list), defaultdict(list)
    for name, s in p.sections.items():
        days = []
        for k, length in enumerate(s["lengths"]):
            if (name, k) not in where:
                found("unplaced", f"{name} meeting {k + 1} is not placed")
                continue
            day, slot, room = where[name, k]
            days.append(day)
            cells = p.hours(name, k, day, slot)
            if day not in WORKDAYS or slot < 0 or slot + length > p.slots:
                found("grid", f"{name} meeting {k + 1} runs outside the week ({day} {slot})")
            if cells & p.closed:
                found("closed-hour", f"{name} uses a common hour")
            if any((i, *c) in p.away for i in s["staff"] for c in cells):
                found("staff-closed", f"{name}: staff unavailable at {day} {slot}")
            if p.fixed.get((name, k), (day, slot)) != (day, slot):
                found("fixed-time", f"{name} meeting {k + 1} is not at {p.fixed[name, k]}")
            if cells & busy[name]:
                found("self-clash", f"{name} meets itself")
            busy[name] |= cells
            if room not in p.rooms:
                found("room", f"{name}: unknown room {room}")
            elif not p.fits_room(name, room):
                found("capacity", f"{name} does not fit {room}")
            for c in cells:
                room_cells[room, c].append(name)
                for i in s["staff"]:
                    staff_cells[i, c].append(name)
        if len(days) != len(set(days)):
            found("same-day", f"{name} meets twice on one day")
    for (room, c), names in room_cells.items():
        if len(names) > 1:
            found("room-clash", f"{room} at {c}: {names}")
    for (person, c), names in staff_cells.items():
        if len(names) > 1:
            found("staff-clash", f"{person} at {c}: {names}")
    for course, lectures in p.lectures.items():
        for l in lectures:
            for r in p.practice.get(course, []):
                if busy[l] & busy[r]:
                    found("own-lecture", f"{r} overlaps the lecture {l}")
    for block, must in p.must_attend.items():
        for i, a in enumerate(must):
            for b in must[i + 1:]:
                if busy[a] & busy[b]:
                    found("block", f"{a} and {b} overlap in {block}")
    out += seat_violations(p, busy)
    for course in p.strict_order:
        for r in p.practice.get(course, []):
            if p.sections[r]["type"] == "discussion":
                continue
            for l in p.lectures.get(course, []):
                if practice_before_lecture(p, where, r, l):
                    found("order", f"{r} starts before a meeting of {l} has ended")
    return out


def seat_violations(p, busy):
    """Students of a block sitting in one section must find enough seats, in every other course
    of the block, in sections that do not overlap theirs (pairs with a multi-section course)."""
    out = []
    for block, seats in p.seats.items():
        for c1, mine in seats.items():
            for c2, theirs in seats.items():
                if c1 == c2 or len(mine) == 1 and len(theirs) == 1:
                    continue
                for a, students in mine.items():
                    free = sum(n for r, n in theirs.items() if not busy[a] & busy[r])
                    if free < students:
                        out.append(Violation("block-seats", f"{block}: {students} students of {a} find {free} seats in {c2}"))
    return out


def practice_before_lecture(p, where, practice, lecture):
    """True when the practice section's first meeting starts before any lecture meeting ends."""
    def line(name, k, end):
        day, slot, _ = where[name, k]
        return WORKDAYS.index(day) * p.slots + slot + (p.sections[name]["lengths"][k] if end else 0)

    starts = [line(practice, k, False) for k in range(len(p.sections[practice]["lengths"])) if (practice, k) in where]
    ends = [line(lecture, k, True) for k in range(len(p.sections[lecture]["lengths"])) if (lecture, k) in where]
    return bool(starts and ends) and min(starts) < min(ends)


def objective(tables, timetable, weights=None):
    """The team model's weighted cost of a complete timetable."""
    p = tables if isinstance(tables, Problem) else Problem(tables)
    w = dict(p.weights, **(weights or {}))
    where = {(r["section"], int(r["meeting"]) - 1): (r["day"], int(r["start_slot"]), r["room"]) for r in timetable}
    cost, busy = 0.0, defaultdict(set)
    for (name, k), (day, slot, room) in where.items():
        s, cells = p.sections[name], p.hours(name, k, day, slot)
        busy[name] |= cells
        if s["type"] == "lecture":
            cost += w["pref"] * sum(p.wish.get((i, *c), 0) for i in s["staff"] for c in cells)
        elif slot < 4:
            cost += w["morning"]
        cost += w["fac"] * sum((s["faculty"], *c) in p.faculty_hours for c in cells)
        cost += w["empty"] * len(cells) * (p.rooms[room][0] - s["size"])
        if (name, k) in p.published:
            old = p.published[name, k]
            cost += w["moved"] * (old[:2] != (day, slot)) + w["room"] * (old[2] != room)
    for courses, weight in p.soft.values():
        sitting = defaultdict(int)
        for name in p._required(courses):
            for c in busy[name]:
                sitting[c] += 1
        cost += w["soft_block"] * weight / 100 * sum(n - 1 for n in sitting.values())
    lectures = [n for n, s in p.sections.items() if s["type"] == "lecture"]
    for i, a in enumerate(lectures):
        for b in lectures[i + 1:]:
            ca, cb = p.sections[a]["course"], p.sections[b]["course"]
            if ca != cb and ca.split()[0] == cb.split()[0] and frozenset((ca, cb)) not in p.prerequisite:
                cost += w["samecode"] * len(busy[a] & busy[b])
    together = defaultdict(int)
    for name, cells in busy.items():
        for c in cells:
            together[p.sections[name]["course"], p.sections[name]["type"], c] += 1
    for (_, kind, _), n in together.items():
        cost += w["spread_lec" if kind == "lecture" else "spread_other"] * (n - 1)
    for course, lecs in p.lectures.items():
        if course in p.exempt or course in p.strict_order:
            continue
        for r in p.practice.get(course, []):
            if p.sections[r]["type"] != "discussion":
                cost += w["order"] * sum(practice_before_lecture(p, where, r, l) for l in lecs)
    return cost
