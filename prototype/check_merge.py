"""Reads {kind, state, current, settings}: a run's result merged with edits made meanwhile, and the
semester as it is now. Prints the hard rules that only the merged semester breaks."""

import json
import sys
from collections import Counter

from relaxations import normalize_relaxations, published_team_caps
from semester import exam_rooms, parts, sections
from semester_check import blamed, verify_courses, verify_exams

PLACE = ("day", "start", "end", "classroom")


def moved_sections(state, current):
    """The names of the sections that the two versions of a semester have in different places."""
    before, after = ({r["name"]: [[p.get(k) or "" for k in PLACE] for p in parts(r)] for _, _, r in sections(s)} for s in (current, state))
    return {name for name, place in after.items() if before.get(name) != place}


def moved_exams(state, current):
    """The labels of the exams that sit at another time or in other rooms, and the days they came to."""
    label = lambda e: e.get("sourceExam") or e["course"]
    sit = lambda e: (e.get("date") or "", e.get("start") or "", e.get("end") or "", tuple(exam_rooms(e)))
    before, after = (Counter((label(e), sit(e)) for e in s["exams"]) for s in (current, state))
    gone = set(after - before)
    return {name for name, _ in gone}, {place[0] for _, place in gone}


def new_conflicts(kind, state, current, settings):
    settings = dict(settings or {})
    if kind == "exams":
        names, days = moved_exams(state, current)
        about = lambda e: e[:10] in days or any(e.startswith((n + " ", n + ":")) or f" overlaps {n} on " in e for n in names)
        return sorted(set(verify_exams(state, settings)) - {e for e in verify_exams(current, settings) if not about(e)})
    relax = settings.get("relaxations") or {}
    if settings.get("engine") == "team" and relax.get("academicBlocks") not in (None, "lectures_single", "soft"):
        # As in run_job: the team model keeps to its own block rule.
        settings["relaxations"] = dict(relax, academicBlocks="lectures_single")
    if normalize_relaxations(settings)["teamLectures"]:
        settings["_teamCap"] = published_team_caps(current, current)
    # A section that broke a rule in its old place and breaks one in its new place reads the same.
    moved = moved_sections(state, current)
    rows = {r["name"]: (c["code"], r) for c, _, r in sections(state)}
    same = lambda e: e.endswith(" has an incomplete placement") or not moved & blamed(e, state, rows)
    old = {e for e in verify_courses(current, settings, current) if same(e)}
    return sorted(set(verify_courses(state, settings, current)) - old)


if __name__ == "__main__":
    task = json.load(sys.stdin)
    print(json.dumps({"conflicts": new_conflicts(task["kind"], task["state"], task["current"], task["settings"])}))
