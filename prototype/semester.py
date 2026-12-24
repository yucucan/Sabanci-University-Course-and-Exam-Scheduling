"""Generate bounded, reproducible scheduling candidates for a shared semester."""

from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from math import ceil, inf, isfinite
import random
import time

from relaxations import effective_team, normalize_relaxations, published_team_caps
from university import calendar_hours, cells_at_40, university
from workbooks import clock, minutes, DAYS

VERSION = "semester-2"
COURSE_WEIGHTS = dict(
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
)
# Chosen from the weight sweep in docs/SCORING_REPORT.md. A workbook's own weights go before these.
EXAM_WEIGHTS = dict(
    unplaced=1000,
    same_day=5,
    next_day=1,
    back_to_back=3,
    grading=0.25,
    room=1,
    empty_seats=0.01,
    crowding=1,
    wrong_type=1,
    same_week=0.5,
    week_load=2,
    missed_class=10,
)
REPLAN_TRIES = 200  # groups of exams to try without an improvement before an exam run stops
DAY = [v.upper() for v in DAYS.values()]


def tables(state, kind):
    return state.get("modelInputs", {}).get(kind, {}).get("tables", {})


def weights(state, kind, settings, defaults):
    result = {
        **defaults,
        **{k: v for k, v in university(state).weights.get("courses" if kind == "course" else "exams", {}).items() if k in defaults},
        **{r["name"]: r["weight"] for r in tables(state, kind).get("weights", []) if r["name"] in defaults},
        **settings.get("weights", {}),
    }
    if any(not isinstance(v, (int, float)) or not isfinite(v) or v < 0 for v in result.values()):
        raise ValueError("Weights must be finite nonnegative numbers")
    return result


def dates_overlap(a, b, weekday=None):
    lo_str = max(a.get("fromDate") or "0001-01-01", b.get("fromDate") or "0001-01-01")
    hi_str = min(a.get("toDate") or "9999-12-31", b.get("toDate") or "9999-12-31")
    if lo_str > hi_str:
        return False
    has_bounds = bool(a.get("fromDate") or a.get("toDate") or b.get("fromDate") or b.get("toDate"))
    anchors = (a.get("weekAnchor"), b.get("weekAnchor"))
    if not has_bounds and not any(anchors):
        return True
    day_a = weekday or a.get("day")
    day_b = weekday or b.get("day")
    lo_date = date.fromisoformat(lo_str)
    hi_date = date.fromisoformat(hi_str)
    lo_ord, hi_ord = lo_date.toordinal(), hi_date.toordinal()
    if day_a in DAY and day_a == day_b:
        wd = DAY.index(day_a)
        first = lo_ord + (wd - lo_date.weekday()) % 7
        if first > hi_ord:
            return False
        if not any(anchors):
            return True
        d0 = date.fromordinal(first).isoformat()
        if active_on(a, d0) and active_on(b, d0):
            return True
        if first + 7 <= hi_ord:
            d1 = date.fromordinal(first + 7).isoformat()
            if active_on(a, d1) and active_on(b, d1):
                return True
        return False
    if day_a in DAY and day_b in DAY and day_a != day_b:
        wd_a, wd_b = DAY.index(day_a), DAY.index(day_b)
        mon_lo = lo_ord - lo_date.weekday()
        mon_hi = hi_ord - hi_date.weekday()
        checked = 0
        mon = mon_lo
        while mon <= mon_hi and checked < 4:
            da_iso = date.fromordinal(mon + wd_a).isoformat()
            db_iso = date.fromordinal(mon + wd_b).isoformat()
            if active_on(a, da_iso) and active_on(b, db_iso):
                return True
            if mon > lo_ord and mon + 6 < hi_ord:
                checked += 1
            mon += 7
        return False
    if not all(anchors):
        return True
    left, right = map(date.fromisoformat, anchors)
    return ((left.toordinal() - left.weekday() - right.toordinal() + right.weekday()) // 7) % 2 == 0


def unavailable(resource, day, start, end, standard=True):
    cells = resource.get("availability", {})
    return any(cells.get(f"{DAY.index(day)}-{hour}") == "Unavailable" for hour in calendar_hours(start, end, standard))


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


def slot_counter(state):
    """How many teaching hours a meeting fills from its start to its end: those of the grid that begin
    and end there, else (a time outside the grid) as many as its minutes are worth."""
    uni, filled = university(state), {}
    for n, options in grid_options(state).items():
        for option in options:
            filled.setdefault(tuple(option), n)

    def count(p):
        a, b = minutes(p["start"]), minutes(p["end"])
        return filled.get((p.get("day"), a, b)) or uni.length(b - a)

    return count


def pair_loss(free_starts, start, end, block):
    before_pairs = after_pairs = run = 0
    prev = None
    for s in free_starts:
        if prev is not None and s - prev == block:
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
        if prev is not None and s - prev == block:
            run += 1
        else:
            after_pairs += run // 2
            run = 1
        prev = s
    after_pairs += run // 2
    return max(0, before_pairs - (used // 2) - after_pairs)


def grid_options(state):
    pause = university(state).pause
    slots = defaultdict(list)
    for s in state["timeStructure"]:
        slots[s["day"].upper()].append((minutes(s["start"]), minutes(s["end"])))
    options = defaultdict(list)
    for day, entries in slots.items():
        entries = sorted(set(entries))
        for i, (start, end) in enumerate(entries):
            for j in range(i, len(entries)):
                if j > i and not 0 <= entries[j][0] - entries[j - 1][1] <= pause:
                    break
                options[j - i + 1].append((day, start, entries[j][1]))
    return options


def choice_names(rule):
    """The courses and single classes of a hard "keep one combination free" rule, or an empty list."""
    if rule["type"] != "Different Time" or rule.get("blockPolicy") != "Multi-Section Choice" or (rule.get("enforcement") or "Hard") != "Hard":
        return []
    names = list(dict.fromkeys(v.strip() for v in rule["elements"].split(",") if v.strip()))
    return names if len(names) > 1 else []


def group_courses(state, rule):
    """The courses of a hard "keep one combination free" group, or an empty list. The Rules page adds
    groups of this kind; a rule that names single sections is not one."""
    names = choice_names(rule)
    return names if set(names) <= {c["code"] for c in state["courses"]} else []


def block_rows(state):
    """The academic blocks: those of the workbook and the groups added on the website, which promise
    their students the same thing."""
    rows = list(tables(state, "course").get("academic_blocks", []))
    return rows + [dict(block=r["name"], course=c) for r in state["standardRules"] for c in group_courses(state, r)]


def context(state):
    blocks = defaultdict(set)
    for row in block_rows(state):
        blocks[row["course"]].add(row["block"])
    people = {p["email"]: p for p in state["instructors"]}
    names = {p["name"] + " " + p["surname"]: p["email"] for p in people.values()}
    rooms = {r["code"]: r for r in state["classrooms"]}
    return blocks, people, names, rooms


def preference_ids(state):
    """Teaching staff full name -> the id that the workbook's instructor_preferences rows use.
    Workbook imports name people by their code ("INS007 (coded)"); the Fall 2026 data shows
    "Instructor 007 (ACC)" with the code only in the email (ins007@...)."""
    ids = {str(r.get("instructor")) for r in tables(state, "course").get("instructor_preferences", [])}
    out = {}
    if not ids:
        return out
    for p in state.get("instructors", []):
        full = f"{p.get('name', '')} {p.get('surname', '')}"
        for candidate in (p.get("code"), p.get("name"), full, str(p.get("email", "")).split("@")[0].upper()):
            if candidate and str(candidate) in ids:
                out[full] = str(candidate)
                break
    return out


def practice_type(r):
    return str(r.get("activityType") or r.get("sourceType") or "Lab").strip().lower()


def is_single(c, kind, r):
    """Every block student must attend this section: the course's only lecture section, or
    its only recitation/lab/discussion of that type. Academic block rules keep these apart."""
    if kind == "sections":
        return len(c["sections"]) == 1
    return sum(practice_type(x) == practice_type(r) for x in c["labs"]) == 1


def section_info(c, kind, r, ctx):
    blocks, people, names, rooms = ctx
    return dict(
        single=is_single(c, kind, r),
        name=r["name"],
        course=c["code"],
        kind=kind,
        linked=r.get("linkedSection"),
        demand=r["demand"],
        staffPolicy=r.get("staffPolicy") or "Check Conflicts",
        team={
            v
            for v in (
                names.get(r.get("instructor")),
                r.get("teachingAssistant"),
                r.get("learningAssistant"),
            )
            if v
        },
        groups=set().union(*(blocks[k.strip()] for k in {c["code"], *str(r.get("codes") or "").split("/")})),
        fromDate=r.get("fromDate") or c.get("fromDate"),
        toDate=r.get("toDate") or c.get("toDate"),
        weekAnchor=r.get("weekAnchor") if r.get("scheduleType") == "Biweekly" else None,
        equipment=r.get("equipment") or "",
        roomType=c.get("classRequirements", "") if kind == "sections" else "",
        cohorts={(x["department"], x["term"]) for x in c.get("distributions", []) if x["percentage"] >= 50},
    )


def relationship_rules(state, rel=None):
    """Hard rules between classes. With academic blocks relaxed, groups added on the website are too."""
    blocks_off = bool(rel) and rel["academicBlocks"] == "soft"
    rules = []
    for r in state["standardRules"]:
        bpol = r.get("blockPolicy") or "All-Pairs"
        if r["type"] == "Different Time" and (blocks_off or bpol in ("Off", "Soft (Weighted)")):
            continue
        if (r.get("enforcement") or "Hard") == "Hard":
            rules.append((r["type"], set(map(str.strip, r["elements"].split(","))), {bpol}))
    for r in state["orderRules"]:
        if (r.get("enforcement") or "Hard") == "Hard":
            rules.append(
                (
                    "Order",
                    set(map(str.strip, r["before"].split(","))),
                    set(map(str.strip, r["after"].split(","))),
                )
            )
    return rules


def soft_relationship_rules(state):
    """(rule_tuple, strength_0_to_1) for Soft relationship rules and Soft (Weighted) standard blocks."""
    out = []
    for r in state.get("standardRules", []):
        bpol = r.get("blockPolicy") or "All-Pairs"
        if r["type"] == "Different Time" and bpol == "Off":
            continue
        is_soft_block = r["type"] == "Different Time" and bpol == "Soft (Weighted)"
        if r.get("enforcement") == "Soft" or is_soft_block:
            eff_pol = "All-Pairs" if is_soft_block else bpol
            rule = (r["type"], set(map(str.strip, r["elements"].split(","))), {eff_pol})
            out.append((rule, max(0.0, min(100.0, float(r.get("importance", 50)))) / 100.0))
    for r in state.get("orderRules", []):
        if r.get("enforcement") == "Soft":
            rule = (
                "Order",
                set(map(str.strip, r["before"].split(","))),
                set(map(str.strip, r["after"].split(","))),
            )
            out.append((rule, max(0.0, min(100.0, float(r.get("importance", 50)))) / 100.0))
    return out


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


def rule_broken(a, b, rule, order=DAY.index):
    if a["name"] == b["name"]:  # rules are between two classes
        return False
    name, x, y = rule
    at = {a["name"], a["course"]}
    bt = {b["name"], b["course"]}
    if name == "Order":
        return bool(
            at & x
            and bt & y
            and (order(a["day"]), a["end"]) > (order(b["day"]), b["start"])
            or bt & x
            and at & y
            and (order(b["day"]), b["end"]) > (order(a["day"]), a["start"])
        )
    if not at & x or not bt & x or len((at & x) | (bt & x)) < 2:
        return False
    bpol = next(iter(y), "All-Pairs") if y else "All-Pairs"
    if name == "Different Time":
        if bpol in ("Off", "Soft (Weighted)"):
            return False
        if bpol == "Lectures Only" and (a["kind"] != "sections" or b["kind"] != "sections"):
            return False
        if bpol == "Multi-Section Choice" and not (a.get("single") and b.get("single")):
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


BLOCK_POLICIES = ("All-Pairs", "Multi-Section Choice", "Lectures Only", "Soft (Weighted)", "Off")


def block_policy(group, block_mode, block_policies=None):
    """The overlap rule of one academic block. A policy chosen for the block on the website wins;
    a block without one follows the run's mode: the team model rule by default, every pair when
    the run asks for strict blocks. The website's checks use the same rule (workspace.js)."""
    pol = (block_policies or {}).get(group)
    if pol in BLOCK_POLICIES:
        return pol
    return "All-Pairs" if block_mode == "strict" else "Team rule"


def block_pair_conflict(pol, a, b):
    if pol in ("Off", "Soft (Weighted)"):
        return False
    if pol == "All-Pairs":
        return True
    if pol == "Lectures Only":
        return a["kind"] == "sections" and b["kind"] == "sections"
    # Team rule and Multi-Section Choice: sections every block student must attend (the only
    # lecture, or the only recitation/lab of its type) never overlap; see team model rule (4a).
    return bool(a.get("single") and b.get("single"))


def _pair_block_conflict(a, b, block_mode, block_policies=None):
    """Two classes that an academic block keeps apart. Within one course these are the only lab and
    the only recitation, which all its students attend."""
    same = a["course"] == b["course"]
    if not same and a["cohorts"] & b["cohorts"] and block_mode == "strict":
        return True
    if block_mode == "soft":
        return False
    return any(
        block_pair_conflict(pol := block_policy(g, block_mode, block_policies), a, b)
        and not (same and (a["name"] == b["name"] or pol in ("All-Pairs", "Lectures Only")))
        for g in a["groups"] & b["groups"]
    )


def coupled(a, b):
    """A practice class and the class it is linked to, or any lecture of its own course (team model
    rule 5): their students attend both."""
    return (
        a["linked"] == b["name"]
        or b["linked"] == a["name"]
        or a["course"] == b["course"] and {a["kind"], b["kind"]} == {"sections", "labs"}
    )


def clashes(a, b, rules, travel, rooms, rel=None, block_policies=None, order=DAY.index):
    if not dates_overlap(a, b):
        return False
    same = a["day"] == b["day"]
    overlap = same and a["start"] < b["end"] and b["start"] < a["end"]
    if same and a["name"] == b["name"] and a["course"] == b["course"]:
        if overlap or not (rel and rel.get("sameDayParts")):
            return True
    team_a = a.get("activeTeam", a["team"])
    team_b = b.get("activeTeam", b["team"])
    common_staff = team_a & team_b
    same_room = a.get("room") and a["room"] == b.get("room")
    if overlap and same_room:
        return True
    if overlap and common_staff:
        both_team_pool = (
            a["course"] == b["course"]
            and a.get("staffPolicy") == "Team-Taught Pool"
            and b.get("staffPolicy") == "Team-Taught Pool"
        )
        if not both_team_pool and not (
            rel
            and rel.get("teamLectures")
            and a["kind"] == "sections"
            and b["kind"] == "sections"
            and a["course"] == b["course"]
        ):
            return True
    block_mode = rel.get("academicBlocks", "lectures_single") if rel else "lectures_single"
    if overlap and _pair_block_conflict(a, b, block_mode, block_policies):
        return True
    if overlap and coupled(a, b):
        return True
    if (
        same
        and not overlap
        and (common_staff or same_room)
        and a.get("room")
        and b.get("room")
    ):
        first, last = (a, b) if a["end"] <= b["start"] else (b, a)
        left, right = rooms[first["room"]], rooms[last["room"]]
        gap = last["start"] - first["end"]
        if same_room and gap < left.get("gap", 0):
            return True
        if common_staff and gap < travel.get((left["code"], right["code"]), 0):
            return True
    return any(rule_broken(a, b, rule, order) for rule in rules)


def busy_minutes(intervals):
    """Minutes covered by (start, end) intervals: parallel classes (coordinators, team-taught
    lectures) occupy the person once, as on the website's staff pages."""
    total, reach = 0, None
    for a, b in sorted(intervals):
        if reach is None or a >= reach:
            total += b - a
            reach = b
        elif b > reach:
            total += b - reach
            reach = b
    return total


def on_one_date(classes, day):
    """Of classes that may meet on this weekday, those that are held on one date, for every date that
    can matter: the first two weeks of each class, since the number held at once grows only there."""
    dated = [c for c in classes if c.get("fromDate") or c.get("toDate") or c.get("weekAnchor")]
    if not dated:
        return [list(classes)]
    known = {date.fromisoformat(c[k]).toordinal() for c in dated for k in ("fromDate", "toDate", "weekAnchor") if c.get(k)}
    begin = {date.fromisoformat(c["fromDate"]).toordinal() for c in dated if c.get("fromDate")} | {min(known) - 14}
    first = {b + (DAY.index(day) - date.fromordinal(b).weekday()) % 7 for b in begin}
    dates = sorted({date.fromordinal(f + week).isoformat() for f in first for week in (0, 7)})
    return [[c for c in classes if active_on(c, on)] for on in dates]


def day_minutes(events):
    """The most minutes that these classes of one weekday take from one person on one date."""
    span = lambda held: busy_minutes([(e["start"], e["end"]) for e in held])
    return max(map(span, on_one_date(events, events[0]["day"])), default=0) if events else 0


def keep_existing_placement(base, meetings, book, rules, travel, rooms, rel, block_policies, order, fits=None):
    """Events for a section's current placement, or None when it is incomplete, now clashes, or
    breaks one of the section's own requirements (``fits``: room, availability, daily limit)."""
    olds = [(p.get("day"), p.get("start"), p.get("end"), p.get("classroom")) for p in meetings]
    if not olds or not all(all(o) for o in olds) or any(o[3] not in rooms for o in olds):
        return None
    events = [
        dict(base, day=d, start=minutes(a), end=minutes(b), room=room, cost=0.0) for d, a, b, room in olds
    ]
    for n, event in enumerate(events):
        others = (*events[:n], *book)
        if any(clashes(event, other, rules, travel, rooms, rel, block_policies, order) for other in others):
            return None
    if fits and not fits(events):
        return None
    return events


def team_rule_breaks(course_rows, placed_lecs, block_courses, lec_counts):
    """(course, section) of single-lecture courses whose block partner with several lecture
    sections has no placed section clear of it: the check semester_check.py runs on lectures."""

    def overlap(xs, ys):
        return any(
            x["day"] == y["day"] and x["start"] < y["end"] and y["start"] < x["end"] and dates_overlap(x, y, x["day"])
            for x in xs
            for y in ys
        )

    broken = []
    for g, codes in block_courses.items():
        for single in sorted(codes):
            if lec_counts.get(single, 0) != 1 or not placed_lecs[single]:
                continue
            name, single_events = next(iter(placed_lecs[single].items()))
            for multi in sorted(codes):
                if multi == single or lec_counts.get(multi, 0) <= 1 or not placed_lecs[multi]:
                    continue
                if all(overlap(single_events, evs) for evs in placed_lecs[multi].values()):
                    if (single, name) not in broken:
                        broken.append((single, name))
                    break
    return broken


def course_run(state, settings, deadline):
    uni = university(state)
    ctx = context(state)
    _, people, _, rooms = ctx
    rel = normalize_relaxations(settings)
    rules = relationship_rules(state, rel)
    travel = travel_times(state)
    options = grid_options(state)
    w = weights(state, "course", settings, COURSE_WEIGHTS)
    has_preference = {
        p["email"] for p in people.values() if "Preferred" in p.get("availability", {}).values()
    }
    soft_pairs = soft_relationship_rules(state)
    soft_rules = [pair[0] for pair in soft_pairs]
    rule_strength = [pair[1] for pair in soft_pairs]
    prefs = {
        (str(r["instructor"]), r["day"], r["slot"]): r["penalty"]
        for r in tables(state, "course").get("instructor_preferences", [])
    }
    pref_id = preference_ids(state)
    slot_index = {
        (r["day"], minutes(r["label"].split("-")[0])): r["slot"]
        for r in tables(state, "course").get("time_grid", [])
    }
    margin = max(0, min(100, float(settings.get("capacityMargin", 0)))) / 100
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
    team_caps = settings.get("_teamCap") if rel["teamLectures"] else None
    if rel["teamLectures"] and team_caps is None:
        team_caps = published_team_caps(state)
    types = {t["name"] for t in state["classroomTypes"]}
    course_rows = list(sections(state))
    lec_counts = {c["code"]: len(c["sections"]) for c in state["courses"] if c.get("scheduleStatus") != "Off"}
    boosted = settings.get("_boost", set())
    strategy = settings.get("_priority", "demand")
    infos = {}
    staff_blocks = Counter()
    block_blocks = Counter()
    for c, k, r in course_rows:
        inf = section_info(c, k, r, ctx)
        inf["activeTeam"] = effective_team(c, k, r, inf, ctx[2], rel)
        inf["_lecCount"] = lec_counts.get(c["code"], 1)
        infos[id(r)] = inf
        pattern_parts = str(r.get("pattern") or c.get("patterns") or "1").split(",")[0].split("+")
        default_lengths = [int(v) for v in pattern_parts if v.strip().isdecimal() and int(v) > 0]
        raw_parts = parts(r)
        if not r.get("day") and not r.get("additionalMeetings") and not r.get("blocks") and default_lengths:
            tot_b = sum(default_lengths)
            max_b = max(default_lengths)
        else:
            part_lengths = [
                p.get("blocks")
                or (
                    uni.length(minutes(p["end"]) - minutes(p["start"]))
                    if p.get("end") and p.get("start")
                    else (int(pattern_parts[idx]) if idx < len(pattern_parts) and pattern_parts[idx].strip().isdecimal() else 1)
                )
                for idx, p in enumerate(raw_parts)
            ]
            tot_b = sum(part_lengths)
            max_b = max(part_lengths, default=1)
        inf["_totalBlocks"] = tot_b
        inf["_maxPart"] = max_b
        weight_factor = 0.5 if inf.get("weekAnchor") else 1.0
        for t in inf["activeTeam"]:
            staff_blocks[t] += tot_b * weight_factor
        if rel["academicBlocks"] == "strict" or (rel["academicBlocks"] == "lectures_single" and k == "sections"):
            for g in inf["groups"]:
                if block_policy(g, rel["academicBlocks"], block_policies) not in ("Off", "Soft (Weighted)"):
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
                room["capacity"] >= ceil(r["demand"] * (1 + margin) - 1e-9)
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
    standard = cells_at_40(state)
    placed_lecs = defaultdict(dict)  # course -> {sec_name: [events]}
    block_courses = defaultdict(set)
    for c_item, k_item, r_item in course_rows:
        if k_item == "sections":
            for g in infos[id(r_item)]["groups"]:
                if block_policy(g, rel["academicBlocks"], block_policies) not in ("Off", "Soft (Weighted)"):
                    block_courses[g].add(c_item["code"])
    slots_filled = slot_counter(state)
    links = {n for i in infos.values() if i["linked"] for n in (i["name"], i["linked"])}
    for c, kind, r in course_rows:
        base = infos[id(r)]
        needed_seats = ceil(r["demand"] * (1 + margin) - 1e-9)
        equip_req = set(filter(None, base["equipment"].split(";")))
        matching_rooms = [
            room
            for room in rooms.values()
            if equip_req <= set(str(room.get("equipment", "")).split(";"))
            and (base["roomType"] not in types or room["type"] == base["roomType"])
        ]
        suitable = sorted(
            (room for room in matching_rooms if room["capacity"] >= needed_seats),
            key=lambda v: (v["capacity"], v["code"]),
        )
        if not suitable and rel["allowOverflow"] and matching_rooms:
            suitable = sorted(matching_rooms, key=lambda v: (-v["capacity"], v["code"]))
        elif rel["allowOverflow"] and matching_rooms:
            suitable = suitable + sorted(
                (room for room in matching_rooms if room["capacity"] < needed_seats),
                key=lambda v: (-v["capacity"], v["code"]),
            )
        pattern = str(r.get("pattern") or c.get("patterns") or "1").split(",")[0].split("+")
        lengths = [int(v) for v in pattern if v.strip().isdecimal() and int(v) > 0]
        if not r.get("day") and not r.get("additionalMeetings") and not r.get("blocks") and lengths:
            r["blocks"] = lengths[0]
            if len(lengths) > 1:
                r["additionalMeetings"] = [
                    dict(blocks=n, day="", start="", end="", classroom="") for n in lengths[1:]
                ]
        meetings = parts(r)
        locked_slots = {}
        for idx, p in enumerate(meetings):
            # A meeting's own start and end win over a stored block count, which an edit on the
            # website may have left behind (a 2-block meeting shortened to one block).
            length = (
                slots_filled(p)
                if p.get("end") and p.get("start")
                else p.get("blocks")
                or (int(pattern[idx]) if idx < len(pattern) and pattern[idx].strip().isdecimal() else 1)
            )
            p["blocks"] = length
            # Earlier versions stored the lock on the record, where it outlived later moves.
            p.pop("lockedSlot", None)
            if p.get("fixedTime") and p.get("day"):
                locked_slots[idx] = [p["day"], p["start"], p["end"]]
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
                locked = locked_slots.get(i) if p.get("fixedTime") else None
                if locked and [day, clock(start), clock(end)] != locked or settings.get("freezeTimes") and old[0] and moved:
                    continue
                if not meets_within_term(base, day) or not r.get("instructor") or not base["team"]:
                    continue
                hard_unavail = any(
                    unavailable(people[email], day, start, end, standard) for email in base["activeTeam"]
                )
                if hard_unavail and not rel["ignoreUnavailability"]:
                    continue
                full_unavail = any(
                    unavailable(people[email], day, start, end, standard) for email in base["team"]
                )
                score = w["moved"] * int(moved and bool(old[0])) + w["morning_rec"] * int(
                    kind == "labs" and start < uni.morning
                )
                score += w["preferred_calendar"] * sum(
                    people[t].get("availability", {}).get(f"{DAY.index(day)}-{hour}")
                    != "Preferred"
                    for t in base["team"] & has_preference
                    for hour in calendar_hours(start, end, standard)
                )
                short = list(DAYS)[DAY.index(day)]
                first = slot_index.get((short, start))
                if first is not None:
                    score += w["instructor_pref"] * sum(
                        prefs.get((pref_id.get(r.get("instructor"), ""), short, first + offset), 0)
                        for offset in range(length)
                    )
                guide = 0.0
                if hard_unavail:
                    guide += 260.0
                elif full_unavail:
                    guide += 25.0
                if pack_mode and guide_unit > 0:
                    same_course_exact = any(
                        b["start"] == start and b["end"] == end and dates_overlap(base, b, day)
                        for b in day_course[day, base["course"]]
                    )
                    same_course_partial = any(
                        b["start"] < end
                        and start < b["end"]
                        and not (b["start"] == start and b["end"] == end)
                        and dates_overlap(base, b, day)
                        for b in day_course[day, base["course"]]
                    )
                    if base["groups"] & tight_blocks:
                        if same_course_exact:
                            guide -= guide_unit / 3
                        elif same_course_partial:
                            guide += guide_unit * 1.6
                    for g in base["groups"] & tight_blocks:
                        if not same_course_exact:
                            occ_all = [b for b in day_group[day, g] if dates_overlap(base, b, day)]
                            free_s = [
                                s for s in day_slots[day] if not any(b["start"] <= s < b["end"] for b in occ_all)
                            ]
                            guide += guide_unit * pair_loss(free_s, start, end, uni.block)
                    for t in base["activeTeam"] & tight_staff:
                        occ_t = [
                            b
                            for b in (*day_team[day, t], *pending)
                            if b["day"] == day and dates_overlap(base, b, day)
                        ]
                        free_t = [
                            s
                            for s in day_slots[day]
                            if not unavailable(people[t], day, s, s + uni.block - uni.pause, standard)
                            and not any(b["start"] <= s < b["end"] for b in occ_t)
                        ]
                        guide += guide_unit * pair_loss(free_t, start, end, uni.block)
                ranked.append((score + guide, score, day, start, end))
            best = None
            ranked_rooms = []
            for room in suitable:
                empty = max(0, room["capacity"] - r["demand"])
                overflow = max(0, needed_seats - room["capacity"])
                room_cost = w["empty_seats"] * length * empty
                if p.get("classroom") and room["code"] != p["classroom"]:
                    room_cost += w["room_change"]
                if c.get("roomRequest") in rooms and c["roomRequest"] != room["code"]:
                    room_cost += w["room_request"]
                room_cost += w["accessibility"] * sum(
                    bool(people[t].get("accessRoomType")) and people[t]["accessRoomType"] != room["type"]
                    for t in base["team"]
                )
                ranked_rooms.append((room_cost + 240.0 * overflow, room_cost, room))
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
                        *(b for b in (book if base["name"] in links else ()) if b["day"] == day and coupled(base, b)),
                    ]
                )
                if (
                    not rel["ignoreUnavailability"]
                    and any(
                        day_minutes(
                            [
                                b
                                for b in (*pending, *day_team[day, t])
                                if b["day"] == day
                                and t in b.get("activeTeam", b["team"])
                                and dates_overlap(base, b, day)
                            ]
                            + [dict(base, day=day, start=start, end=end)]
                        )
                        > people[t].get("max", 24) * 60
                        for t in base["activeTeam"]
                    )
                ):
                    continue
                event = dict(base, day=day, start=start, end=end, room=None)
                if any(
                    clashes(event, b, rules, travel, rooms, rel, block_policies, uni.order)
                    for b in (*pending, *check_with)
                    if rules
                    or b["team"] & base["team"]
                    or (b["start"] < end and start < b["end"])
                    or b["name"] == base["name"]
                ):
                    continue
                # Enforce team-lecture multiplicity cap when teamLectures is enabled
                if rel["teamLectures"] and kind == "sections":
                    exceeded = False
                    for t in base["activeTeam"]:
                        cap_t = (team_caps or {}).get((base["course"], t), 1)
                        for slot_m in range(start, end, uni.block):
                            simul = max(map(len, on_one_date([base] + [
                                b for b in day_team[day, t]
                                if b["kind"] == "sections"
                                and b["course"] == base["course"]
                                and b["start"] <= slot_m < b["end"]
                                and dates_overlap(base, b, day)
                            ], day)))
                            if simul > cap_t or (
                                cap_t <= 1
                                and any(
                                    b["start"] <= slot_m < b["end"] and dates_overlap(base, b, day)
                                    for b in day_team[day, t]
                                )
                            ):
                                exceeded = True
                                break
                        if exceeded:
                            break
                    if exceeded:
                        continue
                # Enforce single-vs-multi lecture academic block invariant when lectures_single is active
                if rel["academicBlocks"] == "lectures_single" and kind == "sections" and base["groups"]:
                    trial_evs = [*pending, event]
                    peer_courses = {
                        pc for g in base["groups"] for pc in block_courses[g] if pc != base["course"]
                    }
                    single_multi_broken = False
                    if base["_lecCount"] == 1:
                        for pc in peer_courses:
                            if lec_counts.get(pc, 0) > 1 and len(placed_lecs[pc]) == lec_counts[pc]:
                                if not any(
                                    not any(
                                        ea["day"] == eb["day"] and ea["start"] < eb["end"] and eb["start"] < ea["end"] and dates_overlap(ea, eb, ea["day"])
                                        for ea in trial_evs
                                        for eb in sb_evs
                                    )
                                    for sb_evs in placed_lecs[pc].values()
                                ):
                                    single_multi_broken = True
                                    break
                    else:
                        if len(placed_lecs[base["course"]]) + 1 == base["_lecCount"]:
                            for pc in peer_courses:
                                if lec_counts.get(pc, 0) == 1 and placed_lecs[pc]:
                                    sa_evs = next(iter(placed_lecs[pc].values()))
                                    already_free = any(
                                        not any(
                                            ea["day"] == eb["day"]
                                            and ea["start"] < eb["end"]
                                            and eb["start"] < ea["end"]
                                            and dates_overlap(ea, eb, ea["day"])
                                            for ea in sa_evs
                                            for eb in sb_evs
                                        )
                                        for sb_evs in placed_lecs[base["course"]].values()
                                    )
                                    if not already_free and any(
                                        ea["day"] == eb["day"] and ea["start"] < eb["end"] and eb["start"] < ea["end"] and dates_overlap(ea, eb, ea["day"])
                                        for ea in sa_evs
                                        for eb in trial_evs
                                    ):
                                        single_multi_broken = True
                                        break
                    if single_multi_broken:
                        continue
                soft_cost = 0
                for rule, strength in zip(soft_rules, rule_strength):
                    soft_cost += strength * sum(
                        rule_broken(event, other, rule, uni.order)
                        for other in (*book, *pending)
                        if dates_overlap(event, other)
                    )
                if block_policies or clash_pair_weights:
                    for other in (*book, *pending):
                        if (
                            other["day"] != day
                            or other["start"] >= end
                            or start >= other["end"]
                            or other["course"] == event["course"]
                            or not dates_overlap(event, other)
                        ):
                            continue
                        for g in base["groups"] & other["groups"]:
                            if block_policy(g, rel["academicBlocks"], block_policies) == "Soft (Weighted)":
                                bw = block_weights.get(g, 50)
                                soft_cost += max(0.0, min(100.0, float(bw))) / 100.0
                        cw = clash_pair_weights.get(frozenset((event["course"], other["course"])))
                        if cw:
                            soft_cost += cw / 100.0
                extra_guide = 0.0
                if rel["sameDayParts"] and any(b["day"] == day for b in pending):
                    extra_guide += 90.0
                if rel["nonLectureStaff"] and kind == "labs":
                    extra_guide += 15.0 * sum(
                        b["start"] < end and start < b["end"] and dates_overlap(base, b, day)
                        for b in team_events
                    )
                if rel["academicBlocks"] != "strict":
                    extra_guide += 8.0 * sum(
                        b["course"] != base["course"]
                        and b["start"] < end
                        and start < b["end"]
                        and dates_overlap(base, b, day)
                        for g in base["groups"] | base["cohorts"]
                        for b in day_group[day, g]
                    )
                for room_guide_cost, room_cost, room in ranked_rooms:
                    total_guide = guide_score + extra_guide + w["soft_rule"] * soft_cost + room_guide_cost
                    total_real = score + w["soft_rule"] * soft_cost + room_cost
                    if best and total_guide >= best[0]:
                        break
                    rm_unavail = unavailable(room, day, start, end, standard)
                    if rm_unavail and not rel["ignoreUnavailability"]:
                        continue
                    if rm_unavail:
                        total_guide += 260.0
                    event["room"] = room["code"]
                    if any(
                        clashes(event, b, [], travel, rooms, rel, block_policies)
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
        if not success and time.monotonic() > deadline:
            # Out of search time: never erase a placement the section already has, as long as it
            # still fits around everything booked so far.

            def kept_fits(events, meetings=meetings, matching_rooms=matching_rooms, needed_seats=needed_seats, base=base, r=r):
                # The same requirements verify_courses checks for a section's own placement.
                for e, m in zip(events, meetings):
                    room = rooms[e["room"]]
                    if (
                        (e["day"], e["start"], e["end"]) not in options.get(m["blocks"], ())
                        or room not in matching_rooms
                        or (not rel["allowOverflow"] and room["capacity"] < needed_seats)
                        or not meets_within_term(base, e["day"])
                        or not r.get("instructor")
                        or not base["team"]
                    ):
                        return False
                    if not rel["ignoreUnavailability"] and (
                        unavailable(room, e["day"], e["start"], e["end"], standard)
                        or any(unavailable(people[t], e["day"], e["start"], e["end"], standard) for t in base["activeTeam"])
                    ):
                        return False
                if rel["ignoreUnavailability"]:
                    return True
                for t in base["activeTeam"]:
                    for d in {e["day"] for e in events}:
                        together = [
                            b
                            for b in book
                            if b["day"] == d and t in b.get("activeTeam", b["team"]) and dates_overlap(base, b, d)
                        ] + [e for e in events if e["day"] == d]
                        if day_minutes(together) > people[t].get("max", 24) * 60:
                            return False
                return True

            kept = keep_existing_placement(
                base, meetings, book, rules, travel, rooms, rel, block_policies, uni.order, fits=kept_fits
            )
            if kept:
                ordered_pending, success = kept, True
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
            if kind == "sections":
                placed_lecs[c["code"]][r["name"]] = ordered_pending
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
    if rel["academicBlocks"] == "lectures_single":
        # The in-search check only applies once every lecture section of a multi-section course is
        # placed. When one of them could not be placed, the placed ones may all overlap a
        # single-section course of the same block: release that single lecture (the checker in
        # semester_check.py would otherwise reject the whole run).
        for c_code, sec_name in team_rule_breaks(course_rows, placed_lecs, block_courses, lec_counts):
            for c, kind, r in course_rows:
                if c["code"] != c_code or kind != "sections" or r["name"] != sec_name:
                    continue
                events = placed_lecs[c_code].pop(sec_name, [])
                for event in events:
                    book.remove(event)
                    cost -= event["cost"]
                for i, p in enumerate(parts(r)):
                    before = " ".join(p.get(k, "") for k in ("day", "start", "end", "classroom")).strip()
                    existing = next(
                        (ch for ch in changes if ch["name"] == r["name"] and ch["part"] == i + 1), None
                    )
                    if existing:
                        existing["after"] = "Unplaced"
                    elif before:
                        changes.append({"name": r["name"], "part": i + 1, "before": before, "after": "Unplaced"})
                    p.update(day="", start="", end="", classroom="")
                placed -= 1
                cost += w["unplaced"]
                findings.append(
                    r["name"]
                    + " — Academic block team rule: every placed lecture section of a course in its block overlaps it"
                )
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


def exam_seats(room):
    return room["examCapacity"] if isinstance(room.get("examCapacity"), int) else room["capacity"]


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


def exam_grading_violation(exam, exam_date, grading_deadline, max_grading_load):
    if exam.get("type") != "Final" or not exam_date:
        return None
    ta_raw = exam.get("taCount")
    if ta_raw in (None, ""):
        ta_raw = exam.get("assistantCount")
    ta = int(ta_raw) if ta_raw not in (None, "") else 0
    min_days_raw = exam.get("minGradingDays")
    min_days = int(min_days_raw) if min_days_raw not in (None, "") else 0
    if grading_deadline:
        try:
            avail_days = (
                date.fromisoformat(str(grading_deadline)[:10]) - date.fromisoformat(str(exam_date)[:10])
            ).days
        except ValueError:
            return f"invalid grading deadline {grading_deadline}"
        if avail_days < 0:
            return f"no grading days available before deadline {grading_deadline}"
        if min_days > 0 and avail_days < min_days:
            return f"only {avail_days} grading days before {grading_deadline} (requires {min_days})"
    elif min_days > 0:
        avail_days = min_days
    else:
        return None  # neither a due date nor a number of days: there is no daily load to compare
    try:
        max_load = float(max_grading_load) if max_grading_load not in (None, "") else 0.0
    except (TypeError, ValueError):
        max_load = 0.0
    demand = float(exam.get("demand") or 0)
    if max_load > 0 and ta > 0 and demand > 0:
        if avail_days <= 0:
            return f"no grading days available before deadline {grading_deadline}"
        load = demand / (ta * avail_days)
        if load > max_load + 1e-9:
            return f"grading load {load:.1f} exceeds limit {max_load:g} students/TA/day"
    return None


def beside_classes(e, settings):
    """Midterms are held while classes go on, whatever the answer for the finals is."""
    return e["type"] == "Midterm" or (settings or {}).get("avoidTeaching", True)


def in_exam_run(e, settings):
    """A run can be for the finals or for the midterms only; the other exams stay as they are."""
    return (settings or {}).get("examType") in (None, e["type"])


def lone_lectures(state):
    """[(day, start, end, course, info)] of courses with one placed lecture class: all their students are there."""
    ctx, out = context(state), []
    for c in state["courses"]:
        placed = [r for r in c["sections"] if any(p.get("day") for p in parts(r))]
        if c.get("scheduleStatus") != "Off" and len(placed) == 1:
            info = section_info(c, "sections", placed[0], ctx)
            out += [(p["day"], minutes(p["start"]), minutes(p["end"]), c["code"], info) for p in parts(placed[0]) if p.get("day")]
    return out


def shared_by_course(e, partners):
    """The students that an exam shares with each other course: the most that any exam of it has. partners: [(exam, students)]."""
    out = defaultdict(int)
    for o, n in partners:
        if o["course"] != e["course"]:
            out[o["course"]] = max(out[o["course"]], n)
    return out


def exam_run(state, settings, deadline):
    uni = university(state)
    rel = normalize_relaxations(settings)
    rooms = {r["code"]: r for r in state["classrooms"]}
    if tables(state, "exam").get("exam_rooms"):
        rooms = {k: r for k, r in rooms.items() if isinstance(r.get("examCapacity"), int) and r["examCapacity"] > 0}
    people = {p["email"]: p for p in state["instructors"]}
    w = weights(state, "exam", settings, EXAM_WEIGHTS)
    # Two exams on one day are worse than on two days in a row, whatever the weights say: a planner who
    # only raises the price of consecutive days must not get both exams on the same day.
    w["same_day"] = max(w["same_day"], 2 * w["next_day"])
    pairs = defaultdict(dict)
    for r in tables(state, "exam").get("shared_students", []):
        a, b, n = r["exam_a"], r["exam_b"], r["shared_students"]
        pairs[a][b] = pairs[b][a] = max(n, pairs[a].get(b, 0))
    groups = confirmed_groups(state)
    booked = defaultdict(list)
    cohort_counts = Counter()

    def label(e):
        return e.get("sourceExam") or e["course"]

    # Looked up a million times below: who shares students with whom, and when each placed exam is.
    members = {id(e): set(groups.get(label(e), [])) for e in state["exams"]}
    partners = {
        id(e): {id(o): (o, pairs[label(e)][label(o)]) for o in state["exams"] if o is not e and pairs[label(e)].get(label(o))}
        for e in state["exams"]
    }
    spot = {}

    def reserve(e, step=1):
        if step > 0:
            booked[e["date"]].append(e)
            spot[id(e)] = (date.fromisoformat(e["date"]).toordinal(), minutes(e["start"]), minutes(e["end"]))
        else:
            booked[e["date"]] = [o for o in booked[e["date"]] if o is not e]
            del spot[id(e)]
        for member in groups.get(label(e), []):
            cohort_counts[e["date"], member] += step

    queue = []
    for e in state["exams"]:
        placed, wanted = e.get("date") and e.get("classroom"), in_exam_run(e, settings)
        if wanted and (settings.get("reschedule") or not placed):
            queue.append(e)
        elif placed:
            reserve(e)
    queue.sort(key=lambda e: (-len(pairs[label(e)]), -(e.get("gradingLoad") or 0), -e["demand"], label(e)))
    windows = sorted(state["examWindows"], key=lambda r: (r["date"], r["start"]))
    # The papers of a final wait from the first day of the finals. Midterms are spread over the term instead.
    first_day = min((date.fromisoformat(win["date"]).toordinal() for win in windows if win["type"] == "Final"), default=0)
    teaching = defaultdict(list)
    if any(beside_classes(e, settings) for e in queue):
        ctx = context(state)
        for c, k, r in sections(state):
            info = section_info(c, k, r, ctx)
            for p in parts(r):
                if p.get("day"):
                    teaching[p["day"]].append((minutes(p["start"]), minutes(p["end"]), p.get("classroom"), info["team"], c["code"], info))
    missed = defaultdict(list)  # (midterm, day) -> [(start, end, course, students, class)]: who would miss a class
    if any(e["type"] == "Midterm" for e in queue):
        lone = lone_lectures(state)
        for e in queue:
            with_course = shared_by_course(e, partners[id(e)].values()) if e["type"] == "Midterm" else {}
            for day, a, b, code, info in lone:
                if with_course.get(code):
                    missed[id(e), day].append((a, b, code, with_course[code], info))
    standard = cells_at_40(state)
    exam_inputs = state.get("modelInputs", {}).get("exam") or {}
    grading_deadline = settings.get("gradingDeadline") or exam_inputs.get("gradingDeadline")
    max_grading_load = exam_inputs.get("maxGradingLoad") if settings.get("maxGradingLoad") in (None, "") else settings["maxGradingLoad"]
    place = lambda e: " ".join([e.get("date", ""), e.get("start", ""), ", ".join(exam_rooms(e))]).strip()
    before = {id(e): place(e) for e in queue}
    named = {}
    for e in queue:  # one person can be in one room only: the first of two keeps the name
        there, rows_ = {e.get("invigilator")}, []
        for row in e.get("roomDetails") or []:
            rows_.append(dict(row, staff="") if row.get("staff") in there else row)
            there.add(row.get("staff"))
        named[id(e)] = rows_
    open_rooms = {}

    def day_costs(e, days):
        """What each date alone costs."""
        met, term = defaultdict(int), e["type"] == "Midterm"
        in_week, weekly, daily = defaultdict(int), defaultdict(int), defaultdict(int)
        for key, (o, n) in partners[id(e)].items():
            if key in spot:
                met[spot[key][0]] += n
                if term and o["type"] == "Midterm":
                    in_week[uni.week(spot[key][0])] += n
        if term:
            for d, there in booked.items():
                day = date.fromisoformat(d).toordinal()
                daily[day] = sum(o["type"] == "Midterm" for o in there)
                weekly[uni.week(day)] += daily[day]
        out = {}
        for d in days:
            day = date.fromisoformat(d).toordinal()
            if term:
                own = (w["same_week"] * in_week[uni.week(day)] + w["week_load"] * (weekly[uni.week(day)] + daily[day])) / 100
            else:
                own = w["grading"] * float(e.get("gradingLoad") or 0) / 40 * (day - first_day)
            out[d] = own + (w["same_day"] * met.get(day, 0) + w["next_day"] * (met.get(day - 1, 0) + met.get(day + 1, 0))) / 100
        return out

    def sitting_cost(e, d, start, end, selected):
        """What the hour and the rooms cost."""
        pref = e.get("preferredClassroomType")
        seats = sum(exam_seats(r) for r in selected)
        close = crowd = 0
        for o in booked[d]:
            shared = partners[id(e)].get(id(o), (o, 0))[1]
            _, a, b = spot[id(o)]
            if a < end and start < b:
                crowd += len(exam_rooms(o))
            elif max(a - end, start - b) < uni.short_break:
                close += shared
        absent = sum({code: n for a, b, code, n, info in missed.get((id(e), DAY[date.fromisoformat(d).weekday()]), ()) if a < end and start < b and active_on(info, d)}.values())
        return (
            w["back_to_back"] * close / 100
            + w["missed_class"] * absent / 100
            + w["room"] * len(selected)
            + w["empty_seats"] * max(0, seats - e["demand"])
            + w["crowding"] * crowd * len(selected) / 100
            + w["wrong_type"] * sum(bool(pref and r["type"] != pref) for r in selected)
        )

    def choose(e):
        """The cheapest sitting for one exam around all the others: (rank, date, start, end, rooms).
        Without one at the usual starts, directly after or before another exam, a class or a full hour."""
        return sitting(e) or sitting(e, beside=True)

    def sitting(e, beside=False):
        best = None
        mine = [win for win in windows if win["type"] == e["type"]]
        if e["type"] == "Midterm":
            near = [spot[id(o)][0] for o in state["exams"] if o is not e and id(o) in spot and o["type"] == "Midterm" and o["course"] == e["course"]]
            mine = [win for win in mine if all(abs(date.fromisoformat(win["date"]).toordinal() - o) >= uni.midterm_gap for o in near)]
        prices = day_costs(e, {win["date"] for win in mine})
        # The cheapest days first: once a sitting is found, most of the others cannot be better.
        for win in sorted(mine, key=lambda win: prices[win["date"]]):
            d = win["date"]
            base = prices[d]
            if time.monotonic() >= deadline or best and base + w["room"] >= best[0]:
                break
            if any(cohort_counts[d, m] >= uni.exams_per_day for m in members[id(e)]) or exam_grading_violation(e, d, grading_deadline, max_grading_load):
                continue
            day = DAY[date.fromisoformat(d).weekday()]
            starts = range(minutes(win["start"]), minutes(win["end"]) - e["duration"] + 1, uni.block if e["type"] == "Midterm" else 15)
            if win.get("workbookPeriod") or win.get("officialPeriod"):
                starts = () if beside else starts[:1]
            elif beside:
                first, last = minutes(win["start"]), minutes(win["end"]) - e["duration"]
                taken_at = [spot[id(o)][1:] for o in booked[d]] + [(h, h) for h in range(0, 24 * 60, 60)]  # closed hours are whole ones
                if beside_classes(e, settings):
                    taken_at += [x[:2] for x in teaching[day] if active_on(x[5], d)]
                starts = sorted({x for a, b in taken_at for x in (b, a - e["duration"]) if first <= x <= last} - set(starts))
            for start in starts:
                end = start + e["duration"]
                over = [o for o in booked[d] if spot[id(o)][1] < end and start < spot[id(o)][2]]
                inv = e.get("invigilator")
                if best and base + w["room"] + w["crowding"] * len(over) / 100 >= best[0]:
                    continue
                if any(o["course"] == e["course"] for o in over):
                    continue
                if any(id(o) in partners[id(e)] or members[id(e)] & members[id(o)] for o in over):
                    continue
                classes = [x for x in teaching[day] if x[0] < end and start < x[1] and active_on(x[5], d)] if beside_classes(e, settings) else []
                if any(e["course"] == x[4] for x in classes):
                    continue
                busy = set().union(*map(proctors, over), *(x[3] for x in classes))
                absent = lambda t: t in busy or not rel["ignoreUnavailability"] and unavailable(people.get(t, {}), day, start, end, standard)
                if inv and absent(inv):
                    continue
                taken = {room for o in over for room in exam_rooms(o)} | {x[2] for x in classes}
                if (day, start, end) not in open_rooms:
                    open_rooms[day, start, end] = [
                        r for r in rooms.values() if rel["ignoreUnavailability"] or not unavailable(r, day, start, end, standard)
                    ]
                free = [r for r in open_rooms[day, start, end] if r["code"] not in taken]
                pref = e.get("preferredClassroomType")
                need = e["demand"]
                selected = []
                while (need > 0 or not selected) and free:  # also an exam without students yet has a room
                    wrong = lambda r: w["wrong_type"] * bool(pref and r["type"] != pref)
                    alone = [r for r in free if exam_seats(r) >= need]  # one room for the rest, or the largest and go on
                    if alone:
                        room = min(alone, key=lambda r: (w["empty_seats"] * exam_seats(r) + wrong(r), exam_seats(r), r["code"]))
                    else:
                        room = min(free, key=lambda r: (wrong(r), -exam_seats(r), r["code"]))
                    selected.append(room)
                    free.remove(room)
                    need -= exam_seats(room)
                if need > 0 or not selected:
                    continue
                secondary = {r["code"] for r in selected[1:]}
                if any(row.get("staff") and row["room"] in secondary and absent(row["staff"]) for row in named[id(e)]):
                    continue
                rank = base + sitting_cost(e, d, start, end, selected)
                if best is None or rank < best[0]:
                    best = (rank, d, start, end, selected)
        return best

    nowhere = lambda: dict(date="", start="", end="", classroom="", extraRooms=[], roomDetails=[])

    def put(e, best):
        _, d, start, end, selected = best
        e.update(
            date=d,
            start=clock(start),
            end=clock(end),
            classroom=selected[0]["code"],
            extraRooms=[r["code"] for r in selected[1:]],
        )
        # A new room plan retains named proctors only for rooms still in that sitting.
        e["roomDetails"] = [
            {**row, "staff": row.get("staff", "") if row["room"] != e["classroom"] else ""}
            for row in named[id(e)]
            if row["room"] in exam_rooms(e)
        ]
        reserve(e)

    findings, old_plan = [], [(e, {k: e.get(k) or v for k, v in nowhere().items()}) for e in queue if e.get("date") and e.get("classroom")]
    for e in queue:
        e.update(nowhere())
    timed_out = set()
    for e in queue if w["unplaced"] > 0 else ():  # a weight of 0: nothing is lost by leaving an exam out
        best = choose(e)
        if best:
            put(e, best)
        elif time.monotonic() >= deadline:
            timed_out.add(id(e))
    if timed_out and sum(id(e) in spot for e in queue) < len(old_plan):
        for e in queue:
            if e["date"]:
                reserve(e, -1)
            e.update(nowhere())
        for e, was in old_plan:
            e.update(was)
            reserve(e)
        findings.append("The time was up before the exams had new places, so they keep their old places.")

    def price(e):
        """What this exam costs where it is now, around all the others."""
        return day_costs(e, [e["date"]])[e["date"]] + sitting_cost(
            e, e["date"], minutes(e["start"]), minutes(e["end"]), [rooms[c] for c in exam_rooms(e)]
        )

    def replan(some):
        """Takes these exams out and places them again; keeps the result only when it is better."""
        old = [(e, {k: e[k] for k in nowhere()}) for e in some]
        gone, cost = 0, 0.0
        for e in some:
            if e["date"]:
                reserve(e, -1)
                cost += price(e)
                e["date"] = ""
            else:
                gone += 1
        left, now = 0, 0.0
        for e in some:
            best = choose(e)
            if best:
                put(e, best)
                now += best[0]
            else:
                e.update(nowhere())
                left += 1
            if (left, now) >= (gone, cost - 1e-6):
                break
        else:
            return True
        for e in some:
            if e["date"]:
                reserve(e, -1)
                e["date"] = ""
        for e, was in old:
            e.update(was)
            if e["date"]:
                reserve(e)
        return False

    # Each exam was placed without knowing the later ones: move single exams until none can do better,
    # then small groups (an exam without a place or a dear one, and exams in its way), until that stops helping.
    while w["unplaced"] > 0 and time.monotonic() < deadline and any([replan([e]) for e in queue]):
        pass
    dice, tries, movable = random.Random(1), 0, {id(e) for e in queue}
    while w["unplaced"] > 0 and len(queue) > 1 and time.monotonic() < deadline:
        homeless = [e for e in queue if not e["date"]]
        if tries >= REPLAN_TRIES * (5 if homeless else 1):
            break
        few = lambda pool, n: dice.sample(pool, min(n, len(pool)))
        first = homeless[tries // 2 % len(homeless)] if homeless and tries % 2 == 0 else None
        mine = [win for win in windows if first and win["type"] == first["type"]]
        if mine:
            # Clear one period for an exam without a place: those that share its students, else a few for their rooms.
            win = dice.choice(mine)
            there = [e for e in booked[win["date"]] if id(e) in movable and e["start"] < win["end"] and win["start"] < e["end"]]
            blocking = [e for e in there if id(e) in partners[id(first)] or members[id(first)] & members[id(e)]]
            group = blocking[:12] or few(there, 4)
        else:
            first = max(few(queue, 3), key=lambda e: price(e) if e["date"] else inf)
            near = [e for e in queue if id(e) in partners[id(first)]]
            same = [e for e in queue if e is not first and e["date"] and e["date"] == first["date"]]
            group = {id(e): e for pool in (near, same, queue) for e in few(pool, 3) if e is not first}.values()
        rest = sorted(group, key=lambda e: (-len(partners[id(e)]), dice.random()))
        tries = 0 if replan([first, *rest]) else tries + 1
    changes = []
    for e in queue:
        after = place(e)
        if not after:
            why = "search time limit" if id(e) in timed_out else "no eligible sitting within the selected constraints and weights"
            findings.append(f"{label(e)} — {why}")
        if after != before[id(e)]:
            changes.append({"name": label(e), "before": before[id(e)] or "Unplaced", "after": after or "Unplaced"})
    # A course can have several exams (Midterm, Final): compare sittings of the same exam type.
    apart = Counter()  # days between two exams -> students that both have, each pair once
    for e in state["exams"]:
        for other, (o, n) in partners[id(e)].items():
            if label(e) < label(o) and e["type"] == o["type"] and id(e) in spot and other in spot:
                apart[abs(spot[id(e)][0] - spot[other][0])] += n
    mine = [e for e in state["exams"] if in_exam_run(e, settings)]
    count = sum(id(e) in spot for e in mine)
    return {
        "candidate": state,
        "metrics": {
            "exams": len(mine),
            "placed": count,
            "unplaced": len(mine) - count,
            "multiRoom": sum(len(exam_rooms(e)) > 1 for es in booked.values() for e in es),
            "sameDayShared": apart[0],
            "consecutiveDayShared": apart[1],
            "roomBookings": sum(len(exam_rooms(e)) for es in booked.values() for e in es),
        },
        "changes": changes,
        "findings": findings,
        "coverage": "Daily limits checked for supplied confirmed groups; pairwise overlaps are estimates.",
        "weights": w,
    }
