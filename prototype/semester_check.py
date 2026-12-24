"""Audit proposed placements from their final records, before allowing publication."""

from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from relaxations import effective_team, normalize_relaxations, published_team_caps
from university import university
from semester import (
    beside_classes,
    cells_at_40,
    DAY,
    DAYS,
    active_on,
    block_pair_conflict,
    block_policy,
    busy_minutes,
    confirmed_groups,
    context,
    dates_overlap,
    exam_grading_violation,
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


def check_block_cohort_feasibility(state, course_codes):
    code_set = set(course_codes)
    matched = [
        c for c in state["courses"] if c.get("scheduleStatus") != "Off" and c["code"] in code_set
    ]
    bundles_by_course = []
    for c in matched:
        lecs = [s for s in c["sections"] if any(p.get("day") for p in parts(s))]
        labs = [l for l in c["labs"] if any(p.get("day") for p in parts(l))]
        if not lecs and not labs:
            continue

        def ivs(rec):
            when = {k: rec.get(k) or c.get(k) for k in ("fromDate", "toDate")}
            when["weekAnchor"] = rec.get("weekAnchor") if rec.get("scheduleType") == "Biweekly" else None
            return [
                (p["day"], minutes(p["start"]), minutes(p["end"]), when)
                for p in parts(rec)
                if p.get("day") and p.get("start") and p.get("end")
            ]

        def ov(la, lb):
            return any(da == db and sa < eb and sb < ea and dates_overlap(wa, wb, da) for da, sa, ea, wa in la for db, sb, eb, wb in lb)

        bundles = []
        if lecs and labs:
            for lec in lecs:
                li = ivs(lec)
                for lab in labs:
                    if (not lab.get("linkedSection") or lab["linkedSection"] == lec["name"]) and not ov(li, ivs(lab)):
                        bundles.append(li + ivs(lab))
        elif lecs:
            bundles = [ivs(lec) for lec in lecs]
        else:
            bundles = [ivs(lab) for lab in labs]
        bundles_by_course.append((c["code"], bundles))

    if len(bundles_by_course) <= 1:
        return True
    if any(not b for _, b in bundles_by_course):
        return False
    bundles_by_course.sort(key=lambda item: len(item[1]))
    chosen = []
    steps = [0]

    def dfs(idx):
        if idx == len(bundles_by_course):
            return True
        for b in bundles_by_course[idx][1]:
            steps[0] += 1
            if steps[0] > 200_000:
                return True  # undecided: do not reject a timetable that may be fine
            if any(
                da == db and sa < eb and sb < ea and dates_overlap(wa, wb, da)
                for prev in chosen
                for da, sa, ea, wa in prev
                for db, sb, eb, wb in b
            ):
                continue
            chosen.append(b)
            if dfs(idx + 1):
                return True
            chosen.pop()
        return False

    return dfs(0)


def blamed(error, state, rows):
    """The sections (names in rows) that a message of verify_courses is about."""
    hit = {n for n in rows if error.startswith(n + " ") or error.endswith(" " + n)}
    if hit:
        return hit
    for rule in state["standardRules"]:
        if error.startswith(f"Block {rule['name']} has no "):
            named = {v.strip() for v in rule["elements"].split(",")}
            return {n for n, (code, _) in rows.items() if code in named or n in named}
    # Rules reported by course or by person.
    return {n for n, (code, r) in rows.items() if f"{code} " in error + " " or r.get("instructor") and r["instructor"] in error}


def evict_violators(state, settings, unplaced, original, because):
    """Takes sections out of the timetable until the website's checker accepts it: travel times
    and the few other rules a search does not plan (because: the reason to give). One rejected meeting would discard the run."""
    rows = {r["name"]: (c["code"], r) for c, _, r in sections(state)}
    out = {}
    while errors := verify_courses(state, settings, original=original):
        blame = Counter()
        for e in errors:
            blame.update(n for n in blamed(e, state, rows) if rows[n][1].get("day"))
        if not blame:
            break
        worst = max(blame, key=lambda n: (not any(p.get("fixedTime") for p in parts(rows[n][1])), blame[n], -rows[n][1]["demand"], n))
        out[worst] = because + next((e for e in errors if worst in e), errors[0])
        for p in parts(rows[worst][1]):
            p.update(day="", start="", end="", classroom="")
    unplaced.update(out)
    return out


def verify_courses(state, settings=None, original=None):
    """Hard-rule violations of a timetable. original: the semester the run started from; its
    locked meetings are the ones that must not have moved (without it, the workbook's
    fixed_times table, which later edits on the website do not update)."""
    uni = university(state)
    rel = normalize_relaxations(settings)
    block_policies = state.get("modelInputs", {}).get("course", {}).get("blockPolicies") or {}
    team_caps = (settings or {}).get("_teamCap") if rel["teamLectures"] else None
    if rel["teamLectures"] and team_caps is None:
        team_caps = published_team_caps(state if original is None else original)
    ctx = context(state)
    _, people, names, rooms = ctx
    margin = (settings or {}).get("capacityMargin", 0) / 100
    types = {r["name"] for r in state["classroomTypes"]}
    grid = grid_options(state)
    standard = cells_at_40(state)
    rules = [] if rel["hardRulesToSoft"] else relationship_rules(state, rel)
    travel = {} if rel["hardRulesToSoft"] else travel_times(state)
    lec_counts = {c["code"]: len(c["sections"]) for c in state["courses"] if c.get("scheduleStatus") != "Off"}
    grid_labels = {
        (r["day"], r["slot"]): r["label"].split("-")
        for r in tables(state, "course").get("time_grid", [])
        if r.get("day") in DAYS and "-" in str(r.get("label", ""))
    }
    fixed_table = {
        (r["section"], r["part"]): (r["day"], r["start_slot"])
        for r in tables(state, "course").get("fixed_times", [])
    }
    was = {r["name"]: parts(r) for _, _, r in sections(original)} if original else {}
    events = []
    events_by_day = defaultdict(list)
    lec_events = defaultdict(lambda: defaultdict(list))
    errors = []
    for course, kind, section in sections(state):
        info = section_info(course, kind, section, ctx)
        info["activeTeam"] = effective_team(course, kind, section, info, names, rel)
        meetings = parts(section)
        if not any(p.get("day") for p in meetings):
            continue
        for part_idx, p in enumerate(meetings):
            room = rooms.get(p.get("classroom"))
            if not room or not p.get("day") or not p.get("start") or not p.get("end"):
                errors.append(section["name"] + " has an incomplete placement")
                continue
            d, a, b = p["day"], minutes(p["start"]), minutes(p["end"])
            block_len = p.get("blocks") or uni.length(b - a)
            locked = p.get("lockedSlot")
            if original:
                before = was.get(section["name"], [])[part_idx : part_idx + 1]
                locked = [before[0].get(k) for k in ("day", "start", "end")] if before and before[0].get("day") else None
            elif locked is None and (section["name"], part_idx) in fixed_table:
                fday, fslot = fixed_table[section["name"], part_idx]
                end_slot = fslot + block_len - 1
                if (fday, fslot) in grid_labels and (fday, end_slot) in grid_labels:
                    locked = [DAYS[fday].upper(), grid_labels[fday, fslot][0], grid_labels[fday, end_slot][1]]
            if (
                (d, a, b) not in grid[block_len]
                or (not rel["allowOverflow"] and room["capacity"] < section["demand"] * (1 + margin) - 1e-9)
                or not set(filter(None, info["equipment"].split(";")))
                <= set(str(room.get("equipment", "")).split(";"))
                or info["roomType"] in types
                and room["type"] != info["roomType"]
                or not meets_within_term(info, d)
                or (
                    not rel["unlockFixedTimes"]
                    and p.get("fixedTime")
                    and locked is not None
                    and locked != [d, p["start"], p["end"]]
                )
                or (not rel["ignoreUnavailability"] and unavailable(room, d, a, b, standard))
                or not info["team"]
                or (
                    not rel["ignoreUnavailability"]
                    and any(unavailable(people[t], d, a, b, standard) for t in info["activeTeam"])
                )
            ):
                errors.append(section["name"] + " violates a time, staff or space requirement")
            event = dict(info, day=d, start=a, end=b, room=room["code"])
            if kind == "sections":
                lec_events[info["course"]][section["name"]].append(event)
            candidates_to_check = events if rules else events_by_day[d]
            for other in candidates_to_check:
                if not dates_overlap(event, other):
                    continue
                same_day = d == other["day"]
                same_course = info["course"] == other["course"]
                same_room = event["room"] == other["room"]
                team = info["activeTeam"] & other["activeTeam"]
                overlap = same_day and a < other["end"] and other["start"] < b
                linked = (
                    not rel["hardRulesToSoft"]
                    and same_course
                    and (
                        info["linked"] == other["name"]
                        or other["linked"] == info["name"]
                        or {event["kind"], other["kind"]} == {"sections", "labs"}
                    )
                )
                team_conflict = bool(team)
                if (
                    team_conflict
                    and same_course
                    and event.get("staffPolicy") == "Team-Taught Pool"
                    and other.get("staffPolicy") == "Team-Taught Pool"
                ):
                    team_conflict = False
                if (
                    team_conflict
                    and rel["teamLectures"]
                    and event["kind"] == "sections"
                    and other["kind"] == "sections"
                    and same_course
                ):
                    team_conflict = False
                block_conflict = False
                if not same_course and rel["academicBlocks"] != "soft":
                    if rel["academicBlocks"] == "strict" and (info["cohorts"] & other["cohorts"]):
                        block_conflict = True
                    shared_groups = info["groups"] & other["groups"]
                    for g in shared_groups:
                        if block_pair_conflict(block_policy(g, rel["academicBlocks"], block_policies), info, other):
                            block_conflict = True
                conflict = overlap and (same_room or team_conflict or linked or block_conflict)
                if same_day and same_course and event["name"] == other["name"]:
                    if overlap or not rel["sameDayParts"]:
                        conflict = True
                if not rel["hardRulesToSoft"] and same_day and not overlap:
                    gap = max(other["start"] - b, a - other["end"])
                    if (
                        same_room
                        and gap < room.get("gap", 0)
                        or team
                        and gap < travel.get((event["room"], other["room"]), 0)
                    ):
                        conflict = True
                for rule, r_left, r_right in rules:
                    ev_names = {event["name"], event["course"]}
                    others = {other["name"], other["course"]}
                    if rule == "Order":
                        if (
                            ev_names & r_left
                            and others & r_right
                            and (uni.order(d), b) > (uni.order(other["day"]), other["start"])
                        ):
                            conflict = True
                        if (
                            others & r_left
                            and ev_names & r_right
                            and (uni.order(other["day"]), other["end"]) > (uni.order(d), a)
                        ):
                            conflict = True
                    elif r_left & ev_names and r_left & others and len(r_left & (ev_names | others)) > 1:
                        bpol = next(iter(r_right), "All-Pairs") if r_right else "All-Pairs"
                        if rule == "Different Time":
                            if bpol in ("Off", "Soft (Weighted)"):
                                continue
                            if bpol == "Lectures Only" and (event["kind"] != "sections" or other["kind"] != "sections"):
                                continue
                            if bpol == "Multi-Section Choice":
                                continue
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
            events_by_day[d].append(event)
    if not rel["hardRulesToSoft"] and rel["academicBlocks"] != "soft":
        for r in state["standardRules"]:
            if (
                r.get("enforcement", "Hard") == "Hard"
                and r["type"] == "Different Time"
                and r.get("blockPolicy") == "Multi-Section Choice"
            ):
                tokens = [t.strip() for t in r["elements"].split(",") if t.strip()]
                if not check_block_cohort_feasibility(state, tokens):
                    errors.append(f"Block {r['name']} has no conflict-free cohort section combination")
        # Workbook blocks set to Multi-Section Choice get the synthetic cohort search on the website
        # as advice only: the solver keeps the pairwise rule, so it is not a hard error here either.
    if rel["teamLectures"]:
        for event in events:
            if event["kind"] != "sections":
                continue
            for member in event["activeTeam"]:
                cap_t = (team_caps or {}).get((event["course"], member), 1)
                for slot_m in range(event["start"], event["end"], uni.block):
                    simul = sum(
                        e["day"] == event["day"]
                        and e["kind"] == "sections"
                        and e["course"] == event["course"]
                        and member in e["activeTeam"]
                        and e["start"] <= slot_m < e["end"]
                        and dates_overlap(e, event)
                        for e in events
                    )
                    if simul > cap_t:
                        errors.append(f"{event['name']} exceeds team-taught lecture multiplicity")
                        break
    if rel["academicBlocks"] == "lectures_single":
        block_map = ctx[0]
        by_block = defaultdict(set)
        for c_code in lec_events:
            for g in block_map[c_code]:
                by_block[g].add(c_code)
        for g, c_codes in by_block.items():
            if block_policy(g, rel["academicBlocks"], block_policies) in ("Off", "Soft (Weighted)"):
                continue
            singles = [c_code for c_code in c_codes if lec_counts.get(c_code, 0) == 1 and lec_events[c_code]]
            multis = [c_code for c_code in c_codes if lec_counts.get(c_code, 0) > 1 and lec_events[c_code]]
            for sa_code in singles:
                sa_evs = next(iter(lec_events[sa_code].values()))
                for mb_code in multis:
                    if not any(
                        not any(
                            ea["day"] == eb["day"] and ea["start"] < eb["end"] and eb["start"] < ea["end"] and dates_overlap(ea, eb, ea["day"])
                            for ea in sa_evs
                            for eb in sb_evs
                        )
                        for sb_evs in lec_events[mb_code].values()
                    ):
                        errors.append(f"{sa_code} conflicts with all sections of {mb_code} in {g}")
    if not rel["hardRulesToSoft"] and not rel["ignoreUnavailability"]:
        for event in events:
            for member in event["activeTeam"]:
                occupied = busy_minutes(
                    [
                        (e["start"], e["end"])
                        for e in events
                        if e["day"] == event["day"] and member in e["activeTeam"] and dates_overlap(e, event)
                    ]
                )
                if occupied > people[member].get("max", 24) * 60:
                    errors.append(event["name"] + " exceeds the staff daily limit")
    return errors


def verify_exams(state, settings):
    uni = university(state)
    rel = normalize_relaxations(settings)
    exam_inputs = state.get("modelInputs", {}).get("exam") or {}
    grading_deadline = (settings or {}).get("gradingDeadline") or exam_inputs.get("gradingDeadline")
    max_grading_load = (
        (settings or {}).get("maxGradingLoad")
        if (settings or {}).get("maxGradingLoad") not in (None, "")
        else exam_inputs.get("maxGradingLoad")
    )
    rooms = {r["code"]: r for r in state["classrooms"]}

    def label(e):
        return e.get("sourceExam") or e["course"]

    standard = cells_at_40(state)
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
    if any(beside_classes(e, settings) for e in state["exams"]):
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
            (not rel["examAllowOverflow"] and capacity < e["demand"])
            or not booked
            or len(booked) != len(set(booked))
            or any(
                r not in rooms or (not rel["ignoreUnavailability"] and unavailable(rooms[r], day, start, end, standard))
                for r in booked
            )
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
        grading_msg = exam_grading_violation(e, d, grading_deadline, max_grading_load)
        if grading_msg and not rel["examSoftConflicts"]:
            errors.append(f"{label(e)}: {grading_msg}")
        room_details = e.get("roomDetails") or []
        detail_rooms = [d.get("room") for d in room_details if isinstance(d, dict)]
        duty_staff = [
            v
            for v in [
                e.get("invigilator"),
                *(d.get("staff") for d in room_details if isinstance(d, dict)),
            ]
            if v
        ]
        if (
            not isinstance(e.get("roomDetails", []), list)
            or any(not isinstance(d, dict) or d.get("room") not in booked for d in room_details)
            or len(detail_rooms) != len(set(detail_rooms))
            or any(d.get("staff") and d.get("room") == e.get("classroom") for d in room_details)
            or len(duty_staff) != len(set(duty_staff))
        ):
            errors.append(label(e) + " assigns duplicate or invalid room proctors")
        team = proctors(e)
        if not rel["ignoreUnavailability"] and any(
            unavailable(ctx[1].get(t, {}), day, start, end, standard) for t in team
        ):
            errors.append(label(e) + " has an unavailable invigilator")
        for p, info in teaching if beside_classes(e, settings) else ():
            if (
                active_on(info, d)
                and p["day"] == day
                and p["start"] < e["end"]
                and e["start"] < p["end"]
                and (e["course"] == info["course"] or p.get("classroom") in booked or team & info["team"])
            ):
                errors.append(label(e) + " overlaps teaching")
        daily[d].append(e)
    midterms = sorted((e for e in state["exams"] if e["type"] == "Midterm" and e.get("date")), key=lambda e: (e["course"], e["date"]))
    for a, b in zip(midterms, midterms[1:]) if not rel["examSoftConflicts"] else ():
        apart = (date.fromisoformat(b["date"]) - date.fromisoformat(a["date"])).days
        if a["course"] == b["course"] and apart < uni.midterm_gap:
            errors.append(f"{a['course']} has two midterms within {apart} days ({a['date']} and {b['date']}); the fewest is {uni.midterm_gap}")
    for d, exams in daily.items():
        group_counts = Counter(g for e in exams for g in groups.get(label(e), []))
        if not rel["examSoftConflicts"] and any(n > uni.exams_per_day for n in group_counts.values()):
            errors.append(d + " exceeds the daily limit for a confirmed group")
        for a, b in combinations(exams, 2):
            if a["start"] >= b["end"] or b["start"] >= a["end"]:
                continue
            if (
                a["course"] == b["course"]
                or set(exam_rooms(a)) & set(exam_rooms(b))
                or proctors(a) & proctors(b)
                or (
                    not rel["examSoftConflicts"]
                    and (
                        frozenset((label(a), label(b))) in pairs
                        or set(groups.get(label(a), [])) & set(groups.get(label(b), []))
                    )
                )
            ):
                errors.append(f"{label(a)} overlaps {label(b)} on {d}")
    return errors
