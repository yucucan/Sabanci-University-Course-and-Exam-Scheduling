"""Optimize rooms jointly after times are selected. The constructive incumbent is always available."""

from collections import defaultdict
from math import ceil, isfinite
from itertools import groupby
import time
import pulp
from relaxations import normalize_relaxations
from semester import (
    beside_classes,
    cells_at_40,
    active_on,
    context,
    dates_overlap,
    exam_rooms,
    in_exam_run,
    minutes,
    parts,
    section_info,
    sections,
    tables,
    travel_times,
    unavailable,
    DAY,
)
from datetime import date


def course_items(state, original, settings, weights):
    rel = normalize_relaxations(settings)
    ctx = context(state)
    rooms = ctx[3]
    people = ctx[1]
    types = {t["name"] for t in state["classroomTypes"]}
    travel = bool(travel_times(state)) and not rel["hardRulesToSoft"]
    standard = cells_at_40(state)
    for (c, k, r), (_, _, prior) in zip(sections(state), sections(original)):
        info = section_info(c, k, r, ctx)
        for n, p in enumerate(parts(r)):
            incumbent = p.get("classroom")
            if not incumbent or incumbent not in rooms:
                continue  # unplaced, or its room was deleted: nothing to refine
            old = parts(prior)[n].get("classroom") if n < len(parts(prior)) else None
            a, b = minutes(p["start"]), minutes(p["end"])
            needed = ceil(r["demand"] * (1 + settings.get("capacityMargin", 0) / 100) - 1e-9)
            equipment = set(filter(None, info["equipment"].split(";")))
            candidates = {}
            for code, room in rooms.items():
                if (
                    (room["capacity"] < needed and not rel["allowOverflow"])
                    or not equipment <= set(str(room.get("equipment", "")).split(";"))
                    or info["roomType"] in types
                    and room["type"] != info["roomType"]
                    or travel
                    and (room.get("campus"), room["building"])
                    != (rooms[incumbent].get("campus"), rooms[incumbent]["building"])
                    or (unavailable(room, p["day"], a, b, standard) and not rel["ignoreUnavailability"])
                ):
                    continue
                overflow = max(0, needed - room["capacity"])
                unavail_pen = 260.0 if unavailable(room, p["day"], a, b, standard) else 0.0
                cost = weights["empty_seats"] * p["blocks"] * max(0, room["capacity"] - r["demand"])
                cost += 240.0 * overflow + unavail_pen
                cost += weights["room_change"] * bool(old and old != code)
                cost += weights["room_request"] * bool(
                    c.get("roomRequest") in rooms and c["roomRequest"] != code
                )
                cost += weights["accessibility"] * sum(
                    bool(people[t].get("accessRoomType")) and people[t]["accessRoomType"] != room["type"]
                    for t in info["team"]
                )
                candidates[code] = cost
            yield dict(
                record=p,
                day=p["day"],
                start=a,
                end=b,
                scope=info,
                initial=[incumbent],
                costs=candidates,
                gap={code: 0 if rel["hardRulesToSoft"] else room.get("gap", 0) for code, room in rooms.items()},
            )


def exam_items(state, original, settings, weights):
    rel = normalize_relaxations(settings)
    rooms = context(state)[3]
    standard = cells_at_40(state)
    if tables(state, "exam").get("exam_rooms"):
        rooms = {k: r for k, r in rooms.items() if isinstance(r.get("examCapacity"), int)}
    ctx = context(state)
    teaching = defaultdict(list)
    if any(beside_classes(e, settings) for e in state["exams"]):
        for c, k, r in sections(state):
            info = section_info(c, k, r, ctx)
            for p in parts(r):
                if p.get("day"):
                    teaching[p["day"]].append((p, info))
    for e, prior in zip(state["exams"], original["exams"]):
        initial = exam_rooms(e)
        if not initial:
            continue
        day = DAY[date.fromisoformat(e["date"]).weekday()]
        a, b = minutes(e["start"]), minutes(e["end"])
        taken = {
            p["classroom"]
            for p, info in teaching[day]
            if beside_classes(e, settings) and active_on(info, e["date"]) and p["start"] < e["end"] and e["start"] < p["end"]
        }
        capacities = {
            code: r["examCapacity"] if isinstance(r.get("examCapacity"), int) else r["capacity"]
            for code, r in rooms.items()
        }
        # A run that relaxed room unavailability may keep such a room; it then costs extra here.
        costs = {
            code: weights["room"]
            + weights["empty_seats"] * capacities[code]
            + bool(e.get("preferredClassroomType") and e["preferredClassroomType"] != r["type"])
            + (260.0 if unavailable(r, day, a, b, standard) else 0.0)
            for code, r in rooms.items()
            if capacities[code] > 0
            and code not in taken
            and (rel["ignoreUnavailability"] or not unavailable(r, day, a, b, standard))
        }
        frozen = bool(e.get("roomDetails") or exam_rooms(prior) and not (settings.get("reschedule") and in_exam_run(e, settings)))
        yield dict(
            record=e,
            day=e["date"],
            start=a,
            end=b,
            scope={},
            initial=initial,
            costs=costs,
            capacities=capacities,
            demand=e["demand"],
            frozen=frozen,
            gap={},
        )


def refine(kind, state, original, settings, weights, deadline):
    started = time.monotonic()
    model = pulp.LpProblem("Fixed_times_room_assignment", pulp.LpMinimize)
    bins = defaultdict(list)
    choices = []
    objective = []
    before = 0
    items = (
        course_items(state, original, settings, weights)
        if kind == "courses"
        else exam_items(state, original, settings, weights)
    )

    def report(status):
        return dict(
            status=status,
            model="Binary room assignment with fixed times and shortlisted rooms",
            variables=sum(len(x) for _, x in choices),
            constraints=model.numConstraints(),
            elapsedSeconds=round(time.monotonic() - started, 3),
        )

    for i, item in enumerate(items):
        if time.monotonic() >= deadline:
            return report("Time limit during model construction")
        initial = item["initial"]
        costs = item["costs"]
        if any(code not in costs for code in initial):
            return report("Input room assignment needs review")
        if kind == "courses":
            shortlist = sorted(costs, key=lambda code: (costs[code], code))[:8]
        else:
            # The smallest rooms that hold the exam alone, and the largest ones for a sitting in several rooms.
            seats, by_price = item["capacities"], sorted(costs, key=lambda code: (costs[code], code))
            alone = sorted((c for c in by_price if seats[c] >= item["demand"]), key=lambda c: (costs[c], seats[c]))
            several = sorted((c for c in by_price if seats[c] < item["demand"]), key=lambda c: (round(costs[c]), -seats[c]))
            shortlist = alone[:6] + several[: 12 - len(alone[:6])]
        allowed = initial if item.get("frozen") else sorted(set(shortlist) | set(initial))
        x = {code: model.add_variable(f"x_{i}_{j}", cat="Binary") for j, code in enumerate(allowed)}
        choices.append((item, x))
        before += sum(costs[c] for c in initial)
        for code, v in x.items():
            objective.append(costs[code] * v)
            v.setInitialValue(int(code in initial))
            if item.get("frozen"):
                v.fixValue()
            bins[item["day"], code].append((item, v))
        if kind == "courses":
            model += pulp.lpSum(x.values()) == 1
        else:
            rel_e = normalize_relaxations(settings)
            total_allowed_cap = sum(item["capacities"][c] for c in allowed)
            req_demand = min(item["demand"], total_allowed_cap) if rel_e["examAllowOverflow"] else item["demand"]
            model += pulp.lpSum(item["capacities"][c] * v for c, v in x.items()) >= req_demand
            model += pulp.lpSum(x.values()) >= 1  # every sitting keeps at least one room
    if not choices:
        return report("No assigned sittings or meetings")
    model += pulp.lpSum(objective)
    for (_, code), events in bins.items():
        if time.monotonic() >= deadline:
            return report("Time limit during model construction")
        active = []
        ordered = sorted(events, key=lambda pair: pair[0]["start"])
        if all(
            not any(item["scope"].get(key) for key in ("fromDate", "toDate", "weekAnchor"))
            for item, _ in events
        ):
            # Simultaneously active intervals form one exclusivity constraint per room.
            for start, group in groupby(ordered, key=lambda pair: pair[0]["start"]):
                active = [
                    (item, var) for item, var in active if item["end"] + item["gap"].get(code, 0) > start
                ]
                active.extend(group)
                if len(active) > 1:
                    model += pulp.lpSum(v for _, v in active) <= 1
            continue
        for item, var in ordered:
            active = [
                (other, v) for other, v in active if other["end"] + item["gap"].get(code, 0) > item["start"]
            ]
            for other, v in active:
                if dates_overlap(other["scope"], item["scope"], item["day"]):
                    model += v + var <= 1
            active.append((item, var))
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return report("Time limit before optimization")
    import highspy

    # HiGHS keeps one set of threads per process and refuses a solve that asks for another number,
    # for example after the team model has run; so it starts afresh here and for whoever comes next.
    highspy.Highs.resetGlobalScheduler(True)
    solve_res = model.solve(pulp.HiGHS(msg=False, timeLimit=remaining, threads=1))
    highspy.Highs.resetGlobalScheduler(True)
    solver = model.solverModel
    details = report(solver.modelStatusToString(solver.getModelStatus()))
    details["solver"] = "HiGHS " + solver.version()
    info = solver.getInfo()
    if isfinite(info.mip_dual_bound):
        details["roomCostLowerBound"] = round(info.mip_dual_bound, 4)
    if isfinite(info.mip_gap):
        details["relativeMipGap"] = round(info.mip_gap, 6)
    details["inputRoomCost"] = round(before, 4)
    if hasattr(solve_res, "has_solution"):
        has_feasible_solution = bool(solve_res.has_solution)
    elif hasattr(model, "sol_status"):
        has_feasible_solution = model.sol_status in (
            getattr(pulp, "LpSolutionOptimal", pulp.LpStatusOptimal),
            getattr(pulp, "LpSolutionIntegerFeasible", pulp.LpStatusOptimal),
        )
    else:
        status_code = model.status if hasattr(model, "status") else solve_res
        has_feasible_solution = status_code == pulp.LpStatusOptimal
    if not has_feasible_solution:
        return details
    selected = [
        [c for c, v in x.items() if v.varValue is not None and v.varValue > 0.5] for _, x in choices
    ]
    if any(not row for row in selected):
        return details
    after = sum(sum(item["costs"][c] for c in row) for (item, _), row in zip(choices, selected))
    details["proposedRoomCost"] = round(after, 4)
    if after >= before - 1e-6:
        return details
    for (item, _), row in zip(choices, selected):
        if item.get("frozen"):
            continue
        record = item["record"]
        if kind == "courses":
            record["classroom"] = row[0]
        else:
            # Keep the primary room when possible so its named invigilator stays there.
            row.sort(key=lambda c: (c != record["classroom"], -item["capacities"][c], c))
            record.update(classroom=row[0], extraRooms=row[1:])
    details["improved"] = True
    return details


def changes(kind, state, original):
    out = []
    if kind == "courses":

        def show(p):
            return (
                " ".join(p.get(k, "") for k in ("day", "start", "end", "classroom")).strip() or "Unplaced"
            )

        for (_, _, r), (_, _, prior) in zip(sections(state), sections(original)):
            for i, p in enumerate(parts(r)):
                before = show(parts(prior)[i]) if i < len(parts(prior)) else "Unplaced"
                if before != show(p):
                    out.append(dict(name=r["name"], part=i + 1, before=before, after=show(p)))
    else:

        def show(e):
            return (
                " ".join([e.get("date", ""), e.get("start", ""), ", ".join(exam_rooms(e))]).strip()
                or "Unplaced"
            )

        for e, prior in zip(state["exams"], original["exams"]):
            if show(e) != show(prior):
                out.append(dict(name=e.get("sourceExam") or e["course"], before=show(prior), after=show(e)))
    return out
