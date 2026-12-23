"""Runs that leave the timetable alone: placed classes keep their day, time and room, and only the
classes without a place, and those in a conflict, are looked at (settings["keep"]).

Classes that find no place around the others go to the team model, when it is chosen: with "fill" the
others still stay, with "fix" a few of them may move too.
"""

from collections import Counter
from copy import deepcopy
import time

from semester import parts, sections
from semester_check import blamed, verify_courses

PLACE = ("day", "start", "end", "classroom")


def _placed(p):
    return all(p.get(k) for k in PLACE)


def _staffed(r):
    return any(r.get(k) for k in ("instructor", "teachingAssistant", "learningAssistant"))


def _place(r):
    return [[p.get(k) or "" for k in PLACE] for p in parts(r)]


def in_conflict(state, settings):
    """The classes to move so that the rest breaks no rule: as few as possible, the smallest ones."""
    trial = deepcopy(state)
    rows = {r["name"]: (c["code"], r) for c, _, r in sections(trial)}
    labs = {r["name"] for _, kind, r in sections(trial) if kind == "labs"}
    # A class with a time but no room of the list yet is not a conflict.
    waiting = {n for n, (_, r) in rows.items() if any(p.get("day") for p in parts(r)) and not all(map(_placed, parts(r)))}

    def clear(name, all_parts=True):
        for p in parts(rows[name][1]):
            if all_parts or not _placed(p):
                p.update(day="", start="", end="", classroom="")

    for name in waiting:
        clear(name, all_parts=False)
    freed = set()

    def free_worst(hits):
        """Frees the class most of these messages are about; returns the messages it leaves open."""
        blame = Counter(n for hit in hits for n in hit)
        worst = max(blame, key=lambda n: (
            not any(p.get("fixedTime") for p in parts(rows[n][1])), blame[n], n in labs, -rows[n][1]["demand"], n))
        freed.add(worst)
        clear(worst)
        return [hit for hit in hits if worst not in hit]

    # A class with one meeting placed and one to go breaks no rule, and without anyone to teach it
    # a class has no other place to go to.
    open_ = {f"{n} has an incomplete placement" for n in waiting}
    open_ |= {f"{n} violates a time, staff or space requirement" for n, (_, r) in rows.items() if not _staffed(r)}
    while errors := [e for e in verify_courses(trial, settings, state) if e not in open_]:
        hits = [{n for n in blamed(e, trial, rows) if any(p.get("day") for p in parts(rows[n][1]))} for e in errors]
        # Clashes between two classes are settled together; other messages can repeat one problem,
        # so they are looked at again after each class.
        pairs = [hit for e, hit in zip(errors, hits) if " conflicts with " in e and len(hit) == 2]
        if pairs:
            while pairs:
                pairs = free_worst(pairs)
        elif any(hits):
            free_worst([hit for hit in hits if hit])
        else:
            break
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

    if team and result["metrics"]["unplaced"] != result["metrics"]["sections"]:
        # The first pass does not know the workbook's lecture-first rule (order_required), nor
        # that the students of a block need seats at another hour.
        from team_model import order_broken, seats_taken

        early = {e.removesuffix(" starts before a lecture of its course") for e in order_broken(result["candidate"]) - order_broken(original)}
        broke = {n: f"{n} starts before a lecture of its course" for n in early}
        for n in seats_taken(original, result["candidate"], dict(base, engine="team")):
            broke.setdefault(n, f"{n} leaves students of an academic block without a seat")
        for _, _, r in sections(result["candidate"]):
            if r["name"] in broke:
                for p in parts(r):
                    p.update(day="", start="", end="", classroom="", fixedTime=False)
                result["findings"].insert(0, f"{r['name']} — Its place broke a rule: {broke[r['name']]}")
                result["metrics"]["placed"] -= 1
                result["metrics"]["unplaced"] += 1
    left = seconds - (time.monotonic() - start)
    if team and result["metrics"]["unplaced"] and left > 15:
        fix = settings["keep"] == "fix"
        wide = dict(base, engine="team", leaveOut=True, _stay="placed" if fix else "rooms", weights=dict(base.get("weights") or {}, moved=100 if fix else 0, room_change=50 if fix else 100))
        around = deepcopy(result["candidate"])  # with "fill" the pins are still on
        locked = {r["name"]: parts(r) for _, _, r in sections(original)}
        for _, _, r in sections(around):  # a class that found no place at its locked time keeps the lock
            for p, old in zip(parts(r), locked[r["name"]]):
                if old.get("fixedTime") and old.get("day") and not p.get("day"):
                    p.update({k: old.get(k) or "" for k in PLACE}, fixedTime=True)
        try:
            other, used, wrong = solve_once("courses", restore(around) if fix else around, wide, time.monotonic() + left, time.monotonic() + left)
        except ValueError:  # no better timetable in the time given: the first one stands
            other = None
        now = {r["name"]: _place(r) for _, _, r in sections(other["candidate"])} if other else {}
        lost = [n for n, place in ((r["name"], _place(r)) for _, _, r in sections(result["candidate"])) if all(map(all, place)) and (
            not all(map(all, now.get(n, [[""]]))) if fix else now.get(n) != place)]
        if other and not wrong and not lost and other["metrics"]["placed"] > result["metrics"]["placed"]:
            result = other
            # The team model has its own block rule: the result is checked with it, now and when it is accepted.
            base = dict(base, engine="team", **({"relaxations": used["relaxations"]} if "relaxations" in used else {}))
            errors = verify_courses(restore(other["candidate"]), base, original)
    restore(result["candidate"])
    # A class that waits for a person or for its other meetings, and found no place, stays as it was.
    before = {r["name"]: r for _, _, r in sections(original)}
    known = set(errors)
    for _, _, r in sections(result["candidate"]):
        old = before[r["name"]]
        if r["name"] in freed or any(map(any, _place(r))) or not any(map(any, _place(old))):
            continue
        empty = deepcopy(r)
        r.clear()
        r.update(deepcopy(old))
        own = {f"{r['name']} has an incomplete placement", f"{r['name']} violates a time, staff or space requirement"}
        if set(verify_courses(result["candidate"], base, original)) - known - own:
            r.clear()
            r.update(empty)
        else:
            known |= own
    return result, base, errors
