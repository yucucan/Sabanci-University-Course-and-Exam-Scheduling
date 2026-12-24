"""Root-cause diagnostics for unplaced sessions and audited constraint relaxations."""

from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from math import ceil

from university import university
from workbooks import DAYS, minutes


COURSE_RELAXATION_KEYS = {
    "academicBlocks",       # "lectures_single" (default, team model rule) | "strict" | "soft"
    "nonLectureStaff",      # bool: recitations/labs/discussions use TAs rather than lead instructor
    "teamLectures",         # bool: allow published simultaneous lecture multiplicity per course/instructor
    "unlockFixedTimes",     # bool: allow moving fixedTime / freezeTimes meetings with penalty
    "sameDayParts",         # bool: allow non-overlapping split parts of one section on the same day
    "hardRulesToSoft",      # bool: treat Hard standard/order rules, travel and room gaps as soft
    "allowOverflow",        # bool: allow smaller rooms (matching equipment) when capacity is exceeded
    "ignoreUnavailability", # bool: allow overriding Unavailable calendar blocks and daily max hours
    "examSoftConflicts",    # bool (exams): allow shared-student or >2/day confirmed-group exceptions
    "examAllowOverflow",    # bool (exams): allow exam seat shortfall across available rooms
}

RELAXATION_LABELS = {
    "nonLectureStaff": "TA-staffed labs, recitations & discussions (skip lead-instructor clash/unavailability on non-lectures)",
    "academicBlocks:lectures_single": "Team model academic blocks (sections every block student must attend stay apart; keep >=1 section clash-free for multi-section courses)",
    "academicBlocks:soft": "Soft academic blocks & cohort clashes (allow overlaps with penalty when weekly slots run out)",
    "teamLectures": "Published team-taught parallel lectures (allow simultaneous same-course lectures up to published count)",
    "unlockFixedTimes": "Unlock fixed/frozen course times when needed (high move penalty)",
    "sameDayParts": "Allow split meetings of a section on different hours of the same day",
    "hardRulesToSoft": "Treat hard relationship, sequence, travel & turnaround rules as soft penalties",
    "allowOverflow": "Allow seat capacity overflow in largest eligible classroom when needed",
    "ignoreUnavailability": "Allow overriding staff/room unavailable calendar slots & daily hour limits as last resort",
    "avoidTeachingOff": "Allow scheduling exams during weekly teaching windows",
    "rescheduleAll": "Allow reallocating previously assigned exams",
    "examSoftConflicts": "Allow shared-student slot or >2 exams/day group exceptions with high penalty",
    "examAllowOverflow": "Allow exam seat capacity shortfall across available rooms as last resort",
}


def normalize_relaxations(settings):
    raw = (settings or {}).get("relaxations") or {}
    if not isinstance(raw, dict):
        raw = {}
    # Default = the team model's rule (model/comet_sighted.py (4a)/(4b-c)): blocks apply to
    # lectures; single-section courses never overlap and every multi-section course keeps a
    # clash-free section. "strict" keeps every section of every block course apart.
    blocks_mode = raw.get("academicBlocks", "lectures_single")
    if blocks_mode not in ("strict", "lectures_single", "soft"):
        blocks_mode = "lectures_single"
    return {
        "academicBlocks": blocks_mode,
        "nonLectureStaff": bool(raw.get("nonLectureStaff", False)),
        "teamLectures": bool(raw.get("teamLectures", False)),
        "unlockFixedTimes": bool(raw.get("unlockFixedTimes", False)),
        "sameDayParts": bool(raw.get("sameDayParts", False)),
        "hardRulesToSoft": bool(raw.get("hardRulesToSoft", False)),
        "allowOverflow": bool(raw.get("allowOverflow", False)),
        "ignoreUnavailability": bool(raw.get("ignoreUnavailability", False)),
        "examSoftConflicts": bool(raw.get("examSoftConflicts", raw.get("softStudentLimits", False))),
        "examAllowOverflow": bool(raw.get("examAllowOverflow", False)),
    }


def effective_team(c, kind, r, base_info, names, rel):
    if r.get("staffPolicy") == "Coordinator Only" or (kind == "labs" and rel["nonLectureStaff"]):
        return {v for v in (r.get("teachingAssistant"), r.get("learningAssistant")) if v}
    return base_info["team"]


def has_any_relaxation(kind, settings, base_settings=None):
    return bool(active_relaxation_labels(kind, settings, base_settings))


def active_relaxation_labels(kind, settings=None, base_settings=None):
    if isinstance(kind, dict) and settings is None:
        settings, kind = kind, "courses"
    rel = normalize_relaxations(settings)
    labels = []
    if kind == "courses":
        if rel["nonLectureStaff"]:
            labels.append(RELAXATION_LABELS["nonLectureStaff"])
        if rel["academicBlocks"] == "soft":
            labels.append(RELAXATION_LABELS["academicBlocks:soft"])
        if rel["teamLectures"]:
            labels.append(RELAXATION_LABELS["teamLectures"])
        if rel["unlockFixedTimes"]:
            labels.append(RELAXATION_LABELS["unlockFixedTimes"])
        if rel["sameDayParts"]:
            labels.append(RELAXATION_LABELS["sameDayParts"])
        if rel["hardRulesToSoft"]:
            labels.append(RELAXATION_LABELS["hardRulesToSoft"])
        if rel["allowOverflow"]:
            labels.append(RELAXATION_LABELS["allowOverflow"])
        if rel["ignoreUnavailability"]:
            labels.append(RELAXATION_LABELS["ignoreUnavailability"])
    else:
        if base_settings is not None:
            if base_settings.get("avoidTeaching", True) and not (settings or {}).get("avoidTeaching", True):
                labels.append(RELAXATION_LABELS["avoidTeachingOff"])
            if not base_settings.get("reschedule", False) and (settings or {}).get("reschedule", False):
                labels.append(RELAXATION_LABELS["rescheduleAll"])
        if rel["examSoftConflicts"]:
            labels.append(RELAXATION_LABELS["examSoftConflicts"])
        if rel["examAllowOverflow"]:
            labels.append(RELAXATION_LABELS["examAllowOverflow"])
        if rel["ignoreUnavailability"]:
            labels.append(RELAXATION_LABELS["ignoreUnavailability"])
    return labels


def published_team_caps(state, original=None):
    """Max simultaneous lecture sections of the same course taught by one coded instructor."""
    uni = university(state)
    from semester import context, parts, section_info, sections, tables

    source = original if original is not None else state
    ctx = context(source)
    _, _, names, _ = ctx
    caps = defaultdict(lambda: 1)

    pub_rows = tables(source, "course").get("published_meetings", [])
    sec_rows = {r["section"]: r for r in tables(source, "course").get("sections", [])}
    if pub_rows and sec_rows:
        occ = Counter()
        for row in pub_rows:
            srow = sec_rows.get(row["section"])
            if not srow or srow.get("type") != "lecture" or not srow.get("instructor"):
                continue
            # Only the lead of a team-taught section ("I11;I12"), written as the workbook writes it.
            lead = " ".join(str(srow["instructor"]).split(";")[0].split())
            email = names.get(lead) or names.get(lead + " (coded)") or (lead.lower() + "@import.invalid")
            for offset in range(int(row["length"])):
                occ[(srow["course"], email, row["day"], int(row["start_slot"]) + offset)] += 1
        for (ccode, email, _, _), cnt in occ.items():
            if cnt > caps[(ccode, email)]:
                caps[(ccode, email)] = cnt

    slot_counts = Counter()
    for c, kind, r in sections(source):
        if kind != "sections":
            continue
        info = section_info(c, kind, r, ctx)
        for p in parts(r):
            if not p.get("day") or not p.get("start") or not p.get("end"):
                continue
            a, b = minutes(p["start"]), minutes(p["end"])
            for h in range(a, b, uni.block):
                for staff in info["team"]:
                    slot_counts[(c["code"], staff, p["day"], h)] += 1
    for (ccode, staff, _, _), cnt in slot_counts.items():
        if cnt > caps[(ccode, staff)]:
            caps[(ccode, staff)] = cnt
    return {k: v for k, v in caps.items() if v > 1}


def diagnose_course_gaps(candidate, original=None, settings=None, search_meta=None):
    """Explain why unplaced sections failed and recommend concrete constraint changes to fit all."""
    uni = university(candidate)
    if original is None:
        original = candidate
    from section_evidence import build_course_evidence
    from semester import (
        cells_at_40,
        context,
        grid_options,
        meets_within_term,
        parts,
        relationship_rules,
        section_info,
        sections,
        unavailable,
    )

    ctx = context(candidate)
    _, people, _, rooms = ctx
    options = grid_options(candidate)
    standard = cells_at_40(candidate)
    margin = max(0, min(100, float((settings or {}).get("capacityMargin", 0)))) / 100
    types = {t["name"] for t in candidate["classroomTypes"]}
    total_grid_slots = len({(s["day"].upper(), s["start"]) for s in candidate["timeStructure"]}) or 53
    hard_rules = relationship_rules(candidate)

    block_demand = Counter()
    staff_demand = Counter()
    staff_nonlec = Counter()
    block_nonlec = Counter()
    all_secs = list(sections(candidate))
    orig_secs = {r["name"]: r for _, _, r in sections(original)}

    for c, kind, r in all_secs:
        inf = section_info(c, kind, r, ctx)
        orig_r = orig_secs.get(r["name"], r)
        b_len = sum(
            p.get("blocks")
            or (
                uni.length(minutes(p["end"]) - minutes(p["start"]))
                if p.get("end") and p.get("start")
                else 1
            )
            for p in parts(orig_r)
        )
        for g in inf["groups"]:
            block_demand[g] += b_len
            if kind != "sections":
                block_nonlec[g] += b_len
        for t in inf["team"]:
            staff_demand[t] += b_len
            if kind != "sections":
                staff_nonlec[t] += b_len

    unplaced_rows = [
        (c, kind, r)
        for c, kind, r in all_secs
        if not all(p.get("day") and p.get("classroom") for p in parts(r))
    ]
    evidence = build_course_evidence(candidate, original, settings, search_meta)
    if not unplaced_rows:
        return {
            "summary": f"All {len(all_secs)} sections fit without unplaced sessions.",
            "unplacedCount": 0,
            "unplacedGroups": [],
            "waysToFitAll": [],
            **evidence,
        }

    grouped = defaultdict(lambda: {"count": 0, "sections": [], "detail": ""})
    cause_totals = Counter()
    max_room_cap = max((rm["capacity"] for rm in rooms.values()), default=0)

    for c, kind, r in unplaced_rows:
        inf = section_info(c, kind, r, ctx)
        needed = ceil(r["demand"] * (1 + margin))
        req_eq = set(filter(None, inf["equipment"].split(";")))
        matching_eq_rooms = [
            rm
            for rm in rooms.values()
            if req_eq <= set(str(rm.get("equipment", "")).split(";"))
            and (inf["roomType"] not in types or rm["type"] == inf["roomType"])
        ]
        suitable = [rm for rm in matching_eq_rooms if rm["capacity"] >= needed]
        orig_r = orig_secs.get(r["name"], r)
        sec_parts = parts(orig_r)
        act_type = (
            "Lecture"
            if kind == "sections"
            else (r.get("activityType") or r.get("sourceType") or "Lab/Recitation").title()
        )

        if not r.get("instructor") or not inf["team"]:
            cause = "Missing instructor"
            detail = "Assign an instructor before scheduling."
        elif not matching_eq_rooms:
            cause = "No room matches equipment / room type"
            detail = f"Requires {inf['equipment'] or inf['roomType']}; no matching classroom exists."
        elif not suitable:
            best_eq = max((rm["capacity"] for rm in matching_eq_rooms), default=max_room_cap)
            cause = "Classroom capacity shortfall"
            detail = f"Needs {needed} seats (demand {r['demand']}), largest matching room holds {best_eq}."
        else:
            zero_time_part = None
            locked_part = any(p.get("fixedTime") for p in sec_parts) or (
                (settings or {}).get("freezeTimes") and any(p.get("day") for p in sec_parts)
            )
            for p in sec_parts:
                L = p.get("blocks") or 1
                valid_slots = [
                    (d, a, b)
                    for d, a, b in options.get(L, [])
                    if meets_within_term(inf, d)
                    and not any(unavailable(people[t], d, a, b, standard) for t in inf["team"])
                    and any(not unavailable(rm, d, a, b, standard) for rm in suitable)
                ]
                if not valid_slots:
                    zero_time_part = L
                    break
            saturated_blocks = sorted(
                (g for g in inf["groups"] if block_demand[g] > total_grid_slots),
                key=lambda g: -block_demand[g],
            )
            overloaded_staff = [t for t in inf["team"] if staff_demand[t] > total_grid_slots]
            if zero_time_part is not None:
                cause = "Unavailable staff/room calendar or missing block length"
                detail = f"No open {zero_time_part}-block teaching window satisfies instructor and room availability."
            elif locked_part:
                cause = "Fixed or frozen time conflict"
                detail = "Locked meeting time collides with another placed class, staff schedule, or room."
            elif saturated_blocks:
                top_b = saturated_blocks[0]
                cause = f"Academic block saturation ({top_b})"
                detail = (
                    f"Block {top_b} requests {block_demand[top_b]} weekly section-blocks across {total_grid_slots} teaching slots"
                    + (f" ({block_nonlec[top_b]} in recitations/discussions/labs)." if block_nonlec[top_b] else ".")
                )
            elif overloaded_staff:
                t_email = overloaded_staff[0]
                t_label = r.get("instructor") or t_email
                cause = f"Instructor weekly slot overload ({t_label})"
                detail = f"{t_label} is assigned {staff_demand[t_email]} weekly blocks across {total_grid_slots} grid slots."
            elif hard_rules:
                cause = "Hard relationship or conflict constraint"
                detail = "Blocked by placed courses under hard relationship, cohort, travel, or room constraints."
            else:
                cause = "Time and room contention"
                detail = "All eligible time and room combinations collide with already-placed sections."

        cause_totals[cause] += 1
        entry = grouped[(c["code"], act_type, cause)]
        entry["count"] += 1
        entry["detail"] = detail
        if len(entry["sections"]) < 5:
            entry["sections"].append(r["name"])

    unplaced_groups = [
        {
            "course": course_code,
            "type": act_type,
            "unplaced": info_d["count"],
            "blockingConstraint": cause,
            "details": info_d["detail"],
            "examples": ", ".join(info_d["sections"])
            + ("…" if info_d["count"] > len(info_d["sections"]) else ""),
        }
        for (course_code, act_type, cause), info_d in sorted(
            grouped.items(), key=lambda kv: (-kv[1]["count"], kv[0][0], kv[0][1])
        )
    ]

    ways = []
    if any(k.startswith("Academic block saturation") for k in cause_totals):
        ways.append(
            "Switch Academic blocks from 'Strict (all sections & labs)' to 'Lectures only (keep >=1 section free)' or 'Soft', "
            "so multi-section blocks (such as PLAN_ALL_S1 and PLAN_EE_S3) do not serialize every recitation and parallel section."
        )
    if any(block_nonlec.values()) or any(staff_nonlec.values()):
        ways.append(
            "Enable 'TA-staffed labs, recitations & discussions' when coded lead instructors on recitations/discussions represent course coordinators rather than TAs."
        )
    caps = published_team_caps(candidate, original)
    if caps:
        ways.append(
            "Enable 'Published team-taught parallel lectures' so co-taught courses ("
            + ", ".join(sorted({k[0] for k in caps}))
            + ") can run paired simultaneous sections in separate rooms."
        )
    if cause_totals["Classroom capacity shortfall"]:
        ways.append(
            "Lower the Course seat margin (%), split high-enrollment sections, or enable 'Allow seat capacity overflow' to use the largest matching classroom."
        )
    if cause_totals["Fixed or frozen time conflict"]:
        ways.append(
            "Clear 'Freeze current course times' or enable 'Unlock fixed/frozen course times' so locked sessions can shift to open rooms."
        )
    if cause_totals["Unavailable staff/room calendar or missing block length"]:
        ways.append(
            "Open additional teaching slots in staff/classroom availability calendars, or enable 'Override unavailable slots' as a last-resort preview."
        )
    if cause_totals["Hard relationship or conflict constraint"]:
        ways.append(
            "Convert blocking Hard relationship/sequence rules to Soft under Rules, or enable 'Treat hard relationship & travel rules as soft'."
        )
    ways.append(
        "Click 'Find ways to fit all sessions (preview relaxations)' or check 'Fit all sessions' to automatically test the smallest set of rule changes and preview every exception before Apply."
    )

    cert = evidence["certifiedSummary"]
    bound_note = (
        f" Certified combinatorial bounds establish that at least {cert['minTotalOmitted']} section(s) cannot fit "
        f"(upper bound: {cert['upperBoundPlaced']}/{cert['totalSections']})."
        if cert["minTotalOmitted"] > 0
        else ""
    )
    return {
        "summary": f"{len(unplaced_rows)} of {len(all_secs)} sections could not fit under the current constraints.{bound_note}",
        "unplacedCount": len(unplaced_rows),
        "unplacedGroups": unplaced_groups,
        "waysToFitAll": ways,
        **evidence,
    }


def diagnose_exam_gaps(candidate, original, settings, search_meta=None):
    from semester import beside_classes, confirmed_groups, exam_rooms, in_exam_run, tables

    mine = [e for e in candidate["exams"] if in_exam_run(e, settings)]
    unplaced = [e for e in mine if not e.get("date") or not exam_rooms(e)]
    total = len(mine)
    if not unplaced:
        return {
            "summary": f"All {total} exams fit without unplaced sittings.",
            "unplacedCount": 0,
            "unplacedGroups": [],
            "waysToFitAll": [],
        }
    rooms = candidate["classrooms"]
    if tables(candidate, "exam").get("exam_rooms"):
        rooms = [r for r in rooms if isinstance(r.get("examCapacity"), int) and r["examCapacity"] > 0]
    total_seats = sum(
        r["examCapacity"] if isinstance(r.get("examCapacity"), int) else r["capacity"] for r in rooms
    )
    groups = confirmed_groups(candidate)
    rows = []
    for e in unplaced[:25]:
        label = e.get("sourceExam") or e["course"]
        windows = [w for w in candidate["examWindows"] if w["type"] == e["type"]]
        if not windows:
            cause, detail = "No exam window", f"Add at least one {e['type']} window under Exams."
        elif e["demand"] > total_seats:
            cause, detail = (
                "Total exam seat shortfall",
                f"Needs {e['demand']} seats; all eligible rooms sum to {total_seats}.",
            )
        elif beside_classes(e, settings):
            cause, detail = (
                "Weekly teaching or shared-student conflict",
                "Blocked by weekly teaching overlap, shared students, or daily group limit.",
            )
        elif groups.get(label):
            cause, detail = (
                "Confirmed daily limit (max 2/day) or shared students",
                f"Groups {', '.join(sorted(groups[label]))} or shared enrollments saturate available periods.",
            )
        else:
            cause, detail = (
                "Shared-student, invigilator, or room contention",
                "No open period satisfies room capacity and conflict checks.",
            )
        rows.append(
            {
                "course": e["course"],
                "type": e["type"],
                "unplaced": 1,
                "blockingConstraint": cause,
                "details": detail,
                "examples": label,
            }
        )
    ways = []
    if (settings or {}).get("avoidTeaching", True) and any(e["type"] == "Final" for e in unplaced):
        ways.append("Switch off 'Classes continue during the exams' when the exams are after the last week of classes.")
    if not (settings or {}).get("reschedule", False) and any(e.get("date") for e in original["exams"]):
        ways.append("Enable 'Reallocate assigned exams' so earlier sittings can shift to make room.")
    ways.append(
        "Use 'Fit all sessions' to preview relaxing teaching overlap, shared-student, daily-limit, or seat constraints before Apply."
    )
    return {
        "summary": f"{len(unplaced)} of {total} exams could not fit under the active constraints.",
        "unplacedCount": len(unplaced),
        "unplacedGroups": rows,
        "waysToFitAll": ways,
    }


def audit_course_relaxations(state, original, settings, base_settings=None):
    """Audit exact rule exceptions permitted by active relaxations on `state`."""
    from semester import (
        busy_minutes,
        cells_at_40,
        context,
        dates_overlap,
        grid_options,
        meets_within_term,
        parts,
        relationship_rules,
        rule_broken,
        section_info,
        sections,
        tables,
        travel_times,
        unavailable,
    )

    uni = university(state)
    rel = normalize_relaxations(settings)
    active = active_relaxation_labels("courses", settings, base_settings)
    ctx = context(state)
    _, people, _, rooms = ctx
    margin = max(0, min(100, float((settings or {}).get("capacityMargin", 0)))) / 100
    types = {r["name"] for r in state["classroomTypes"]}
    grid = grid_options(state)
    standard = cells_at_40(state)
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
    orig_parts = {
        (r["name"], idx): p for _, _, r in sections(original) for idx, p in enumerate(parts(r))
    }

    buckets = defaultdict(list)
    events = []
    for course, kind, section in sections(state):
        info = section_info(course, kind, section, ctx)
        meetings = parts(section)
        if not any(p.get("day") for p in meetings):
            continue
        for part_idx, p in enumerate(meetings):
            room = rooms.get(p.get("classroom"))
            if not room or not p.get("day") or not p.get("start") or not p.get("end"):
                continue
            d, a, b = p["day"], minutes(p["start"]), minutes(p["end"])
            if (d, a, b) not in grid[p["blocks"]]:
                continue
            needed = ceil(section["demand"] * (1 + margin))
            if room["capacity"] < needed:
                buckets["Classroom capacity overflow"].append(
                    f"{section['name']} ({section['demand']} students in {room['code']} [{room['capacity']} seats])"
                )
            if info["roomType"] in types and room["type"] != info["roomType"]:
                buckets["Classroom type mismatch"].append(f"{section['name']} in {room['code']} ({room['type']})")
            locked = p.get("lockedSlot")
            if locked is None and (section["name"], part_idx) in fixed_table:
                fday, fslot = fixed_table[section["name"], part_idx]
                end_slot = fslot + (p.get("blocks") or 1) - 1
                if (fday, fslot) in grid_labels and (fday, end_slot) in grid_labels:
                    locked = [DAYS[fday].upper(), grid_labels[fday, fslot][0], grid_labels[fday, end_slot][1]]
            orig_p = orig_parts.get((section["name"], part_idx), {})
            if p.get("fixedTime") and locked and locked != [d, p["start"], p["end"]]:
                buckets["Fixed time moved"].append(
                    f"{section['name']} part {part_idx + 1}: {' '.join(locked)} -> {d} {p['start']}-{p['end']}"
                )
            elif (
                (settings or {}).get("freezeTimes")
                and orig_p.get("day")
                and [orig_p.get("day"), orig_p.get("start"), orig_p.get("end")] != [d, p["start"], p["end"]]
            ):
                buckets["Frozen time moved"].append(f"{section['name']} part {part_idx + 1}")
            if unavailable(room, d, a, b, standard) or not meets_within_term(info, d):
                buckets["Room availability / term-date override"].append(
                    f"{section['name']} in {room['code']} ({d} {p['start']})"
                )
            for t in info["team"]:
                if unavailable(people[t], d, a, b, standard):
                    key = (
                        "Non-lecture coordinator unavailability skipped (TA-staffed)"
                        if kind != "sections" and rel["nonLectureStaff"]
                        else "Instructor unavailability override"
                    )
                    buckets[key].append(f"{section['name']} ({section.get('instructor')}, {d} {p['start']})")

            event = dict(
                info, day=d, start=a, end=b, room=room["code"], rawInstructor=section.get("instructor", "")
            )
            for other in events:
                if not dates_overlap(event, other):
                    continue
                same_day = d == other["day"]
                same_course = info["course"] == other["course"]
                team = info["team"] & other["team"]
                overlap = same_day and a < other["end"] and other["start"] < b
                if overlap:
                    if team:
                        if same_course and event["kind"] == "sections" and other["kind"] == "sections":
                            buckets["Team-taught parallel lecture overlap"].append(
                                f"{event['name']} & {other['name']} ({event['rawInstructor']}, {d} {p['start']})"
                            )
                        elif event["kind"] != "sections" or other["kind"] != "sections":
                            buckets["Non-lecture coordinator overlap (TA-staffed)"].append(
                                f"{event['name']} & {other['name']} ({d} {p['start']})"
                            )
                        else:
                            buckets["Teaching-staff overlap"].append(
                                f"{event['name']} & {other['name']} ({d} {p['start']})"
                            )
                    if not same_course and (info["groups"] & other["groups"] or info["cohorts"] & other["cohorts"]):
                        blks = ", ".join(sorted(info["groups"] & other["groups"])) or "cohort"
                        buckets["Academic block / cohort overlap"].append(
                            f"{event['name']} & {other['name']} ({blks}, {d} {p['start']})"
                        )
                    if same_course and (info["linked"] == other["name"] or other["linked"] == info["name"]):
                        buckets["Linked lecture-lab overlap"].append(f"{event['name']} & {other['name']}")
                if same_day and same_course and event["name"] == other["name"]:
                    buckets["Split meetings on same day"].append(f"{event['name']} ({d})")
                if same_day and not overlap:
                    gap = max(other["start"] - b, a - other["end"])
                    if event["room"] == other["room"] and gap < room.get("gap", 0):
                        buckets["Room turnaround gap exception"].append(
                            f"{event['name']} & {other['name']} in {room['code']}"
                        )
                    if team and gap < travel.get((event["room"], other["room"]), 0):
                        buckets["Inter-building travel exception"].append(f"{event['name']} & {other['name']}")
                for r_item in rules:
                    if rule_broken(event, other, r_item, uni.order):
                        buckets["Hard course relationship exception"].append(
                            f"{event['name']} & {other['name']} ({r_item[0]})"
                        )
            events.append(event)

    for event in events:
        for member in event["team"]:
            occupied = busy_minutes(
                [
                    (e["start"], e["end"])
                    for e in events
                    if e["day"] == event["day"] and member in e["team"] and dates_overlap(e, event)
                ]
            )
            if occupied > people[member].get("max", 24) * 60:
                buckets["Daily teaching-hour limit override"].append(f"{event['name']} ({event['day']})")

    exceptions = [
        {
            "constraint": name,
            "exceptions": len(items),
            "examples": "; ".join(items[:4]) + (f" (+{len(items) - 4} more)" if len(items) > 4 else ""),
        }
        for name, items in sorted(buckets.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    ]
    return {
        "activeRelaxations": active,
        "totalExceptions": sum(len(v) for v in buckets.values()),
        "exceptions": exceptions,
    }


def audit_exam_relaxations(state, original, settings, base_settings=None):
    uni = university(state)
    from semester import DAY, active_on, cells_at_40, confirmed_groups, context, exam_rooms, parts, proctors, section_info, sections, tables, unavailable

    active = active_relaxation_labels("exams", settings, base_settings)
    standard = cells_at_40(state)
    rooms = {r["code"]: r for r in state["classrooms"]}
    groups = confirmed_groups(state)
    pairs = {
        frozenset((r["exam_a"], r["exam_b"]))
        for r in tables(state, "exam").get("shared_students", [])
        if r["shared_students"] > 0
    }
    ctx = context(state)
    teaching = []
    if (base_settings or {}).get("avoidTeaching", True) and not (settings or {}).get("avoidTeaching", True):
        for c, k, r in sections(state):
            info = section_info(c, k, r, ctx)
            teaching.extend((p, info) for p in parts(r) if p.get("day"))

    def label(e):
        return e.get("sourceExam") or e["course"]

    buckets = defaultdict(list)
    daily = defaultdict(list)
    for e in state["exams"]:
        if not e.get("date") or not exam_rooms(e):
            continue
        d = e["date"]
        day = DAY[date.fromisoformat(d).weekday()]
        start, end = minutes(e["start"]), minutes(e["end"])
        booked = exam_rooms(e)
        cap = sum(
            rooms[r]["examCapacity"] if isinstance(rooms[r].get("examCapacity"), int) else rooms[r]["capacity"]
            for r in set(booked)
            if r in rooms
        )
        if cap < e["demand"]:
            buckets["Exam seat capacity shortfall"].append(
                f"{label(e)} ({e['demand']} students vs {cap} seats)"
            )
        if any(unavailable(rooms[r], day, start, end, standard) for r in booked if r in rooms) or any(
            unavailable(ctx[1].get(t, {}), day, start, end, standard) for t in proctors(e)
        ):
            buckets["Room or invigilator unavailability override"].append(f"{label(e)} ({d} {e['start']})")
        for p, info in teaching:
            if (
                active_on(info, d)
                and p["day"] == day
                and p["start"] < e["end"]
                and e["start"] < p["end"]
                and (e["course"] == info["course"] or p.get("classroom") in booked or proctors(e) & info["team"])
            ):
                buckets["Exam overlaps weekly teaching"].append(f"{label(e)} & {info['name']} ({d} {e['start']})")
        daily[d].append(e)

    for d, exams in daily.items():
        gcounts = Counter(g for e in exams for g in groups.get(label(e), []))
        for g, n in gcounts.items():
            if n > uni.exams_per_day:
                buckets["Confirmed group >2 exams/day"].append(f"{g} on {d} ({n} exams)")
        for a, b in combinations(exams, 2):
            if a["start"] < b["end"] and b["start"] < a["end"]:
                if frozenset((label(a), label(b))) in pairs or (
                    set(groups.get(label(a), [])) & set(groups.get(label(b), []))
                ):
                    buckets["Shared-student simultaneous exams"].append(
                        f"{label(a)} & {label(b)} ({d} {a['start']})"
                    )

    exceptions = [
        {
            "constraint": name,
            "exceptions": len(items),
            "examples": "; ".join(items[:4]) + (f" (+{len(items) - 4} more)" if len(items) > 4 else ""),
        }
        for name, items in sorted(buckets.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    ]
    return {
        "activeRelaxations": active,
        "totalExceptions": sum(len(v) for v in buckets.values()),
        "exceptions": exceptions,
    }

