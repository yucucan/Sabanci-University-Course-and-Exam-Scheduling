"""Measure the baseline and the generated placements in the same units."""

from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from semester import (
    active_on,
    lone_lectures,
    shared_by_course,
    DAY,
    calendar_hours,
    cells_at_40,
    block_policy,
    context,
    exam_rooms,
    exam_seats,
    minutes,
    parts,
    preference_ids,
    sections,
    soft_relationship_rules,
    tables,
    section_info,
    dates_overlap,
    rule_broken,
)
from university import university


def course_metrics(state, original, weights):
    uni, standard = university(state), cells_at_40(state)
    ctx = context(state)
    rooms = ctx[3]
    people = ctx[1]
    pref = {
        (str(p["instructor"]), p["day"], p["slot"]): p["penalty"]
        for p in tables(state, "course").get("instructor_preferences", [])
    }
    pref_id = preference_ids(state)
    slots = {
        (s["day"], s["label"].split("-")[0]): s["slot"]
        for s in tables(state, "course").get("time_grid", [])
    }
    counts = Counter(unplaced=0, moved=0, room_change=0, morning_rec=0, instructor_pref=0, empty_seats=0)
    preferred = {p["email"] for p in people.values() if "Preferred" in p.get("availability", {}).values()}
    soft_pairs = soft_relationship_rules(state)
    course_inputs = state.get("modelInputs", {}).get("course") or {}
    block_policies = course_inputs.get("blockPolicies") or {}
    block_weights = course_inputs.get("blockWeights") or {}
    clash_pair_weights = {}
    for row in course_inputs.get("clashWeights") or []:
        if not isinstance(row, dict):
            continue
        ca, cb = str(row.get("courseA") or "").strip(), str(row.get("courseB") or "").strip()
        if ca and cb and ca != cb:
            try:
                cw = max(0.0, min(100.0, float(row.get("weight", 0))))
            except (TypeError, ValueError):
                cw = 0.0
            if cw > 0:
                key = frozenset((ca, cb))
                clash_pair_weights[key] = max(clash_pair_weights.get(key, 0.0), cw)
    events = []
    changed = set()
    used = available = placed = 0
    for (c, k, r), (_, _, prior) in zip(sections(state), sections(original)):
        if not all(p.get("day") and p.get("classroom") for p in parts(r)):
            counts["unplaced"] += 1
            if any(p.get("day") for p in parts(prior)):
                changed.add(c["code"])
            continue
        placed += 1
        info = section_info(c, k, r, ctx)
        previous = parts(prior)
        for i, p in enumerate(parts(r)):
            old = previous[i] if i < len(previous) else {}
            length = uni.length(minutes(p["end"]) - minutes(p["start"]))
            moved = bool(old.get("day")) and any(p.get(f) != old.get(f) for f in ("day", "start", "end"))
            room_change = bool(old.get("classroom")) and p["classroom"] != old["classroom"]
            if moved or room_change or not old.get("classroom"):
                changed.add(c["code"])
            counts["moved"] += moved
            counts["room_change"] += room_change
            counts["morning_rec"] += k == "labs" and minutes(p["start"]) < uni.morning
            day = p["day"].title()[:3]
            slot = slots.get((day, p["start"]))
            if slot is not None:
                counts["instructor_pref"] += sum(
                    pref.get((pref_id.get(r.get("instructor"), ""), day, slot + i), 0) for i in range(length)
                )
            room = rooms.get(p["classroom"])
            if room is None:
                continue  # the room was deleted after this meeting was placed
            cap = room["capacity"]
            used += length * r["demand"]
            available += length * cap
            counts["room_request"] += c.get("roomRequest") in rooms and c["roomRequest"] != room["code"]
            counts["accessibility"] += sum(
                bool(people[t].get("accessRoomType")) and people[t]["accessRoomType"] != room["type"]
                for t in info["team"]
            )
            counts["preferred_calendar"] += sum(
                people[t]
                .get("availability", {})
                .get(f"{DAY.index(p['day'])}-{hour}")
                != "Preferred"
                for t in info["team"] & preferred
                for hour in calendar_hours(minutes(p["start"]), minutes(p["end"]), standard)
            )
            event = dict(info, day=p["day"], start=minutes(p["start"]), end=minutes(p["end"]))
            for rule, strength in soft_pairs:
                counts["soft_rule"] += (
                    sum(rule_broken(event, other, rule, uni.order) for other in events if dates_overlap(event, other))
                    * strength
                )
            if block_policies or clash_pair_weights:
                for other in events:
                    if (
                        other["day"] != event["day"]
                        or other["start"] >= event["end"]
                        or event["start"] >= other["end"]
                        or other["course"] == event["course"]
                        or not dates_overlap(event, other)
                    ):
                        continue
                    for g in info["groups"] & other["groups"]:
                        if block_policy(g, "lectures_single", block_policies) == "Soft (Weighted)":
                            bw = block_weights.get(g, 50)
                            counts["soft_rule"] += max(0.0, min(100.0, float(bw))) / 100.0
                    cw = clash_pair_weights.get(frozenset((event["course"], other["course"])))
                    if cw:
                        counts["soft_rule"] += cw / 100.0
            events.append(event)
            counts["empty_seats"] += length * max(0, cap - r["demand"])
    return dict(
        placed=placed,
        changedCourses=len(changed),
        seatUtilizationPercent=round(100 * used / available, 2) if available else 0,
        **counts,
        weightedCost=round(sum(weights.get(k, 0) * v for k, v in counts.items()), 3),
    )


def exam_metrics(state, subset=None):
    uni = university(state)
    t = tables(state, "exam")
    entries = [
        e for e in state["exams"] if subset is None or (e.get("sourceExam") or e["course"]) in subset
    ]
    dated = [(e, date.fromisoformat(e["date"])) for e in entries if e.get("date") and exam_rooms(e)]
    # The days of the exam period are counted for the finals; midterms are held through the term.
    finals = [x for x in dated if x[0].get("type") == "Final"]
    midterms = [x for x in dated if x[0].get("type") == "Midterm"]
    first = min(
        (date.fromisoformat(w["date"]) for w in state["examWindows"] if w["type"] == "Final" or not finals),
        default=min((d for _, d in dated), default=date.today()),
    )
    # The papers of a final wait from the first day of the finals; midterms are to be spread over the term.
    first_final = min((date.fromisoformat(win["date"]) for win in state["examWindows"] if win["type"] == "Final"), default=first)
    rooms = {r["code"]: r for r in state["classrooms"]}
    empty = sum(max(0, sum(exam_seats(rooms[c]) for c in exam_rooms(e) if c in rooms) - e["demand"]) for e, _ in dated)
    by_name = defaultdict(list)
    for e, d in dated:
        by_name[e.get("sourceExam") or e["course"]].append((d, minutes(e["start"]), minutes(e["end"])))
    heavy = sorted(finals or dated, key=lambda x: -(x[0].get("gradingLoad") or 0))[:30]
    same = consecutive = close = 0
    shared = {}  # a pair can be listed more than once: for each course plan, or both ways round
    for row in t.get("shared_students", []):
        pair = tuple(sorted((row["exam_a"], row["exam_b"])))
        shared[pair] = max(shared.get(pair, 0), row["shared_students"])
    for (one, two), n in shared.items():
        for a in by_name[one] if one != two else ():
            for b in by_name[two]:
                gap = abs((a[0] - b[0]).days)
                close += n * (gap == 0 and 0 <= max(b[1] - a[2], a[1] - b[2]) < uni.short_break)
                same += n * (gap == 0)
                consecutive += n * (gap == 1)
    week = lambda d: uni.week(d.toordinal())
    weekly = Counter(week(d) for _, d in midterms)
    one_week = absent = 0
    if midterms:
        weeks = defaultdict(list)
        for e, d in midterms:
            weeks[e.get("sourceExam") or e["course"]].append(week(d))
        one_week = sum(n * (a == b) for (one, two), n in shared.items() if one != two for a in weeks[one] for b in weeks[two])
        lone, partners = lone_lectures(state), defaultdict(list)
        for (one, two), n in shared.items():
            partners[one].append((two, n))
            partners[two].append((one, n))
        exams_named = defaultdict(list)
        for e in state["exams"]:
            exams_named[e.get("sourceExam") or e["course"]].append(e)
        for e, d in midterms:
            together = shared_by_course(e, [(o, n) for name, n in partners[e.get("sourceExam") or e["course"]] for o in exams_named[name]])
            absent += sum({code: together.get(code, 0) for day, a, b, code, info in lone
                           if day == DAY[d.weekday()] and a < minutes(e["end"]) and minutes(e["start"]) < b and active_on(info, e["date"])}.values())
    return {
        "placed": len(dated),
        "unplaced": len(entries) - len(dated),
        "shared students, same day": same,
        "shared students, back to back": close,
        "shared students, consecutive days": consecutive,
        "empty seats": empty,
        "pairs of rooms at one time": sum(
            len(exam_rooms(a)) * len(exam_rooms(b))
            for (a, _), (b, _) in combinations(dated, 2)
            if a["date"] == b["date"] and a["start"] < b["end"] and b["start"] < a["end"]
        ),
        "midterms in the fullest week": max(weekly.values(), default=0),
        "pairs of midterms in one week": sum(n * (n - 1) // 2 for load in (weekly, Counter(d for _, d in midterms)) for n in load.values()),  # on one day: twice
        "shared students, two midterms in one week": one_week,
        "shared students, midterm during a class": absent,
        "avg day of 30 heaviest-grading exams": round(
            sum(1 + (d - first).days for _, d in heavy) / len(heavy), 2
        )
        if heavy
        else 0,
        "last day used": max(((d - first).days for _, d in finals or dated), default=-1) + 1,
        "gradingDelayUnits": round(
            sum((e.get("gradingLoad") or 0) * (d - first_final).days / 40 for e, d in dated if e.get("type") == "Final"), 3
        ),
    }


def compute_disruption_scorecard(state, original):
    unchanged = room_only = same_day_shift = day_change = newly_placed = displaced = 0
    affected_instructors = set()
    affected_departments = set()
    for (c, k, r), (_, _, prior) in zip(sections(state), sections(original)):
        prev_parts = parts(prior)
        cur_parts = parts(r)
        max_len = max(len(prev_parts), len(cur_parts))
        for i in range(max_len):
            old = prev_parts[i] if i < len(prev_parts) else {}
            cur = cur_parts[i] if i < len(cur_parts) else {}
            had_time = bool(old.get("day") and old.get("start") and old.get("end"))
            has_time = bool(cur.get("day") and cur.get("start") and cur.get("end") and cur.get("classroom"))
            if had_time and has_time:
                same_d = cur["day"] == old["day"]
                same_t = cur["start"] == old["start"] and cur["end"] == old["end"]
                same_r = cur["classroom"] == old.get("classroom")
                if same_d and same_t and same_r:
                    unchanged += 1
                elif same_d and same_t:
                    room_only += 1
                    affected_departments.add(c.get("department", ""))
                elif same_d:
                    same_day_shift += 1
                    if r.get("instructor"):
                        affected_instructors.add(r["instructor"])
                    affected_departments.add(c.get("department", ""))
                else:
                    day_change += 1
                    if r.get("instructor"):
                        affected_instructors.add(r["instructor"])
                    affected_departments.add(c.get("department", ""))
            elif not had_time and has_time:
                newly_placed += 1
                affected_departments.add(c.get("department", ""))
            elif had_time and not has_time:
                displaced += 1
                if r.get("instructor"):
                    affected_instructors.add(r["instructor"])
                affected_departments.add(c.get("department", ""))
    return {
        "unchangedMeetings": unchanged,
        "roomOnlyChanges": room_only,
        "sameDayTimeShifts": same_day_shift,
        "dayChanges": day_change,
        "newlyPlacedMeetings": newly_placed,
        "displacedMeetings": displaced,
        "affectedInstructors": sorted(filter(None, affected_instructors)),
        "affectedDepartments": sorted(filter(None, affected_departments)),
    }


def add_report(kind, result, original):
    state = result["candidate"]
    w = result["weights"]
    if kind == "courses":
        baseline = course_metrics(original, original, w)
        out = course_metrics(state, original, w)
        result["comparisons"] = [
            {"schedule": "Input revision", **baseline},
            {"schedule": "Generated candidate", **out},
        ]
        result["metrics"].update(out)
        result["disruption"] = compute_disruption_scorecard(state, original)
        return
    rooms = context(state)[3]
    allocations = []
    for e in state["exams"]:
        demand = e["demand"]
        for i, code in enumerate(exam_rooms(e)):
            r = rooms[code]
            capacity = r["examCapacity"] if isinstance(r.get("examCapacity"), int) else r["capacity"]
            seats = min(capacity, demand)
            demand -= seats
            detail = next((r for r in e.get("roomDetails", []) if r["room"] == code), {})
            staff = (e.get("invigilator") if i == 0 else detail.get("staff")) or "Unassigned"
            allocations.append(
                dict(
                    exam=e.get("sourceExam") or e["course"],
                    date=e["date"],
                    start=e["start"],
                    room=code,
                    students=seats,
                    seats=capacity,
                    proctor=staff,
                    surnameRange=detail.get("range", ""),
                )
            )
    result["metrics"]["roomBookings"] = len(allocations)
    result["metrics"]["multiRoom"] = sum(len(exam_rooms(e)) > 1 for e in state["exams"])
    result["allocations"] = allocations
    t = tables(state, "exam")
    metrics = exam_metrics(state)
    preference = sum(
        bool(e.get("preferredClassroomType")) and rooms[r]["type"] != e["preferredClassroomType"]
        for e in state["exams"]
        for r in exam_rooms(e)
    )
    result["metrics"].update(
        gradingDelayUnits=metrics["gradingDelayUnits"],
        unassignedProctors=sum(a["proctor"] == "Unassigned" for a in allocations),
        unseatedStudents=sum(e["demand"] for e in state["exams"]) - sum(a["students"] for a in allocations),
        roomPreferenceMisses=preference,
        sameDayShared=metrics["shared students, same day"],
        backToBackShared=metrics["shared students, back to back"],
        consecutiveDayShared=metrics["shared students, consecutive days"],
        emptySeats=metrics["empty seats"],
        midtermsInFullestWeek=metrics["midterms in the fullest week"],
        sameWeekShared=metrics["shared students, two midterms in one week"],
        missedClassShared=metrics["shared students, midterm during a class"],
        roomPairsAtOnce=metrics["pairs of rooms at one time"],
        weightedCost=round(
            w["unplaced"] * result["metrics"]["unplaced"]
            + w["same_day"] * metrics["shared students, same day"] / 100
            + w["next_day"] * metrics["shared students, consecutive days"] / 100
            + w["back_to_back"] * metrics["shared students, back to back"] / 100
            + w["empty_seats"] * metrics["empty seats"]
            + w["crowding"] * metrics["pairs of rooms at one time"] / 100
            + w["same_week"] * metrics["shared students, two midterms in one week"] / 100
            + w["week_load"] * metrics["pairs of midterms in one week"] / 100
            + w["missed_class"] * metrics["shared students, midterm during a class"] / 100
            + w["grading"] * metrics["gradingDelayUnits"]
            + w["room"] * len(allocations)
            + w["wrong_type"] * preference,
            3,
        ),
    )
    result["comparisons"] = [{"schedule": "Generated candidate", **metrics}, *t.get("comparison", [])]
    if t.get("real_2025_schedule"):
        common = {r["course"] for r in t["real_2025_schedule"]}
        result["comparisons"].append(
            {"schedule": "Generated on common historical courses", **exam_metrics(state, common)}
        )
