"""Run the team's course model (model/comet_sighted.py) on a shared semester.

The workspace is translated into the model's sheets (time_grid, rooms, sections, ...),
the model's two stages are solved with HiGHS, and the
resulting meetings are written back into the workspace so that the website's independent
checker, report and Apply/Undo flow work exactly as for the built-in scheduler.
"""

import contextlib
import io
import math
import os
import sys
import time
from collections import Counter, defaultdict
from itertools import combinations
from math import ceil

import pandas as pd

from relaxations import effective_team, normalize_relaxations, published_team_caps
from copy import deepcopy

from semester import (
    COURSE_WEIGHTS,
    DAY,
    block_pair_conflict,
    block_policy,
    block_rows,
    cells_at_40,
    context,
    course_run,
    dates_overlap,
    choice_names,
    practice_type,
    meets_within_term,
    on_one_date,
    parts,
    practice_type,
    preference_ids,
    relationship_rules,
    section_info,
    sections,
    slot_counter,
    tables,
    travel_times,
    unavailable,
    weights,
)
from semester_check import evict_violators, verify_courses
from university import university
from workbooks import clock, minutes

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "model"))
import comet_sighted as M  # noqa: E402



def short(day):
    """MONDAY or Monday -> Mon, as the model and the workbooks name the days."""
    return day[:3].title()

WEIGHT_MAP = {  # website weight name -> model weight name
    "moved": "moved",
    "room_change": "room",
    "morning_rec": "morning",
    "instructor_pref": "pref",
    "empty_seats": "empty",
    "faculty_hour": "fac",
}
TEAM_WEIGHTS = set(M.DEFAULT_WEIGHTS)
EXTRA_TABLES = ("prerequisites", "order_exceptions", "order_required", "block_enrollment", "faculty_hours")


LEAVE_OUT_HINT = " Tick Leave out sections that do not fit to schedule the rest."
NO_ROOM_LEFT = (
    "The teaching days have no timetable that holds every section under the hard rules; "
    "leaving this one out lets the rest be scheduled"
)
NO_TIME_LEFT = "The time ran out before the solver could show whether this one fits; more search seconds may place it"
OFF_GRID_LOCK = "Its fixed time is outside the teaching days and hours"
RULE_CLASH = "Its place broke a website rule that the team model does not plan: "


def without(sheets, unplaced):
    """The model's tables without the unplaced sections, and the model data built from them."""
    left = sheets["sections"]["section"].isin(unplaced)
    keep, gone = sheets["sections"][~left], sheets["sections"][left]
    # A course with one section left out still has a choice of sections: the block rule must
    # not treat the remaining one as the only one.
    site = dict(sheets.get("site_rules") or {})
    site["gone"] = Counter(site.get("gone", {}))
    site["gone"].update(zip(gone["course"], gone["type"]))
    sheets = dict(sheets, sections=keep, site_rules=site)
    for name in ("fixed_times", "published_meetings", "block_enrollment"):
        if name in sheets and "section" in sheets[name]:
            sheets[name] = sheets[name][sheets[name]["section"].isin(set(keep["section"]))]
    return sheets, M.prepare_data(sheets)


def drop_short_block_seats(sheets, D, findings):
    """block_enrollment rows that no timetable can satisfy (one section holds more students of
    a block than another course offers seats for, often after a section was left out) would
    stop the whole run. Those blocks use the model's own estimate instead, with a finding."""
    if "block_enrollment" not in sheets:
        return sheets, D
    given, short = {b for b, _ in D["nb_raw"]}, []
    for b in sorted(given & set(D["blocks"])):
        given_to = {c: [D["nb"][b, s] for s in D["lectures_of_course"][c]] for c in D["blocks"][b] if D["lectures_of_course"].get(c)}
        # Two courses with one lecture each need no seat count: their lectures are simply kept apart.
        several = {c for c, p in given_to.items() if len(p) + D["gone"].get((c, M.LECTURE), 0) > 1}
        if any(max(p) > sum(q) for c, p in given_to.items() for c2, q in given_to.items() if c != c2 and {c, c2} & several):
            short.append(b)
    if not short:
        return sheets, D
    findings.append(
        "The block_enrollment counts of these academic blocks leave some students without a seat in another block course, "
        "so estimated block sizes were used: " + ", ".join(short)
    )
    rows = sheets["block_enrollment"]
    sheets = dict(sheets, block_enrollment=rows[~rows["block"].isin(short)])
    return sheets, M.prepare_data(sheets)


def _rounded(value):
    """Round a solver value, keeping None when the solver proved no objective."""
    return round(value, 3) if isinstance(value, (int, float)) else None


def room_features(room):
    """Rooms with the same text here are interchangeable for every room rule except capacity."""
    equipment = sorted(filter(None, str(room.get("equipment") or "").split(";")))
    return (str(room.get("type") or "").strip() + "|" + ",".join(equipment)).lower().replace(";", ",")


def room_fits(info, room, types):
    """The website's rule (semester_check.py): the course's room type when the semester defines
    that type, and every requested piece of equipment."""
    return (info["roomType"] not in types or room.get("type") == info["roomType"]) and set(
        filter(None, info["equipment"].split(";"))
    ) <= set(str(room.get("equipment") or "").split(";"))


def grid(state):
    """One daily slot list (union of weekday starts); a slot missing on a weekday is closed."""
    by_day = defaultdict(dict)
    for s in state["timeStructure"]:
        by_day[s["day"].upper()][minutes(s["start"])] = minutes(s["end"])
    uni = university(state)
    weekdays = uni.days
    starts = sorted({st for d in weekdays for st in by_day.get(d, {})})
    ends = {}
    for d in weekdays:
        for st, en in by_day.get(d, {}).items():
            if ends.setdefault(st, en) != en:
                raise ValueError(f"Teaching blocks starting at {clock(st)} end at different times on different days.")
    closed = [(short(d), h) for d in weekdays for h, st in enumerate(starts) if st not in by_day.get(d, {})]
    breaks = set()  # slots that do not continue the one before (a meeting cannot span them)
    for h in range(1, len(starts)):
        pause = starts[h] - ends[starts[h - 1]]
        if pause < 0:
            raise ValueError(
                f"The team model needs teaching blocks that do not overlap; {clock(starts[h - 1])} and {clock(starts[h])} do."
            )
        if pause > uni.pause:
            breaks.add(h)
    other_days = [d for d in by_day if d not in weekdays]
    return starts, ends, closed, other_days, breaks


def site_relations(state, infos, rel, native):
    """Hard website rules between two sections, as (rule, a, b) rows for the model.

    native: (block, section) pairs that the model's own block rule (4a) already keeps apart.
    Travel times depend on the room and are checked afterwards (see evict_violators)."""
    apart, others = set(), []
    policies = (state.get("modelInputs", {}).get("course") or {}).get("blockPolicies") or {}

    def pairs(group, test, within=False):
        """within: also two classes of one course, the only ones of their kinds."""
        for a, b in combinations(group, 2):
            if (a["course"] != b["course"] or within and a["single"] and b["single"]) and test(a, b):
                apart.add(tuple(sorted((a["name"], b["name"]))))

    if rel["academicBlocks"] != "soft":
        groups, cohorts = defaultdict(list), defaultdict(list)
        for info in infos.values():
            for g in info["groups"]:
                groups[g].append(info)
            if rel["academicBlocks"] == "strict":
                for g in info["cohorts"]:
                    cohorts[g].append(info)
        for g, members in groups.items():
            policy = block_policy(g, rel["academicBlocks"], policies)
            pairs(
                members,
                lambda a, b: block_pair_conflict(policy, a, b) and not {(g, a["name"]), (g, b["name"])} <= native,
                within=policy not in ("All-Pairs", "Lectures Only"),
            )
        for members in cohorts.values():
            pairs(members, lambda a, b: True)
    for kind, left, right in relationship_rules(state, rel):
        named = lambda info: {info["name"], info["course"]}
        if kind == "Order":
            others += [
                ("order", a["name"], b["name"])
                for a in infos.values() if named(a) & left
                for b in infos.values() if named(b) & right and a is not b
            ]
            continue
        policy = next(iter(right), "All-Pairs")
        members = [info for info in infos.values() if named(info) & left]
        for a, b in combinations(members, 2):
            if len(left & (named(a) | named(b))) < 2:
                continue
            if kind == "Different Time":
                if (policy != "Lectures Only" or a["kind"] == b["kind"] == "sections") and (
                    policy != "Multi-Section Choice" or a["single"] and b["single"]
                ):
                    apart.add(tuple(sorted((a["name"], b["name"]))))
            elif kind in ("Same Day", "Different Day", "Same Time"):
                others.append((kind.lower(), a["name"], b["name"]))
    found = [("apart", a, b) for a, b in sorted(apart)] + others
    return [x for x in found if dates_overlap(infos[x[1]], infos[x[2]])]


def linked_elsewhere(infos):
    """A practice class and its linked class, where the model's own rule (a practice class never
    overlaps a lecture of its course) does not keep them apart: a lecture of another course, or
    another practice class."""
    return [
        ("apart", info["name"], other["name"])
        for info in infos.values()
        if (other := infos.get(info["linked"])) and info is not other
        and (other["course"] != info["course"] or other["kind"] != "sections") and dates_overlap(info, other)
    ]


def dates_of(infos, days):
    """The classes that do not meet every week, and for each weekday which of them are held on one date."""
    dated = [i for i in infos.values() if i["fromDate"] or i["toDate"] or i["weekAnchor"]]
    return {
        "dated": {i["name"] for i in dated},
        "dates": {short(d): list({frozenset(i["name"] for i in held) for held in on_one_date(dated, d)}) for d in days} if dated else {},
    }


def never_together(infos):
    """Pairs of sections whose dates never meet: half-term and alternate-week sections."""
    dated = [i for i in infos.values() if i["fromDate"] or i["toDate"] or i["weekAnchor"]]
    return {frozenset((a["name"], b["name"])) for a, b in combinations(dated, 2) if not dates_overlap(a, b)}


def slot_numbers(source, starts):
    """(day, slot) of the workbook's time_grid -> this run's slot number. The two differ when
    an hour is closed on every weekday."""
    slot_of = {st: h for h, st in enumerate(starts)}
    table = {
        (r["day"], r["slot"]): slot_of.get(minutes(str(r["label"]).split("-")[0]))
        for r in source.get("time_grid", [])
        if r.get("label")
    }
    return lambda day, slot: table.get((day, slot)) if table else slot if isinstance(slot, int) and 0 <= slot < len(starts) else None


def travel_sites(state, starts, ends):
    """Rooms with equal travel times are one site. near: for two sites, the (ending, starting) slots
    between which there is less time than the way takes. Empty when no way matters in this grid."""
    routes = travel_times(state)
    if not routes:
        return {}
    codes = [r["code"] for r in state["classrooms"]]
    site_of, kinds = {}, {}
    for a in codes:
        site_of[a] = kinds.setdefault(tuple(routes.get((a, b), 0) for b in codes), len(kinds))
    way = {}
    for (a, b), gap in routes.items():
        p, q = sorted((site_of[a], site_of[b]))
        way[p, q] = gap
    slots = range(len(starts))
    near = {pair: [(e, s) for e in slots for s in slots if e < s and starts[s] - ends[starts[e]] < gap] for pair, gap in way.items()}
    near = {pair: found for pair, found in near.items() if found}
    return dict(sites=site_of, near=near) if near else {}


def build_tables(state, settings):
    rel = normalize_relaxations(settings)
    ctx = context(state)
    _, people, names, rooms = ctx
    uni = university(state)
    M.DAYS = [short(d) for d in uni.days]
    starts, ends, closed, other_days, breaks = grid(state)
    slot_of = {st: h for h, st in enumerate(starts)}
    standard = cells_at_40(state)
    margin = max(0.0, min(100.0, float(settings.get("capacityMargin", 0)))) / 100
    source = tables(state, "course")
    slot_here = slot_numbers(source, starts)
    types = {t["name"] for t in state["classroomTypes"]}
    findings, unplaced, infos, need_text, team_of = [], {}, {}, {}, {}

    room_rows = [
        dict(room=r["code"], capacity=int(r["capacity"]), equipment=room_features(r), building=r.get("building", ""))
        for r in state["classrooms"]
        if isinstance(r.get("capacity"), (int, float)) and r["capacity"] >= 1
    ]
    usable = [r for r in state["classrooms"] if isinstance(r.get("capacity"), (int, float)) and r["capacity"] >= 1]
    room_closed = {}
    if not rel["ignoreUnavailability"]:
        for r in usable:
            hours = [
                (short(d), h) for d in uni.days for h, st in enumerate(starts) if unavailable(r, d, st, ends[st], standard)
            ]
            if hours:
                room_closed[r["code"]] = hours

    sec_rows, fixed, published, unavail, staff = [], [], [], set(), set()
    slots_filled = slot_counter(state)
    faculty_of = {d["abbreviation"]: d.get("faculty", "") for d in state.get("departments", [])}
    for c, kind, r in sections(state):
        info = section_info(c, kind, r, ctx)
        team = sorted(effective_team(c, kind, r, info, names, rel))
        if not team and info["team"]:
            # Non-lecture staff relaxation without a named TA: nobody to keep apart, so the
            # section gets its own placeholder instead of the coordinator.
            team = ["section:" + r["name"]]
        team_of[r["name"]] = team
        meetings = parts(r)
        pattern = str(r.get("pattern") or c.get("patterns") or "1").split(",")[0].split("+")
        lengths = []
        for i, p in enumerate(meetings):
            # As in the built-in search, a meeting's own start and end win over a stored block count.
            n = (
                slots_filled(p)
                if p.get("start") and p.get("end")
                else p.get("blocks") or (int(pattern[i]) if i < len(pattern) and pattern[i].strip().isdecimal() else 0)
            )
            lengths.append(n)
        if not any(p.get("day") or p.get("blocks") for p in meetings) and len(pattern) > 1:
            lengths = [int(v) for v in pattern if v.strip().isdecimal()]
        if not lengths or min(lengths) < 1:
            unplaced[r["name"]] = "No meeting pattern (distribution of hours)"
            continue
        if not team or not r.get("instructor"):
            unplaced[r["name"]] = "No lead instructor"
            continue
        if any(
            (p.get("fixedTime") or settings.get("freezeTimes"))
            and p.get("day")
            and (p["day"] not in uni.days or not p.get("start") or minutes(p["start"]) not in slot_of)
            for p in meetings
        ):
            unplaced[r["name"]] = OFF_GRID_LOCK
            continue
        fitting = {room_features(x) for x in usable if room_fits(info, x, types)}
        need_text[r["name"]] = " and ".join(
            filter(None, [info["roomType"] if info["roomType"] in types else "", info["equipment"].replace(";", ", ")])
        )
        if not fitting:
            unplaced[r["name"]] = "No classroom" + (f" of type {need_text[r['name']]}" if need_text[r["name"]] else "")
            continue
        infos[r["name"]] = info = dict(info, codes={c["code"], *(k.strip() for k in str(r.get("codes") or "").split("/"))})
        if kind == "labs":
            info["sort"] = practice_type(r)
        source_type = str(r.get("sourceType") or ("lecture" if kind == "sections" else r.get("activityType") or "lab")).lower()
        if source_type not in ("lecture", "recitation", "lab", "discussion"):
            source_type = "lecture" if kind == "sections" else "recitation"
        sec_rows.append(
            dict(
                section=r["name"],
                course=c["code"],
                type=source_type,
                instructor=";".join(team),
                enrollment=ceil(r["demand"] * (1 + margin) - 1e-9),
                room_req="none" if len(fitting) == len({room_features(x) for x in usable}) else ";".join(sorted(fitting)),
                distribution="+".join(map(str, lengths)),
                faculty=faculty_of.get(c.get("department"), ""),
            )
        )
        staff.update(team)
        for k, p in enumerate(meetings[: len(lengths)]):
            if p.get("day") and p.get("start") and minutes(p["start"]) in slot_of and p["day"] in uni.days:
                where = (short(p["day"]), slot_of[minutes(p["start"])])
                published.append(dict(section=r["name"], meeting=k + 1, day=where[0], slot=where[1], room=p.get("classroom") or ""))
                locked = p.get("fixedTime") or settings.get("freezeTimes")
                if locked:
                    fixed.append(dict(section=r["name"], meeting=k + 1, day=where[0], slot=where[1]))
    if not rel["ignoreUnavailability"]:
        for t in staff:
            person = people.get(t)
            if not person:
                continue
            for d in uni.days:
                for h, st in enumerate(starts):
                    if unavailable(person, d, st, ends[st], standard):
                        unavail.add((t, short(d), h))
    # The preferences table names people by id (INS007), which preference_ids finds for each person.
    by_code = {pid: names[full] for full, pid in preference_ids(state).items() if full in names}
    prefs = []
    for row in source.get("instructor_preferences", []):
        email = by_code.get(str(row.get("instructor")))
        slot = slot_here(row.get("day"), row.get("slot"))
        if email and row.get("day") in M.DAYS and slot is not None:
            prefs.append(dict(instructor=email, day=row["day"], slot=slot, penalty=row.get("penalty", 0)))
    course_inputs = state.get("modelInputs", {}).get("course") or {}
    block_policies = course_inputs.get("blockPolicies") or {}
    block_weights = course_inputs.get("blockWeights") or {}
    # "Off" blocks are left out. All-Pairs and Lectures Only differ from the model's own block
    # rule: site_relations keeps those pairs apart instead. "Soft (Weighted)" blocks go to the
    # model's soft_blocks sheet: overlaps of their required sections are penalised by the block's
    # weight (default 50, as in the website's report) instead of being forbidden.
    # With the block rule relaxed ("Courses taken together do not overlap" switched off on the
    # Rules page) every block that is not Off is such a soft one.
    relaxed = rel["academicBlocks"] == "soft"
    blocks = block_rows(state)
    # A lecture that is cross-listed under a code of a block brings its course into the block.
    taking = defaultdict(set)
    for b in blocks:
        taking[b["block"]].add(b["course"])
    for info in infos.values():
        for g in info["groups"] if info["kind"] == "sections" else ():
            if g in taking and info["course"] not in taking[g]:
                blocks.append(dict(block=g, course=info["course"]))
                taking[g].add(info["course"])
    disabled_blocks = {blk for blk, pol in block_policies.items() if pol == "Off" or not relaxed and pol in ("All-Pairs", "Lectures Only")}
    if rel["academicBlocks"] == "strict":      # every pair of classes is kept apart instead (site_relations)
        disabled_blocks |= {b["block"] for b in blocks if block_policy(b["block"], "strict", block_policies) == "All-Pairs"}
    is_soft = lambda blk: relaxed or block_policies.get(blk) == "Soft (Weighted)"
    lectured = {row["course"] for row in sec_rows if row["type"] == "lecture"}
    native = {
        (b["block"], info["name"])
        for b in blocks
        if b["block"] not in disabled_blocks and not is_soft(b["block"]) and b["course"] in lectured
        for info in infos.values()
        if info["course"] == b["course"] and info["single"] and b["block"] in info["groups"]
    }
    # Sections that one person may teach at the same time: a course's Team-Taught Pool, and with
    # teamLectures its lectures, up to as many at once as the timetable already has (at_once).
    pooled, lectures = defaultdict(list), defaultdict(list)
    for info in infos.values():
        if info["staffPolicy"] == "Team-Taught Pool":
            pooled[info["course"]].append(info["name"])
        if rel["teamLectures"] and info["kind"] == "sections":
            lectures[info["course"]].append((info["name"], set(team_of[info["name"]])))
    may_share = {frozenset(pair) for names_ in pooled.values() for pair in combinations(names_, 2)}
    at_once = settings.get("_teamCap") or {}
    may_share |= {
        frozenset((a, b))
        for code, rows_ in lectures.items()
        for (a, x), (b, y) in combinations(rows_, 2)
        if all(at_once.get((code, person), 1) > 1 for person in x & y)
    }
    site_rules = dict(
        breaks=breaks,
        room_closed=room_closed,
        # For each slot: how many slots a room stays empty after a meeting that ends with it.
        turnover={
            r["code"]: after for r in usable if any(after := tuple(sum(0 <= st - ends[last] < r.get("gap", 0) for st in starts) for last in starts))
        },
        morning=sum(st < uni.morning for st in starts),
        **travel_sites(state, starts, ends),
        never=never_together(infos),
        **dates_of(infos, uni.days),
        guests={(g, info["name"]) for g, members in taking.items() for info in infos.values() if info["course"] in members and g not in info["groups"]},
        no_seats={b["block"] for b in blocks} - {row["block"] for row in source.get("academic_blocks", [])},
        single={info["name"] for info in infos.values() if info["single"]},
        any_size=rel["allowOverflow"],
        not_held={(name, short(d)) for name, info in infos.items() for d in uni.days if not meets_within_term(info, d)},
        pooled=may_share,
        at_once={
            person_course: cap for person_course, cap in at_once.items()
            if sum(person_course[1] in team for _, team in lectures.get(person_course[0], [])) > cap
        },
        # Runs that leave the timetable alone (keep_places.py): placed sections stay placed, and with
        # "rooms" every placed meeting stays in its room.
        stay={r["name"] for _, _, r in sections(state) if settings.get("_stay") and all(p.get("day") and p.get("classroom") for p in parts(r))},
        hold={
            (r["name"], k): p["classroom"]
            for _, _, r in sections(state) if settings.get("_stay") == "rooms"
            for k, p in enumerate(parts(r)) if p.get("day") and p.get("classroom") in {x["code"] for x in usable}
        },
        relations=site_relations(state, infos, rel, native) + linked_elsewhere(infos),
        choices=[] if relaxed else [(r["name"], choice_names(r)) for r in state["standardRules"] if choice_names(r)],
        sort={info["name"]: info["sort"] for info in infos.values() if "sort" in info},
        linked={r["name"]: r["linkedSection"] for _, kind, r in sections(state) if kind == "labs" and r.get("linkedSection")},
        daily_max={} if rel["ignoreUnavailability"] else {
            t: people[t]["max"] * 60 for t in staff if t in people and people[t].get("max", 24) * 60 < (max(ends.values()) - starts[0] if starts else 0)
        },
        clock=[(st, ends[st]) for st in starts],
        need=need_text,
    )
    listed_blocks = {b["block"] for b in blocks}

    def weight_of(value, usual):
        try:
            return int(round(max(0.0, min(100.0, float(value)))))
        except (TypeError, ValueError):
            return usual

    taught = set().union(*(info["codes"] for info in infos.values()))
    soft_blocks = [
        dict(block=blk, weight=weight_of(block_weights.get(blk, 50), 50))
        for blk in sorted(listed_blocks - disabled_blocks)
        if is_soft(blk)
    ]
    # The website's clash weights are pairs of courses that may overlap at a price: soft blocks of two.
    # The heaviest come first, because every pair makes the model a little larger.
    clash_rows = []
    pairs = [
        r for r in course_inputs.get("clashWeights") or []
        if isinstance(r, dict) and {r.get("courseA"), r.get("courseB")} <= taught and r.get("courseA") != r.get("courseB")
    ]
    pairs = [r for r in (dict(r, weight=weight_of(r.get("weight"), 0)) for r in pairs) if r["weight"] > 0]
    # A pair written both ways round counts once, with its higher weight.
    unique = {}
    for r in sorted(pairs, key=lambda r: (-r["weight"], r["courseA"], r["courseB"])):
        unique.setdefault(frozenset((r["courseA"], r["courseB"])), r)
    rows_of = Counter(r["course"] for r in sec_rows if r["type"] == M.LECTURE)
    useless = [r for r in unique.values() if max(rows_of[r["courseA"]], rows_of[r["courseB"]]) > 1]
    if useless:
        findings.append(
            "Clash weights have no effect in the team model where a course has several lectures: "
            + ", ".join(f"{r['courseA']} and {r['courseB']}" for r in useless[:12]) + (" ..." if len(useless) > 12 else "")
        )
    for r in list(unique.values())[:500]:
        name = f"CLASH {r['courseA']} {r['courseB']}"
        soft_blocks.append(dict(block=name, weight=r["weight"]))
        # A class that is cross-listed under one of the two codes belongs to the pair as well.
        pair = {r["courseA"], r["courseB"]}
        members = {info["course"] for info in infos.values() if info["codes"] & pair}
        clash_rows += [dict(block=name, course=c) for c in sorted(members)]
        site_rules["guests"] |= {(name, info["name"]) for info in infos.values() if info["course"] in members and not info["codes"] & pair}
    sheets = {
        "time_grid": pd.DataFrame(dict(slot=range(len(starts)), start=[clock(s) for s in starts])),
        "rooms": pd.DataFrame(room_rows, columns=["room", "capacity", "equipment", "building"]),
        "sections": pd.DataFrame(
            sec_rows, columns=["section", "course", "type", "instructor", "enrollment", "room_req", "distribution", "faculty"]
        ),
        "common_hours": pd.DataFrame(closed, columns=["day", "slot"]),
        "instructor_unavailability": pd.DataFrame(sorted(unavail), columns=["instructor", "day", "slot"]),
        "instructor_preferences": pd.DataFrame(prefs, columns=["instructor", "day", "slot", "penalty"]),
        "fixed_times": pd.DataFrame(fixed, columns=["section", "meeting", "day", "slot"]),
        "academic_blocks": pd.DataFrame(
            [
                dict(block=b["block"], course=b["course"])
                for b in blocks
                if b["block"] not in disabled_blocks
            ]
            + clash_rows,
            columns=["block", "course"],
        ),
        "site_rules": site_rules,
        "published_meetings": pd.DataFrame(published, columns=["section", "meeting", "day", "slot", "room"]),
        "soft_blocks": pd.DataFrame(soft_blocks, columns=["block", "weight"]),
    }
    known = set(sheets["sections"]["section"])
    for name in EXTRA_TABLES:
        rows = source.get(name, [])
        if rows:
            if name == "faculty_hours":
                rows = [dict(row, slot=slot_here(row["day"], row["slot"])) for row in rows]
                rows = [row for row in rows if row["slot"] is not None and row["day"] in M.DAYS]
                if not rows:
                    continue
            df = pd.DataFrame(rows)
            if "section" in df.columns:
                df = df[df["section"].isin(known)]
            if name == "block_enrollment" and "block" in df.columns and disabled_blocks:
                df = df[~df["block"].isin(disabled_blocks)]
            sheets[name] = df
    if other_days:
        findings.append("The team model plans the teaching days of the university; blocks on other days were not used.")
    return sheets, unplaced, findings, starts, ends, rel


def weights_of_site(state, settings):
    """Website weights, so that the report and run comparison use one scale for both engines."""
    site = {k: v for k, v in (settings.get("weights") or {}).items() if k in COURSE_WEIGHTS}
    return weights(state, "course", dict(settings, weights=site), COURSE_WEIGHTS)


def model_weights(state, settings):
    w = {WEIGHT_MAP[name]: float(value) for name, value in university(state).weights.get("courses", {}).items() if name in WEIGHT_MAP}
    for row in tables(state, "course").get("weights", []):
        name = WEIGHT_MAP.get(row.get("name"), row.get("name"))
        if name in TEAM_WEIGHTS and isinstance(row.get("weight"), (int, float)):
            w[name] = float(row["weight"])
    for name, value in (settings.get("weights") or {}).items():
        name = WEIGHT_MAP.get(name, name)
        if name in TEAM_WEIGHTS:
            w[name] = float(value)
    return w


def configure(settings, rel, sheets, seconds):
    M.VERBOSE = False
    M.DIFF_DAYS = not rel["sameDayParts"]
    M.KEEP_PUBLISHED = not sheets["published_meetings"].empty
    M.TIME_LIMIT = max(5, int(seconds))
    M.DEADLINE = time.monotonic() + seconds
    M.WARM_START, M.START_PROVEN, M.BUILD_SECONDS = None, False, 0.0
    M.MAX_ROOM_CLASSES = room_class_limit(sheets, 400_000)
    M.LEAVE_OUT, M.MAY_LEAVE_OUT, M.EXPLAIN = False, False, False
    M.MORNING_LIMIT = sheets["site_rules"]["morning"]


def room_class_limit(sheets, most):
    """How many of the smallest fitting room classes each section may use. The limit only keeps
    the model of a full semester small: below `most` variables there is none."""
    given = os.environ.get("TEAM_MODEL_ROOM_CLASSES")
    if given:
        return int(given) or None
    rooms = sheets["rooms"]
    held = sheets["site_rules"].get("hold", {})  # these meetings have one place each
    classes = len(set(zip(rooms["capacity"], rooms["equipment"]))) + len(set(held.values()))
    meetings = sum(str(d).count("+") + 1 for d in sheets["sections"]["distribution"]) - len(held)
    return 8 if meetings * len(sheets["time_grid"]) * 5 * classes > most else None


def drop_impossible(D, unplaced, hint=None):
    """Sections the model can never place on their own (no room, no allowed start) are left
    unplaced with a reason, so that the rest of the semester can still be scheduled."""
    A = M.allowed_starts(D)
    for s in D["S"]:
        if not D["compatible_classes"][s]:
            unplaced[s] = f"No classroom with {D['enr'][s]} seats" + (
                f" of type {need}" if (need := D.get("need", {}).get(s, "" if D["req"][s] == "none" else D["req"][s])) else ""
            )
        elif any(not A[(s, k)] for k in range(len(D["K"][s]))):
            unplaced[s] = "No allowed start: staff unavailability, closed hours or a fixed time rule out every slot"
    # A person listed on more teaching hours than the week can hold (usually a coordinator
    # listed instead of the teaching staff) would make the whole model infeasible. Place the
    # sections that already have a time (published, or found by the quick search) first,
    # moving them if that time clashes, then pack the rest of that person's
    # sections greedily into the week. A section that the greedy packing misses is left
    # unplaced only when no other packing of that person's sections holds it (can_pack).
    known = dict(hint or {})
    known.update(D["pub"])
    published = {s for (s, _k) in known}
    load = {}
    for s in D["S"]:
        if s not in unplaced:
            for i in D["instrs"][s]:
                load.setdefault(i, []).append(s)
    shared = D["dated"].union(*D["pooled"])
    for i, secs in load.items():
        if shared & set(secs):
            continue  # some of these may share an hour; the solver decides
        free = sum(1 for d in M.DAYS for h in range(D["n_slots"]) if (d, h) not in D["C"] and (i, d, h) not in D["U"])
        listed = sum(sum(D["K"][s]) for s in secs)
        if listed <= 0.6 * free:
            continue
        busy, kept = set(), []
        order = sorted(secs, key=lambda s: (s not in published, -sum(D["K"][s]), s))
        for s in order:
            if s in unplaced:
                continue
            spot = pack(D, A, s, busy, known if s in published else None)
            if spot is None and s in published:
                spot = pack(D, A, s, busy, None)  # its time clashes: the model may move it
            if spot is None:
                known_fit = can_pack(D, A, kept + [s])
                if known_fit is not False:
                    kept.append(s)
                    busy = known_fit or busy
                    continue
                unplaced[s] = (
                    f"{i} is listed on {listed} teaching hours, more than one person's week can hold "
                    f"({free} free hours; a coordinator listed instead of the teaching staff?)"
                )
                continue
            kept.append(s)
            busy |= spot
    # Room hours (the model's precheck): the sections that fit only in a set of rooms must fit
    # into that set's weekly slots, or the whole model is infeasible. Leave out sections until
    # every set fits: first those without a published weekday time, longest first. The
    # built-in search may still place them (on another day), see fill_from_builtin.
    rooms_of = {
        s: frozenset(D["compatible_rooms"][s])
        for s in D["S"]
        if s not in unplaced
    }
    for R in sorted(set(rooms_of.values()), key=len):
        inside = [s for s, Rs in rooms_of.items() if s not in unplaced and Rs <= R]
        need = M.fewest_hours(D, inside)
        have = M.room_hours(D, R)
        if need <= have:
            continue
        names = ", ".join(sorted(R)) if len(R) <= 4 else f"{len(R)} rooms"
        for s in sorted(inside, key=lambda s: (s in published, -sum(D["K"][s]), s)):
            if need <= have:
                break
            inside = [other for other in inside if other != s]
            need = M.fewest_hours(D, inside)
            unplaced[s] = (
                f"Not enough room hours in the week: the sections that fit only in {names} "
                f"need more than {have} hours a week"
            )


def impossible_alone(D, s):
    """No room or no allowed start, whatever happens to the other sections."""
    return not D["compatible_classes"][s] or not all(M.allowed_starts(dict(D, S=[s])).values())


def can_pack(D, A, secs, budget=20_000):
    """Whether one person can teach all these sections: the hours they take in some packing,
    False when there is none, None when the search gave up."""
    todo = sorted(((s, k) for s in secs for k in range(len(D["K"][s]))), key=lambda sk: (len(A[sk]), D["K"][sk[0]][sk[1]], sk))
    steps = [0]

    def twin(n):
        """Interchangeable with the one before it: trying both orders would only repeat work."""
        (a, i), (b, j) = todo[n - 1], todo[n]
        return n > 0 and D["K"][a] == D["K"][b] and len(D["K"][a]) == 1 and A[a, i] == A[b, j]

    def go(n, busy, days, after=0):
        if n == len(todo):
            return busy
        s, k = todo[n]
        for at, (d, t) in enumerate(A[s, k]):
            if at < after and twin(n):
                continue
            steps[0] += 1
            if steps[0] > budget:
                return None
            hours = {(d, h) for h in range(t, t + D["K"][s][k])}
            if hours & busy or M.DIFF_DAYS and (s, d) in days:
                continue
            got = go(n + 1, busy | hours, days | {(s, d)}, at)
            if got is not False:
                return got
        return False

    return go(0, frozenset(), frozenset()) if sum(sum(D["K"][s]) for s in secs) <= len(M.DAYS) * D["n_slots"] else False


def pack(D, A, s, busy, pub):
    """Hours (day, slot) that section s takes when its meetings go into the first free
    allowed starts, on different days; None when they do not fit. Published meetings keep
    their published time."""
    taken, days = set(), set()
    for k, length in enumerate(D["K"][s]):
        options = [pub[(s, k)][:2]] if pub and (s, k) in pub else A[(s, k)]
        for d, t in options:
            hours = {(d, h) for h in range(t, t + length)}
            if d not in days and not (hours & busy) and not (hours & taken):
                taken |= hours
                days.add(d)
                break
        else:
            return None
    return taken


def warm_start(state, settings, starts, budget):
    """A quick built-in search gives the solver a starting timetable. The built-in rules are
    close to the team model's, so most of it is usually feasible; the solver repairs the
    rest. Without a start, the solver can spend minutes before it finds any feasible timetable.
    It searches the teaching days only, like the model: a class it put on another day would have
    no start, and a full term is too large to complete a start without moving other classes.
    Returns the hint and the built-in timetable itself (None, None when there is none)."""
    if budget < 2:
        return None, None
    days = university(state).days
    state = dict(state, timeStructure=[s for s in state["timeStructure"] if s["day"].upper() in days])
    slot_of = {st: h for h, st in enumerate(starts)}
    quick = {k: v for k, v in settings.items() if k != "engine"}
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            result = course_run(deepcopy(state), quick, time.monotonic() + budget)
    except Exception:  # a start is optional; the model runs without one
        return None, None
    hint = {}
    for _, _, r in sections(result["candidate"]):
        for k, p in enumerate(parts(r)):
            if p.get("day") in days and p.get("start") and minutes(p["start"]) in slot_of:
                hint[(r["name"], k)] = (short(p["day"]), slot_of[minutes(p["start"])], p.get("classroom") or "")
    return hint, result["candidate"]


PLACE_KEYS = ("day", "start", "end", "classroom", "blocks")


def around_team(state, settings, budget, original, left):
    """The built-in search on the team model's timetable with every placed time frozen, so
    that it looks for places for the sections that are still left out. Those with a locked
    time get it back first: the search must not place them anywhere else."""
    state = deepcopy(state)
    for _, _, r in sections(state):  # locked meetings go first, so the left-out ones look for a free place around them
        for p in parts(r):
            p["fixedTime"] = bool(p.get("day"))
    was = {r["name"]: parts(r) for _, _, r in sections(original) if r["name"] in left}
    for _, _, r in sections(state):
        for p, old in zip(parts(r), was.get(r["name"], [])):
            if old.get("day") and (old.get("fixedTime") or settings.get("freezeTimes")):
                p.update({k: old.get(k, "") for k in PLACE_KEYS[:4]}, fixedTime=True)
    quick = {k: v for k, v in settings.items() if k != "engine"}
    quick["freezeTimes"] = True
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            return course_run(deepcopy(state), quick, time.monotonic() + budget)["candidate"]
    except Exception:  # optional: without it the sections stay unplaced
        return None


def order_broken(state):
    """Practice sections that start before some lecture section of their course has met, in the
    courses where the workbook requires the lecture first (order_required). A lecture without a
    place does not hold the others up, as in the model. The built-in search does not know this rule."""
    source = tables(state, "course")
    strict = {r["course"] for r in source.get("order_required", [])} - {r["course"] for r in source.get("order_exceptions", [])}
    order = university(state).order
    when = lambda p, k: (order(p["day"]), minutes(p[k]))
    broken = set()
    for c in state["courses"]:
        if c["code"] not in strict or c.get("scheduleStatus") == "Off":
            continue
        dates = lambda r: {**{k: r.get(k) or c.get(k) for k in ("fromDate", "toDate")}, "weekAnchor": r.get("weekAnchor") if r.get("scheduleType") == "Biweekly" else None}
        lectures = [([when(p, "end") for p in parts(r) if p.get("day")], dates(r)) for r in c["sections"]]
        for r in c["labs"]:
            if "discussion" in (practice_type(r), str(r.get("sourceType") or "").lower()):  # the model orders labs and recitations only
                continue
            starts = [when(p, "start") for p in parts(r) if p.get("day")]
            if starts and any(ends and min(ends) > min(starts) and dates_overlap(dates(r), theirs) for ends, theirs in lectures):
                broken.add(r["name"] + " starts before a lecture of its course")
    return broken


def seats_short(state, D):
    """Lecture sections whose students of an academic block find too few seats in the sections of
    another block course that meet at other hours (the model's seat rule, 4b-c). The built-in search
    does not know this rule either."""
    if not D["blocks"]:
        return set()
    hours = {
        r["name"]: [(p["day"], minutes(p["start"]), minutes(p["end"])) for p in parts(r) if p.get("day")]
        for _, _, r in sections(state)
    }
    clash = lambda a, b: M.meet(D, a, b) and any(x[0] == y[0] and x[1] < y[2] and y[1] < x[2] for x in hours[a] for y in hours[b])
    short = set()
    for b, courses in D["blocks"].items():
        if b in D["no_seats"]:
            continue
        every = {c: D["lectures_of_course"].get(c, []) for c in courses}
        placed = {c: [s for s in v if hours.get(s)] for c, v in every.items()}
        placed = {c: v for c, v in placed.items() if v}
        if len(placed) < 2:
            continue
        nb = {s: D["nb_raw"].get((b, s), 0) for v in placed.values() for s in v}
        counts = {c: [nb[s] for s in v] for c, v in placed.items()}
        if not any((b, s) in D["nb_raw"] for s in nb) or any(
            max(p) > sum(q) for c, p in counts.items() for c2, q in counts.items() if c != c2 and max(len(every[c]), len(every[c2])) > 1
        ):  # estimated, as in the model and in drop_short_block_seats
            total = {c: sum(D["enr"][s] for s in v) for c, v in placed.items()}
            nb = {s: math.ceil(min(total.values()) * D["enr"][s] / total[c]) if total[c] else 0 for c, v in placed.items() for s in v}
        for c, own in placed.items():
            for c2, others in placed.items():
                if c != c2 and (len(every[c]) > 1 or len(every[c2]) > 1):
                    short |= {(b, s, c2) for s in own
                              if sum(nb[r] for r in others if not clash(s, r)) < nb[s]}
    return short


def seats_taken(original, candidate, settings):
    """The classes placed since `original` to leave out again, as few as possible, so that the
    students of every block find a seat as before (seats_short)."""
    was = {r["name"] for _, _, r in sections(original) if any(p.get("day") for p in parts(r))}
    new = {r["name"] for _, kind, r in sections(candidate) if kind == "sections" and r["name"] not in was and any(p.get("day") for p in parts(r))}
    if not new:
        return []
    with contextlib.redirect_stdout(io.StringIO()):
        sheets, _, _, _, _, rel = build_tables(deepcopy(original), settings)
        configure(settings, rel, sheets, 5)
        D = M.prepare_data(sheets)
    trial, freed = deepcopy(candidate), []
    before = seats_short(original, D)
    while short := seats_short(trial, D) - before:
        blame = Counter(n for _, s, c in short for n in {s, *D["lectures_of_course"][c]} if n in new)
        if not blame:
            break
        worst = max(blame, key=lambda n: (blame[n], n))
        new.discard(worst)
        freed.append(worst)
        for _, _, r in sections(trial):
            if r["name"] == worst:
                for p in parts(r):
                    p.update(day="", start="", end="", classroom="")
    return freed


def fill_from_builtin(state, builtin, unplaced, settings, D):
    """Sections the team model left out keep the quick built-in search's placement when
    that adds no clash to the team model's timetable (checked with the website's own
    checker). The search around the team timetable (around_team) may use other days, which
    the team model never plans. In a term with far too few rooms the built-in search alone,
    which plans all days from the beginning, can still place a few sections more.
    Returns the names of the sections it filled."""
    if not builtin or not unplaced:
        return set()
    found = {r["name"]: parts(r) for _, _, r in sections(builtin)}
    todo = []
    for _, _, r in sections(state):
        theirs = found.get(r["name"])
        if (
            r["name"] in unplaced
            and theirs
            and all(p.get("day") and p.get("start") and p.get("end") and p.get("classroom") for p in theirs)
        ):
            todo.append((r, theirs))
    if not todo:
        return set()
    baseline = set(verify_courses(state, settings)) | order_broken(state) | seats_short(state, D)
    todo = [(r, theirs) for r, theirs in todo if r.get("instructor")]

    def put(r, meetings):
        """Gives r the meetings' placement (the built-in search may have added meetings for
        a pattern such as 2+1); returns what is needed to undo it."""
        undo = ({k: r[k] for k in PLACE_KEYS if k in r}, deepcopy(r.get("additionalMeetings")))
        r.update({k: meetings[0].get(k, "") for k in PLACE_KEYS})
        extra = list(r.get("additionalMeetings") or [])
        r["additionalMeetings"] = [
            dict(deepcopy(extra[i]) if i < len(extra) else {"fixedTime": False}, **{k: q.get(k, "") for k in PLACE_KEYS})
            for i, q in enumerate(meetings[1:])
        ]
        return undo

    def undo(r, saved):
        for k in PLACE_KEYS:
            r.pop(k, None)
        r.update(saved[0])
        if saved[1] is None:
            r.pop("additionalMeetings", None)
        else:
            r["additionalMeetings"] = saved[1]

    def clean():
        return set(verify_courses(state, settings)) | order_broken(state) | seats_short(state, D) <= baseline

    # All at once first (usually clash-free, since the built-in timetable had no clash); a group
    # that clashes is halved until the sections that cause it are found. One at a time, a full
    # term would need a check of the whole semester for each of hundreds of sections.
    filled, groups = set(), [todo]
    while groups:
        group = groups.pop()
        saved = [(r, put(r, theirs)) for r, theirs in group]
        if clean():
            filled |= {r["name"] for r, _ in group}
            continue
        for r, before in saved:
            undo(r, before)
        if len(group) > 1:
            half = len(group) // 2
            groups += [group[half:], group[:half]]
    return filled


def widen(sheets, D):
    """The model data without the room class limit, or None when it has none or needs it."""
    if not M.MAX_ROOM_CLASSES or room_class_limit(sheets, 1_500_000):
        return None
    M.MAX_ROOM_CLASSES = None
    return M.prepare_data(sheets)


def solve_all(sheets, D, unplaced, findings, reasons):
    """Runs the model, which must place every section it is given. Raises InfeasibleProgram,
    naming the rules in conflict, when no timetable holds them all."""
    if unplaced:
        sheets, D = without(sheets, unplaced)
    sheets, D = drop_short_block_seats(sheets, D, findings)
    if not D["S"]:
        return None
    M.EXPLAIN = not M.MAX_ROOM_CLASSES or bool(room_class_limit(sheets, 1_500_000))
    try:
        return M.run_model(D)
    except M.InfeasibleProgram:
        wide = widen(sheets, D)  # the limit itself may be what makes it impossible
        if wide is None:
            raise
        M.EXPLAIN = True
        return M.run_model(wide)


def solve_or_leave_out(sheets, D, unplaced, findings, reasons):
    """Runs the model with the leaveOut setting: when no timetable holds every section, a model
    that may skip sections leaves out as few as possible. It also has a timetable for the others,
    so the run ends with one however short its time is. Returns the result (None when nothing is
    left to place)."""
    rounds = 0
    M.MAY_LEAVE_OUT = True
    if unplaced:
        sheets, D = without(sheets, unplaced)
    everything, chosen, cuts, took = (sheets, D), [], [], 0.0
    while True:
        sheets, D = drop_short_block_seats(sheets, D, findings)
        if not D["S"]:
            return None
        try:
            return M.run_model(D)
        except (M.UnstartedSections, M.InfeasibleProgram):
            rounds += 1
            if rounds > 8:
                raise
            learnt = [c for c in D.get("no_rooms", []) if c not in cuts]
            cuts += learnt
            if learnt and chosen and M.DEADLINE - time.monotonic() > 3 * took:
                # Meetings that find no rooms together were not known when these sections were chosen: choose again.
                for s in chosen:
                    unplaced.pop(s)
                chosen, (sheets, D) = [], everything
            D = widen(sheets, D) or D
            D["no_rooms"], fresh, begun = list(cuts), {}, time.monotonic()
            M.LEAVE_OUT = True
            try:
                M.solve_stage1(D)
            except M.LeftOut as best:
                fresh = {s: reasons.get(s, NO_ROOM_LEFT if best.proven else NO_TIME_LEFT) for s in best.sections}
                M.WARM_START, M.START_PROVEN = best.where, True
            finally:
                M.LEAVE_OUT = False
            took = time.monotonic() - begun
            chosen += [s for s in fresh if s not in unplaced]
            for s, why in fresh.items():
                unplaced.setdefault(s, why)
            if fresh:
                sheets, D = without(sheets, fresh)


def course_run_team(state, settings, deadline):
    original = deepcopy(state)
    if normalize_relaxations(settings)["teamLectures"] and settings.get("_teamCap") is None:
        settings = dict(settings, _teamCap=published_team_caps(original))
    seconds = max(5.0, deadline - time.monotonic())
    sheets, unplaced, findings, starts, ends, rel = build_tables(state, settings)
    hint = builtin = None
    if len(sheets["published_meetings"]) < sum(len(parts(r)) for _, _, r in sections(state)):
        quick = min(60.0, 0.1 * seconds)
        hint, builtin = warm_start(state, settings, starts, quick)
        seconds = max(5.0, deadline - time.monotonic())
    configure(settings, rel, sheets, seconds * 0.85)
    M.WARM_START = hint
    weights_used = weights = model_weights(state, settings)
    log = io.StringIO()
    with contextlib.redirect_stdout(log):
        M.WEIGHT_OVERRIDES = weights
        D = M.prepare_data(sheets)
        D["need"] = sheets["site_rules"]["need"]
        guesses = {}
        drop_impossible(D, guesses, hint)
        # The room and workload rules guess greedily which sections to leave out. Where the
        # solver may decide that exactly (leaveOut), only their reasons are used.
        exact = settings.get("leaveOut") and len(D["S"]) <= 300
        unplaced.update({s: why for s, why in guesses.items() if not exact or impossible_alone(D, s)})
        out = None
        try:
            solve = solve_or_leave_out if settings.get("leaveOut") else solve_all
            out = solve(sheets, D, unplaced, findings, guesses)
        except (ValueError, RuntimeError) as exc:
            notes = [
                line.strip(" -")
                for line in log.getvalue().splitlines()
                if line.startswith("  -") and line.strip(" -") not in str(exc)
            ]
            hint = (
                " Give the run more search seconds (up to 900)."
                if "zaman sınırında" in str(exc)
                else LEAVE_OUT_HINT
                if isinstance(exc, M.InfeasibleProgram) and not settings.get("leaveOut")
                else ""
            )
            raise ValueError(
                "Team model: " + str(exc) + (" " + "; ".join(notes[:8]) if notes else "") + hint
            ) from None
    notes = [line.strip() for line in log.getvalue().splitlines() if line.startswith(("UYARI", "NOT", "  "))]
    placed_at = {}
    if out is not None:
        for row in out["timetable"].itertuples():
            placed_at[(row.section, row.meeting - 1)] = (row.day, row.start_slot, row.length, row.room)
    changes, book, placed = [], 0, 0
    for c, kind, r in sections(state):
        meetings = parts(r)
        name = r["name"]
        if name in unplaced or (name, 0) not in placed_at:
            if name not in unplaced:
                unplaced[name] = "Not returned by the model"
            after_rows = [("", "", "", "")] * len(meetings)
        else:
            k_count = len([k for k in placed_at if k[0] == name])
            if k_count > len(meetings):
                r.setdefault("additionalMeetings", []).extend(
                    dict(day="", start="", end="", classroom="", blocks=0) for _ in range(k_count - len(meetings))
                )
                meetings = parts(r)
            elif k_count < len(meetings):  # an empty class with more meetings than its pattern has
                del r["additionalMeetings"][k_count - 1:]
                meetings = parts(r)
            after_rows = []
            for k in range(len(meetings)):
                day, h, length, room = placed_at[(name, k)]
                start = starts[h]
                end = ends[starts[h + length - 1]]
                after_rows.append((next(d for d in DAY if short(d) == day), clock(start), clock(end), room))
                meetings[k]["blocks"] = length
            placed += 1
            book += len(meetings)
        for i, (p, after) in enumerate(zip(meetings, after_rows)):
            before = tuple(p.get(k, "") for k in ("day", "start", "end", "classroom"))
            if after != before:
                changes.append(
                    dict(name=name, part=i + 1, before=" ".join(before).strip() or "Unplaced", after=" ".join(after).strip() or "Unplaced")
                )
            p.update(zip(("day", "start", "end", "classroom"), after))
    evicted = evict_violators(state, settings, unplaced, original, RULE_CLASH)
    if evicted:
        placed -= len(evicted)
        book -= sum(len(parts(r)) for _, _, r in sections(state) if r["name"] in evicted)
        changes = [c for c in changes if c["name"] not in evicted] + [
            dict(name=r["name"], part=i + 1, before=" ".join(str(p.get(k) or "") for k in PLACE_KEYS[:4]).strip() or "Unplaced", after="Unplaced")
            for _, _, r in sections(original)
            if r["name"] in evicted
            for i, p in enumerate(parts(r))
            if p.get("day")
        ]
    filled = fill_from_builtin(state, builtin, unplaced, settings, D)
    fillable = {n for n, why in unplaced.items() if not why.startswith(("No lead instructor", "No meeting pattern", "No classroom"))}
    if fillable - filled:
        # Some left-out sections clash with the team model's timetable at the built-in
        # search's time. Run the built-in search once more around the team timetable (its
        # times frozen) and keep what it places without a new clash.
        repair = around_team(state, settings, max(2.0, min(30.0, 0.2 * seconds)), original, set(unplaced) - filled)
        filled |= fill_from_builtin(state, repair, {k: v for k, v in unplaced.items() if k not in filled}, settings, D)
    if filled:
        # The input placement of these sections, as the change list recorded it.
        was_at = {(c["name"], c["part"]): c["before"] for c in changes if c["name"] in filled}
        changes = [c for c in changes if c["name"] not in filled]
        for c, kind, r in sections(state):
            if r["name"] not in filled:
                continue
            for i, p in enumerate(parts(r)):
                was = was_at.get((r["name"], i + 1), "Unplaced")
                now = " ".join(str(p.get(k, "")) for k in PLACE_KEYS[:4]).strip()
                if was != now:
                    changes.append(dict(name=r["name"], part=i + 1, before=was, after=now))
            book += len(parts(r))
            placed += 1
            del unplaced[r["name"]]
        findings.append(
            f"{len(filled)} section(s) the team model could not place keep the built-in search's time and room"
            " (it may use days that the team model does not plan): " + ", ".join(sorted(filled)[:12])
            + (" ..." if len(filled) > 12 else "")
        )
        findings = [f for f in findings if not f.startswith("The team model plans the teaching days")]
    total = placed + len(unplaced)
    findings = [f"{n} — {why}" for n, why in sorted(unplaced.items())] + findings
    if out is not None:
        findings += [f"Team model check: {e}" for e in out["errors"]]
        if not out["blocks_ok"]:
            findings.append("Team model block check: at least one academic block has no clash-free choice for every student.")
    weights_for_report = weights_of_site(state, settings)
    return {
        "candidate": state,
        "metrics": {
            "sections": total,
            "placed": placed,
            "unplaced": total - placed,
            "meetings": book,
            "changedMeetings": len(changes),
            "weightedCost": _rounded(out["objective"]) if out and out["objective"] is not None else (float(total - placed) * 1000.0 if out else 0.0),
        },
        "findings": findings,
        "changes": changes,
        "weights": weights_for_report,
        "teamModel": {
            # Structured copies of what the findings say, for the website's run review.
            "leftOut": [{"section": n, "reason": why} for n, why in sorted(unplaced.items())],
            "keptFromBuiltin": sorted(filled),
            "weights": dict(M.DEFAULT_WEIGHTS, **weights_used),
            "solver": out["solver"] if out else None,
            "objective": _rounded(out["objective"]) if out else None,
            "stage1": _rounded(out["stage1"]) if out else None,
            # The gap is that of the model's own timetable: it says nothing once another class was added or taken out.
            "gap": out["gap"] if out and not (filled or evicted) else None,
            "changedAfterwards": len(filled) + len(evicted),
            "seconds": out["seconds"] if out else 0,
            "modelErrors": out["errors"] if out else [],
            "blocksFeasible": out["blocks_ok"] if out else None,
            "soft": {k: (len(v) if isinstance(v, list) else v) for k, v in (out["soft"] if out else {}).items()},
            "notes": notes[:40],
        },
    }
