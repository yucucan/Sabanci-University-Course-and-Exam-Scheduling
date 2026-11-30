"""Private worker protocol. Read one revision, return a staged candidate or a diagnostic."""

import json
from copy import deepcopy
from scenario_report import add_report
import sys
import os
from room_stage import refine, changes
import time
from semester import VERSION, course_run, exam_run, sections, tables
from course_limits import placement_limit
from semester_check import verify_courses, verify_exams
from workbooks import import_book


def process(job):
    start = time.monotonic()
    kind, state, settings = job["kind"], job["state"], job["settings"]
    if kind == "import":
        result = import_book(state, job["upload"])
    else:
        seconds = max(1, min(120, int(settings.get("seconds", 30))))
        generate, verify = (course_run, verify_courses) if kind == "courses" else (exam_run, verify_exams)
        original = deepcopy(state)
        time_stage_deadline = start + seconds * 0.8
        result = generate(state, settings, time_stage_deadline)
        attempts = 1
        if kind == "courses":
            longest_attempt = time.monotonic() - start
            strategies = ["constrained", "room_scarcity", "repair", "small_first", "repair_scarce"]
            if tables(original, "course").get("academic_blocks") or any(c.get("distributions") for c in original["courses"]):
                strategies.insert(0, "pack_blocks")
            for strategy in strategies:
                remaining = time_stage_deadline - time.monotonic()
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
                attempt_start = time.monotonic()
                alternative = generate(
                    deepcopy(original),
                    dict(settings, _priority=strategy, _boost=boosted),
                    time_stage_deadline,
                )
                attempts += 1
                longest_attempt = max(longest_attempt, time.monotonic() - attempt_start)
                if alternative["metrics"]["weightedCost"] < result["metrics"]["weightedCost"]:
                    result = alternative
        state = result["candidate"]
        result["searchAttempts"] = attempts
        candidate = deepcopy(state)
        room_result = refine(kind, candidate, original, settings, result["weights"], start + seconds)
        if room_result.get("improved"):
            issues = verify(candidate, settings)
            if issues:
                room_result["status"] = "Retained first-stage rooms after validation"
                room_result["findings"] = issues
                errors = verify(state, settings)
            else:
                state = result["candidate"] = candidate
                errors = []
        else:
            errors = verify(state, settings)
        result["roomStage"] = room_result
        result["changes"] = changes(kind, state, original)
        if kind == "courses":
            result["metrics"]["changedMeetings"] = len(result["changes"])
        if not errors:
            add_report(kind, result, original)
            if kind == "courses":
                limit = placement_limit(original)
                if limit:
                    result["placementLimit"] = limit
        result["violations"] = errors
        result["metrics"]["hardViolations"] = len(errors)
        result["method"] = (
            "Bounded time-placement search, followed by fixed-time room optimization. Whole-schedule optimality is unproven."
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
        print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
        sys.exit(1)
