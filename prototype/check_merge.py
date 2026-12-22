"""Reads {kind, state, current, settings}: a run's result merged with edits made meanwhile, and the
semester as it is now. Prints the hard rules that only the merged semester breaks."""

import json
import sys

from relaxations import normalize_relaxations, published_team_caps
from semester_check import verify_courses, verify_exams


def new_conflicts(kind, state, current, settings):
    settings = dict(settings or {})
    if kind == "exams":
        return sorted(set(verify_exams(state, settings)) - set(verify_exams(current, settings)))
    relax = settings.get("relaxations") or {}
    if settings.get("engine") == "team" and relax.get("academicBlocks") not in (None, "lectures_single"):
        # As in run_job: the team model keeps to its own block rule.
        settings["relaxations"] = dict(relax, academicBlocks="lectures_single")
    if normalize_relaxations(settings)["teamLectures"]:
        settings["_teamCap"] = published_team_caps(current, current)
    return sorted(set(verify_courses(state, settings, current)) - set(verify_courses(current, settings, current)))


if __name__ == "__main__":
    task = json.load(sys.stdin)
    print(json.dumps({"conflicts": new_conflicts(task["kind"], task["state"], task["current"], task["settings"])}))
