"""Quality of a course timetable or an exam plan, measured from the data alone (MODEL_SPEC.md, section 4).

Nothing here says whether a plan is allowed: that is checker.py, from which nothing is imported.
"""
from collections import Counter, defaultdict
from datetime import date
from itertools import combinations

from ._data import (Semester, Settings, common_weeks, course_table, exam_seats, exams_overlap,
                    first_weekday, get_rules, held_on, key, mapping, minutes, number, day_number, peak, read_exams, rows, shared_students,
                    starts_too_early, text, week_number, weekday, DAYS)

COURSE_WEIGHTS = {"moved": 10, "room": 5, "fac": 3, "morning": 2, "pref": 0.1, "empty": 0.01, "order": 1,
                  "samecode": 1, "spread_lec": 0.5, "spread_other": 0.2, "soft_block": 1}
EXAM_WEIGHTS = {"unplaced": 1000, "same_day": 5, "next_day": 1, "back_to_back": 3, "grading": 0.25, "same_week": 0.5,
                "week_load": 2, "missed_class": 10, "room": 1, "empty_seats": 0.01, "crowding": 1, "wrong_type": 1}
ALIASES = {"room_change": "room", "faculty_hour": "fac", "morning_rec": "morning", "instructor_pref": "pref", "empty_seats": "empty"}


def _mean(values):
    values = list(values)
    return sum(values) / len(values) if values else None


def _jain(values):
    """1 = all equal, 1/n = one person does everything."""
    values = list(values)
    squares = sum(v * v for v in values)
    return sum(values) ** 2 / (len(values) * squares) if squares else None


def _weights(defaults, workbook, given, aliases):
    """Settings first, then the workbook, then the defaults."""
    out = dict(defaults)
    for source in (workbook or {}, given or {}):
        for k, v in source.items():
            k = aliases.get(k, k)
            if k in out and text(v):
                out[k] = number(v, out[k])
    return out


def _weigh(terms, weights):
    parts = {k: terms[k] * weights[k] for k in terms}
    return {"terms": terms, "weights": weights, "costs": parts, "total": sum(parts.values())}


# ==== exams =======================================================================================
def evaluate_exams(semester, enrolment=None, rules=None, proctor_pool=None, same_type_only=True):
    """Quality of an exam plan.

    enrolment {student: [exam names]}: every number is exact. Without it, `pairs` comes from the
    shared_students rows and `units` from the confirmed groups; `basis` says which was used.
    proctor_pool: e-mails or names that could have had duties; default: those who have one.
    """
    sem, r = Semester(semester), get_rules(semester, rules)
    exams = read_exams(sem)
    good = [e for e in exams if e.ok]
    short = r["short_break_minutes"]

    # who has which exams
    by_name = defaultdict(list)
    for e in good:
        by_name[e.name].append(e)
    if enrolment is not None:
        basis, unit_kind = "enrolment", "student"
        units = {u: [e for n in dict.fromkeys(names) for e in by_name.get(text(n), ())] for u, names in enrolment.items()}
        shared = Counter(frozenset((a.uid, b.uid)) for mine in units.values() for a, b in combinations(mine, 2))
        weight = lambda a, b: shared.get(frozenset((a.uid, b.uid)), 0)
        takers = defaultdict(set)
        for u, names in enrolment.items():
            for n in names:
                takers[text(n)].add(u)
        both = lambda x, y: len(takers.get(x, set()) & takers.get(y, set())) if x != y else 0
    else:
        basis, unit_kind = "shared_students rows and confirmed groups", "group"
        units = defaultdict(list)
        for e in good:
            for g in e.groups:
                units[g].append(e)
        table = shared_students(sem.raw)
        both = lambda x, y: table.get(frozenset((x, y)), 0)
        weight = lambda a, b: both(a.name, b.name)

    pairs = dict.fromkeys(("overlapping", "same_day", "same_day_same_type", "back_to_back", "consecutive_days"), 0)
    count = dict.fromkeys(pairs, 0)
    for a, b in combinations(good, 2):
        n = weight(a, b) if abs(a.date - b.date) <= 1 else 0
        for name, true in (("overlapping", exams_overlap(a, b)), ("same_day", a.date == b.date),
                           ("same_day_same_type", a.date == b.date and a.type == b.type),
                           ("back_to_back", _back_to_back(a, b, short)), ("consecutive_days", abs(a.date - b.date) == 1)) if n else ():
            pairs[name] += n * true
            count[name] += true

    two = three = conflicts = close = successive = 0
    gaps, tightest = [], {}
    for u, mine in units.items():
        per_day = Counter(e.date for e in mine)
        two += sum(n == 2 for n in per_day.values())
        three += sum(n > 2 for n in per_day.values())
        successive += sum(d + 1 in per_day for d in per_day)
        conflicts += sum(exams_overlap(a, b) for a, b in combinations(mine, 2))
        close += sum(_back_to_back(a, b, short) for a, b in combinations(mine, 2))
        dates = sorted(e.date for e in mine)
        own = [b - a for a, b in zip(dates, dates[1:])]
        gaps += own
        if own:
            tightest[u] = min(own)

    # rooms
    seats = {id(e): sum(exam_seats(sem.rooms[x]) for x in dict.fromkeys(e.rooms) if x in sem.rooms) for e in good}
    offered = sum(seats.values())
    fits = [e.demand / seats[id(e)] for e in good if seats[id(e)]]
    kinds = {code: key(x.get("type")) for code, x in sem.rooms.items()}
    empty = sum(max(0, seats[id(e)] - e.demand) for e in good)
    booked = [x for e in good for x in dict.fromkeys(e.rooms)]
    crowding = sum(len(set(a.rooms)) * len(set(b.rooms)) for a, b in combinations(good, 2) if exams_overlap(a, b))

    # grading, finals only: days after the first day of the finals (first window, else first placed final)
    finals = [e for e in good if e.type == "final"]
    opened = [day_number(w.get("date")) for w in rows(sem.raw, "examWindows") if key(w.get("type")) == "final"]
    first = min((d for d in opened if d is not None), default=min((e.date for e in finals), default=None))

    # midterms: how they are spread over the weeks, and the classes that students miss
    midterms, begins = [e for e in good if e.type == "midterm"], first_weekday(sem.raw)
    per_week = defaultdict(list)
    for e in midterms:
        per_week[week_number(e.date, begins)].append(e)
    week_pairs = [p for mine in per_week.values() for p in combinations(mine, 2)]
    week_load = sum(2 if a.date == b.date else 1 for a, b in week_pairs)
    same_week = sum(weight(a, b) for a, b in week_pairs)
    missed = _missed_class(sem, midterms, exams, both)

    # proctors
    duties = defaultdict(list)
    for e in good:
        for p in e.proctors:
            duties[p].append(e)
    pool = list(dict.fromkeys([sem.person(t) for t in proctor_pool or ()] + list(duties)))
    load = [len(duties.get(p, ())) for p in pool]
    time = [sum(e.end - e.start for e in duties.get(p, ())) for p in pool]
    per_date = Counter(text(e.raw.get("date")) for e in good)
    sitting = Counter()
    for e in good:
        sitting[text(e.raw.get("date"))] += e.demand
    return {
        "basis": basis,
        "exams": len(exams), "placed": sum(e.placed for e in exams), "unplaced": sum(not e.placed for e in exams),
        "pairs": pairs, "exam_pairs": count,  # students summed over exam pairs; number of such exam pairs
        "units": {"kind": unit_kind, "count": len(units), "overlapping_pairs": conflicts, "days_with_2_exams": two,
                  "days_with_3_or_more_exams": three, "back_to_back_pairs": close, "consecutive_day_pairs": successive},
        "spacing_days": {"min": min(gaps, default=None), "mean": _mean(gaps), "mean_of_tightest": _mean(tightest.values())},
        "daily_load": {"exams": dict(sorted(per_date.items())), "seated": dict(sorted(sitting.items())),
                       "max_exams": max(per_date.values(), default=0), "mean_exams": _mean(per_date.values())},
        "rooms": {"used": len(booked), "distinct": len(set(booked)), "empty_seats": empty, "seats": offered,
                  "fit_percent": 100 * sum(e.demand for e in good) / offered if offered else None,
                  "mean_fit_percent": 100 * _mean(fits) if fits else None},
        "proctors": {"count": len(pool), "duties": {p.label: n for p, n in zip(pool, load)}, "minutes": {p.label: n for p, n in zip(pool, time)},
                     "max_minus_min": max(load) - min(load) if load else None, "jain": _jain(load),
                     "back_to_back": sum(_back_to_back(a, b, short) for mine in duties.values() for a, b in combinations(mine, 2))},
        "finals": {"placed": len(finals), "proposed_days": r["finals_days"],
                   "days": max(e.date for e in finals) - min(e.date for e in finals) + 1 if finals else 0},
        # per_week: by the first date of the week; pairs_in_one_week: a pair on one date counts twice; the last two are students, summed over exam pairs and over missed classes
        "midterms": {"placed": len(midterms), "per_week": {date.fromordinal(max(1, w * 7 + 1 + begins)).isoformat(): len(mine) for w, mine in sorted(per_week.items())},
                     "pairs_in_one_week": week_load, "same_week": same_week, "missed_class": missed},
        "objective_terms": {
            "unplaced": sum(not e.placed for e in exams),
            "same_day": pairs["same_day_same_type" if same_type_only else "same_day"] / 100,
            "next_day": pairs["consecutive_days"] / 100,
            "back_to_back": pairs["back_to_back"] / 100,
            "grading": sum(number(e.raw.get("gradingLoad")) * max(0, e.date - first) for e in finals) / 40,
            "same_week": same_week / 100, "week_load": week_load / 100, "missed_class": missed / 100,
            "room": len(booked), "empty_seats": empty, "crowding": crowding / 100,
            "wrong_type": sum(kinds.get(x, "") != key(e.raw.get("preferredClassroomType")) for e in good
                              if text(e.raw.get("preferredClassroomType")) for x in dict.fromkeys(e.rooms))},
        "workbook_weights": {text(w.get("name")): w.get("weight") for w in rows(sem.raw, "modelInputs", "exam", "tables", "weights")},
    }


def _missed_class(sem, midterms, exams, both):
    """Students who have a class during a midterm. Only a course with one placed lecture class is counted, once for
    each midterm: there all of its students are in that class. both(x, y): students of two exam names."""
    only, names = [], defaultdict(set)
    for mine in sem.by_course.values():
        placed = [c for c in mine if c.lecture and c.placed]
        only += placed if len(placed) == 1 else []
    for x in exams:
        names[x.course].add(x.name)
    total = 0
    for e in midterms:
        during = {m.cls.code for m in held_on(only, e.date) if m.start < e.end and e.start < m.end}
        total += sum(max((both(e.name, n) for n in names.get(code, ())), default=0) for code in during - {e.course})
    return total


def _back_to_back(a, b, short):
    """One after the other on one date with a break shorter than `short` minutes (overlaps are not breaks)."""
    return a.date == b.date and 0 <= max(a.start, b.start) - min(a.end, b.end) < short


def exam_objective(result_or_semester, weights=None, **options):
    """The exam table of section 4. Always from shared_students unless `enrolment=` is passed on."""
    result = result_or_semester if "objective_terms" in result_or_semester else evaluate_exams(result_or_semester, **options)
    w = _weights(EXAM_WEIGHTS, result["workbook_weights"], weights, {})
    w["same_day"] = max(w["same_day"], 2 * w["next_day"])
    return _weigh(result["objective_terms"], w)


# ==== courses =====================================================================================
def _slot_starts(sem):
    """(day, slot number) -> start of that slot: by `time_grid` labels, else the day's n-th slot counted from 0."""
    grid = {(d, i): a for d, slots in sem.slots.items() for i, (a, _) in enumerate(slots)}
    for r in course_table(sem.raw, "time_grid"):
        at, d = minutes(text(r.get("label")).split("-")[0]), weekday(r.get("day"))
        if at is not None:
            for day in [d] if d is not None else range(7):
                grid[day, number(r.get("slot"))] = at
    return grid


def _prerequisites(sem):
    """course -> everything it needs, directly or indirectly"""
    direct = defaultdict(set)
    for r in course_table(sem.raw, "prerequisites"):
        direct[text(r.get("course"))].add(text(r.get("prerequisite")))
    out = {}
    for course in list(direct):
        found, todo = set(), [course]
        while todo:
            for p in direct.get(todo.pop(), set()) - found:
                found.add(p)
                todo.append(p)
        out[course] = found
    return out


def _beyond_first(meetings_at_slot):
    """How many classes run in parallel beyond the first, in the fullest week."""
    return max(0, peak([m.weeks for m in meetings_at_slot]) - 1)


def evaluate_courses(before, after, settings=None, rules=None):
    """Quality of a course timetable. before=None: nothing counts as moved."""
    sem, st, r = Semester(after), Settings(settings), get_rules(before or after, rules)
    old = {c.uid: c for c in Semester(before).classes} if before is not None else {}
    placed = [c for c in sem.classes if c.placed]
    meetings = [m for c in placed for m in c.usable]
    slots = {m: sem.covered(m) for m in meetings}
    at_slot = defaultdict(list)
    for m in meetings:
        for s in slots[m]:
            at_slot[s].append(m)
    grid = _slot_starts(sem)

    # stability: only meetings that had a place in the input can be moved
    moved = rooms_changed = 0
    for m in meetings:
        was = old.get(m.cls.uid)
        was = was.meetings[m.index] if was and m.index < len(was.meetings) else None
        moved += bool(was and was.day_text) and (was.day, was.start) != (m.day, m.start)
        rooms_changed += bool(was and was.room) and was.room != m.room

    # instructor wishes
    penalty = defaultdict(float)
    for x in course_table(sem.raw, "instructor_preferences"):
        p, at = sem.table_person(x.get("instructor")), grid.get((weekday(x.get("day")), number(x.get("slot"))))
        if p and at is not None:
            penalty[p, weekday(x.get("day")), at] += number(x.get("penalty"))
    points = sum(penalty.get((p, *s), 0) for m in meetings if m.cls.lecture for p in sem.listed(m.cls) for s in slots[m])
    lead_points = sum(penalty.get((sem.lead(m.cls), *s), 0) for m in meetings for s in slots[m])
    outside_meetings = outside_hours = 0
    for m in meetings:
        for p in sem.active(m.cls, st):
            marks = p.row.get("availability")
            if isinstance(marks, dict) and any(key(v) == "preferred" for v in marks.values()):
                hours = [h for h in range(24) if sem.cell_time(h)[0] < m.end and m.start < sem.cell_time(h)[1]]
                missed = len(hours) - len(sem.cells(p.row, m.day, m.start, m.end, "preferred"))
                outside_meetings += missed > 0
                outside_hours += missed

    # faculty meeting hours
    faculty_of = {}
    for d in rows(sem.raw, "departments"):
        for name in filter(None, (key(d.get("name")), key(d.get("abbreviation")))):
            faculty_of.setdefault(name, key(d.get("faculty")))
    hours = {(key(x.get("faculty")), weekday(x.get("day")), grid.get((weekday(x.get("day")), number(x.get("slot")))))
             for x in course_table(sem.raw, "faculty_hours") if text(x.get("faculty"))}

    def faculty(c):
        return key(c.course.get("faculty")) or faculty_of.get(key(c.course.get("department")), "")
    fac = sum((faculty(m.cls), *s) in hours for m in meetings for s in slots[m]) if hours else 0

    # order, same subject code, spread, soft groups
    free = {text(x.get("course")) for x in course_table(sem.raw, "order_exceptions")}
    order = sum(starts_too_early(p, l) for code, mine in sem.by_course.items() if code not in free
                for p in mine if p.placed and p.ordered for l in mine if l.placed and l.lecture)
    needs = _prerequisites(sem)
    same_code = 0
    spread = {True: 0, False: 0}
    for here in at_slot.values():
        by_subject, by_type = defaultdict(list), defaultdict(list)
        for m in here:
            by_type[m.cls.code, m.cls.lecture, m.cls.type].append(m)
            if m.cls.lecture:
                by_subject[m.cls.code.split(" ")[0]].append(m)
        for (_, lecture, _), mine in by_type.items():
            spread[lecture] += _beyond_first(mine)
        for mine in by_subject.values():
            for a, b in combinations(mine, 2):
                x, y = a.cls.code, b.cls.code
                same_code += x != y and y not in needs.get(x, ()) and x not in needs.get(y, ()) and common_weeks(a.weeks, b.weeks)
    blocks = {g: v for g, v in sem.groups().items() if g[0] == "block"}  # not the groups from rules
    share = {text(k): number(v, 50) for k, v in mapping(sem.raw, "modelInputs", "course", "blockWeights").items()}
    soft = [(name, codes, share.get(name, 50)) for (_, name), (policy, codes) in blocks.items()
            if policy == "soft (weighted)" or st.blocks == "soft" and policy != "off"]
    soft += [(f"{a} / {b}", {a, b}, number(x.get("weight"), 100)) for x in rows(sem.raw, "modelInputs", "course", "clashWeights")
             for a, b in [(text(x.get("courseA")), text(x.get("courseB")))]]
    soft_cost, soft_slots = 0, 0
    for name, codes, percent in soft:
        for here in at_slot.values():
            extra = _beyond_first([m for m in here if m.cls.single and codes.intersection(m.cls.codes)])
            soft_slots += extra
            soft_cost += extra * percent / 100

    # rooms
    empty = used = offered = 0
    fits = []
    for m in meetings:
        capacity = number(sem.rooms.get(m.room, {}).get("capacity"))
        if m.room in sem.rooms:
            empty += max(0, capacity - m.cls.demand * (1 + st.margin / 100)) * len(slots[m])
            used += m.cls.demand * len(slots[m])
            offered += capacity * len(slots[m])
            if capacity:
                fits.append(m.cls.demand / capacity)

    # idle time between the classes that every student of a group attends
    gaps = {}
    for (_, name), (_, codes) in blocks.items():
        per_day = defaultdict(list)
        for m in meetings:
            if m.cls.single and codes.intersection(m.cls.codes):
                per_day[m.day].append(m)
        idle = 0
        for mine in per_day.values():
            mine.sort(key=lambda m: m.start)
            until = mine[0].end
            for m in mine[1:]:
                idle += m.start - until if m.start - until > r["max_break_minutes"] else 0
                until = max(until, m.end)
        gaps[name] = idle

    # teaching minutes of a person on a day, parallel classes once
    taught = defaultdict(list)
    for m in meetings:
        for p in sem.active(m.cls, st):
            taught[p, m.day].append((m.start, m.end))
    load = {}
    for (p, day), spans in taught.items():
        total = until = 0
        for a, b in sorted(spans):
            total += max(0, b - max(a, until))
            until = max(until, b)
        load.setdefault(p.label, {})[DAYS[day]] = total
    daily = [v for days in load.values() for v in days.values()]
    morning = sum(not m.cls.lecture and m.start < r["morning_until"] for m in meetings)
    return {
        "classes": len(sem.classes), "placed": len(placed), "unplaced": len(sem.classes) - len(placed), "meetings": len(meetings),
        "moved_meetings": moved, "room_changes": rooms_changed,
        "preference_points": points, "preference_points_lead_all_classes": lead_points,
        "meetings_outside_preferred": outside_meetings, "hours_outside_preferred": outside_hours,
        "morning_practice": morning, "faculty_hour_slots": fac, "order_pairs": order, "samecode_slots": same_code,
        "spread_lecture": spread[True], "spread_other": spread[False], "soft_group_slots": soft_slots,
        "empty_seat_slots": empty, "room_fit_percent": 100 * used / offered if offered else None,
        "mean_room_fit_percent": 100 * _mean(fits) if fits else None,
        "group_idle_minutes": gaps,
        "instructor_daily_minutes": {"by_person": load, "max": max(daily, default=0), "mean": _mean(daily)},
        "objective_terms": {"moved": moved, "room": rooms_changed, "fac": fac, "morning": morning, "pref": points, "empty": empty,
                            "order": order, "samecode": same_code, "spread_lec": spread[True], "spread_other": spread[False],
                            "soft_block": soft_cost},
        "workbook_weights": {text(w.get("name")): w.get("weight") for w in course_table(sem.raw, "weights")},
    }


def course_objective(result_or_semesters, weights=None, settings=None, rules=None):
    """"Courses, optimization model" of section 4, from an evaluate_courses result or a pair (before, after)."""
    result = result_or_semesters
    if not isinstance(result, dict):
        result = evaluate_courses(*result_or_semesters, settings=settings, rules=rules)
    given = {**(mapping(settings, "weights") if settings else {}), **(weights or {})}
    return _weigh(result["objective_terms"], _weights(COURSE_WEIGHTS, result["workbook_weights"], given, ALIASES))
