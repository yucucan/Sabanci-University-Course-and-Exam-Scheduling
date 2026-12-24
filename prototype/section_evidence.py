"""Three-tier section-level infeasibility evidence, recheckable counting bounds, and input provenance."""

from collections import Counter, defaultdict
import hashlib
import json
from math import ceil
import platform

from relaxations import effective_team, normalize_relaxations, published_team_caps
from university import university
from workbooks import DAYS, clock, minutes

DAY = [v.upper() for v in DAYS.values()]


def _canonical_input_payload(state, settings=None):
    """Extract deterministic problem inputs so changing any rule/staff/grid/course input alters the hash."""
    rel = normalize_relaxations(settings)
    freeze = bool((settings or {}).get("freezeTimes"))
    courses_norm = []
    for c in state.get("courses", []):
        c_copy = {k: v for k, v in c.items() if k not in ("sections", "labs")}
        for kind in ("sections", "labs"):
            rows = []
            for r in c.get(kind, []):
                keep_time = bool(r.get("fixedTime") or freeze)
                r_copy = {
                    k: v
                    for k, v in r.items()
                    if keep_time or k not in ("day", "start", "end", "classroom", "lockedSlot", "additionalMeetings")
                }
                if not keep_time and r.get("additionalMeetings"):
                    ams = []
                    for m in r["additionalMeetings"]:
                        m_keep = bool(m.get("fixedTime") or freeze)
                        ams.append(
                            {
                                mk: mv
                                for mk, mv in m.items()
                                if m_keep or mk not in ("day", "start", "end", "classroom", "lockedSlot")
                            }
                        )
                    r_copy["additionalMeetings"] = ams
                rows.append(r_copy)
            c_copy[kind] = rows
        courses_norm.append(c_copy)
    payload = {
        "courses": courses_norm,
        "instructors": state.get("instructors", []),
        "classrooms": state.get("classrooms", []),
        "classroomTypes": state.get("classroomTypes", []),
        "timeStructure": state.get("timeStructure", []),
        "standardRules": state.get("standardRules", []),
        "orderRules": state.get("orderRules", []),
        "buildingTravel": state.get("buildingTravel", []),
        "campusTravel": state.get("campusTravel", []),
        "campusBuildingTravel": state.get("campusBuildingTravel", []),
        "modelInputs": state.get("modelInputs", {}),
        "capacityMargin": float((settings or {}).get("capacityMargin", 0)),
        "freezeTimes": freeze,
        "relaxations": rel,
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)


def compute_input_hash(state, settings=None):
    digest = hashlib.sha256(_canonical_input_payload(state, settings).encode("utf-8")).hexdigest()
    return digest[:16], digest


def compute_state_hash(state):
    raw = json.dumps(state, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    digest = hashlib.sha256(raw).hexdigest()
    return digest[:16], digest


def solver_versions():
    import pulp

    highs_ver = "unknown"
    try:
        import highspy

        h = highspy.Highs()
        highs_ver = h.version()
    except Exception:
        pass
    return {
        "python": platform.python_version(),
        "pulp": getattr(pulp, "__version__", "unknown"),
        "highs": highs_ver,
    }


def _part_blocks(p, pattern_parts, idx, uni):
    if p.get("blocks"):
        return int(p["blocks"])
    if p.get("end") and p.get("start"):
        return uni.length(minutes(p["end"]) - minutes(p["start"]))
    if idx < len(pattern_parts) and pattern_parts[idx].strip().isdecimal():
        return max(1, int(pattern_parts[idx].strip()))
    return 1


def _section_part_lengths(c, r, uni):
    from semester import parts

    pat = [s for s in str(r.get("pattern") or c.get("patterns") or "1").split(",")[0].split("+")]
    return [_part_blocks(p, pat, idx, uni) for idx, p in enumerate(parts(r))]


def _is_full_term(r, c=None):
    has_dates = bool(
        r.get("fromDate") or r.get("toDate") or (c and (c.get("fromDate") or c.get("toDate")))
    )
    has_biweekly = bool(r.get("scheduleType") == "Biweekly" and r.get("weekAnchor"))
    return not (has_dates or has_biweekly)


def max_disjoint_windows(windows):
    """Exact maximum pairwise non-overlapping intervals per day via earliest-finish greedy selection."""
    by_day = defaultdict(list)
    for d, a, b in windows:
        by_day[d].append((a, b))
    total = 0
    for intervals in by_day.values():
        last_end = -1
        for a, b in sorted(intervals, key=lambda x: (x[1], x[0])):
            if a >= last_end:
                total += 1
                last_end = b
    return total


def _min_omitted_by_blocks(block_totals, slot_capacity):
    """Given descending section block totals and a shared slot pool, return minimum omitted sections."""
    ordered = sorted(block_totals, reverse=True)
    rem = sum(ordered)
    if rem <= slot_capacity:
        return 0
    for k, blk in enumerate(ordered, start=1):
        rem -= blk
        if rem <= slot_capacity:
            return k
    return len(ordered)


def compute_group_bounds(original, settings=None):
    """Compute recheckable combinatorial counting/packing bounds on the supplied inputs."""
    uni = university(original)
    from semester import block_policy, cells_at_40, context, grid_options, section_info, sections, unavailable

    short_hash, _ = compute_input_hash(original, settings)
    rel = normalize_relaxations(settings)
    block_policies = (original.get("modelInputs", {}).get("course") or {}).get("blockPolicies") or {}
    ctx = context(original)
    _, people, names, rooms = ctx
    options = grid_options(original)
    standard = cells_at_40(original)
    total_1slot = len(options.get(1, []))
    max_2win = max_disjoint_windows(options.get(2, []))
    team_caps = published_team_caps(original) if rel["teamLectures"] else {}
    lec_counts = {
        c["code"]: len(c["sections"])
        for c in original.get("courses", [])
        if c.get("scheduleStatus") != "Off"
    }

    sec_records = []
    for c, kind, r in sections(original):
        inf = section_info(c, kind, r, ctx)
        active_team = effective_team(c, kind, r, inf, names, rel)
        p_lens = _section_part_lengths(c, r, uni)
        sec_records.append(
            {
                "course": c["code"],
                "kind": kind,
                "record": r,
                "name": r["name"],
                "instructor": r.get("instructor") or "",
                "info": inf,
                "activeTeam": active_team,
                "partLengths": p_lens,
                "totalBlocks": sum(p_lens),
                "fullTerm": _is_full_term(r, c),
                "lecCount": lec_counts.get(c["code"], 1),
            }
        )

    bounds = []

    # 1. Academic block clique counting bounds
    if rel["academicBlocks"] in ("strict", "lectures_single"):
        by_block = defaultdict(list)
        for s in sec_records:
            if not s["fullTerm"]:
                continue
            for g in s["info"]["groups"]:
                pol = block_policy(g, rel["academicBlocks"], block_policies)
                if pol in ("Off", "Soft (Weighted)"):
                    continue
                if pol == "Lectures Only" and s["kind"] != "sections":
                    continue
                if pol in ("Team rule", "Multi-Section Choice") and not s["info"].get("single"):
                    continue
                by_block[g].append(s)

        for blk, members in sorted(by_block.items()):
            by_course = defaultdict(list)
            for s in members:
                by_course[s["course"]].append(s)

            # A. Disjoint 2-block window clique bound
            clique_2 = []
            course_2_breakdown = []
            for c_code, c_secs in sorted(by_course.items()):
                two_blk_secs = [s for s in c_secs if any(L >= 2 for L in s["partLengths"])]
                if not two_blk_secs:
                    continue
                best_sub = [two_blk_secs[0]]
                best_staff = two_blk_secs[0]["instructor"] or "single section"
                staff_groups = defaultdict(list)
                for s in two_blk_secs:
                    for t in s["activeTeam"]:
                        cap_t = team_caps.get((c_code, t), 1) if (rel["teamLectures"] and s["kind"] == "sections") else 1
                        if cap_t == 1:
                            staff_groups[t].append(s)
                for t, s_list in staff_groups.items():
                    if len(s_list) > len(best_sub):
                        best_sub = s_list
                        best_staff = people[t]["name"] + " " + people[t]["surname"] if t in people else t
                clique_2.extend(best_sub)
                course_2_breakdown.append(
                    {"course": c_code, "instructor": best_staff, "sections": len(best_sub), "blocks": sum(x["totalBlocks"] for x in best_sub)}
                )
            omit_2 = max(0, len(clique_2) - max_2win) if max_2win >= 0 and clique_2 else 0

            # B. Total 1-slot block-sum clique bound
            clique_1 = []
            course_1_breakdown = []
            for c_code, c_secs in sorted(by_course.items()):
                best_sub = [max(c_secs, key=lambda x: x["totalBlocks"])]
                best_staff = best_sub[0]["instructor"] or "single section"
                best_sum = sum(x["totalBlocks"] for x in best_sub)
                staff_groups = defaultdict(list)
                for s in c_secs:
                    for t in s["activeTeam"]:
                        cap_t = team_caps.get((c_code, t), 1) if (rel["teamLectures"] and s["kind"] == "sections") else 1
                        if cap_t == 1:
                            staff_groups[t].append(s)
                for t, s_list in staff_groups.items():
                    b_sum = sum(x["totalBlocks"] for x in s_list)
                    if b_sum > best_sum:
                        best_sub = s_list
                        best_sum = b_sum
                        best_staff = people[t]["name"] + " " + people[t]["surname"] if t in people else t
                clique_1.extend(best_sub)
                course_1_breakdown.append(
                    {"course": c_code, "instructor": best_staff, "sections": len(best_sub), "blocks": best_sum}
                )
            omit_1 = _min_omitted_by_blocks([x["totalBlocks"] for x in clique_1], total_1slot) if clique_1 else 0

            if omit_2 == 0 and omit_1 == 0:
                continue

            all_blk_names = sorted({s["name"] for s in members})
            if omit_2 >= omit_1:
                parts_txt = ", ".join(f"{b['course']} ({b['sections']})" for b in course_2_breakdown)
                bounds.append(
                    {
                        "id": f"block:{blk}",
                        "kind": "academic_block",
                        "scope": blk,
                        "minOmitted": omit_2,
                        "cliqueSections": len(clique_2),
                        "totalGroupSections": len(all_blk_names),
                        "sectionNames": all_blk_names,
                        "witnessSections": sorted(s["name"] for s in clique_2),
                        "requiredUnits": len(clique_2),
                        "availableUnits": max_2win,
                        "unitLabel": "disjoint two-block windows",
                        "courses": course_2_breakdown,
                        "arithmetic": (
                            f"{blk} selects {len(clique_2)} pairwise non-overlapping sections needing two-block meetings "
                            f"({parts_txt}); the configured grid admits at most {max_2win} disjoint two-block windows, "
                            f"so at least {len(clique_2)} - {max_2win} = {omit_2} section(s) must be omitted."
                        ),
                        "whatItProves": f"At least {omit_2} section(s) in {blk} cannot fit simultaneously under these inputs and strict rules.",
                        "whatItDoesNotProve": (
                            f"Does NOT prove that any specific named section in {blk} must be omitted (an unplaced section could "
                            "replace a placed one), nor whether strict block/coordinator rules match university policy."
                        ),
                        "inputHash": short_hash,
                    }
                )
            else:
                req_blocks = sum(x["totalBlocks"] for x in clique_1)
                max_sec_blk = max((x["totalBlocks"] for x in clique_1), default=1)
                parts_txt = ", ".join(f"{b['course']} ({b['sections']} sec / {b['blocks']} blk)" for b in course_1_breakdown)
                bounds.append(
                    {
                        "id": f"block:{blk}",
                        "kind": "academic_block",
                        "scope": blk,
                        "minOmitted": omit_1,
                        "cliqueSections": len(clique_1),
                        "totalGroupSections": len(all_blk_names),
                        "sectionNames": all_blk_names,
                        "witnessSections": sorted(s["name"] for s in clique_1),
                        "requiredUnits": req_blocks,
                        "availableUnits": total_1slot,
                        "unitLabel": "weekly teaching slots",
                        "courses": course_1_breakdown,
                        "arithmetic": (
                            f"{blk} requires {req_blocks} pairwise non-overlapping weekly blocks across {len(clique_1)} sections "
                            f"({parts_txt}, at most {max_sec_blk} block(s)/section) inside {total_1slot} configured weekly slots, "
                            f"so at least {omit_1} section(s) must be omitted."
                        ),
                        "whatItProves": f"At least {omit_1} section(s) in {blk} cannot fit simultaneously under these inputs and strict rules.",
                        "whatItDoesNotProve": (
                            f"Does NOT prove that any specific named section in {blk} must be omitted (an unplaced section could "
                            "replace a placed one), nor whether strict block/coordinator rules match university policy."
                        ),
                        "inputHash": short_hash,
                    }
                )

    # 2. Per-instructor calendar slot bounds
    by_staff = defaultdict(list)
    for s in sec_records:
        if not s["fullTerm"]:
            continue
        for t in s["activeTeam"]:
            cap_t = team_caps.get((s["course"], t), 1) if (rel["teamLectures"] and s["kind"] == "sections") else 1
            if cap_t == 1:
                by_staff[t].append(s)

    for t, s_list in sorted(by_staff.items()):
        if len(s_list) < 2 or t not in people:
            continue
        person = people[t]
        label_t = f"{person['name']} {person['surname']}"
        avail_by_day = Counter()
        for d, a, b in options.get(1, []):
            if rel["ignoreUnavailability"] or not unavailable(person, d, a, b, standard):
                avail_by_day[d] += 1
        if not rel["hardRulesToSoft"] and not rel["ignoreUnavailability"]:
            max_min = person.get("max", 24) * 60
            slot_len = 50 if standard else 60
            max_slots_day = max(0, max_min // slot_len)
            avail_1 = sum(min(cnt, max_slots_day) for cnt in avail_by_day.values())
        else:
            avail_1 = sum(avail_by_day.values())

        avail_2_wins = [
            (d, a, b)
            for d, a, b in options.get(2, [])
            if rel["ignoreUnavailability"] or not unavailable(person, d, a, b, standard)
        ]
        avail_2 = max_disjoint_windows(avail_2_wins)
        two_secs = [s for s in s_list if any(L >= 2 for L in s["partLengths"])]
        omit_s2 = max(0, len(two_secs) - avail_2) if two_secs else 0
        omit_s1 = _min_omitted_by_blocks([s["totalBlocks"] for s in s_list], avail_1)
        omit_s = max(omit_s1, omit_s2)
        if omit_s <= 0:
            continue
        sec_names = sorted(s["name"] for s in s_list)
        if omit_s2 >= omit_s1:
            arith = (
                f"{label_t} is assigned {len(two_secs)} full-term sections needing 2-block meetings, "
                f"but has at most {avail_2} available disjoint 2-block windows -> at least {omit_s2} must be omitted."
            )
            req_u, avail_u, unit_lbl = len(two_secs), avail_2, "available 2-block windows"
        else:
            req_b = sum(s["totalBlocks"] for s in s_list)
            arith = (
                f"{label_t} is assigned {req_b} weekly blocks across {len(s_list)} sections, "
                f"but has at most {avail_1} available teaching slots -> at least {omit_s1} section(s) must be omitted."
            )
            req_u, avail_u, unit_lbl = req_b, avail_1, "available staff slots"
        bounds.append(
            {
                "id": f"staff:{t}",
                "kind": "instructor_calendar",
                "scope": label_t,
                "minOmitted": omit_s,
                "cliqueSections": len(s_list),
                "totalGroupSections": len(s_list),
                "sectionNames": sec_names,
                "witnessSections": sec_names,
                "requiredUnits": req_u,
                "availableUnits": avail_u,
                "unitLabel": unit_lbl,
                "courses": [],
                "arithmetic": arith,
                "whatItProves": f"At least {omit_s} section(s) assigned to {label_t} cannot fit simultaneously.",
                "whatItDoesNotProve": (
                    f"Does NOT prove which specific section of {label_t} must be omitted, nor whether {label_t} "
                    "physically attends every listed non-lecture."
                ),
                "inputHash": short_hash,
            }
        )

    # 3. Room-pool total slot capacity bounds (when overflow is disallowed)
    if not rel["allowOverflow"] and rooms and total_1slot > 0:
        margin = max(0, min(100, float((settings or {}).get("capacityMargin", 0)))) / 100
        types = {t["name"] for t in original.get("classroomTypes", [])}
        room_avail_slots = {}
        for code, rm in rooms.items():
            room_avail_slots[code] = sum(
                1
                for d, a, b in options.get(1, [])
                if rel["ignoreUnavailability"] or not unavailable(rm, d, a, b, standard)
            )
        pool_groups = defaultdict(list)
        pool_rooms = {}
        for s in sec_records:
            if not s["fullTerm"]:
                continue
            r = s["record"]
            inf = s["info"]
            needed = ceil(r["demand"] * (1 + margin))
            req_eq = set(filter(None, inf["equipment"].split(";")))
            elig = tuple(
                sorted(
                    code
                    for code, rm in rooms.items()
                    if rm["capacity"] >= needed
                    and req_eq <= set(str(rm.get("equipment", "")).split(";"))
                    and (inf["roomType"] not in types or rm["type"] == inf["roomType"])
                )
            )
            if elig:
                pool_groups[elig].append(s)
                pool_rooms[elig] = elig

        # Check closed room pools (all sections whose eligible room set is a subset of elig)
        pool_sets = [
            (p, set(p), s_list, sum(s["totalBlocks"] for s in s_list))
            for p, s_list in pool_groups.items()
        ]
        total_pool_blocks = sum(b for _, _, _, b in pool_sets)
        for pool, pool_set, _, _ in sorted(pool_sets, key=lambda x: len(x[0])):
            cap_slots = sum(room_avail_slots[code] for code in pool)
            if total_pool_blocks <= cap_slots:
                continue
            contained = [
                s
                for _, p_other_set, s_list, _ in pool_sets
                if p_other_set <= pool_set
                for s in s_list
            ]
            req_blocks = sum(s["totalBlocks"] for s in contained)
            if req_blocks > cap_slots:
                omit_r = _min_omitted_by_blocks([s["totalBlocks"] for s in contained], cap_slots)
                if omit_r > 0:
                    sec_names = sorted(s["name"] for s in contained)
                    pool_lbl = ", ".join(pool[:4]) + (f" (+{len(pool) - 4} more)" if len(pool) > 4 else "")
                    bounds.append(
                        {
                            "id": "rooms:" + ",".join(pool[:3]),
                            "kind": "room_capacity_pool",
                            "scope": f"Rooms [{pool_lbl}]",
                            "minOmitted": omit_r,
                            "cliqueSections": len(contained),
                            "totalGroupSections": len(contained),
                            "sectionNames": sec_names,
                            "witnessSections": sec_names,
                            "requiredUnits": req_blocks,
                            "availableUnits": cap_slots,
                            "unitLabel": "eligible room-slots",
                            "courses": [],
                            "arithmetic": (
                                f"{len(contained)} section(s) require {req_blocks} weekly blocks inside {len(pool)} compatible "
                                f"classroom(s) ({pool_lbl}) offering at most {cap_slots} room-slots -> at least {omit_r} section(s) must be omitted."
                            ),
                            "whatItProves": f"At least {omit_r} section(s) competing for rooms [{pool_lbl}] cannot fit without capacity/room changes.",
                            "whatItDoesNotProve": "Does NOT prove which specific section in that demand tier must be omitted.",
                            "inputHash": short_hash,
                        }
                    )

    bounds.sort(key=lambda b: (-b["minOmitted"], 0 if b["kind"] == "academic_block" else 1, b["id"]))
    return bounds


def select_disjoint_bounds(bounds, individually_impossible_names=()):
    """Select pairwise section-disjoint bounds to form an additive semester-wide lower bound on omissions."""
    chosen = []
    covered = set(individually_impossible_names)
    # Academic block bounds first by descending minOmitted, then other disjoint bounds
    for b in bounds:
        b_set = set(b["sectionNames"])
        if b_set & covered:
            continue
        chosen.append(b)
        covered |= b_set
    return chosen


def _can_place_all_parts(part_open_days_and_intervals, same_day_ok):
    """Check whether each meeting part can pick an open (day, start, end, rooms) simultaneously."""
    if any(not opts for opts in part_open_days_and_intervals):
        return False
    n = len(part_open_days_and_intervals)
    if n == 1:
        return True
    if not same_day_ok:
        day_sets = sorted(({d for d, _, _, _ in opts} for opts in part_open_days_and_intervals), key=len)
        all_days = set().union(*day_sets)
        if len(all_days) < n:
            return False
        used_days = set()

        def match_days(idx):
            if idx == n:
                return True
            for d in day_sets[idx]:
                if d not in used_days:
                    used_days.add(d)
                    if match_days(idx + 1):
                        return True
                    used_days.remove(d)
            return False

        return match_days(0)

    steps = 0
    ordered_parts = sorted(part_open_days_and_intervals, key=len)

    def backtrack(idx, chosen):
        nonlocal steps
        if idx == n:
            return True
        for cand in ordered_parts[idx]:
            steps += 1
            if steps > 4000:
                return False
            d, a, b, rm_codes = cand
            conflict = False
            for cd, ca, cb, crm in chosen:
                if d == cd and a < cb and ca < b:
                    conflict = True
                    break
            if not conflict and backtrack(idx + 1, [*chosen, cand]):
                return True
        return False

    return backtrack(0, [])


def build_course_evidence(candidate, original=None, settings=None, search_meta=None):
    """Build group counting bounds and per-section 3-tier evidence cards for all unplaced sections."""
    uni = university(candidate)
    from semester import (
        cells_at_40,
        block_pair_conflict,
        block_policy,
        busy_minutes,
        clashes,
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

    source = original if original is not None else candidate
    short_hash, full_hash = compute_input_hash(source, settings)
    rel = normalize_relaxations(settings)
    block_policies = (candidate.get("modelInputs", {}).get("course") or {}).get("blockPolicies") or {}
    ctx = context(candidate)
    _, people, names, rooms = ctx
    options = grid_options(candidate)
    standard = cells_at_40(candidate)
    margin = max(0, min(100, float((settings or {}).get("capacityMargin", 0)))) / 100
    types = {t["name"] for t in candidate.get("classroomTypes", [])}
    rules = [] if rel["hardRulesToSoft"] else relationship_rules(candidate, rel)
    travel = {} if rel["hardRulesToSoft"] else travel_times(candidate)
    freeze = bool((settings or {}).get("freezeTimes"))
    team_caps = published_team_caps(candidate, source)
    lec_counts = {
        c["code"]: len(c["sections"])
        for c in candidate.get("courses", [])
        if c.get("scheduleStatus") != "Off"
    }

    # Count non-lecture assignments per imported instructor to flag coordinator uncertainty
    nonlec_per_instructor = Counter()
    all_rows = list(sections(candidate))
    orig_map = {r["name"]: (c, k, r) for c, k, r in sections(source)}
    for _, kind, r in all_rows:
        if kind != "sections" and r.get("instructor"):
            nonlec_per_instructor[r["instructor"]] += 1

    # Index all currently placed meetings in candidate
    placed_events = []
    by_day = defaultdict(list)
    by_day_room = defaultdict(list)
    by_day_member = defaultdict(list)
    placed_lecs = defaultdict(lambda: defaultdict(list))
    for c, kind, r in all_rows:
        inf = section_info(c, kind, r, ctx)
        inf["activeTeam"] = effective_team(c, kind, r, inf, names, rel)
        inf["_lecCount"] = lec_counts.get(c["code"], 1)
        for p in parts(r):
            if p.get("day") and p.get("start") and p.get("end") and p.get("classroom"):
                ev = dict(
                    inf,
                    day=p["day"],
                    start=minutes(p["start"]),
                    end=minutes(p["end"]),
                    room=p["classroom"],
                )
                placed_events.append(ev)
                by_day[ev["day"]].append(ev)
                by_day_room[ev["day"], ev["room"]].append(ev)
                for m_em in ev["activeTeam"]:
                    by_day_member[ev["day"], m_em].append(ev)
                if kind == "sections":
                    placed_lecs[c["code"]][r["name"]].append(ev)

    # Workbook fixed_times lookup
    wb_slot_time = {}
    for row in tables(source, "course").get("time_grid", []):
        start_s, end_s = row["label"].split("-")
        wb_slot_time[row["day"], row["slot"]] = (DAYS[row["day"]].upper(), minutes(start_s), minutes(end_s))
    wb_fixed = {}
    for row in tables(source, "course").get("fixed_times", []):
        if (row["day"], row["start_slot"]) in wb_slot_time:
            d_up, s_m, _ = wb_slot_time[row["day"], row["start_slot"]]
            wb_fixed[row["section"], row["part"]] = (d_up, s_m)

    group_bounds = compute_group_bounds(source, settings)
    bounds_by_section = defaultdict(list)
    for b in group_bounds:
        for s_name in b["sectionNames"]:
            bounds_by_section[s_name].append(b)

    individually_impossible = set()
    section_cards = []
    meta = search_meta or {}
    elapsed_s = meta.get("elapsedSeconds")
    budget_s = meta.get("configuredBudgetSeconds", (settings or {}).get("seconds", 30))
    stop_reason = meta.get("stopReason", "completed")

    unplaced_rows = [
        (c, kind, r)
        for c, kind, r in all_rows
        if not all(p.get("day") and p.get("classroom") for p in parts(r))
    ]

    for c, kind, r in unplaced_rows:
        orig_c, _, orig_r = orig_map.get(r["name"], (c, kind, r))
        inf = section_info(c, kind, r, ctx)
        inf["activeTeam"] = effective_team(c, kind, r, inf, names, rel)
        inf["_lecCount"] = lec_counts.get(c["code"], 1)
        p_lens = _section_part_lengths(orig_c, orig_r, uni)
        orig_parts = parts(orig_r)
        cand_parts = parts(r)

        needed = ceil(r["demand"] * (1 + margin))
        req_eq = set(filter(None, inf["equipment"].split(";")))
        eq_type_rooms = [
            rm
            for rm in rooms.values()
            if req_eq <= set(str(rm.get("equipment", "")).split(";"))
            and (inf["roomType"] not in types or rm["type"] == inf["roomType"])
        ]
        strict_rooms = [rm for rm in eq_type_rooms if rm["capacity"] >= needed]
        eligible_rooms = eq_type_rooms if rel["allowOverflow"] else strict_rooms
        eligible_rooms.sort(key=lambda rm: (rm["capacity"], rm["code"]))
        max_eq_cap = max((rm["capacity"] for rm in eq_type_rooms), default=0)

        # Instructor provenance / uncertainty status
        inst_name = r.get("instructor") or ""
        nonlec_cnt = nonlec_per_instructor.get(inst_name, 0)
        pub_simul = any(k[0] == c["code"] and v > 1 for k, v in team_caps.items() if k[1] in inf["team"])
        if not inst_name or not inf["team"]:
            role_status = "missing"
            role_note = "No valid instructor record is assigned to this section."
        elif kind != "sections" and nonlec_cnt > 5:
            role_status = "uncertain_coordinator"
            role_note = (
                f"{inst_name} is listed on {nonlec_cnt} non-lecture sections. Verify with the department whether "
                f"{inst_name} is a course coordinator, TA placeholder, or must physically attend every meeting."
            )
        elif kind == "sections" and pub_simul:
            role_status = "uncertain_team_taught"
            role_note = (
                f"Published data shows simultaneous {c['code']} lectures under {inst_name}. Verify co-instructor "
                "or parallel team-teaching responsibility."
            )
        else:
            role_status = "attending_assumed"
            role_note = (
                "Non-lecture TA staffing relaxation is active (lead instructor overlap skipped)."
                if (kind != "sections" and rel["nonLectureStaff"])
                else f"Strict mode assumes {inst_name} physically attends every meeting."
            )

        # Linked lecture / lab info
        linked_children = [
            lr["name"] for lr in c.get("labs", []) if lr.get("linkedSection") == r["name"]
        ] if kind == "sections" else []
        linked_label = (
            f"Parent lecture: {r['linkedSection']}"
            if kind != "sections" and r.get("linkedSection")
            else (
                f"Linked labs/recitations: {', '.join(linked_children[:4])}"
                if linked_children
                else ("Course-wide lectures (" + str(len(c.get("sections", []))) + ")" if kind != "sections" and c.get("sections") else "None")
            )
        )

        # Inspect every part's domain, recording detailed candidate windows on the first unplaced part
        any_part_self_empty = not bool(inst_name and inf["team"] and eligible_rooms)
        self_empty_reason = ""
        if not inst_name or not inf["team"]:
            self_empty_reason = "Missing valid instructor assignment."
        elif not eq_type_rooms:
            self_empty_reason = f"Zero classrooms match required type/equipment ({inf['equipment'] or inf['roomType']})."
        elif not eligible_rooms:
            self_empty_reason = (
                f"Section needs {needed} seats (demand {r['demand']}), but largest compatible room holds {max_eq_cap} seats."
            )

        part_open_sets = []
        primary_windows = []
        primary_counts = Counter()
        primary_part_idx = next(
            (idx for idx, cp in enumerate(cand_parts) if not (cp.get("day") and cp.get("classroom"))),
            0,
        )

        for idx, (op, L) in enumerate(zip(orig_parts, p_lens)):
            grid_wins = options.get(L, [])
            if not grid_wins:
                any_part_self_empty = True
                if not self_empty_reason:
                    self_empty_reason = f"Grid has zero contiguous {L}-block teaching windows."
            open_for_part = []
            self_valid_for_part = 0

            locked_tuple = None
            if not rel["unlockFixedTimes"]:
                if op.get("fixedTime") and op.get("lockedSlot"):
                    ls = op["lockedSlot"]
                    locked_tuple = (ls[0], minutes(ls[1]), minutes(ls[2]))
                elif op.get("fixedTime") and op.get("day") and op.get("start") and op.get("end"):
                    locked_tuple = (op["day"], minutes(op["start"]), minutes(op["end"]))
                elif (r["name"], idx) in wb_fixed:
                    wd_d, wd_s = wb_fixed[r["name"], idx]
                    locked_tuple = (wd_d, wd_s, wd_s + L * uni.block - uni.pause)
                elif freeze and op.get("day") and op.get("start") and op.get("end"):
                    locked_tuple = (op["day"], minutes(op["start"]), minutes(op["end"]))

            for d, a, b in grid_wins:
                win_label = f"{d} {clock(a)}–{clock(b)}"
                # Self checks (independent of other sections)
                if not inst_name or not inf["team"]:
                    status, rule, detail = "self_eliminated", "Missing instructor", "Assign an instructor first."
                elif not eligible_rooms:
                    status, rule, detail = (
                        "self_eliminated",
                        "R1 Room capacity/equipment",
                        self_empty_reason,
                    )
                elif locked_tuple and (d, a, b) != locked_tuple:
                    status, rule, detail = (
                        "self_eliminated",
                        "R7 Fixed/frozen time lock",
                        f"Locked to {locked_tuple[0]} {clock(locked_tuple[1])}–{clock(locked_tuple[2])}.",
                    )
                elif not meets_within_term(inf, d):
                    status, rule, detail = (
                        "self_eliminated",
                        "R13 Teaching date range",
                        f"No active {d.title()} within {r.get('fromDate') or ''}..{r.get('toDate') or ''}.",
                    )
                elif not rel["ignoreUnavailability"] and any(
                    unavailable(people[t], d, a, b, standard) for t in inf["activeTeam"]
                ):
                    status, rule, detail = (
                        "self_eliminated",
                        "R4 Instructor unavailability",
                        f"{inst_name} is marked Unavailable during {win_label}.",
                    )
                elif not rel["hardRulesToSoft"] and not rel["ignoreUnavailability"] and any(
                    b - a > people[t].get("max", 24) * 60 for t in inf["activeTeam"]
                ):
                    status, rule, detail = (
                        "self_eliminated",
                        "R4 Staff daily hour limit",
                        f"Meeting duration exceeds {inst_name}'s daily maximum hours.",
                    )
                else:
                    avail_rooms = [
                        rm
                        for rm in eligible_rooms
                        if rel["ignoreUnavailability"] or not unavailable(rm, d, a, b, standard)
                    ]
                    if not avail_rooms:
                        status, rule, detail = (
                            "self_eliminated",
                            "R5 Classroom unavailability",
                            f"All {len(eligible_rooms)} eligible room(s) are Unavailable during {win_label}.",
                        )
                    else:
                        self_valid_for_part += 1
                        # Check conflicts against currently placed meetings (excluding self if partially placed)
                        probe_ev = dict(inf, day=d, start=a, end=b, room=None)
                        same_day_placed = [ev for ev in by_day[d] if not (ev["name"] == r["name"] and ev["course"] == c["code"])]

                        staff_blockers = []
                        block_blockers = []
                        rule_blockers = []

                        # Daily limit with placed events
                        if not rel["hardRulesToSoft"] and not rel["ignoreUnavailability"]:
                            for t in inf["activeTeam"]:
                                used_m = busy_minutes(
                                    [
                                        (ev["start"], ev["end"])
                                        for ev in by_day_member[d, t]
                                        if not (ev["name"] == r["name"] and ev["course"] == c["code"])
                                        and dates_overlap(probe_ev, ev, d)
                                    ]
                                    + [(a, b)]
                                )
                                if used_m > people[t].get("max", 24) * 60:
                                    staff_blockers.append(f"daily max ({people[t].get('max', 24)}h) for {inst_name}")

                        for ev in same_day_placed:
                            if not dates_overlap(probe_ev, ev, d):
                                continue
                            ov = a < ev["end"] and ev["start"] < b
                            shared_t = inf["activeTeam"] & ev["activeTeam"]
                            if ov and shared_t:
                                both_team_pool = (
                                    ev["course"] == c["code"]
                                    and inf.get("staffPolicy") == "Team-Taught Pool"
                                    and ev.get("staffPolicy") == "Team-Taught Pool"
                                )
                                if not both_team_pool and not (
                                    rel["teamLectures"]
                                    and kind == "sections"
                                    and ev["kind"] == "sections"
                                    and ev["course"] == c["code"]
                                ):
                                    staff_blockers.append(ev["name"])
                            if ov and ev["course"] != c["code"] and rel["academicBlocks"] != "soft":
                                shared_g = inf["groups"] & ev["groups"]
                                shared_coh = inf["cohorts"] & ev["cohorts"]
                                matching_g = [
                                    g
                                    for g in sorted(shared_g)
                                    if block_pair_conflict(block_policy(g, rel["academicBlocks"], block_policies), inf, ev)
                                ]
                                if matching_g:
                                    block_blockers.append(f"{ev['name']} ({matching_g[0]})")
                                elif rel["academicBlocks"] == "strict" and shared_coh:
                                    tag = sorted(shared_coh)[0]
                                    block_blockers.append(f"{ev['name']} ({tag})")
                            if (
                                ov
                                and not rel["hardRulesToSoft"]
                                and ev["course"] == c["code"]
                                and (inf["linked"] == ev["name"] or ev["linked"] == r["name"])
                            ):
                                rule_blockers.append(f"linked {ev['name']}")

                        if rel["teamLectures"] and kind == "sections" and not staff_blockers:
                            for t in inf["activeTeam"]:
                                cap_t = team_caps.get((c["code"], t), 1)
                                for slot_m in range(a, b, uni.block):
                                    simul = 1 + sum(
                                        ev["kind"] == "sections"
                                        and ev["course"] == c["code"]
                                        and ev["start"] <= slot_m < ev["end"]
                                        and dates_overlap(probe_ev, ev, d)
                                        for ev in by_day_member[d, t]
                                        if not (ev["name"] == r["name"] and ev["course"] == c["code"])
                                    )
                                    if simul > cap_t:
                                        staff_blockers.append(f"team-lecture cap ({cap_t}) on {c['code']}")
                                        break

                        if rules:
                            other_placed = [ev for ev in placed_events if not (ev["name"] == r["name"] and ev["course"] == c["code"])]
                            for rl in rules:
                                for ev in other_placed:
                                    if dates_overlap(probe_ev, ev) and rule_broken(probe_ev, ev, rl, uni.order):
                                        rule_blockers.append(f"{rl[0]} with {ev['name']}")
                                        if len(rule_blockers) >= 3:
                                            break
                                if len(rule_blockers) >= 3:
                                    break

                        if staff_blockers and block_blockers:
                            status = "blocked_by_placed"
                            rule = "R2 Academic block + R3 Instructor overlap"
                            detail = (
                                f"Instructor clash ({', '.join(dict.fromkeys(staff_blockers[:2]))}) and "
                                f"block clash ({', '.join(dict.fromkeys(block_blockers[:2]))})."
                            )
                        elif staff_blockers:
                            status = "blocked_by_placed"
                            rule = f"R3 Instructor overlap ({inst_name})"
                            detail = "Conflicts with placed: " + ", ".join(dict.fromkeys(staff_blockers[:3])) + "."
                        elif block_blockers:
                            status = "blocked_by_placed"
                            rule = "R2 Academic block / cohort"
                            detail = "Conflicts with placed: " + ", ".join(dict.fromkeys(block_blockers[:3])) + "."
                        elif rule_blockers:
                            status = "blocked_by_placed"
                            rule = "R12 Relationship / linked rule"
                            detail = "Blocked by: " + ", ".join(dict.fromkeys(rule_blockers[:3])) + "."
                        else:
                            # Check room availability & travel/turnaround on this window using O(1) day/room + day/member indexes
                            free_rooms = []
                            room_blockers = []
                            member_evs = [
                                ev
                                for t in inf["activeTeam"]
                                for ev in by_day_member[d, t]
                                if not (ev["name"] == r["name"] and ev["course"] == c["code"])
                            ]
                            for rm in avail_rooms:
                                probe_ev["room"] = rm["code"]
                                clash_ev = next(
                                    (
                                        ev
                                        for ev in (*by_day_room[d, rm["code"]], *member_evs)
                                        if not (ev["name"] == r["name"] and ev["course"] == c["code"])
                                        and clashes(probe_ev, ev, [], travel, rooms, rel, block_policies)
                                    ),
                                    None,
                                )
                                if clash_ev is None:
                                    free_rooms.append(rm)
                                elif len(room_blockers) < 3:
                                    room_blockers.append(f"{rm['code']} ({clash_ev['name']})")
                            if free_rooms:
                                status = "open"
                                rule = "Open"
                                sample_free = ", ".join(f"{rm['code']} ({rm['capacity']})" for rm in free_rooms[:3])
                                detail = f"{len(free_rooms)} eligible room(s) free: {sample_free}."
                                open_for_part.append((d, a, b, [rm["code"] for rm in free_rooms[:4]]))
                            else:
                                status = "blocked_by_placed"
                                rule = "R1 All eligible rooms or travel gaps busy"
                                detail = "Occupied/gap blocked: " + ", ".join(room_blockers) + "."

                if idx == primary_part_idx:
                    primary_counts[rule] += 1
                    primary_windows.append(
                        {
                            "window": win_label,
                            "status": status,
                            "rule": rule,
                            "detail": detail,
                        }
                    )

            if self_valid_for_part == 0:
                any_part_self_empty = True
                if not self_empty_reason:
                    self_empty_reason = (
                        f"Part {idx + 1} ({L} block(s)) has 0 self-feasible teaching windows after checking "
                        "locks, teaching dates, and staff/room availability."
                    )
            part_open_sets.append(open_for_part)

        if any_part_self_empty:
            individually_impossible.add(r["name"])

        can_fit_right_now = (not any_part_self_empty) and _can_place_all_parts(
            part_open_sets, bool(rel["sameDayParts"])
        )
        sec_bounds = bounds_by_section.get(r["name"], [])

        if any_part_self_empty:
            tier = "tier1_individual_impossible"
            tier_label = "Tier 1 · Individually impossible under current inputs"
            section_inevitable = True
            verdict = f"{r['name']} has zero valid placements even in an empty timetable: {self_empty_reason}"
            proof_scope = f"Verified across the full weekly domain for {r['name']} at input hash {short_hash}."
            not_established = (
                "Whether the blocking input (enrollment demand, fixed-time lock, missing room type, or unavailability) "
                "can be revised by the department or registrar."
            )
        elif can_fit_right_now:
            tier = "tier3_search_stopped"
            tier_label = "Tier 3 · No placement assigned within search (impossibility NOT proven)"
            section_inevitable = False
            open_cnt = sum(1 for w in primary_windows if w["status"] == "open")
            budget_txt = f"{elapsed_s}s of {budget_s}s ({stop_reason})" if elapsed_s is not None else "current draft"
            verdict = (
                f"{r['name']} has {open_cnt} open conflict-free window(s) right now ({budget_txt}). "
                "The semester can fit at least one more section without relaxing rules."
            )
            proof_scope = f"Checked against current placements; {open_cnt} window(s) remain open."
            not_established = "Infeasibility is NOT established — running or extending the search can place this section."
        elif sec_bounds:
            top_b = sec_bounds[0]
            tier = "tier1_group_bound"
            tier_label = f"Tier 1 · Certified group capacity bound ({top_b['scope']}: >= {top_b['minOmitted']} omitted)"
            section_inevitable = False
            verdict = (
                f"{top_b['arithmetic']} While current placements stay fixed, all {len(primary_windows)} candidate windows "
                f"for {r['name']} are blocked — so {r['name']} could replace another placed section in {top_b['scope']}, "
                "but the semester CANNOT fit one more section overall without changing an input or rule."
            )
            proof_scope = top_b["whatItProves"] + f" (Input hash: {short_hash}.)"
            not_established = top_b["whatItDoesNotProve"]
        else:
            tier = "tier2_frozen_conflict"
            tier_label = "Tier 2 · Blocked while current placements stay fixed (could replace another)"
            section_inevitable = False
            verdict = (
                f"{r['name']} is self-feasible on an empty grid, but 0 candidate windows remain open while current "
                "placements are held fixed. Reassigning competing sections or relaxing a local rule could place it."
            )
            proof_scope = (
                f"Exhausted all {len(primary_windows)} configured {p_lens[primary_part_idx]}-block windows for "
                f"{r['name']} against the frozen candidate schedule (input hash {short_hash})."
            )
            not_established = (
                f"Does NOT prove global impossibility: moving other placed sections may allow {r['name']} (and potentially "
                "more sections) to fit without relaxing university rules."
            )

        # Concrete planner decision prompt
        if role_status == "uncertain_coordinator" and inf["groups"]:
            decision_q = (
                f"Verify two inputs with planning staff: (1) For {c['code']} ({r['name']}), does {inst_name} identify an "
                "attending teacher, a course coordinator, or an unassigned TA slot? (2) In "
                f"{', '.join(sorted(inf['groups']))}, must every recitation/parallel section avoid all other courses in the block?"
            )
        elif role_status == "uncertain_coordinator":
            decision_q = (
                f"Verify with the department whether {inst_name} must physically attend {r['name']} or acts as course coordinator."
            )
        elif inf["groups"] and tier == "tier1_group_bound":
            decision_q = (
                f"Confirm with the planning team whether {', '.join(sorted(inf['groups']))} requires all-pairs exclusion "
                "across multi-section lectures and recitations, or student-choice compatibility."
            )
        elif tier == "tier1_individual_impossible":
            decision_q = f"Verify section demand ({r['demand']}), room type/equipment, fixed-time lock, or staff calendar for {r['name']}."
        elif tier == "tier3_search_stopped":
            decision_q = f"Run or extend the solver time budget to assign {r['name']} into one of its open windows."
        else:
            decision_q = f"Decide whether {r['name']} should displace a competing placed section or keep current placements locked."

        self_valid_primary = sum(1 for w in primary_windows if w["status"] != "self_eliminated")
        open_primary = sum(1 for w in primary_windows if w["status"] == "open")

        section_cards.append(
            {
                "section": r["name"],
                "course": c["code"],
                "activityType": (
                    "Lecture"
                    if kind == "sections"
                    else (r.get("activityType") or r.get("sourceType") or "Lab / Recitation")
                ),
                "demand": r["demand"],
                "neededSeats": needed,
                "partLengths": p_lens,
                "dateRange": (
                    f"{r.get('fromDate') or 'start'}..{r.get('toDate') or 'end'}"
                    + (" (biweekly)" if r.get("weekAnchor") else "")
                    if not _is_full_term(r)
                    else "Full term"
                ),
                "linkedActivities": linked_label,
                "instructor": inst_name or "Unassigned",
                "instructorRoleStatus": role_status,
                "instructorRoleNote": role_note,
                "academicBlocks": sorted(inf["groups"]),
                "eligibleRooms": {
                    "count": len(eligible_rooms),
                    "strictCount": len(strict_rooms),
                    "maxCompatibleCapacity": max_eq_cap,
                    "requiredType": inf["roomType"] if inf["roomType"] in types else "Any classroom",
                    "equipment": inf["equipment"] or "None",
                    "sampleRooms": [f"{rm['code']} ({rm['capacity']})" for rm in eligible_rooms[:6]],
                },
                "tier": tier,
                "tierLabel": tier_label,
                "sectionInevitable": section_inevitable,
                "canFitWithoutMovingOthers": can_fit_right_now,
                "verdict": verdict,
                "proofScope": proof_scope,
                "whatItDoesNotEstablish": not_established,
                "decisionNeeded": decision_q,
                "groupBoundIds": [b["id"] for b in sec_bounds],
                "inspectedPartIndex": primary_part_idx,
                "inspectedPartBlocks": p_lens[primary_part_idx],
                "eliminationCounts": {
                    "totalGridWindows": len(primary_windows),
                    "selfValidWindows": self_valid_primary,
                    "openWindows": open_primary,
                    "byRule": dict(primary_counts.most_common()),
                },
                "candidateWindows": primary_windows,
                "inputHash": short_hash,
            }
        )

    disjoint_bounds = select_disjoint_bounds(group_bounds, individually_impossible)
    min_total_omitted = len(individually_impossible) + sum(b["minOmitted"] for b in disjoint_bounds)
    total_sections = len(all_rows)
    placed_sections = total_sections - len(unplaced_rows)
    strict_upper_bound = max(0, total_sections - min_total_omitted)

    return {
        "inputHash": short_hash,
        "inputSha256": full_hash,
        "groupBounds": group_bounds,
        "certifiedSummary": {
            "totalSections": total_sections,
            "placedSections": placed_sections,
            "unplacedSections": len(unplaced_rows),
            "individuallyImpossibleCount": len(individually_impossible),
            "individuallyImpossibleSections": sorted(individually_impossible),
            "disjointBoundIds": [b["id"] for b in disjoint_bounds],
            "disjointBounds": [
                {"id": b["id"], "scope": b["scope"], "minOmitted": b["minOmitted"], "arithmetic": b["arithmetic"]}
                for b in disjoint_bounds
            ],
            "minTotalOmitted": min_total_omitted,
            "upperBoundPlaced": strict_upper_bound,
            "meetsCertifiedUpperBound": bool(min_total_omitted > 0 and placed_sections == strict_upper_bound),
        },
        "sectionEvidence": section_cards,
    }
