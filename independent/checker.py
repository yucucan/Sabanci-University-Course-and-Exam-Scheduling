"""Independent feasibility checker for course timetables (C1..C26), exam plans (E1..E15)
and their Excel files (X1..X33, see check_export).

Written from MODEL_SPEC.md and EXPORT_FORMAT.md alone; it shares nothing with the solver. Every broken rule instance is
reported, not only the first. Readings of unclear sentences are listed in NOTES.md.

    python -m independent.checker before.json after.json [--settings s.json] [--engine team] [--json]
        [--courses-xlsx c.xlsx] [--exams-xlsx e.xlsx]
"""
import argparse
import io
import json
import math
import sys
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from fractions import Fraction
from itertools import combinations, zip_longest
from types import SimpleNamespace

from ._data import (DAYS, FOREVER, Class_, Exam, Semester, Settings, candidate_weeks, classes_overlap, clock, common_weeks,
                    course_table, day_number, dig, exam_seats, exams_overlap, first_meeting, get_rules, held_on, in_week, is_hard,
                    key, minutes, num, number, overlap, peak, read_exams, rows, share_dates, shared_students, starts_too_early,
                    text, weekday, words)


@dataclass(frozen=True)
class Violation:
    """day/start/end: the meeting, the time two meetings share, or (C8, C14) the break between them."""
    rule: str
    message: str
    entities: tuple = ()
    day: str = ""
    start: str = ""
    end: str = ""
    rooms: tuple = ()

    def __str__(self):
        when = " ".join(x for x in (self.day, f"{self.start}-{self.end}" if self.start or self.end else "") if x)
        where = ", ".join(self.rooms)
        return f"[{self.rule}] {self.message}" + (f" ({'; '.join(x for x in (when, where) if x)})" if when or where else "")


class Report(list):
    def add(self, rule, message, entities=(), m=None, n=None, day="", start=None, end=None, rooms=None):
        """m: a meeting or exam. With n: the common time of both, or the break when they do not overlap."""
        if m is not None:
            day = m.date_text if isinstance(m, Exam) else DAYS[m.day] if m.day is not None else m.day_text
            start, end = m.start, m.end
            found = list(m.rooms) if isinstance(m, Exam) else [m.room]
            if n is not None:
                found += n.rooms if isinstance(n, Exam) else [n.room]
                if isinstance(m, Exam) or m.day == n.day:
                    start, end = sorted((max(m.start, n.start), min(m.end, n.end)))
            rooms = found if rooms is None else rooms
        self.append(Violation(rule, message, tuple(entities), day, clock(start), clock(end),
                              tuple(dict.fromkeys(r for r in rooms or () if r))))

    def in_order(self):
        return sorted(self, key=lambda v: (v.rule[0], int(v.rule[1:])))


# ==== courses =====================================================================================
def check_courses(before, after, settings=None, engine="builtin", unplaced=None, rules=None):
    """All violations of C1..C26. C18 and C22 only with engine="team".

    before=None: C23 and C25 are skipped and the C11 cap has nothing earlier to allow more than 1
    except `after` itself, so C11 cannot fail. unplaced=None: C26 is skipped.
    """
    st, num_rules, out = Settings(settings), get_rules(before or after, rules), Report()
    sem, old = Semester(after), Semester(before) if before is not None else None
    placed = [c for c in sem.classes if c.placed]
    staff = {c: sem.active(c, st) for c in sem.classes}
    old_class = {c.uid: c for c in old.classes} if old else {}

    _places(out, sem, old, placed, old_class, st, num_rules)
    by_person = defaultdict(list)
    for c in placed:
        for p in staff[c]:
            by_person[p] += c.usable
    _people(out, sem, by_person, st)
    if st.on("teamLectures"):
        _team_caps(out, sem, old or sem, by_person, st)
    groups = sem.groups()
    clash = _pairs(out, sem, placed, staff, groups, st)
    if st.blocks == "lectures_single":
        _reachable_lecture(out, sem, groups, clash)
    if engine == "team":
        if st.blocks == "lectures_single":
            _seats(out, sem, groups, clash)
        _practice_after_lecture(out, sem)
    _standard_rules(out, sem, placed, st)
    _order_rules(out, sem, placed)
    if old:
        _fixed_times(out, sem, old_class, st)
        _untouched(out, "C25", before, after, ("sections", "labs"), {"day", "start", "end", "classroom"}, set(),
                   lambda course, row: _input_meetings(old, Class_(course, row, "", ()), num_rules))
    if unplaced is not None:
        _reported(out, "C26", "class", [c.name for c in sem.classes], [c.name for c in sem.classes if not c.placed], unplaced)
    return out.in_order()


def _blocks(sem, m, r):
    """Number of blocks a meeting needs: the slots between its start and end, else `blocks`, else its length in hours, rounded (halves up)."""
    slots = sem.slots_between(m.day, m.start, m.end, r["max_break_minutes"]) if m.ok else ()
    if slots:
        return min(slots)
    if m.blocks is not None:
        return m.blocks
    if None in (m.start, m.end) or m.end <= m.start:
        return None
    return max(1, math.floor(Fraction(m.end - m.start + r["max_break_minutes"]) / Fraction(r["block_minutes"]) + Fraction(1, 2)))


def _input_meetings(sem, c, r):
    """(lengths, alone) of a class of the input: the number of blocks of each meeting, from the meeting itself, else from
    its place in the pattern, else 1. alone: the class is described by its pattern alone, which then gives every meeting (C25)."""
    pattern = text(c.raw.get("pattern")) or text(c.course.get("patterns")).split(",")[0]
    parts = [n for n in (num(p, None) for p in pattern.split("+")) if isinstance(n, int) and n > 0] or [1]
    if len(c.meetings) == 1 and not c.meetings[0].day_text and text(c.raw.get("blocks")) == "":
        return parts, True
    return [_blocks(sem, m, r) or (parts[m.index] if m.index < len(parts) else 1) for m in c.meetings], False


def _places(out, sem, old, placed, old_class, st, r):
    """Rules about one class or one meeting at a time: C1..C6, C9, C24, and C12 for rooms."""
    types = {key(t.get("name")) for t in rows(sem.raw, "classroomTypes")} - {""}
    for c in placed:
        lead = sem.lead(c)
        if lead is None or not lead.known:
            out.add("C9", f"{c.name} has no lead" if lead is None else f"{c.name}: lead {lead.label} is not in instructors",
                    (c.name,) + ((lead.label,) if lead else ()))
        for problem in c.bad_dates:
            out.add("C24", f"{c.name}: cannot read {problem}", (c.name,))
        wanted = set(map(key, words(c.raw.get("equipment"), ";,")))
        kind = key(c.course.get("classRequirements"))
        raw_demand = num(c.raw.get("demand"))
        need = Fraction(str(c.demand)) * (100 + Fraction(str(st.margin))) / 100
        earlier = old_class.get(c.uid)
        lengths, alone = _input_meetings(old, earlier, r) if earlier else ((), False)
        if alone and len(c.meetings) < len(lengths):
            out.add("C1", f"{c.name} has {len(c.meetings)} of the {len(lengths)} meetings of its pattern", (c.name,))
        for m in c.meetings:
            room, who = sem.rooms.get(m.room), f"{c.name} meeting {m.index + 1}"
            missing = [w for w, bad in (("day", m.day is None), ("start", m.start is None), ("end", m.end is None)) if bad]
            if not missing and m.start >= m.end:
                missing.append("positive length")
            if room is None:
                missing.append(f"existing room ({m.room or 'blank'})")
            if missing:
                out.add("C1", f"{who} has no {', no '.join(missing)}", (c.name,), m)
            if m.ok:
                n = lengths[m.index] if m.index < len(lengths) else _blocks(sem, m, r)
                if not sem.is_interval(m.day, m.start, m.end, n, r["max_break_minutes"]):
                    out.add("C2", f"{who} does not fill {n} successive teaching slot(s)", (c.name,), m)
                if m.weeks[2] is None and m.weeks[0] > m.weeks[1] or not common_weeks(m.weeks, m.weeks):
                    out.add("C24", f"{who}: no {DAYS[m.day]} lies within the dates of the class", (c.name,), m)
            if room is None:
                continue
            if raw_demand is None and not st.on("allowOverflow"):
                out.add("C4", f"{c.name}: cannot read demand {c.raw.get('demand')!r}", (c.name,), m)
            elif not st.on("allowOverflow") and number(room.get("capacity")) < need:
                out.add("C4", f"{who} needs {math.ceil(need)} seats, {m.room} has {text(room.get('capacity')) or 0}", (c.name,), m)
            lacking = wanted - set(map(key, words(room.get("equipment"), ";,")))
            if lacking:
                out.add("C5", f"{who}: {m.room} lacks {', '.join(sorted(lacking))}", (c.name,), m)
            if c.lecture and kind in types and key(room.get("type")) != kind:
                out.add("C6", f"{who} needs a room of type {text(c.course.get('classRequirements'))}, {m.room} is {text(room.get('type')) or 'untyped'}", (c.name,), m)
            if m.ok and not st.on("ignoreUnavailability"):
                closed = sem.cells(room, m.day, m.start, m.end, "unavailable")
                if closed:
                    out.add("C12", f"{m.room} is unavailable from {clock(closed[0][0])} to {clock(closed[-1][1])}, during {who}", (c.name, m.room), m)
        for m, n in combinations(c.usable, 2):
            if m.day == n.day and (not st.on("sameDayParts") or m.start < n.end and n.start < m.end):
                word = "overlap" if m.start < n.end and n.start < m.end else "are on one day"
                out.add("C3", f"{c.name}: meetings {m.index + 1} and {n.index + 1} {word}", (c.name,), m, n)


def _travel(sem):
    """A function giving the minutes needed between two rooms (C14)."""
    tables = {}
    for name in ("campusTravel", "buildingTravel", "campusBuildingTravel"):
        tables[name] = t = {}
        for r in rows(sem.raw, name):
            pair = key(r.get("from")), key(r.get("to"))
            t[pair] = max(t.get(pair, 0), number(r.get("minutes")))

    def look(name, a, b):
        return max(tables[name].get((a, b), 0), tables[name].get((b, a), 0))

    def needed(a, b):
        (ba, ca), (bb, cb) = ((key(x.get("building")), key(x.get("campus"))) for x in (a, b))
        time = look("buildingTravel", ba, bb) if (ba, ca) != (bb, cb) else 0
        if ca != cb:
            time = max(time, look("campusTravel", ca, cb), look("campusBuildingTravel", ca, bb), look("campusBuildingTravel", cb, ba))
        return time
    return needed if any(tables.values()) else None


def _people(out, sem, by_person, st):
    """C12 (people), C13 and C14: the day of each person."""
    travel = _travel(sem)
    for p, meetings in by_person.items():
        days = defaultdict(list)
        for m in meetings:
            days[m.day].append(m)
            if st.on("ignoreUnavailability"):
                continue
            closed = sem.cells(p.row, m.day, m.start, m.end, "unavailable")
            if closed:
                out.add("C12", f"{p.label} is unavailable from {clock(closed[0][0])} to {clock(closed[-1][1])}, during {m.cls.name}", (m.cls.name, p.label), m)
            elif not p.known and p is not sem.lead(m.cls):  # an unknown lead is C9
                out.add("C12", f"{p.label}, staff of {m.cls.name}, is not in instructors: availability unknown", (m.cls.name, p.label), m)
        for day, mine in sorted(days.items()):
            mine.sort(key=lambda m: (m.start, m.end))
            if not st.on("ignoreUnavailability"):
                load, held = _busiest(mine)
                if load > 60 * p.max:
                    out.add("C13", f"{p.label} teaches {load} minutes on {DAYS[day]}, more than {p.max} hours",
                            [p.label] + sorted({m.cls.name for m in held}), day=DAYS[day], start=held[0].start,
                            end=max(m.end for m in held), rooms=[m.room for m in held])
            for m, n in combinations(mine, 2) if travel else ():
                a, b = sem.rooms.get(m.room), sem.rooms.get(n.room)
                if a and b and m.end <= n.start and n.start - m.end < travel(a, b) and common_weeks(m.weeks, n.weeks):
                    out.add("C14", f"{p.label} has {n.start - m.end} minutes from {m.room} to {n.room}, needs {travel(a, b)}",
                            (p.label, m.cls.name, n.cls.name), m, n)


def _busiest(meetings):
    """(minutes, meetings) of the fullest week for meetings of one weekday sorted by start; parallel time counts once."""
    best = (0, [])
    for w in candidate_weeks({m.weeks for m in meetings}):
        held, total, until = [m for m in meetings if in_week(m.weeks, w)], 0, 0
        for m in held:
            total += max(0, m.end - max(m.start, until))
            until = max(until, m.end)
        if total > best[0]:
            best = (total, held)
    return best


def _pairs(out, sem, placed, staff, groups, st):
    """Rules on two classes at one time: C7, C8, C10, C15, C16. Returns {frozenset of classes: meeting pair}."""
    clash, by_day = {}, defaultdict(list)
    member = {c: {g for g, (_, codes) in groups.items() if codes.intersection(c.codes)} for c in placed}
    for c in placed:
        for m in c.usable:
            by_day[m.day].append(m)
    gaps = {code: number(r.get("gap")) for code, r in sem.rooms.items()}
    longest = max(gaps.values(), default=0)
    for day in sorted(by_day):
        mine = sorted(by_day[day], key=lambda m: (m.start, m.end))
        for i, m in enumerate(mine):
            for n in mine[i + 1:]:
                if n.start >= m.end + longest and n.start >= m.end:
                    break
                a, b = m.cls, n.cls
                if n.start >= m.end:  # not at one time, but perhaps too soon in one room
                    if m.room == n.room and n.start - m.end < gaps.get(m.room, 0) and common_weeks(m.weeks, n.weeks):
                        out.add("C8", f"{m.room} is empty {n.start - m.end} of {gaps[m.room]} minutes between {a.name} and {b.name}", (a.name, b.name), m, n)
                    continue
                if a is b or not common_weeks(m.weeks, n.weeks):
                    continue
                clash.setdefault(frozenset((a, b)), (m, n))
                names = (a.name, b.name)
                if m.room and m.room == n.room:
                    out.add("C7", f"{a.name} and {b.name} are both in {m.room}", names, m, n)
                same = a.code == b.code
                if not (same and (a.policy == b.policy == "team-taught pool" or st.on("teamLectures") and a.lecture and b.lecture)):
                    for p in staff[a]:
                        if p in staff[b]:
                            out.add("C10", f"{p.label} is in {a.name} and {b.name} at once", (p.label,) + names, m, n)
                for x, y in ((a, b), (b, a)):
                    if not x.lecture and (same and y.lecture or x.linked and x.linked == y.name):
                        out.add("C15", f"{x.name} overlaps {y.name}, {'a lecture of its course' if same and y.lecture else 'its linked section'}", (x.name, y.name), m, n)
                        break
                if st.blocks != "soft":
                    why = sorted(g[1] for g in member[a] & member[b] if _forbidden(groups[g][0], a, b, st))
                    if why:
                        out.add("C16", f"{a.name} and {b.name} overlap, both are needed by group {', '.join(why)}", names + tuple(why), m, n)
    return clash


def _forbidden(policy, a, b, st):
    """C16: may these classes of one group not overlap? Two of one course only when every student has both."""
    if policy == "all-pairs" or policy == "" and st.blocks == "strict":
        return a.code != b.code
    if policy == "lectures only":
        return a.code != b.code and a.lecture and b.lecture
    return policy in ("", "multi-section choice") and a.single and b.single


def _count_parallel(sem, meetings):
    """The most lectures of one course that one person has at one moment: (count, meetings held then)."""
    best = (0, [])
    for m in meetings:
        held = [n for n in meetings if n.day == m.day and n.start <= m.start < n.end]
        for w in candidate_weeks({n.weeks for n in held}):
            now = [n for n in held if in_week(n.weeks, w)]
            # a team-taught pool may overlap freely (C10), so together it counts as one lecture
            pool = {n.cls for n in now if n.cls.policy == "team-taught pool"}
            count = len({n.cls for n in now} - pool) + bool(pool)
            if count > best[0]:
                best = (count, now)
    return best


def _team_caps(out, sem, old, by_person, st):
    """C11, one report per person, course and weekday."""
    def lectures(s):
        found = defaultdict(list)
        for c in s.classes:
            if c.lecture and c.placed:
                for p in s.active(c, st):
                    found[key(p.row.get("email")) or key(p.label), c.code] += c.usable
        return found
    published = _published(old)
    earlier = lectures(old)
    label = {key(p.row.get("email")) or key(p.label): p.label for p in by_person}
    for (who, course), meetings in lectures(sem).items():
        cap = max(1, _count_parallel(old, earlier.get((who, course), []))[0], published.get((who, course), 0))
        for day in sorted({m.day for m in meetings}):
            count, held = _count_parallel(sem, [m for m in meetings if m.day == day])
            if count > cap:
                out.add("C11", f"{label[who]} teaches {count} lectures of {course} at once, at most {cap} allowed",
                        [label[who], course] + sorted({m.cls.name for m in held}), day=DAYS[day],
                        start=max(m.start for m in held), end=min(m.end for m in held), rooms=[m.room for m in held])


def _published(sem):
    """Parallel lectures in `published_meetings`; its columns are not in the spec, so this is a best effort."""
    at = defaultdict(dict)  # (person, course, day, slot) -> {class: its weeks}; an unknown class may meet in any
    course_of = {c.name: c for c in sem.classes}
    for r in course_table(sem.raw, "published_meetings"):
        c, p = course_of.get(text(r.get("section"))), sem.table_person(r.get("instructor"))
        if c is not None and not c.lecture:
            continue
        course = text(r.get("course")) or (c.code if c else "")
        if p and course and weekday(r.get("day")) is not None:
            at[key(p.row.get("email")) or key(p.label), course, weekday(r.get("day")), text(r.get("slot")) or text(r.get("start"))][text(r.get("section"))] = \
                c.weeks_on(weekday(r.get("day"))) if c else (-FOREVER, FOREVER, None)
    best = {}
    for (who, course, _, _), sections in at.items():
        best[who, course] = max(best.get((who, course), 0), peak(list(sections.values())))
    return best


def _lectures(sem, codes):
    """{course code: its lectures} for the courses of a group, also courses that are cross-listed under its codes."""
    found = {}
    for code, classes in sem.by_course.items():
        lectures = [c for c in classes if c.lecture]
        if lectures and (code in codes or any(codes.intersection(c.codes) for c in lectures)):
            found[code] = lectures
    return found


def _reachable_lecture(out, sem, groups, clash):
    """C17: some lecture of each course is compatible with the only lecture of every other course."""
    broken = defaultdict(list)
    for (_, name), (policy, codes) in groups.items():
        if policy in ("off", "soft (weighted)"):
            continue
        lectures = _lectures(sem, codes)
        for p, one in lectures.items():
            for q, several in lectures.items():
                options = [c for c in several if c.placed]
                if p != q and len(one) == 1 < len(several) and one[0].placed and options and \
                        all(frozenset((one[0], c)) in clash for c in options):
                    broken[one[0], q].append(name)
    for (single, q), names in broken.items():
        first = next(c for c in sem.by_course[q] if c.lecture and c.placed)
        out.add("C17", f"every placed lecture of {q} overlaps {single.name}, the only lecture of {single.code} (group {', '.join(sorted(names))})",
                (single.name, q) + tuple(sorted(names)), *clash[frozenset((single, first))])


def _seats(out, sem, groups, clash):
    """C18: a group's students in one lecture find enough seats in lectures of the other course.

    Only placed lectures count, except for the question whether a course has one lecture.
    """
    enrolled = defaultdict(dict)
    for r in course_table(sem.raw, "block_enrollment"):
        block, section = text(r.get("block")), text(r.get("section"))
        enrolled[block][section] = enrolled[block].get(section, 0) + number(r.get("students"))
    for (origin, name), (policy, codes) in groups.items():
        if origin != "block" or policy not in ("", "multi-section choice"):
            continue
        every = _lectures(sem, codes)
        lectures = {p: here for p, mine in every.items() if (here := [c for c in mine if c.placed])}
        pairs = [(p, q) for p in lectures for q in lectures if p != q and max(len(every[p]), len(every[q])) > 1]
        given = enrolled.get(name, {})
        students = {c: given.get(c.name, 0) for mine in lectures.values() for c in mine}
        # rows that fail even when nothing overlaps can never satisfy the rule
        if not any(c.name in given for c in students) or \
                any(sum(students[b] for b in lectures[q]) < max(students[a] for a in lectures[p]) for p, q in pairs):
            total = {p: sum(Fraction(str(c.demand)) for c in mine) for p, mine in lectures.items()}
            size = min(total.values(), default=0)
            students = {c: math.ceil(size * Fraction(str(c.demand)) / total[p]) if total[p] else 0 for p, mine in lectures.items() for c in mine}
        for p, q in pairs:
            for a in lectures[p]:
                free = sum(students[b] for b in lectures[q] if frozenset((a, b)) not in clash)
                if free < students[a]:
                    hit = next((b for b in lectures[q] if frozenset((a, b)) in clash), None)
                    where = clash[frozenset((a, hit))] if hit else (first_meeting(a),)
                    out.add("C18", f"group {name}: {students[a]} students of {a.name} find only {free} seats in lectures of {q} that do not overlap it",
                            (name, a.name, q), *where)


def _practice_after_lecture(out, sem):
    """C22."""
    required, free = ({text(r.get("course")) for r in course_table(sem.raw, t)} for t in ("order_required", "order_exceptions"))
    for code in sorted(required - free - {""}):
        classes = [c for c in sem.by_course.get(code, ()) if c.placed]
        for p in classes:
            for l in classes:
                if p.ordered and l.lecture and starts_too_early(p, l):
                    out.add("C22", f"{p.name} starts before {l.name} has finished a meeting that week (first ends {DAYS[first_meeting(l).day]} {clock(first_meeting(l).end)})",
                            (p.name, l.name), first_meeting(p), rooms=(first_meeting(p).room, first_meeting(l).room))


def _named(placed, names):
    """[(class, the listed names it answers to)]"""
    found = [(c, names & {c.name, c.code}) for c in placed]
    return [(c, hit) for c, hit in found if hit]


def _standard_rules(out, sem, placed, st):
    """C19 and C20."""
    for i, r in enumerate(rows(sem.raw, "standardRules")):
        kind, policy, names = key(r.get("type")), key(r.get("blockPolicy")), set(words(r.get("elements")))
        rule = text(r.get("name")) or f"rule {i + 1}"
        if not is_hard(r) or kind == "different time" and (st.blocks == "soft" or policy in ("off", "soft (weighted)")):
            continue
        if kind == "different time" and policy == "multi-section choice":
            _choice(out, sem, rule, words(r.get("elements")))
            continue
        for (a, x), (b, y) in combinations(_named(placed, names), 2):
            if len(x | y) < 2 or not common_weeks(a.weeks(), b.weeks()):
                continue
            who = (rule, a.name, b.name)
            if kind in ("same day", "same time"):
                # every meeting of the class with fewer meetings has a partner in the other class
                few, many = sorted((a, b), key=lambda c: len(c.usable))
                place = (lambda m: m.day) if kind == "same day" else (lambda m: (m.day, m.start))
                there = {place(m) for m in many.usable}
                for m in few.usable:
                    if place(m) not in there:
                        out.add("C19", f"{rule}: {few.name} and {many.name} must be at the {kind}", who, m,
                                rooms=[m.room] + [n.room for n in many.usable])
            elif kind == "different day":
                for m in a.usable:
                    for n in b.usable:
                        if m.day == n.day and common_weeks(m.weeks, n.weeks):
                            out.add("C19", f"{rule}: {a.name} and {b.name} must be on different days", who, m, n)
            elif kind == "different time" and (policy != "lectures only" or a.lecture and b.lecture):
                for m in a.usable:
                    for n in b.usable:
                        if overlap(m, n):
                            out.add("C19", f"{rule}: {a.name} and {b.name} must not overlap", who, m, n)


def _choice(out, sem, rule, names):
    """C20: one lecture and one practice class of each course such that nothing overlaps."""
    domains = {}
    for name in dict.fromkeys(names):
        classes = [c for c in sem.classes if c.placed and name in (c.code, c.name)]
        lectures, practice = [c for c in classes if c.lecture], [c for c in classes if not c.lecture]
        if not classes:
            continue
        if lectures and practice:
            options = [(l, p) for l in lectures for p in practice if p.linked in ("", l.name) and not classes_overlap(l, p)]
        else:
            options = [(c,) for c in classes]
        # options at identical times are interchangeable
        domains[name] = list({frozenset((m.day, m.start, m.end, m.weeks) for c in o for m in c.usable): o for o in options}.values())
    if len(domains) < 2:
        return
    cache = {}

    def fits(a, b):
        for x in a:
            for y in b:
                pair = frozenset((x, y))
                if pair not in cache:
                    cache[pair] = x is not y and classes_overlap(x, y)
                if cache[pair]:
                    return False
        return True

    def solve(left):
        if not left:
            return True
        name = min(left, key=lambda n: len(left[n]))
        for option in left[name]:
            rest = {n: [o for o in d if fits(option, o)] for n, d in left.items() if n != name}
            if all(rest.values()) and solve(rest):
                return True
        return False

    if solve(domains):
        return
    stuck = [n for n, d in domains.items() if not d]
    if not stuck:  # name the smallest impossible set of two courses when there is one
        stuck = next(([a, b] for a, b in combinations(domains, 2) if not solve({a: domains[a], b: domains[b]})), list(domains))
    classes = [c for c in sem.classes if c.placed and {c.code, c.name} & set(stuck)]
    where = next(filter(None, (classes_overlap(a, b) for a, b in combinations(classes, 2))), ())
    out.add("C20", f"{rule}: no choice of one lecture and one practice class each of {', '.join(stuck)} is free of overlaps", [rule] + stuck, *where)


def _order_rules(out, sem, placed):
    """C21."""
    for i, r in enumerate(rows(sem.raw, "orderRules")):
        if not is_hard(r):
            continue
        first, then = (_named(placed, set(words(r.get(side)))) for side in ("before", "after"))
        for a, _ in first:
            for b, _ in then:
                for m in a.usable if a is not b and share_dates(a, b) else ():
                    for n in b.usable:
                        if m.week_end() > n.week_start() and common_weeks(m.weeks, n.weeks):
                            out.add("C21", f"{a.name} (ends {DAYS[m.day]} {clock(m.end)}) must end before {b.name} starts ({DAYS[n.day]} {clock(n.start)})",
                                    (text(r.get("name")) or f"order rule {i + 1}", a.name, b.name), n, rooms=(m.room, n.room))


def _fixed_times(out, sem, old_class, st):
    """C23."""
    for c in sem.classes:
        was = old_class.get(c.uid)
        if not c.placed or was is None:
            continue
        for m in was.meetings:
            if not m.day_text or not (m.fixed or st.on("freezeTimes")):
                continue
            now = c.meetings[m.index] if m.index < len(c.meetings) else None
            if now is None or (m.day, m.start, m.end) != (now.day, now.start, now.end) or m.day is None and m.day_text != now.day_text:
                out.add("C23", f"{c.name} meeting {m.index + 1} had to stay on {m.day_text} {clock(m.start)}-{clock(m.end)}", (c.name,), now or m)


# ==== the input is untouched, everything is reported (both kinds) ===================================
ID_FIELDS = {"courses": "code", "sections": "name", "labs": "name", "classrooms": "code", "instructors": "email"}
SPEC_TABLES = ("timeStructure", "classroomTypes", "classrooms", "instructors", "courses", "campusTravel", "buildingTravel",
               "campusBuildingTravel", "standardRules", "orderRules", "exams", "examWindows", "modelInputs")
SPEC_CLASS = ("name", "demand", "instructor", "teachingAssistant", "learningAssistant", "staffPolicy", "equipment", "pattern",
              "codes", "fromDate", "toDate", "scheduleType", "weekAnchor", "linkedSection", "activityType", "sourceType",
              "fixedTime", "blocks")
SPEC_FIELDS = {
    "sections": SPEC_CLASS, "labs": SPEC_CLASS, "additionalMeetings": ("blocks", "fixedTime"),
    "courses": ("scheduleStatus", "department", "patterns", "classRequirements", "roomRequest", "fromDate", "toDate", "sections", "labs"),
    "classrooms": ("capacity", "examCapacity", "type", "building", "campus", "equipment", "gap", "availability"),
    "instructors": ("name", "surname", "max", "availability", "accessRoomType"),
    "exams": ("course", "sourceExam", "type", "number", "duration", "demand", "confirmedGroups", "taCount", "assistantCount",
              "minGradingDays", "gradingLoad", "preferredClassroomType")}


def _plain(x):
    """Missing, blank, empty and false are the same (section 1: missing fields are empty); 0 is a value."""
    if x is None or x is False or x == "" or x == [] or x == {}:
        return None
    return x


def _untouched(out, rule, before, after, placed_tables, class_fields, exam_fields, length=None):
    """Report every changed, removed or added value apart from the placement fields.
    length: for the rows of a course and its class in the input, what _input_meetings gives: the numbers that may be
    filled in where `blocks` is blank, and whether the meetings may be written out (C25)."""
    course = {}

    def add(path, message):
        out.add(rule, f"{' / '.join(path)}: {message}", path)

    def free(table):  # fields the run may write
        return class_fields if table in placed_tables or table == "additionalMeetings" else exam_fields if table == "exams" else set()

    def value(old, new, path, table, blocks=None):  # blocks: the length of this meeting in the input
        old, new = _plain(old), _plain(new)
        if old == new:
            return
        if isinstance(old, dict) and isinstance(new, dict):
            record(old, new, path, table, blocks)
        elif isinstance(old or new, list) and isinstance(old or [], list) and isinstance(new or [], list):
            table_rows(old or [], new or [], path, table)
        else:
            add(path, f"was {_short(old)}, is {_short(new)}")

    def record(old, new, path, table, blocks=None):
        nonlocal course
        if table == "courses":
            course = old
        lengths, alone = length(course, old) if length and table in ("sections", "labs") else ((), False)
        blocks = lengths[0] if lengths else blocks
        # keys the run adds are tolerated unless the spec gives them a meaning
        for k in dict.fromkeys([*old, *SPEC_FIELDS.get(table, ())]):
            if k == "additionalMeetings" and k not in free(table):
                a, b = (x.get(k) if isinstance(x.get(k), list) else [] for x in (old, new))
                if alone and len(b) + 1 == len(lengths):
                    a = [{}] * len(b)  # written out
                elif len(a) != len(b) or alone and text(new.get("blocks")) != "":
                    add(path, f"had {len(lengths) if alone else len(a) + 1} meeting(s), has {len(b) + 1}")
                for i, (x, y) in enumerate(zip(a, b)):
                    written = alone and isinstance(y, dict)
                    (record if written else value)(x, y, path + (f"meeting {i + 2}",), k, lengths[i + 1] if i + 1 < len(lengths) else None)
            elif k == "blocks" and blocks is not None and text(old.get(k)) == "" and num(new.get(k), None) == blocks:
                continue
            elif k not in free(table):
                value(old.get(k), new.get(k), path + (str(k),), k)

    def table_rows(old, new, path, table):
        def named(items):
            found, seen = {}, Counter()
            for item in items:
                if table in ID_FIELDS and isinstance(item, dict):
                    name = text(item.get(ID_FIELDS[table]))
                elif table == "exams" and isinstance(item, dict):
                    name = f"{text(item.get('sourceExam')) or text(item.get('course'))} {text(item.get('type'))}".strip()
                else:
                    name = json.dumps(item, sort_keys=True, ensure_ascii=False, default=str)
                seen[name] += 1
                found[name, seen[name]] = item
            return found
        a, b = named(old), named(new)
        for k in a:
            if k not in b:
                add(path + (_short(k[0], 120),), "was removed")
            elif a[k] != b[k]:
                value(a[k], b[k], path[:-1] + (k[0],) if len(path) > 1 else (k[0],), table)
        for k in b:
            if k not in a:
                add(path + (_short(k[0], 120),), "was added")

    before, after = (x if isinstance(x, dict) else {} for x in (before, after))
    for table in dict.fromkeys([*before, *SPEC_TABLES]):
        value(before.get(table), after.get(table), (str(table),), table)


def _short(x, size=60):
    s = x if isinstance(x, str) else "blank" if x is None else json.dumps(x, ensure_ascii=False, default=str)
    return s if len(s) <= size else s[:size - 1] + "…"


def _reported(out, rule, word, all_names, missing, reported, optional=()):
    """Everything without a place is reported exactly once (C26, E13). A mapping name -> reason also needs reasons.
    optional: without a place too, but may be left out of the report (E15)."""
    if isinstance(reported, dict):
        for name, reason in reported.items():
            if not text(str(reason or "")):
                out.add(rule, f"{word} {text(name)} is reported unplaced without a reason", (text(name),))
    missing, reported, known = Counter(missing), Counter(text(n) for n in reported), set(all_names)
    most = missing + Counter(optional)
    for name in dict.fromkeys([*missing, *reported]):
        if name not in known:
            out.add(rule, f"{word} {name} is reported unplaced but does not exist", (name,))
        elif missing[name] > reported[name]:
            out.add(rule, f"{word} {name} has no place and is not reported", (name,))
        elif most[name] < reported[name]:
            out.add(rule, f"{word} {name} is reported unplaced {reported[name]} time(s), {most[name]} are unplaced", (name,))


# ==== exams =======================================================================================
def check_exams(before, after, settings=None, unplaced=None, rules=None):
    """All violations of E1..E15. before=None skips E12, E15 and the comparison in E13; unplaced=None skips its reporting part."""
    st, r, out = Settings(settings), get_rules(before or after, rules), Report()
    sem = Semester(after)
    exams = read_exams(sem)
    placed = [e for e in exams if e.placed]
    usable = [e for e in placed if e.ok]
    for e in placed:
        _exam_place(out, sem, e, st)
        _exam_staff(out, sem, e, st)
        if e.date is not None:
            _grading(out, sem, e, st)
    by_date = defaultdict(list)
    for e in usable:
        by_date[e.date].append(e)
    shared = shared_students(sem.raw)
    for mine in by_date.values():
        for a, b in combinations(mine, 2):
            if exams_overlap(a, b):
                _exam_pair(out, a, b, shared)
        _teaching(out, sem, [e for e in mine if e.type == "midterm" or st.on("avoidTeaching", True)])
    days = defaultdict(list)
    for e in placed:
        for g in e.groups:
            days[g, e.date_text if e.date is None else e.date].append(e)
    for (g, _), mine in days.items():
        if len(mine) > r["exams_per_group_per_day"]:
            out.add("E7", f"group {g} has {len(mine)} exams on one date, at most {r['exams_per_group_per_day']}",
                    [g] + [e.name for e in mine], day=mine[0].date_text, start=min((e.start for e in mine if e.ok), default=None),
                    end=max((e.end for e in mine if e.ok), default=None), rooms=[x for e in mine for x in e.rooms])
    _midterm_gap(out, placed, r["midterm_gap_days"])
    if before is not None:
        now, was = {e.uid: e for e in exams}, read_exams(Semester(before))
        if st.exam_type:
            _other_type(out, was, now, st.exam_type)
        if not st.on("reschedule"):
            for old in was:
                e = now.get(old.uid)
                if old.placed and old.rooms and e is not None and \
                        (old.date_text, old.start, old.main, set(old.rooms)) != (e.date_text, e.start, e.main, set(e.rooms)):
                    out.add("E12", f"{old.name} had to stay on {old.date_text} at {clock(old.start)} in {', '.join(old.rooms)}", (old.name,), e)
        _untouched(out, "E13", before, after, (), set(), {"date", "start", "end", "classroom", "extraRooms", "invigilator", "roomDetails"})
    if unplaced is not None:
        missing = [e for e in exams if not e.placed]
        asked = [e.name for e in missing if st.exam_type in (None, e.type)]
        _reported(out, "E13", "exam", [e.name for e in exams], asked, unplaced, [e.name for e in missing if st.exam_type not in (None, e.type)])
    return out.in_order()


def _exam_place(out, sem, e, st):
    """E1, E2 and the rooms of E8."""
    if not e.rooms:
        out.add("E1", f"{e.name} has no room", (e.name,), e)
    for room, n in Counter(e.rooms).items():
        if room not in sem.rooms:
            out.add("E1", f"{e.name}: room {room} does not exist", (e.name, room), e, rooms=(room,))
        if n > 1:
            out.add("E1", f"{e.name}: room {room} is booked {n} times", (e.name, room), e, rooms=(room,))
    seats = sum(exam_seats(sem.rooms[x]) for x in set(e.rooms) if x in sem.rooms)
    if e.rooms:
        if num(e.raw.get("demand")) is None:
            out.add("E1", f"{e.name}: cannot read demand {e.raw.get('demand')!r}", (e.name,), e)
        elif seats < e.demand:
            out.add("E1", f"{e.name} needs {e.demand} seats, its rooms have {seats}", (e.name,), e)
    if not e.ok:
        out.add("E2", f"{e.name} has no readable date, start and end", (e.name,), e)
        return
    duration = num(e.raw.get("duration"), None)
    if duration != e.end - e.start:
        out.add("E2", f"{e.name} lasts {e.end - e.start} minutes, not {text(e.raw.get('duration')) or 'the (missing) duration'}", (e.name,), e)
    inside = late = False
    for w in rows(sem.raw, "examWindows"):
        a, b = minutes(w.get("start")), minutes(w.get("end"))
        if key(w.get("type")) == e.type and day_number(w.get("date")) == e.date and None not in (a, b) and a <= e.start and e.end <= b:
            at_start = any(v is True or key(v) in ("true", "yes") or text(v) not in ("", "0") and key(v) not in ("false", "no")
                           for v in (w.get("workbookPeriod"), w.get("officialPeriod")))
            inside, late = inside or not at_start or a == e.start, late or at_start and a != e.start
    if not inside:
        out.add("E2", f"{e.name} does not start at the start of its period" if late else f"{e.name} lies in no {text(e.raw.get('type'))} window", (e.name,), e)
    if not st.on("ignoreUnavailability"):
        for x in dict.fromkeys(e.rooms):
            closed = sem.cells(sem.rooms.get(x), (e.date - 1) % 7, e.start, e.end, "unavailable")
            if closed:
                out.add("E8", f"{x} is unavailable from {clock(closed[0][0])} to {clock(closed[-1][1])}, during {e.name}", (e.name, x), e, rooms=(x,))


def _exam_staff(out, sem, e, st):
    """E8 (people) and E10."""
    for p in e.proctors if e.ok and not st.on("ignoreUnavailability") else ():
        closed = sem.cells(p.row, (e.date - 1) % 7, e.start, e.end, "unavailable")
        if closed:
            out.add("E8", f"{p.label} is unavailable from {clock(closed[0][0])} to {clock(closed[-1][1])}, during {e.name}", (e.name, p.label), e)
        elif not p.known:
            out.add("E8", f"{p.label}, proctor of {e.name}, is not in instructors: availability unknown", (e.name, p.label), e)
    for room, n in Counter(room for room, _ in e.details).items():
        if room not in e.rooms:
            out.add("E10", f"{e.name}: roomDetails names {room or 'a blank room'}, which is not booked", (e.name, room), e, rooms=(room,))
        if n > 1:
            out.add("E10", f"{e.name}: roomDetails names {room} {n} times", (e.name, room), e, rooms=(room,))
    for room, staff in e.details:
        if room == e.main and room and staff:
            out.add("E10", f"{e.name}: {room} is the main room, its proctor is the invigilator, not {staff[0].label}", (e.name, staff[0].label), e, rooms=(room,))
    for p, n in Counter(e.duties).items():
        if n > 1:
            out.add("E10", f"{p.label} proctors {e.name} {n} times", (e.name, p.label), e)


def _exam_pair(out, a, b, shared):
    """E3..E6 for two exams that overlap."""
    names = (a.name, b.name)
    for x in sorted(set(a.rooms) & set(b.rooms)):
        out.add("E3", f"{a.name} and {b.name} are both in {x}", names, a, b, rooms=(x,))
    for p in a.proctors:
        if p in b.proctors:
            out.add("E4", f"{p.label} proctors {a.name} and {b.name} at once", (p.label,) + names, a, b)
    if a.course and a.course == b.course:
        out.add("E5", f"{a.name} and {b.name} are exams of one course, {a.course}", names, a, b)
    n = shared.get(frozenset(names), 0)
    if n:
        out.add("E6", f"{n} students have {a.name} and {b.name} at once", names, a, b)
    for g in sorted(a.groups & b.groups):
        out.add("E6", f"group {g} has {a.name} and {b.name} at once", names + (g,), a, b)


def _midterm_gap(out, placed, gap):
    """E14, for every pair of midterms of one course."""
    by_course = defaultdict(list)
    for e in placed:
        if e.type == "midterm" and e.course and e.date is not None:
            by_course[e.course].append(e)
    for course, mine in by_course.items():
        for a, b in combinations(sorted(mine, key=lambda e: e.date), 2):
            if b.date - a.date < gap:
                out.add("E14", f"{a.name} ({a.date_text}) and {b.name} ({b.date_text}) are midterms of {course} "
                        f"{b.date - a.date} days apart, at least {gap}", (a.name, b.name), b)


def _other_type(out, old_exams, now, wanted):
    """E15: a run for one type leaves the exams of the other type as they were, placed or not."""
    for old in old_exams:
        e = now.get(old.uid)
        if old.type == wanted or e is None:
            continue
        if not old.placed:
            if e.placed:
                out.add("E15", f"{old.name} is no {wanted} and had to stay without a place", (old.name,), e)
        elif (old.date_text, old.start, old.end, old.main, set(old.rooms)) != (e.date_text, e.start, e.end, e.main, set(e.rooms)):
            out.add("E15", f"{old.name} is no {wanted} and had to stay on {old.date_text} at {clock(old.start)}-{clock(old.end)} "
                    f"in {', '.join(old.rooms)}", (old.name,), e)


def _teaching(out, sem, exams):
    """E9 for exams of one date."""
    held = held_on(sem.classes, exams[0].date) if exams else ()
    for e in exams:
        for m in held:
            if not (m.start < e.end and e.start < m.end):
                continue
            c, at = m.cls, dict(day=e.date_text, start=max(m.start, e.start), end=min(m.end, e.end))
            if e.course and e.course == c.code:
                out.add("E9", f"{e.name} overlaps {c.name}, a class of the same course", (e.name, c.name), rooms=e.rooms + [m.room], **at)
            if m.room in e.rooms:
                out.add("E9", f"{e.name} uses {m.room} during {c.name}", (e.name, c.name), rooms=(m.room,), **at)
            for p in e.proctors:
                if p in sem.listed(c):
                    out.add("E9", f"{p.label} proctors {e.name} while teaching {c.name}", (e.name, c.name, p.label), rooms=e.rooms + [m.room], **at)


def _grading(out, sem, e, st):
    """E11."""
    if e.type != "final":
        return
    deadline = day_number(text(st.raw.get("gradingDeadline")) or dig(sem.raw, "modelInputs", "exam", "gradingDeadline"))
    least = number(e.raw.get("minGradingDays"))
    days = least if deadline is None else deadline - e.date
    if deadline is not None and (days < 0 or days < least):
        out.add("E11", f"{e.name} leaves {days} grading days before the deadline, needs {max(least, 0)}", (e.name,), e)
    most = number(num(st.raw.get("maxGradingLoad"), None) if text(st.raw.get("maxGradingLoad")) else dig(sem.raw, "modelInputs", "exam", "maxGradingLoad"))
    helpers = number(e.raw.get("taCount") if text(e.raw.get("taCount")) else e.raw.get("assistantCount"))
    if most > 0 and helpers > 0 and days >= 0 and (deadline is not None or least > 0) and e.demand > most * helpers * days:
        load = f"{e.demand / (helpers * days):.1f}" if days else "all"
        out.add("E11", f"{e.name}: {load} papers per assistant and day, at most {most}", (e.name,), e)


# ==== exported workbooks (EXPORT_FORMAT.md) =========================================================
COURSE_SHEETS = {
    "time_grid": ("day", "slot", "label"), "published_meetings": ("section", "part", "day", "start_slot", "length", "room"),
    "sections": ("section", "course", "codes", "type", "instructor", "dist_of_hours", "expected_enrollment", "class_req"),
    "fixed_times": ("section", "part", "day", "start_slot"), "rooms": ("room", "capacity", "equipment"),
    "common_hours": ("day", "slot"), "instructor_unavailability": ("instructor", "day", "slot")}
EXAM_SHEETS = {"exams": ("exam", "students", "hours", "teaching_assistants"), "exam_slots": ("date", "weekday", "start"),
               "exam_rooms": ("room", "capacity"), "model_schedule": ("exam", "date", "start", "rooms", "students")}
MIDTERM_SHEETS = {"midterms": ("exam", "number", "students", "hours", "teaching_assistants"), "midterm_slots": ("date", "start", "end"),
                  "midterm_schedule": ("exam", "number", "date", "start", "rooms", "students")}


def check_export(semester, courses=None, exams=None, settings=None, rules=None):
    """Compare the two downloaded workbooks (path or bytes, either may be None) with the semester, and judge them alone.

    X1 unreadable file, sheet, column or time label
    Courses, file = semester: X2 classes listed, X3 course, codes, students and staff, X4 meetings listed, X5 their place,
      X6 locked times, X7 rooms and capacities
    Courses, file alone: X8 inside the grid, X9 common hours, X10 room twice, X11 lead twice, X12 room size,
      X13 meetings of one class, X14 lead away, X15 length = part of dist_of_hours
    Exams, file = semester: X16 exams listed, X17 students and duration, X18 schedule listed, X19 its place and students,
      X20 rooms and seats
    Exams, file alone: X21 start of a period, X22 room twice, X23 seats
    Midterms, file = semester: X24 the three sheets are there when they should be, and only then, X25 midterms listed,
      X26 students and duration, X27 periods, X28 schedule listed, X29 its place and students
    Midterms, file alone: X30 inside one period, X31 room twice (also with a final), X32 seats,
      X33 two of one course closer than midterm_gap_days
    """
    import openpyxl  # the only use outside the standard library
    out, sem, st, r = Report(), Semester(semester), Settings(settings), get_rules(semester, rules)
    for source, wanted, check in ((courses, COURSE_SHEETS, _course_file), (exams, EXAM_SHEETS, _exam_file)):
        if source is None:
            continue
        try:
            book = openpyxl.load_workbook(io.BytesIO(source) if isinstance(source, (bytes, bytearray)) else source, data_only=True)
        except Exception as error:  # any broken file is a finding, not a crash
            out.add("X1", f"cannot read the workbook: {error}")
            continue
        sheets = {}
        if check is _exam_file:
            needed = any(key(x.get("type")) == "midterm" for t in ("exams", "examWindows") for x in rows(semester, t))
            for name in MIDTERM_SHEETS:
                if needed != (name in book.sheetnames):
                    out.add("X24", f"sheet {name} is missing" if needed else f"sheet {name} is there, but the semester has no midterms and no days for them", (name,))
            wanted = {**wanted, **{n: c for n, c in MIDTERM_SHEETS.items() if needed and n in book.sheetnames}}
        for name, columns in wanted.items():
            lines = list(book[name].iter_rows(values_only=True)) if name in book.sheetnames else []
            head = [text(c) for c in lines[0]] if lines else []
            for column in columns if any(head) else ():
                if column not in head:
                    out.add("X1", f"sheet {name} has no column {column}", (name, column))
            if not any(head):
                out.add("X1", f"sheet {name} is missing or has no first row", (name,))
            sheets[name] = [dict(zip(head, line)) for line in lines[1:] if any(text(c) for c in line)]
        check(out, sem, sheets, st, r)
    return out.in_order()


def _same_list(out, rule, what, wanted, found):
    """Every key of the semester is in the file exactly as often, and nothing else is."""
    wanted, found = Counter(list(wanted)), Counter(list(found))
    for k in dict.fromkeys([*wanted, *found]):
        if wanted[k] != found[k]:
            names = tuple(map(str, k)) if isinstance(k, tuple) else (k,)
            word = "is missing" if not found[k] else "is not in the semester" if not wanted[k] else f"is listed {found[k]} time(s), not {wanted[k]}"
            out.add(rule, f"{what} {' part '.join(names)} {word}", names)


def _file_meeting(x, grid, r):
    """A row of published_meetings or fixed_times; `ok` when its slots exist and follow each other."""
    day, first, length = weekday(x.get("day")), num(x.get("start_slot"), None), num(x.get("length"), 1)
    slots = [(day, first + i) for i in range(length)] if isinstance(first, int) and isinstance(length, int) and 0 < length <= 48 else []
    times = [grid.get(s) for s in slots]
    ok = bool(times) and None not in times and all(0 <= b[0] - a[1] <= r["max_break_minutes"] for a, b in zip(times, times[1:]))
    return SimpleNamespace(name=text(x.get("section")), part=num(x.get("part"), None), day=day, day_text=text(x.get("day")), first=first,
                           length=length, slots=slots, ok=ok, start=grid.get((day, first), (None,))[0], end=times[-1][1] if ok else None,
                           room=text(x.get("room")))


def _file_staff(x):
    """'lead;assistant' -> ['lead', 'assistant']; the lead may be ''."""
    return [text(p) for p in text(x.get("instructor")).split(";")]


def _course_file(out, sem, sheets, st, r):
    grid = {}  # (day, slot) -> (start, end)
    for x in sheets["time_grid"]:
        times = tuple(minutes(t) for t in text(x.get("label")).split("-"))
        at = weekday(x.get("day")), num(x.get("slot"), None)
        if len(times) == 2 and None not in times + at:
            grid[at] = times
        else:
            out.add("X1", f"time_grid: cannot read {text(x.get('day'))} {text(x.get('slot'))} {text(x.get('label'))!r}", ("time_grid",))
    classes = {c.name: c for c in reversed(sem.classes)}
    info = {text(x.get("section")): x for x in reversed(sheets["sections"])}

    # -- classes and rooms
    _same_list(out, "X2", "class", [c.name for c in sem.classes], [text(x.get("section")) for x in sheets["sections"]])
    for name, x in info.items():
        c = classes.get(name)
        if not c:
            continue
        lead, people = sem.lead(c), _file_staff(x)
        for what, wanted, found in (
                ("course", c.code, text(x.get("course"))), ("students", c.demand, num(x.get("expected_enrollment"))),
                ("codes", set(c.codes), set(words(x.get("codes"), "/")) | {c.code}),
                ("lead", key(lead.label) if lead else "", key(people[0])),
                ("assistants", {key(p.label) for p in sem.assistants(c)}, set(map(key, people[1:])) - {""})):
            if wanted != found:
                out.add("X3", f"{name}: {what} is {_plainly(found)} in the file, {_plainly(wanted)} in the semester", (name, what))
    _room_list(out, "X7", sheets["rooms"], {k: number(v.get("capacity")) for k, v in sem.rooms.items()})

    # -- meetings
    published = [_file_meeting(x, grid, r) for x in sheets["published_meetings"]]
    timed = [(c.name, m) for c in sem.classes for m in c.meetings if m.day_text]
    place = {(n, m.index): m for n, m in reversed(timed)}
    _same_list(out, "X4", "meeting", [(n, m.index) for n, m in timed], [(m.name, m.part) for m in published])
    once = {}
    for m in published:
        once.setdefault((m.name, m.part), m)  # a second row is X4
    for k, m in once.items():
        was = place.get(k)
        if was and (m.ok and (m.day, m.start, m.end) != (was.day, was.start, was.end) or m.room != was.room):
            out.add("X5", f"{m.name} part {m.part} is on {_spot(m)} in the file, on {_spot(was)} in the semester", (m.name,), m)
    locked = [_file_meeting(x, grid, r) for x in sheets["fixed_times"]]
    fixed = [(n, m.index) for n, m in timed if m.fixed]
    _same_list(out, "X6", "locked meeting", fixed, [(m.name, m.part) for m in locked])
    for m in locked:
        was = place.get((m.name, m.part))
        if was and was.fixed and (m.day, m.start) != (was.day, was.start):
            out.add("X6", f"{m.name} part {m.part} is locked on {m.day_text} {clock(m.start) or 'outside the grid'}, in the semester on {was.day_text} {clock(was.start)}",
                    (m.name,), day=DAYS[m.day] if m.day is not None else m.day_text, start=m.start)

    # -- the file alone
    capacity = {text(x.get("room")): number(x.get("capacity")) for x in sheets["rooms"]}
    common = {(weekday(x.get("day")), num(x.get("slot"))) for x in sheets["common_hours"]}
    away = {(key(x.get("instructor")), weekday(x.get("day")), num(x.get("slot"))) for x in sheets["instructor_unavailability"]}
    by_day = defaultdict(list)
    for m in once.values():
        x, who = info.get(m.name, {}), f"{m.name} part {m.part}"
        m.cls, m.lead, m.course = classes.get(m.name), _file_staff(x)[0], text(x.get("course"))
        if m.ok:
            by_day[m.day].append(m)
        else:
            out.add("X8", f"{who}: {m.length} hour(s) from slot {m.first} of {m.day_text} are not in the grid", (m.name,), m)
        hit = [s for d, s in m.slots if (d, s) in common]
        if hit:
            out.add("X9", f"{who} is in a common hour, slot {hit[0]}", (m.name,), m)
        hit = [s for d, s in m.slots if (key(m.lead), d, s) in away]
        if hit and m.lead and not st.on("ignoreUnavailability") and _lead_teaches(m, st):
            out.add("X14", f"{who} is in an hour when {m.lead} is away, slot {hit[0]}", (m.name, m.lead), m)
        need = Fraction(str(number(x.get("expected_enrollment")))) * (100 + Fraction(str(st.margin))) / 100
        if m.room and m.room not in capacity:
            out.add("X12", f"{who}: room {m.room} is not in the file", (m.name,), m)
        elif m.room and capacity[m.room] < need and not st.on("allowOverflow"):
            out.add("X12", f"{who} needs {math.ceil(need)} seats, {m.room} has {capacity[m.room]}", (m.name,), m)
        parts = text(x.get("dist_of_hours")).split("+")
        if x and not (isinstance(m.part, int) and 0 <= m.part < len(parts) and num(parts[m.part], None) == m.length):
            out.add("X15", f"{who} has {m.length} hour(s), dist_of_hours is {text(x.get('dist_of_hours')) or 'blank'}", (m.name,), m)
    for mine in by_day.values():
        for a, b in combinations(sorted(mine, key=lambda m: m.start), 2):
            together = a.start < b.end and b.start < a.end
            if a.name == b.name:
                if together or not st.on("sameDayParts"):
                    out.add("X13", f"{a.name}: parts {a.part} and {b.part} {'overlap' if together else 'are on one day'}", (a.name,), a, b)
                continue
            # what the file cannot say comes from the semester: calendars, teams, who really teaches
            if not together or a.cls and b.cls and not common_weeks(a.cls.weeks_on(a.day), b.cls.weeks_on(b.day)):
                continue
            if a.room and a.room == b.room:
                out.add("X10", f"{a.name} and {b.name} are both in {a.room}", (a.name, b.name), a, b)
            team = a.cls and b.cls and a.course == b.course and \
                (a.cls.policy == b.cls.policy == "team-taught pool" or st.on("teamLectures") and a.cls.lecture and b.cls.lecture)
            if a.lead and key(a.lead) == key(b.lead) and not team and _lead_teaches(a, st) and _lead_teaches(b, st):
                out.add("X11", f"{a.lead} leads {a.name} and {b.name} at once", (a.lead, a.name, b.name), a, b)


def _lead_teaches(m, st):
    return not m.cls or m.cls.policy != "coordinator only" and (m.cls.lecture or not st.on("nonLectureStaff"))


def _plainly(x):
    return (", ".join(sorted(map(str, x))) if isinstance(x, (set, list)) else text(x)) or "blank"


def _spot(m):
    return f"{m.day_text} {clock(m.start) or '?'}-{clock(m.end) or '?'} in {m.room or 'no room'}"


def _room_list(out, rule, lines, wanted):
    _same_list(out, rule, "room", wanted, [text(x.get("room")) for x in lines])
    for x in lines:
        code = text(x.get("room"))
        if code in wanted and num(x.get("capacity")) != wanted[code]:
            out.add(rule, f"room {code} has {_plainly(x.get('capacity'))} seats in the file, {wanted[code]} in the semester", (code,), rooms=(code,))


def _exam_file(out, sem, sheets, st, r):
    exams, finals, seen = read_exams(sem), {}, Counter()
    for e in exams:
        if e.type == "final":
            seen[e.name] += 1
            finals[e.name if seen[e.name] == 1 else f"{e.name} / {seen[e.name]}"] = e
    info = {text(x.get("exam")): x for x in reversed(sheets["exams"])}
    _same_list(out, "X16", "exam", finals, [text(x.get("exam")) for x in sheets["exams"]])
    _exam_data(out, "X17", info, finals)
    seats = {text(x.get("room")): number(x.get("capacity")) for x in sheets["exam_rooms"]}
    _room_list(out, "X20", sheets["exam_rooms"], {k: exam_seats(v) for k, v in sem.rooms.items()})
    placed, held = {n: e for n, e in finals.items() if e.placed}, []
    if placed:  # else the schedule holds older, imported rows: nothing to compare or judge
        schedule = sheets["model_schedule"]
        _same_list(out, "X18", "scheduled exam", placed, [text(x.get("exam")) for x in schedule])
        periods = {(day_number(x.get("date")), minutes(x.get("start"))) for x in sheets["exam_slots"]}
        lines = dict(reversed({text(x.get("exam")): x for x in reversed(schedule)}.items()))
        held = _schedule(out, lines, info, placed, seats, ("X19", "X23"))
        for h in held:
            if None in (h.date, h.start) or (h.date, h.start) not in periods:
                out.add("X21", f"{h.name} does not start at the start of a period", (h.name,), rooms=h.rooms, **h.at)
        _rooms_twice(out, "X22", combinations(held, 2))
    _midterm_file(out, sem, sheets, [e for e in exams if e.type == "midterm"], held, seats, r)


def _midterm_file(out, sem, sheets, exams, finals, seats, r):
    """X25..X33. A sheet that is missing is X24 and is not looked at; so are all when none should be there."""
    count, pairs = Counter(), []
    for e in exams:
        count[e.course] += 1
        pairs.append((e.name, text(num(e.raw.get("number"), None)) or str(count[e.course])))
    midterms, info, inside = dict(zip(_midterm_names(pairs), exams)), {}, None
    if "midterms" in sheets:
        info = _midterm_lines(sheets["midterms"])
        _same_list(out, "X25", "midterm", midterms, info)
        _exam_data(out, "X26", info, midterms)
    if "midterm_slots" in sheets:
        inside = _periods(sheets["midterm_slots"])
        wanted = _periods(x for x in rows(sem.raw, "examWindows") if key(x.get("type")) == "midterm")
        for d in dict.fromkeys([*wanted, *inside]):
            lost, extra = (list((Counter(x) - Counter(y)).elements()) for x, y in ((wanted[d], inside[d]), (inside[d], wanted[d])))
            for was, now in zip_longest(lost, extra):  # one that is lost and one that is new on a date: its hours were changed
                a, b, day = now or was
                hours = lambda w: f"{clock(w[0]) or '?'}-{clock(w[1]) or '?'}"
                message = f"is {hours(now)} in the file, {hours(was)} in the semester" if now and was else f"{hours(was)} is missing" if was else f"{hours(now)} is not in the semester"
                out.add("X27", f"the period for midterms on {day or 'a blank date'} {message}", (day,), day=day, start=a, end=b)
    if "midterm_schedule" not in sheets:
        return
    lines, placed = _midterm_lines(sheets["midterm_schedule"]), {n: e for n, e in midterms.items() if e.placed}
    _same_list(out, "X28", "scheduled midterm", placed, lines)
    held = _schedule(out, lines, info, placed, seats, ("X29", "X32"))
    for h in held if inside is not None else ():
        if None in (h.date, h.start) or not any(None not in (a, b) and a <= h.start and h.end <= b for a, b, _ in inside.get(h.date, ())):
            out.add("X30", f"{h.name} is not inside a period for midterms", (h.name,), rooms=h.rooms, **h.at)
    _rooms_twice(out, "X31", [*combinations(held, 2), *((a, b) for a in finals for b in held)])
    by_course = defaultdict(list)  # the file has no course: it comes from the semester, else the exam's name stands for it
    for h in held:
        if h.date is not None:
            by_course[midterms[h.name].course if h.name in midterms else text(lines[h.name].get("exam"))].append(h)
    for course, mine in by_course.items():
        for a, b in combinations(sorted(mine, key=lambda h: h.date), 2):
            if course and b.date - a.date < r["midterm_gap_days"]:
                out.add("X33", f"{a.name} and {b.name} are midterms of {course} {b.date - a.date} days apart, at least {r['midterm_gap_days']}",
                        (a.name, b.name), rooms=b.rooms, **b.at)


def _periods(lines):
    """{day number: [(start, end, date as written)]}, in order of time."""
    found = defaultdict(list)
    for x in lines:
        found[day_number(x.get("date"))].append((minutes(x.get("start")), minutes(x.get("end")), text(x.get("date"))[:10]))
    return defaultdict(list, {d: sorted(w, key=lambda p: (p[0] or 0, p[1] or 0)) for d, w in found.items()})


def _midterm_names(pairs):
    """(exam, number) -> 'CS 201 midterm 1'; a second one with the same name and number gets ' / 2'."""
    seen, out = Counter(), []
    for pair in pairs:
        seen[pair] += 1
        out.append(f"{pair[0]} midterm {pair[1] or '?'}" + (f" / {seen[pair]}" if seen[pair] > 1 else ""))
    return out


def _midterm_lines(lines):
    return dict(zip(_midterm_names([(text(x.get("exam")), text(num(x.get("number"), None)) or text(x.get("number"))) for x in lines]), lines))


def _exam_data(out, rule, info, exams):
    """Students and duration of each listed exam."""
    for name, x in info.items():
        e = exams.get(name)
        if e and num(x.get("students")) != e.demand:
            out.add(rule, f"{name} has {_plainly(x.get('students'))} students in the file, {e.demand} in the semester", (name, "students"))
        if e and abs(number(x.get("hours")) * 60 - number(e.raw.get("duration"))) >= 1:  # hours may be rounded
            out.add(rule, f"{name} lasts {_plainly(x.get('hours'))} hours in the file, {_plainly(e.raw.get('duration'))} minutes in the semester", (name, "hours"))


def _schedule(out, lines, info, placed, seats, rules):
    """Place, students and seats of each scheduled exam: lines {name: row}, info {name: row with `hours`}. Returns the sittings."""
    held, (place_rule, seat_rule) = [], rules
    for name, x in lines.items():
        date, start, rooms = day_number(x.get("date")), minutes(x.get("start")), words(x.get("rooms"))
        end = None if start is None else start + round(number(info.get(name, {}).get("hours")) * 60)
        at = dict(day=text(x.get("date"))[:10], start=start, end=end)
        e = placed.get(name)
        if e and ((date, start) != (e.date, e.start) or sorted(rooms) != sorted(e.rooms)):
            out.add(place_rule, f"{name} is on {at['day']} {clock(start)} in {_plainly(rooms)} in the file, on {e.date_text} {clock(e.start)} in {_plainly(e.rooms)} in the semester",
                    (name,), rooms=rooms, **at)
        if e and num(x.get("students")) != e.demand:
            out.add(place_rule, f"{name} has {_plainly(x.get('students'))} students in the schedule, {e.demand} in the semester", (name, "students"), rooms=rooms, **at)
        for room in dict.fromkeys(rooms):
            if room not in seats:
                out.add(seat_rule, f"{name}: room {room} is not in the file", (name, room), rooms=(room,), **at)
        total, need = sum(seats.get(x, 0) for x in set(rooms)), number(x.get("students"))
        if total < need:
            out.add(seat_rule, f"{name} needs {need} seats, its rooms have {total}", (name,), rooms=rooms, **at)
        held.append(SimpleNamespace(name=name, date=date, start=start, end=end, rooms=rooms, at=at))
    return held


def _rooms_twice(out, rule, pairs):
    for a, b in pairs:
        if None in (a.date, a.start, b.start) or a.date != b.date or not (a.start < b.end and b.start < a.end):
            continue
        a, b = sorted((a, b), key=lambda h: (h.start, h.end, h.name))
        for room in sorted(set(a.rooms) & set(b.rooms)):
            out.add(rule, f"{a.name} and {b.name} are both in {room}", (a.name, b.name), day=a.at["day"], start=max(a.start, b.start), end=min(a.end, b.end), rooms=(room,))


def main(argv=None):
    parser = argparse.ArgumentParser(prog="independent.checker", description="Check a course timetable and an exam plan.")
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--settings")
    parser.add_argument("--engine", choices=("builtin", "team"), default="builtin")
    parser.add_argument("--only", choices=("courses", "exams"), help="which part was planned; default: both")
    parser.add_argument("--courses-xlsx", help="also check this download against after.json")
    parser.add_argument("--exams-xlsx")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    def load(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    before, after, settings = load(args.before), load(args.after), load(args.settings) if args.settings else None
    found = []

    def with_table(name):  # when both parts are checked, each answers for its own placements only
        return {**before, name: after.get(name)} if args.only is None and isinstance(before, dict) and isinstance(after, dict) else before
    if args.only != "exams":
        found += check_courses(with_table("exams"), after, settings, args.engine)
    if args.only != "courses":
        found += check_exams(with_table("courses"), after, settings)
    if args.courses_xlsx or args.exams_xlsx:
        found += check_export(after, args.courses_xlsx, args.exams_xlsx, settings)
    if args.json:
        print(json.dumps([asdict(v) for v in found], indent=1, ensure_ascii=False))
    else:
        print("\n".join(map(str, found)) or "no violations")
        print(f"{len(found)} violation(s)" if found else "", file=sys.stderr)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
