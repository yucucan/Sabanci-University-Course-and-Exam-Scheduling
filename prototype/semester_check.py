"""Audit proposed placements from their final records, before allowing publication."""

from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from semester import (
    DAY,
    DAYS,
    active_on,
    confirmed_groups,
    context,
    dates_overlap,
    exam_rooms,
    grid_options,
    minutes,
    travel_times,
    parts,
    proctors,
    relationship_rules,
    section_info,
    sections,
    tables,
    unavailable,
    meets_within_term,
)


def verify_courses(state, settings=None):
    ctx = context(state)
    _, people, _, rooms = ctx
    margin = (settings or {}).get("capacityMargin", 0) / 100
    types = {r["name"] for r in state["classroomTypes"]}
    grid = grid_options(state)
    standard = any(s["start"].endswith(":40") for s in state["timeStructure"])
    rules = relationship_rules(state)
    travel = travel_times(state)
    grid_labels = {
        (r["day"], r["slot"]): r["label"].split("-")
        for r in tables(state, "course").get("time_grid", [])
        if r.get("day") in DAYS and "-" in str(r.get("label", ""))
    }
    fixed_table = {
        (r["section"], r["part"]): (r["day"], r["start_slot"])
        for r in tables(state, "course").get("fixed_times", [])
    }
    events = []
    errors = []
    for course, kind, section in sections(state):
        info = section_info(course, kind, section, ctx)
        meetings = parts(section)
        if not any(p.get("day") for p in meetings):
            continue
        for part_idx, p in enumerate(meetings):
            room = rooms.get(p.get("classroom"))
            if not room or not p.get("day") or not p.get("start") or not p.get("end"):
                errors.append(section["name"] + " has an incomplete placement")
                continue
            d, a, b = p["day"], minutes(p["start"]), minutes(p["end"])
            locked = p.get("lockedSlot")
            if locked is None and (section["name"], part_idx) in fixed_table:
                fday, fslot = fixed_table[section["name"], part_idx]
                end_slot = fslot + (p.get("blocks") or 1) - 1
                if (fday, fslot) in grid_labels and (fday, end_slot) in grid_labels:
                    locked = [DAYS[fday].upper(), grid_labels[fday, fslot][0], grid_labels[fday, end_slot][1]]
            if (
                (d, a, b) not in grid[p["blocks"]]
                or room["capacity"] < section["demand"] * (1 + margin)
                or not set(filter(None, info["equipment"].split(";")))
                <= set(str(room.get("equipment", "")).split(";"))
                or info["roomType"] in types
                and room["type"] != info["roomType"]
                or not meets_within_term(info, d)
                or p.get("fixedTime")
                and locked != [d, p["start"], p["end"]]
                or unavailable(room, d, a, b, standard)
                or not info["team"]
                or any(unavailable(people[t], d, a, b, standard) for t in info["team"])
            ):
                errors.append(section["name"] + " violates a time, staff or space requirement")
            event = dict(info, day=d, start=a, end=b, room=room["code"])
            for other in events:
                if not dates_overlap(event, other):
                    continue
                same_day = d == other["day"]
                same_course = info["course"] == other["course"]
                same_room = event["room"] == other["room"]
                team = info["team"] & other["team"]
                overlap = same_day and a < other["end"] and other["start"] < b
                linked = same_course and (
                    info["linked"] == other["name"] or other["linked"] == info["name"]
                )
                conflict = overlap and (
                    same_room
                    or team
                    or linked
                    or not same_course
                    and (info["groups"] & other["groups"] or info["cohorts"] & other["cohorts"])
                )
                if same_day and same_course and event["name"] == other["name"]:
                    conflict = True
                if same_day and not overlap:
                    gap = max(other["start"] - b, a - other["end"])
                    if (
                        same_room
                        and gap < room.get("gap", 0)
                        or team
                        and gap < travel.get((event["room"], other["room"]), 0)
                    ):
                        conflict = True
                for rule, left, right in rules:
                    names = {event["name"], event["course"]}
                    others = {other["name"], other["course"]}
                    if rule == "Order":
                        if (
                            names & left
                            and others & right
                            and (DAY.index(d), b) > (DAY.index(other["day"]), other["start"])
                        ):
                            conflict = True
                        if (
                            others & left
                            and names & right
                            and (DAY.index(other["day"]), other["end"]) > (DAY.index(d), a)
                        ):
                            conflict = True
                    elif left & names and left & others and len(left & (names | others)) > 1:
                        if (
                            rule == "Same Day"
                            and not same_day
                            or rule == "Different Day"
                            and same_day
                            or rule == "Different Time"
                            and overlap
                            or rule == "Same Time"
                            and (not same_day or a != other["start"])
                        ):
                            conflict = True
                if conflict:
                    errors.append(f"{section['name']} conflicts with {other['name']}")
            events.append(event)
    for event in events:
        for member in event["team"]:
            occupied = sum(
                e["end"] - e["start"]
                for e in events
                if e["day"] == event["day"] and member in e["team"] and dates_overlap(e, event)
            )
            if occupied > people[member].get("max", 24) * 60:
                errors.append(event["name"] + " exceeds the staff daily limit")
    return errors


def verify_exams(state, settings):
    rooms = {r["code"]: r for r in state["classrooms"]}
    label = lambda e: e.get("sourceExam") or e["course"]
    groups = confirmed_groups(state)
    pairs = {
        frozenset((r["exam_a"], r["exam_b"]))
        for r in tables(state, "exam").get("shared_students", [])
        if r["shared_students"] > 0
    }
    daily = defaultdict(list)
    errors = []
    ctx = context(state)
    teaching = []
    if settings.get("avoidTeaching", True):
        for c, k, r in sections(state):
            info = section_info(c, k, r, ctx)
            teaching.extend((p, info) for p in parts(r) if p.get("day"))
    for e in state["exams"]:
        if not e.get("date"):
            continue
        d = e["date"]
        day = DAY[date.fromisoformat(d).weekday()]
        start, end = minutes(e["start"]), minutes(e["end"])
        booked = exam_rooms(e)
        capacity = sum(
            rooms[r]["examCapacity"]
            if isinstance(rooms[r].get("examCapacity"), int)
            else rooms[r]["capacity"]
            for r in set(booked)
            if r in rooms
        )
        if (
            capacity < e["demand"]
            or len(booked) != len(set(booked))
            or any(r not in rooms or unavailable(rooms[r], day, start, end) for r in booked)
        ):
            errors.append(label(e) + " has insufficient or unavailable rooms")
        if end - start != e["duration"] or not any(
            w["type"] == e["type"]
            and w["date"] == d
            and w["start"] <= e["start"] < e["end"] <= w["end"]
            and (not (w.get("workbookPeriod") or w.get("officialPeriod")) or w["start"] == e["start"])
            for w in state["examWindows"]
        ):
            errors.append(label(e) + " is outside its allowed period")
        team = proctors(e)
        if any(unavailable(ctx[1].get(t, {}), day, start, end) for t in team):
            errors.append(label(e) + " has an unavailable invigilator")
        for p, info in teaching:
            if (
                active_on(info, d)
                and p["day"] == day
                and p["start"] < e["end"]
                and e["start"] < p["end"]
                and (e["course"] == info["course"] or p.get("classroom") in booked or team & info["team"])
            ):
                errors.append(label(e) + " overlaps teaching")
        daily[d].append(e)
    for d, exams in daily.items():
        group_counts = Counter(g for e in exams for g in groups.get(label(e), []))
        if any(n > 2 for n in group_counts.values()):
            errors.append(d + " exceeds the daily limit for a confirmed group")
        for a, b in combinations(exams, 2):
            if a["start"] >= b["end"] or b["start"] >= a["end"]:
                continue
            if (
                a["course"] == b["course"]
                or set(exam_rooms(a)) & set(exam_rooms(b))
                or proctors(a) & proctors(b)
                or frozenset((label(a), label(b))) in pairs
                or set(groups.get(label(a), [])) & set(groups.get(label(b), []))
            ):
                errors.append(f"{label(a)} overlaps {label(b)} on {d}")
    return errors
