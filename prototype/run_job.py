"""Private worker protocol. Read one revision, return a staged candidate or a diagnostic."""

from copy import deepcopy
import json
import os
import sys
import time

from relaxations import (
    active_relaxation_labels,
    audit_course_relaxations,
    audit_exam_relaxations,
    diagnose_course_gaps,
    diagnose_exam_gaps,
    normalize_relaxations,
    published_team_caps,
)
from keep_places import keep_run
from room_stage import changes, refine
from scenario_report import add_report
from section_evidence import compute_input_hash, compute_state_hash, solver_versions
from semester import VERSION, course_run, exam_run, sections
from semester_check import evict_violators, verify_courses, verify_exams
from workbooks import import_book


def team_engine(kind, settings):
    return kind == "courses" and (settings or {}).get("engine") == "team"


def solve_team(original, settings, final_deadline):
    """Team model (model/comet_sighted.py): rooms come from its own Stage 2."""
    from team_model import course_run_team

    run_settings = deepcopy(settings)
    relax = run_settings.get("relaxations") if isinstance(run_settings.get("relaxations"), dict) else {}
    other_blocks = relax.get("academicBlocks") not in (None, "lectures_single", "soft")
    if other_blocks:
        # The team model has one block rule; check its result against that rule.
        run_settings["relaxations"] = dict(relax, academicBlocks="lectures_single")
    result = course_run_team(deepcopy(original), run_settings, final_deadline)
    if other_blocks:
        result["findings"].append(
            "The team model always uses its own academic block rule; the Academic blocks setting applies to the built-in search only."
        )
    result["searchAttempts"] = 1
    info = result["teamModel"]
    result["roomStage"] = {
        "model": "Team model Stage 2: one room per meeting inside the room class chosen in Stage 1",
        "status": f"Solved with {info['solver'] or 'no solver'}"
        + (
            f", Stage 1 gap {100 * info['gap']:.2f}%"
            if isinstance(info.get("gap"), (int, float))
            else (", Stage 1 gap unknown (time ran out before a lower bound)" if info["solver"] else "")
        ),
        "elapsedSeconds": info["seconds"],
    }
    return result, run_settings, verify_courses(result["candidate"], run_settings, original)


def solve_once(kind, original, settings, stage1_deadline, final_deadline):
    if team_engine(kind, settings):
        return solve_team(original, settings, final_deadline)
    generate = course_run if kind == "courses" else exam_run

    def verify(candidate, used):
        return verify_courses(candidate, used, original) if kind == "courses" else verify_exams(candidate, used)

    run_settings = deepcopy(settings)
    if kind == "courses" and normalize_relaxations(run_settings)["teamLectures"]:
        run_settings["_teamCap"] = published_team_caps(original, original)
    attempt_start = time.monotonic()
    result = generate(deepcopy(original), run_settings, stage1_deadline)
    attempts = 1
    if kind == "courses":
        longest_attempt = time.monotonic() - attempt_start
        for strategy in (
            "block_pack",
            "block_pack_lectures",
            "constrained",
            "room_scarcity",
            "repair",
            "small_first",
            "repair_scarce",
        ):
            remaining = stage1_deadline - time.monotonic()
            if not result["metrics"]["unplaced"] or remaining < longest_attempt * 1.1:
                break
            boosted = (
                {
                    (c["code"], k, r["name"])
                    for c, k, r in sections(result["candidate"])
                    if not r.get("classroom")
                }
                if strategy.startswith("repair")
                else set()
            )
            sub_start = time.monotonic()
            alternative = generate(
                deepcopy(original),
                dict(run_settings, _priority=strategy, _boost=boosted),
                stage1_deadline,
            )
            attempts += 1
            longest_attempt = max(longest_attempt, time.monotonic() - sub_start)
            if alternative["metrics"]["weightedCost"] < result["metrics"]["weightedCost"]:
                result = alternative
    state = result["candidate"]
    result["searchAttempts"] = attempts
    candidate = deepcopy(state)
    room_result = refine(kind, candidate, original, run_settings, result["weights"], final_deadline)
    if room_result.get("improved"):
        issues = verify(candidate, run_settings)
        if issues:
            room_result["status"] = "Retained first-stage rooms after validation"
            room_result["findings"] = issues
            errors = verify(state, run_settings)
        else:
            state = result["candidate"] = candidate
            errors = []
    else:
        errors = verify(state, run_settings)
    if kind == "courses" and any(e.startswith("Block ") for e in errors):
        # A free combination for a group is a property of the whole timetable, which the search does not plan.
        out = {}
        evict_violators(state, run_settings, out, original, "Its place broke a rule: ")
        errors = verify(state, run_settings)
        result["findings"] = [f"{n} — {why}" for n, why in sorted(out.items())] + result["findings"]
        result["metrics"]["placed"] -= len(out)
        result["metrics"]["unplaced"] += len(out)
        result["metrics"]["weightedCost"] += len(out) * result["weights"]["unplaced"]
    if kind == "exams" and not run_settings.get("reschedule"):
        # The placed exams stay where they are, so what was already wrong with them is not the run's doing.
        known = set(verify_exams(original, run_settings))
        result["findings"] = [f"Already so before this run: {e}" for e in errors if e in known] + result["findings"]
        errors = [e for e in errors if e not in known]
    result["roomStage"] = room_result
    return result, run_settings, errors


def fit_all_steps(kind, base_settings):
    base_rel = normalize_relaxations(base_settings)
    if kind == "courses":
        s1 = {**base_rel, "nonLectureStaff": True, "academicBlocks": "lectures_single", "teamLectures": True}
        s2 = {**s1, "academicBlocks": "soft"}
        s3 = {**s2, "sameDayParts": True, "unlockFixedTimes": True, "hardRulesToSoft": True}
        s4 = {**s3, "allowOverflow": True, "ignoreUnavailability": True}
        return [dict(base_settings, relaxations=r) for r in (s1, s2, s3, s4)]
    steps = []
    cur = deepcopy(base_settings)
    if cur.get("avoidTeaching", True):
        cur = {**cur, "avoidTeaching": False}
        steps.append(cur)
    if not cur.get("reschedule", False):
        cur = {**cur, "reschedule": True}
        steps.append(cur)
    r1 = {**base_rel, "examSoftConflicts": True}
    steps.append({**cur, "relaxations": r1})
    r2 = {**r1, "examAllowOverflow": True, "ignoreUnavailability": True}
    steps.append({**cur, "relaxations": r2})
    return steps


def _public_settings(s):
    return {k: v for k, v in (s or {}).items() if not str(k).startswith("_")}


def process(job):
    start = time.monotonic()
    kind, state, settings = job["kind"], job["state"], job["settings"]
    if kind == "import":
        try:
            result = import_book(state, job["upload"])
        except ValueError as exc:  # a quoted cell can hold a line break
            raise ValueError(" ".join(str(exc).split())) from exc
    else:
        limit = 900.0 if team_engine(kind, settings) else 120.0
        seconds = max(0.0, min(limit, float(settings.get("seconds", 30))))
        budget_display = int(seconds) if seconds == int(seconds) else round(seconds, 3)
        original = deepcopy(state)
        fit_all = bool(settings.get("fitAll")) and not team_engine(kind, settings)
        starting_labels = active_relaxation_labels(kind, settings)
        starting_was_strict = not bool(starting_labels)
        first_budget = seconds * (0.35 if fit_all else 1.0)
        if kind == "courses" and settings.get("keep"):
            result, effective_settings, errors = keep_run(original, settings, start, seconds, solve_once)
        else:
            result, effective_settings, errors = solve_once(
                kind,
                original,
                settings,
                start + first_budget * 0.8,
                start + first_budget,
            )
        diagnose = diagnose_course_gaps if kind == "courses" else diagnose_exam_gaps
        starting_unplaced = result["metrics"]["unplaced"]
        strict_baseline_unplaced = starting_unplaced if starting_was_strict else None
        first_elapsed = round(time.monotonic() - start, 3)
        initial_diagnostics = (
            diagnose(
                result["candidate"],
                original,
                settings,
                {"elapsedSeconds": first_elapsed, "configuredBudgetSeconds": budget_display, "stopReason": "starting_pass"},
            )
            if fit_all and starting_unplaced > 0
            else None
        )

        if fit_all and result["metrics"]["unplaced"] > 0:
            ladder = fit_all_steps(kind, settings)
            for idx, step_settings in enumerate(ladder):
                rem = (start + seconds) - time.monotonic()
                if rem <= 0.4:
                    break
                steps_left = len(ladder) - idx
                step_budget = max(0.4, rem / steps_left)
                now = time.monotonic()
                alt_res, alt_eff, alt_err = solve_once(
                    kind,
                    original,
                    step_settings,
                    now + step_budget * 0.8,
                    now + step_budget,
                )
                result["searchAttempts"] += alt_res.get("searchAttempts", 1)
                alt_cost = alt_res["metrics"].get("weightedCost", alt_res["metrics"].get("weightedPenalty", 0))
                cur_cost = result["metrics"].get("weightedCost", result["metrics"].get("weightedPenalty", 0))
                if not alt_err and (
                    alt_res["metrics"]["placed"] > result["metrics"]["placed"]
                    or (alt_res["metrics"]["placed"] == result["metrics"]["placed"] and alt_cost < cur_cost)
                ):
                    alt_res["searchAttempts"] = result["searchAttempts"]
                    result, effective_settings, errors = alt_res, alt_eff, alt_err
                if not result["metrics"]["unplaced"] and not errors:
                    break

        state = result["candidate"]
        result["changes"] = changes(kind, state, original)
        if kind == "courses":
            result["metrics"]["changedMeetings"] = len(result["changes"])
        if not errors:
            add_report(kind, result, original)

        elapsed_now = round(time.monotonic() - start, 3)
        active_labels = active_relaxation_labels(kind, effective_settings, settings)
        pre_stop = (
            "validation_failed"
            if errors
            else (
                "fit_all_complete"
                if (fit_all and active_labels and result["metrics"]["unplaced"] == 0)
                else ("all_placed" if result["metrics"]["unplaced"] == 0 else "time_budget_or_search_limit")
            )
        )
        search_meta = {
            "elapsedSeconds": elapsed_now,
            "configuredBudgetSeconds": budget_display,
            "stopReason": pre_stop,
        }

        if active_labels:
            audit_fn = audit_course_relaxations if kind == "courses" else audit_exam_relaxations
            rel_report = audit_fn(state, original, effective_settings, settings)
            rel_report["unplacedWithStartingSettings"] = starting_unplaced
            rel_report["startingWasStrict"] = starting_was_strict
            rel_report["strictBaselineUnplaced"] = strict_baseline_unplaced
            rel_report["strictUnplacedBeforeRelaxation"] = strict_baseline_unplaced
            rel_report["scenarioLabel"] = (
                f"Best scenario found within {budget_display} seconds (hypothetical relaxation preview — not approved university policy)"
                if fit_all
                else "Hypothetical relaxation preview — not approved university policy"
            )
            result["relaxationReport"] = rel_report
            final_diag = diagnose(state, original, effective_settings, search_meta)
            final_diag["unplacedWithStartingSettings"] = starting_unplaced
            final_diag["startingWasStrict"] = starting_was_strict
            final_diag["strictBaselineUnplaced"] = strict_baseline_unplaced
            if fit_all and starting_unplaced > 0:
                if starting_was_strict:
                    final_diag["strictSummary"] = initial_diagnostics["summary"]
                    final_diag["strictUnplacedGroups"] = initial_diagnostics["unplacedGroups"]
                else:
                    final_diag["startingSummary"] = initial_diagnostics["summary"]
                    final_diag["startingUnplacedGroups"] = initial_diagnostics["unplacedGroups"]
            result["diagnostics"] = final_diag
        else:
            final_diag = initial_diagnostics or diagnose(state, original, effective_settings, search_meta)
            final_diag["unplacedWithStartingSettings"] = starting_unplaced
            final_diag["startingWasStrict"] = starting_was_strict
            final_diag["strictBaselineUnplaced"] = strict_baseline_unplaced
            result["diagnostics"] = final_diag

        cert_sum = result["diagnostics"].get("certifiedSummary") or {}
        if not errors and result["metrics"]["unplaced"] > 0 and cert_sum.get("meetsCertifiedUpperBound"):
            pre_stop = "certified_upper_bound_reached"
        in_short, in_full = compute_input_hash(original, settings)
        st_short, st_full = compute_state_hash(original)
        result["provenance"] = {
            "schedulerVersion": VERSION,
            "inputHash": in_short,
            "inputSha256": in_full,
            "stateHash": st_short,
            "stateSha256": st_full,
            "startingSettings": _public_settings(settings),
            "effectiveSettings": _public_settings(effective_settings),
            "startingWasStrict": starting_was_strict,
            "unplacedWithStartingSettings": starting_unplaced,
            "strictBaselineUnplaced": strict_baseline_unplaced,
            "configuredBudgetSeconds": budget_display,
            "elapsedSeconds": round(time.monotonic() - start, 3),
            "stopReason": pre_stop,
            "solverVersions": solver_versions(),
        }

        result["violations"] = errors
        result["metrics"]["hardViolations"] = len(errors)
        result["method"] = (
            "Team model (model/comet_sighted.py): Stage 1 chooses every meeting's time and room class, "
            f"Stage 2 picks rooms; solved with {result['teamModel']['solver']}"
            ". Every section the model accepts is placed or the run reports why."
            if result.get("teamModel")
            else f"Best scenario found within {budget_display} seconds using bounded time-placement search with hypothetical constraint relaxations, followed by fixed-time room optimization (not approved university policy)."
            if active_labels
            else "Bounded time-placement search, followed by fixed-time room optimization. Whole-schedule optimality is unproven."
        )
    result["version"] = VERSION
    result["elapsedSeconds"] = round(time.monotonic() - start, 3)
    return result


if __name__ == "__main__":
    try:
        # Native diagnostics may write directly to stdout. Reserve a separate handle for the JSON result.
        with os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8") as response:
            sys.stdout.flush()
            os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
            json.dump(
                process(json.load(sys.stdin)), response, default=str, allow_nan=False, separators=(",", ":")
            )
    except Exception as exc:
        # The Node worker shows the text after this marker (solver banners may precede it).
        print(f"\nDEFTERDAR-ERROR: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
