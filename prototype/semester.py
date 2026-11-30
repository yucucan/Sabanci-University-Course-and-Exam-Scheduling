"""Generate bounded, reproducible scheduling candidates for a shared semester."""

from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from math import ceil, isfinite
import time

from workbooks import clock, minutes, DAYS

VERSION = "semester-1"
DAY = [v.upper() for v in DAYS.values()]


def tables(state, kind):
    return state.get("modelInputs", {}).get(kind, {}).get("tables", {})


def weights(state, kind, settings, defaults):
    result = {
        **defaults,
        **{r["name"]: r["weight"] for r in tables(state, kind).get("weights", []) if r["name"] in defaults},
        **settings.get("weights", {}),
    }
    if any(not isinstance(v, (int, float)) or not isfinite(v) or v < 0 for v in result.values()):
        raise ValueError("Weights must be finite nonnegative numbers")
    return result


def dates_overlap(a, b):
    lo = max(a.get("fromDate") or "0001-01-01", b.get("fromDate") or "0001-01-01")
    hi = min(a.get("toDate") or "9999-12-31", b.get("toDate") or "9999-12-31")
    if lo > hi:
        return False
    anchors = [x.get("weekAnchor") for x in (a, b)]
    if not all(anchors):
        return True
    left, right = map(date.fromisoformat, anchors)
    return ((left.toordinal() - left.weekday() - right.toordinal() + right.weekday()) // 7) % 2 == 0


def unavailable(resource, day, start, end, standard=True):
    for hour in range(max(0, start // 60 - 1), min(24, (end + 59) // 60)):
        block = 60 * hour + (40 if standard else 0)
        if (
            block < end
            and start < block + (50 if standard else 60)
            and resource.get("availability", {}).get(f"{DAY.index(day)}-{hour}") == "Unavailable"
        ):
            return True
    return False


def sections(state):
    for c in state["courses"]:
        if c.get("scheduleStatus") == "Off":
            continue
        for kind in ("sections", "labs"):
            for r in c[kind]:
                yield c, kind, r


def parts(r):
    return [r, *r.get("additionalMeetings", [])]


def meets_within_term(info, weekday):
    if not info.get("fromDate") or not info.get("toDate"):
        return True
    first = date.fromisoformat(info["fromDate"]).toordinal()
    last = date.fromisoformat(info["toDate"]).toordinal()
    first += (DAY.index(weekday) - date.fromordinal(first).weekday()) % 7
    if (
        first <= last
        and info.get("weekAnchor")
        and not active_on(info, date.fromordinal(first).isoformat())
    ):
        first += 7
    return first <= last


def pair_loss(free_starts, start, end):
    before_pairs = after_pairs = run = 0
    prev = None
    for s in free_starts:
        if prev is not None and s - prev == 60:
            run += 1
        else:
            before_pairs += run // 2
            run = 1
        prev = s
    before_pairs += run // 2
    rem = [s for s in free_starts if not (start <= s < end)]
    used = len(free_starts) - len(rem)
    if not used:
        return 0
    run = 0
    prev = None
    for s in rem:
        if prev is not None and s - prev == 60:
            run += 1
        else:
            after_pairs += run // 2
            run = 1
        prev = s
    after_pairs += run // 2
    return max(0, before_pairs - (used // 2) - after_pairs)


def grid_options(state):
    slots = defaultdict(list)
    for s in state["timeStructure"]:
        slots[s["day"].upper()].append((minutes(s["start"]), minutes(s["end"])))
    options = defaultdict(list)
    for day, entries in slots.items():
        entries = sorted(set(entries))
        for i, (start, end) in enumerate(entries):
            for j in range(i, len(entries)):
                if j > i and not 0 <= entries[j][0] - entries[j - 1][1] <= 10:
                    break
                options[j - i + 1].append((day, start, entries[j][1]))
    return options


def context(state):
    blocks = defaultdict(set)
    for row in tables(state, "course").get("academic_blocks", []):
        blocks[row["course"]].add(row["block"])
    people = {p["email"]: p for p in state["instructors"]}
    names = {p["name"] + " " + p["surname"]: p["email"] for p in people.values()}
    rooms = {r["code"]: r for r in state["classrooms"]}
    return blocks, people, names, rooms


def section_info(c, kind, r, ctx):
    blocks, people, names, rooms = ctx
    return dict(
        name=r["name"],
        course=c["code"],
        kind=kind,
        linked=r.get("linkedSection"),
        demand=r["demand"],
        team={
            v
            for v in (
                names.get(r.get("instructor")),
                r.get("teachingAssistant"),
                r.get("learningAssistant"),
            )
            if v
        },
        groups=set().union(*(blocks[k.strip()] for k in str(r.get("codes") or c["code"]).split("/"))),
        fromDate=r.get("fromDate") or c.get("fromDate"),
        toDate=r.get("toDate") or c.get("toDate"),
        weekAnchor=r.get("weekAnchor") if r.get("scheduleType") == "Biweekly" else None,
        equipment=r.get("equipment", ""),
        roomType=c.get("classRequirements", "") if kind == "sections" else "",
        cohorts={(x["department"], x["term"]) for x in c.get("distributions", []) if x["percentage"] >= 50},
    )


def relationship_rules(state):
    rules = []
    for r in state["standardRules"]:
        if r.get("enforcement", "Hard") == "Hard":
            rules.append((r["type"], set(map(str.strip, r["elements"].split(","))), set()))
    for r in state["orderRules"]:
        if r.get("enforcement", "Hard") == "Hard":
            rules.append(
                (
                    "Order",
                    set(map(str.strip, r["before"].split(","))),
                    set(map(str.strip, r["after"].split(","))),
                )
            )
    return rules


def travel_times(state):
    buildings = {(r["from"], r["to"]): r["minutes"] for r in state.get("buildingTravel", [])}
    campuses = {(r["from"], r["to"]): r["minutes"] for r in state.get("campusTravel", [])}
    mixed = {(r["from"], r["to"]): r["minutes"] for r in state.get("campusBuildingTravel", [])}
    routes = {}
    for a, b in combinations(state["classrooms"], 2):
        x, y = a["building"], b["building"]
        p, q = a.get("campus"), b.get("campus")
        gap = max(buildings.get((x, y), 0), buildings.get((y, x), 0)) if x != y else 0
        if p != q:
            gap = max(
                gap,
                campuses.get((p, q), 0),
                campuses.get((q, p), 0),
                mixed.get((p, y), 0),
                mixed.get((q, x), 0),
            )
        if gap:
            routes[a["code"], b["code"]] = routes[b["code"], a["code"]] = gap
    return routes


def rule_broken(a, b, rule):
    name, x, y = rule
    at = {a["name"], a["course"]}
    bt = {b["name"], b["course"]}
    if name == "Order":
        return bool(
            at & x
            and bt & y
            and (DAY.index(a["day"]), a["end"]) > (DAY.index(b["day"]), b["start"])
            or bt & x
            and at & y
            and (DAY.index(b["day"]), b["end"]) > (DAY.index(a["day"]), a["start"])
        )
    if not at & x or not bt & x or len((at & x) | (bt & x)) < 2:
        return False
    same = a["day"] == b["day"]
    overlap = same and a["start"] < b["end"] and b["start"] < a["end"]
    return (
        name == "Same Day"
        and not same
        or name == "Different Day"
        and same
        or name == "Different Time"
        and overlap
        or name == "Same Time"
        and (not same or a["start"] != b["start"])
    )


def clashes(a, b, rules, travel, rooms):
    if not dates_overlap(a, b):
        return False
    same = a["day"] == b["day"]
    overlap = same and a["start"] < b["end"] and b["start"] < a["end"]
    if same and a["name"] == b["name"] and a["course"] == b["course"]:
        return True
    common_staff = a["team"] & b["team"]
    same_room = a.get("room") and a["room"] == b.get("room")
    if overlap and (
        common_staff
        or same_room
        or (a["course"] != b["course"] and (a["groups"] & b["groups"] or a["cohorts"] & b["cohorts"]))
        or a["course"] == b["course"]
        and (a["linked"] == b["name"] or b["linked"] == a["name"])
    ):
        return True
    if same and not overlap and (common_staff or same_room) and a.get("room") and b.get("room"):
        first, last = (a, b) if a["end"] <= b["start"] else (b, a)
        left, right = rooms[first["room"]], rooms[last["room"]]
        gap = last["start"] - first["end"]
        if same_room and gap < left.get("gap", 0):
            return True
        if common_staff and gap < travel.get((left["code"], right["code"]), 0):
            return True
    return any(rule_broken(a, b, rule) for rule in rules)


def course_run(state, settings, deadline):
    ctx = context(state)
    _, people, _, rooms = ctx
    rules = relationship_rules(state)
    travel = travel_times(state)
    options = grid_options(state)
    w = weights(
        state,
        "course",
        settings,
        dict(
            unplaced=1000,
            moved=10,
            room_change=5,
            empty_seats=0.01,
            morning_rec=2,
            instructor_pref=0.1,
            preferred_calendar=1,
            room_request=5,
            accessibility=50,
            soft_rule=1,
        ),
    )
    has_preference = {
        p["email"] for p in people.values() if "Preferred" in p.get("availability", {}).values()
    }
    soft_rules = relationship_rules(
        {
            k: [{**row, "enforcement": "Hard"} for row in state[k] if row.get("enforcement") == "Soft"]
            for k in ("standardRules", "orderRules")
        }
    )
    rule_strength = [
        r.get("importance", 50) / 100
        for k in ("standardRules", "orderRules")
        for r in state[k]
        if r.get("enforcement") == "Soft"
    ]
    prefs = {
        (r["instructor"], r["day"], r["slot"]): r["penalty"]
        for r in tables(state, "course").get("instructor_preferences", [])
    }
    slot_index = {
        (r["day"], minutes(r["label"].split("-")[0])): r["slot"]
        for r in tables(state, "course").get("time_grid", [])
    }
    margin = max(0, min(100, float(settings.get("capacityMargin", 0)))) / 100
    types = {t["name"] for t in state["classroomTypes"]}
    course_rows = list(sections(state))
    boosted = settings.get("_boost", set())
    strategy = settings.get("_priority", "demand")
    infos = {}
    staff_blocks = Counter()
    block_blocks = Counter()
    for c, k, r in course_rows:
        inf = section_info(c, k, r, ctx)
        infos[id(r)] = inf
        pattern_parts = str(r.get("pattern") or c.get("patterns") or "1").split(",")[0].split("+")
        default_lengths = [int(v) for v in pattern_parts if v.strip().isdigit() and int(v) > 0]
        raw_parts = parts(r)
        if not r.get("day") and not r.get("additionalMeetings") and not r.get("blocks") and default_lengths:
            tot_b = sum(default_lengths)
            max_b = max(default_lengths)
        else:
            part_lengths = [
                p.get("blocks")
                or (
                    max(1, round((minutes(p["end"]) - minutes(p["start"]) + 10) / 60))
                    if p.get("end") and p.get("start")
                    else (int(pattern_parts[idx]) if idx < len(pattern_parts) and pattern_parts[idx].strip().isdigit() else 1)
                )
                for idx, p in enumerate(raw_parts)
            ]
            tot_b = sum(part_lengths)
            max_b = max(part_lengths, default=1)
        inf["_totalBlocks"] = tot_b
        inf["_maxPart"] = max_b
        weight_factor = 0.5 if inf.get("weekAnchor") else 1.0
        for t in inf["team"]:
            staff_blocks[t] += tot_b * weight_factor
        for g in inf["groups"]:
            block_blocks[g] += tot_b * weight_factor

    day_slots = defaultdict(list)
    for s in state["timeStructure"]:
        day_slots[s["day"].upper()].append(minutes(s["start"]))
    for d in day_slots:
        day_slots[d] = sorted(set(day_slots[d]))
    total_grid_slots = sum(len(v) for v in day_slots.values()) or 53
    tight_blocks = {g for g, b in block_blocks.items() if b >= total_grid_slots * 0.8}
    tight_staff = {t for t, b in staff_blocks.items() if b >= total_grid_slots * 0.7}

    seq_rank = {}
    wave_size = Counter()
    by_ct = defaultdict(list)
    for c, k, r in course_rows:
        by_ct[(c["code"], frozenset(infos[id(r)]["team"]))].append((c, k, r))
    for (ccode, _), items in by_ct.items():
        items.sort(
            key=lambda item: (
                not any(p.get("fixedTime") for p in parts(item[2])),
                -infos[id(item[2])]["_totalBlocks"],
                -item[2]["demand"],
                item[2]["name"],
            )
        )
        for idx, (_, _, r) in enumerate(items):
            seq_rank[id(r)] = idx
            wave_size[(ccode, idx)] += 1

    pack_mode = strategy in ("block_pack", "block_pack_lectures") and w["unplaced"] > w["moved"]
    guide_unit = max(0.0, min(120.0, (w["unplaced"] - w["moved"]) * 0.12))

    def priority(item):
        c, k, r = item
        inf = infos[id(r)]
        has_fixed = any(p.get("fixedTime") for p in parts(r))
        if pack_mode:
            in_tight_block = bool(inf["groups"] & tight_blocks)
            has_tight_staff = bool(inf["team"] & tight_staff)
            max_part = inf["_maxPart"]
            w_sz = wave_size[(c["code"], seq_rank[id(r)])]
            if in_tight_block and w_sz >= 2:
                tier = (0, -w_sz, seq_rank[id(r)], 0, c["code"])
            elif has_tight_staff and not in_tight_block:
                tier = (1, -max_part, inf["_totalBlocks"], 0, c["code"])
            elif in_tight_block:
                lec_rank = int(k != "sections") if strategy == "block_pack_lectures" else 0
                tier = (2, inf["_totalBlocks"], -max_part, lec_rank, c["code"])
            else:
                tier = (3, -len(inf["groups"]), -max_part, 0, c["code"])
            return (
                not has_fixed,
                (c["code"], k, r["name"]) not in boosted,
                tier,
                -r["demand"],
                r["name"],
            )
        difficulty = (
            len(inf["groups"]) * 10
            + len(parts(r)) * 5
            + int(bool(r.get("equipment"))) * 20
            + int(len(c["sections"]) == 1) * 5
        )
        return (
            not has_fixed,
            (c["code"], k, r["name"]) not in boosted,
            sum(
                room["capacity"] >= ceil(r["demand"] * (1 + margin))
                and set(filter(None, (r.get("equipment") or "").split(";")))
                <= set(str(room.get("equipment", "")).split(";"))
                for room in rooms.values()
            )
            if strategy in ("room_scarcity", "repair_scarce")
            else 0,
            -difficulty if strategy in ("constrained", "repair", "repair_scarce") else 0,
            r["demand"] if strategy == "small_first" else -r["demand"],
            r["name"],
        )

    course_rows.sort(key=priority)
    # Index overlaps by teaching day and slot. Full-week relationship rules can also compare non-overlapping meetings.
    day_team = defaultdict(list)
    day_course = defaultdict(list)
    day_group = defaultdict(list)
    day_room = defaultdict(list)
    book = []
    findings = []
    changes = []
    placed = 0
    cost = 0.0
    standard = any(s["start"].endswith(":40") for s in state["timeStructure"])
    for c, kind, r in course_rows:
        base = infos[id(r)]
        suitable = sorted(
            (
                room
                for room in rooms.values()
                if room["capacity"] >= ceil(r["demand"] * (1 + margin))
                and set(filter(None, base["equipment"].split(";")))
                <= set(str(room.get("equipment", "")).split(";"))
                and (base["roomType"] not in types or room["type"] == base["roomType"])
            ),
            key=lambda v: (v["capacity"], v["code"]),
        )
        pattern = str(r.get("pattern") or c.get("patterns") or "1").split(",")[0].split("+")
        lengths = [int(v) for v in pattern if v.strip().isdigit() and int(v) > 0]
        if not r.get("day") and not r.get("additionalMeetings") and not r.get("blocks") and lengths:
            r["blocks"] = lengths[0]
            if len(lengths) > 1:
                r["additionalMeetings"] = [
                    dict(blocks=n, day="", start="", end="", classroom="") for n in lengths[1:]
                ]
        meetings = parts(r)
        for idx, p in enumerate(meetings):
            length = p.get("blocks") or (
                max(1, round((minutes(p["end"]) - minutes(p["start"]) + 10) / 60))
                if p.get("end") and p.get("start")
                else (int(pattern[idx]) if idx < len(pattern) and pattern[idx].strip().isdigit() else 1)
            )
            p["blocks"] = length
            if p.get("fixedTime") and p.get("day") and not p.get("lockedSlot"):
                p["lockedSlot"] = [p["day"], p["start"], p["end"]]
        ordered_parts = sorted(
            enumerate(meetings), key=lambda ip: (not ip[1].get("fixedTime"), -ip[1]["blocks"], ip[0])
        )
        pending = []
        pending_by_idx = {}
        for i, p in ordered_parts:
            length = p["blocks"]
            ranked = []
            for day, start, end in options[length] if time.monotonic() < deadline else ():
                old = (p.get("day"), p.get("start"), p.get("end"))
                moved = (day, clock(start), clock(end)) != old
                locked = p.get("lockedSlot") if p.get("fixedTime") else None
                if (
                    locked
                    and list((day, clock(start), clock(end))) != locked
                    or settings.get("freezeTimes")
                    and bool(old[0])
                    and moved
                ):
                    continue
                if (
                    not meets_within_term(base, day)
                    or not r.get("instructor")
                    or not base["team"]
                    or any(unavailable(people[email], day, start, end, standard) for email in base["team"])
                ):
                    continue
                score = w["moved"] * int(moved and bool(old[0])) + w["morning_rec"] * int(
                    kind == "labs" and start < 760
                )
                score += w["preferred_calendar"] * sum(
                    people[t].get("availability", {}).get(f"{DAY.index(day)}-{start // 60 + off}")
                    != "Preferred"
                    for t in base["team"] & has_preference
                    for off in range(length)
                )
                short = list(DAYS)[DAY.index(day)]
                first = slot_index.get((short, start))
                if first is not None:
                    score += w["instructor_pref"] * sum(
                        prefs.get((r["instructor"].split()[0], short, first + offset), 0)
                        for offset in range(length)
                    )
                guide = 0.0
                if pack_mode and guide_unit > 0:
                    same_course_exact = any(
                        b["start"] == start and b["end"] == end and dates_overlap(base, b)
                        for b in day_course[day, base["course"]]
                    )
                    same_course_partial = any(
                        b["start"] < end
                        and start < b["end"]
                        and not (b["start"] == start and b["end"] == end)
                        and dates_overlap(base, b)
                        for b in day_course[day, base["course"]]
                    )
                    if base["groups"] & tight_blocks:
                        if same_course_exact:
                            guide -= guide_unit / 3
                        elif same_course_partial:
                            guide += guide_unit * 1.6
                    for g in base["groups"] & tight_blocks:
                        if not same_course_exact:
                            occ_all = [b for b in day_group[day, g] if dates_overlap(base, b)]
                            free_s = [
                                s for s in day_slots[day] if not any(b["start"] <= s < b["end"] for b in occ_all)
                            ]
                            guide += guide_unit * pair_loss(free_s, start, end)
                    for t in base["team"] & tight_staff:
                        occ_t = [
                            b
                            for b in (*day_team[day, t], *pending)
                            if b["day"] == day and dates_overlap(base, b)
                        ]
                        free_t = [
                            s
                            for s in day_slots[day]
                            if not unavailable(people[t], day, s, s + 50, standard)
                            and not any(b["start"] <= s < b["end"] for b in occ_t)
                        ]
                        guide += guide_unit * pair_loss(free_t, start, end)
                ranked.append((score + guide, score, day, start, end))
            best = None
            # Room costs for a meeting do not depend on its day. Sort once and stop
            # each room search at the first feasible choice for that time.
            ranked_rooms = []
            for room in suitable:
                room_cost = w["empty_seats"] * length * (room["capacity"] - r["demand"])
                if p.get("classroom") and room["code"] != p["classroom"]:
                    room_cost += w["room_change"]
                if c.get("roomRequest") in rooms and c["roomRequest"] != room["code"]:
                    room_cost += w["room_request"]
                room_cost += w["accessibility"] * sum(
                    bool(people[t].get("accessRoomType")) and people[t]["accessRoomType"] != room["type"]
                    for t in base["team"]
                )
                ranked_rooms.append((room_cost, room))
            ranked_rooms.sort(key=lambda entry: entry[0])
            if not ranked_rooms:
                break
            for guide_score, score, day, start, end in sorted(ranked):
                if time.monotonic() > deadline or best and guide_score + ranked_rooms[0][0] >= best[0]:
                    break
                team_events = [b for t in base["team"] for b in day_team[day, t]]
                check_with = (
                    book
                    if rules
                    else [
                        *team_events,
                        *day_course[day, base["course"]],
                        *(b for g in base["groups"] | base["cohorts"] for b in day_group[day, g]),
                    ]
                )
                if any(
                    sum(
                        b["end"] - b["start"]
                        for b in (*pending, *day_team[day, t])
                        if b["day"] == day and t in b["team"] and dates_overlap(base, b)
                    )
                    + end
                    - start
                    > people[t].get("max", 24) * 60
                    for t in base["team"]
                ):
                    continue
                event = dict(base, day=day, start=start, end=end, room=None)
                if any(
                    clashes(event, b, rules, travel, rooms)
                    for b in (*pending, *check_with)
                    if rules
                    or b["team"] & base["team"]
                    or (b["start"] < end and start < b["end"])
                    or b["name"] == base["name"]
                ):
                    continue
                soft_cost = 0
                for rule, strength in zip(soft_rules, rule_strength):
                    soft_cost += strength * sum(
                        rule_broken(event, other, rule)
                        for other in (*book, *pending)
                        if dates_overlap(event, other)
                    )
                for room_cost, room in ranked_rooms:
                    total_guide = guide_score + w["soft_rule"] * soft_cost + room_cost
                    total_real = score + w["soft_rule"] * soft_cost + room_cost
                    if best and total_guide >= best[0]:
                        break
                    if unavailable(room, day, start, end, standard):
                        continue
                    event["room"] = room["code"]
                    if any(
                        clashes(event, b, [], travel, rooms)
                        for b in (*pending, *team_events, *day_room[day, room["code"]])
                    ):
                        continue
                    best = total_guide, total_real, event.copy()
                    break
            if not best:
                break
            ev = best[2]
            ev["cost"] = best[1]
            pending.append(ev)
            pending_by_idx[i] = ev
        ordered_pending = (
            [pending_by_idx[idx] for idx in range(len(meetings))]
            if len(pending_by_idx) == len(meetings)
            else []
        )
        success = len(ordered_pending) == len(meetings) and sum(e["cost"] for e in ordered_pending) <= w["unplaced"]
        if not success:
            reason = (
                "Search time limit"
                if time.monotonic() > deadline
                else "No eligible room"
                if not suitable
                else "No lead instructor"
                if not base["team"]
                else "Unplaced penalty is lower"
                if len(ordered_pending) == len(meetings)
                else "No compatible time and room for every part"
            )
            findings.append(r["name"] + " — " + reason)
            cost += w["unplaced"]
        for i, p in enumerate(meetings):
            after = (
                (
                    ordered_pending[i]["day"],
                    clock(ordered_pending[i]["start"]),
                    clock(ordered_pending[i]["end"]),
                    ordered_pending[i]["room"],
                )
                if success
                else ("", "", "", "")
            )
            before = tuple(p.get(k, "") for k in ("day", "start", "end", "classroom"))
            if after != before:
                changes.append(
                    {
                        "name": r["name"],
                        "part": i + 1,
                        "before": " ".join(before).strip() or "Unplaced",
                        "after": " ".join(after).strip() or "Unplaced",
                    }
                )
            p.update(zip(("day", "start", "end", "classroom"), after))
        if success:
            placed += 1
            for event in ordered_pending:
                book.append(event)
                cost += event["cost"]
                day = event["day"]
                day_room[day, event["room"]].append(event)
                day_course[day, event["course"]].append(event)
                for t in event["team"]:
                    day_team[day, t].append(event)
                for g in event["groups"] | event["cohorts"]:
                    day_group[day, g].append(event)
    return {
        "candidate": state,
        "metrics": {
            "sections": len(course_rows),
            "placed": placed,
            "unplaced": len(course_rows) - placed,
            "meetings": len(book),
            "changedMeetings": len(changes),
            "weightedCost": round(cost, 3),
        },
        "findings": findings,
        "changes": changes,
        "weights": w,
    }


def exam_rooms(exam):
    return [exam["classroom"], *exam.get("extraRooms", [])] if exam.get("classroom") else []


def proctors(exam):
    return {
        v for v in [exam.get("invigilator"), *(r.get("staff") for r in exam.get("roomDetails", []))] if v
    }


def confirmed_groups(state):
    groups = {k: set(v) for k, v in state.get("modelInputs", {}).get("confirmedExamGroups", {}).items()}
    for e in state["exams"]:
        key = e.get("sourceExam") or e["course"]
        groups.setdefault(key, set()).update(
            s.strip() for s in e.get("confirmedGroups", "").split(",") if s.strip()
        )
    return groups


def active_on(info, day):
    if info.get("fromDate") and info["fromDate"] > day or info.get("toDate") and info["toDate"] < day:
        return False
    if info.get("weekAnchor"):
        a, b = date.fromisoformat(info["weekAnchor"]), date.fromisoformat(day)
        return ((b.toordinal() - b.weekday() - a.toordinal() + a.weekday()) // 7) % 2 == 0
    return True


def exam_run(state, settings, deadline):
    rooms = {r["code"]: r for r in state["classrooms"]}
    if tables(state, "exam").get("exam_rooms"):
        rooms = {
            k: r
            for k, r in rooms.items()
            if isinstance(r.get("examCapacity"), int) and r["examCapacity"] > 0
        }
    people = {p["email"]: p for p in state["instructors"]}
    w = weights(state, "exam", settings, dict(same_day=5, next_day=1, grading=0.5, room=1, unplaced=1000))
    pairs = defaultdict(dict)
    for r in tables(state, "exam").get("shared_students", []):
        a, b, n = r["exam_a"], r["exam_b"], r["shared_students"]
        pairs[a][b] = pairs[b][a] = max(n, pairs[a].get(b, 0))
    groups = confirmed_groups(state)
    booked = defaultdict(list)
    cohort_counts = Counter()

    def label(e):
        return e.get("sourceExam") or e["course"]

    def reserve(e):
        booked[e["date"]].append(e)
        for member in groups.get(label(e), []):
            cohort_counts[e["date"], member] += 1

    queue = []
    for e in state["exams"]:
        if e.get("date") and e.get("classroom") and not settings.get("reschedule"):
            reserve(e)
        else:
            queue.append(e)
    queue.sort(key=lambda e: (-len(pairs[label(e)]), -e.get("gradingLoad", 0), -e["demand"], label(e)))
    windows = sorted(state["examWindows"], key=lambda r: (r["date"], r["start"]))
    day0 = date.fromisoformat(windows[0]["date"]).toordinal() if windows else 0
    teaching = defaultdict(list)
    if settings.get("avoidTeaching", True):
        ctx = context(state)
        for c, k, r in sections(state):
            info = section_info(c, k, r, ctx)
            for p in parts(r):
                if p.get("day"):
                    teaching[p["day"]].append(
                        (
                            minutes(p["start"]),
                            minutes(p["end"]),
                            p.get("classroom"),
                            info["team"],
                            c["code"],
                            info,
                        )
                    )
    findings = []
    changes = []
    for e in queue:
        best = None
        old = " ".join([e.get("date", ""), e.get("start", ""), ", ".join(exam_rooms(e))]).strip()
        for win in windows:
            if win["type"] != e["type"] or time.monotonic() >= deadline:
                continue
            d = win["date"]
            ordinal = date.fromisoformat(d).toordinal()
            day = DAY[date.fromisoformat(d).weekday()]
            if any(cohort_counts[d, m] >= 2 for m in groups.get(label(e), [])):
                continue
            base = w["grading"] * float(e.get("gradingLoad", 0)) / 40 * (ordinal - day0)
            for bd, others in booked.items():
                gap = abs(date.fromisoformat(bd).toordinal() - ordinal)
                if gap <= 1:
                    base += (
                        sum(pairs[label(e)].get(label(o), 0) for o in others)
                        / 100
                        * w["same_day" if gap == 0 else "next_day"]
                    )
            if best and base >= best[0]:
                continue
            starts = range(minutes(win["start"]), minutes(win["end"]) - e["duration"] + 1, 15)
            if win.get("workbookPeriod") or win.get("officialPeriod"):
                starts = starts[:1]
            for start in starts:
                end = start + e["duration"]
                over = [o for o in booked[d] if minutes(o["start"]) < end and start < minutes(o["end"])]
                inv = e.get("invigilator")
                if any(
                    o["course"] == e["course"]
                    or pairs[label(e)].get(label(o))
                    or set(groups.get(label(e), [])) & set(groups.get(label(o), []))
                    or inv
                    and inv in proctors(o)
                    for o in over
                ):
                    continue
                if inv and unavailable(people.get(inv, {}), day, start, end):
                    continue
                classes = [x for x in teaching[day] if x[0] < end and start < x[1] and active_on(x[5], d)]
                if any(e["course"] == x[4] or inv and inv in x[3] for x in classes):
                    continue
                taken = {room for o in over for room in exam_rooms(o)} | {x[2] for x in classes}
                free = [
                    r
                    for r in rooms.values()
                    if r["code"] not in taken and not unavailable(r, day, start, end)
                ]
                cap = (
                    lambda r: r.get("examCapacity")
                    if isinstance(r.get("examCapacity"), int)
                    else r["capacity"]
                )
                pref = e.get("preferredClassroomType")
                need = e["demand"]
                selected = []
                while need > 0 and free:
                    room = min(
                        free,
                        key=lambda r: (
                            bool(pref and r["type"] != pref),
                            cap(r) < need,
                            cap(r) if cap(r) >= need else -cap(r),
                            r["code"],
                        ),
                    )
                    selected.append(room)
                    free.remove(room)
                    need -= cap(room)
                if need > 0:
                    continue
                secondary = {r["code"] for r in selected[1:]}
                assigned_staff = {
                    entry["staff"]
                    for entry in e.get("roomDetails", [])
                    if entry.get("staff") and entry["room"] in secondary
                }
                if any(
                    unavailable(people.get(t, {}), day, start, end)
                    or any(t in proctors(o) for o in over)
                    or any(t in x[3] for x in classes)
                    for t in assigned_staff
                ):
                    continue
                cost = (
                    base
                    + w["room"] * len(selected)
                    + sum(bool(pref and r["type"] != pref) for r in selected)
                )
                if selected and (best is None or cost < best[0]):
                    best = (cost, d, start, end, selected)
        if not best or best[0] > w["unplaced"]:
            findings.append(
                label(e)
                + " — "
                + (
                    "search time limit"
                    if time.monotonic() >= deadline
                    else "no eligible sitting within the selected constraints and weights"
                )
            )
            e.update(date="", start="", end="", classroom="", extraRooms=[], roomDetails=[])
        else:
            _, d, start, end, selected = best
            # A new room plan retains named proctors only for rooms still in that sitting.
            e.update(
                date=d,
                start=clock(start),
                end=clock(end),
                classroom=selected[0]["code"],
                extraRooms=[r["code"] for r in selected[1:]],
            )
            e["roomDetails"] = [
                {**row, "staff": row.get("staff", "") if row["room"] != e["classroom"] else ""}
                for row in e.get("roomDetails", [])
                if row["room"] in exam_rooms(e)
            ]
            reserve(e)
        after = " ".join([e.get("date", ""), e.get("start", ""), ", ".join(exam_rooms(e))]).strip()
        if after != old:
            changes.append({"name": label(e), "before": old or "Unplaced", "after": after or "Unplaced"})
    assigned = {label(e): e for es in booked.values() for e in es}
    same = following = 0
    for a, neighbors in pairs.items():
        for b, n in neighbors.items():
            if a >= b or a not in assigned or b not in assigned:
                continue
            diff = abs(
                (date.fromisoformat(assigned[a]["date"]) - date.fromisoformat(assigned[b]["date"])).days
            )
            same += n * (diff == 0)
            following += n * (diff == 1)
    count = sum(map(len, booked.values()))
    return {
        "candidate": state,
        "metrics": {
            "exams": len(state["exams"]),
            "placed": count,
            "unplaced": len(state["exams"]) - count,
            "multiRoom": sum(len(exam_rooms(e)) > 1 for es in booked.values() for e in es),
            "sameDayShared": same,
            "consecutiveDayShared": following,
            "roomBookings": sum(len(exam_rooms(e)) for es in booked.values() for e in es),
        },
        "changes": changes,
        "findings": findings,
        "coverage": "Daily limits checked for supplied confirmed groups; pairwise overlaps are estimates.",
        "weights": w,
    }
