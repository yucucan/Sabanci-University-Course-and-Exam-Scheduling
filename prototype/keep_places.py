"""Runs that leave the timetable alone: placed classes keep their day, time and room, and only the
classes without a place, and those in a conflict, are looked at (settings["keep"]).

Classes that find no place around the others go to the team model, when it is chosen: with "fill" the
others still stay, with "fix" a few of them may move too.
"""

from collections import Counter
from copy import deepcopy
import re
import time

from semester import parts, sections
from semester_check import verify_courses

PLACE = ("day", "start", "end", "classroom")


def _placed(p):
    return all(p.get(k) for k in PLACE)


def in_conflict(state, settings):
    """The classes to move so that the rest breaks no rule: as few as possible, the smallest ones."""
    trial = deepcopy(state)
    rows = {r["name"]: (kind, r) for _, kind, r in sections(trial)}
    # A class with a time but no room of the list yet is not a conflict.
    waiting = {n for n, (_, r) in rows.items() if any(p.get("day") for p in parts(r)) and not all(map(_placed, parts(r)))}

    def clear(name, all_parts=True):
        for p in parts(rows[name][1]):
            if all_parts or not _placed(p):
                p.update(day="", start="", end="", classroom="")

    for name in waiting:
        clear(name, all_parts=False)
    freed = set()
    # A class with one meeting placed and one to go breaks no rule.
    waits = {f"{n} has an incomplete placement" for n in waiting}
    while errors := [e for e in verify_courses(trial, settings) if e not in waits]:
        blame = Counter()
        for e in errors:
            hit = {n for n in rows if e.startswith(n + " ") or e.endswith(" " + n)}
            if not hit:  # rules reported by course or by person
                hit = {n for n, (_, r) in rows.items() if r.get("instructor") and r["instructor"] in e or re.search(rf"(^|\W){re.escape(n)}(\W|$)", e)}
            blame.update(n for n in hit if any(p.get("day") for p in parts(rows[n][1])))
        if not blame:
            break
        worst = max(blame, key=lambda n: (
            not any(p.get("fixedTime") for p in parts(rows[n][1])), blame[n], rows[n][0] == "labs", -rows[n][1]["demand"], n))
        freed.add(worst)
        clear(worst)
    return freed


def keep_run(original, settings, start, seconds, solve_once):
    """The same triple as solve_once: result, the settings to report with, and the rules it breaks."""
    freed = in_conflict(original, settings)
    pinned = deepcopy(original)
    for _, _, r in sections(pinned):
        if r["name"] not in freed:
            for p in parts(r):
                if _placed(p):
                    p["fixedTime"] = True
    base = {k: v for k, v in settings.items() if k not in ("keep", "engine", "leaveOut", "freezeTimes")}
    team = settings.get("engine") == "team"
    # A pinned class pays more for another room than any seat it could save.
    calm = dict(base, weights=dict(base.get("weights") or {}, moved=100, room_change=10_000, unplaced=1_000_000))
    share = seconds * (0.4 if team else 1.0)
    result, _, errors = solve_once("courses", pinned, calm, start + share * 0.8, start + share)

    def restore(candidate):
        """Locks as the planner set them."""
        before = {r["name"]: r for _, _, r in sections(original)}
        for _, _, r in sections(candidate):
            old = before[r["name"]]
            for p, q in zip(parts(r), parts(old)):
                if "fixedTime" in q:
                    p["fixedTime"] = q["fixedTime"]
                else:
                    p.pop("fixedTime", None)
        return candidate

    left = seconds - (time.monotonic() - start)
    if team and result["metrics"]["unplaced"] and left > 15:
        fix = settings["keep"] == "fix"
        wide = dict(base, engine="team", leaveOut=True, weights=dict(base.get("weights") or {}, moved=100 if fix else 0, room_change=50 if fix else 100))
        around = deepcopy(result["candidate"])  # with "fill" the pins are still on
        try:
            other, _, wrong = solve_once("courses", restore(around) if fix else around, wide, time.monotonic() + left, time.monotonic() + left)
        except ValueError:  # no better timetable in the time given: the first one stands
            other = None
        if other and not wrong and other["metrics"]["placed"] > result["metrics"]["placed"]:
            result = other
            errors = verify_courses(restore(other["candidate"]), base, original)
    restore(result["candidate"])
    return result, base, errors
