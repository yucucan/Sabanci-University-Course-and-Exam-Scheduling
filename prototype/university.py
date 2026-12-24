"""Everything that differs from one university to the next: config/university.json, or the file that the
environment variable UNIVERSITY_CONFIG names. An import writes name, campus, days and rules into the
semester (modelInputs.university), and those win from then on, so that an old semester keeps its rules.

    python prototype/university.py [file]     checks a configuration file
"""

import json
import os
import re
import sys
from math import isfinite
from pathlib import Path
from types import SimpleNamespace

DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
FILE = Path(__file__).parent.parent / "config" / "university.json"
RULES = dict(  # name -> (usual value, lowest, highest); None: a clock time
    block_minutes=(60, 5, 480),  # from the start of one teaching block to the next
    max_break_minutes=(10, 0, 240),  # a class may continue over a break of this length, not over a longer one
    morning_until=("12:40", None, None),  # a recitation or lab that starts earlier costs `morning_rec`
    short_break_minutes=(60, 0, 1440),  # two exams of a student with a shorter break are "back to back"
    exams_per_group_per_day=(2, 1, 20),
    finals_days=(10, 1, 60),  # length of the finals period that the site proposes
    midterm_gap_days=(21, 1, 200),  # fewest days between two midterms of one course
)


WEIGHTS = dict(  # the names that a planner reads (EXAM_WEIGHTS and COURSE_WEIGHTS in semester.py, WEIGHT_MAP in team_model.py)
    courses="unplaced moved room_change morning_rec instructor_pref empty_seats faculty_hour preferred_calendar room_request accessibility soft_rule".split(),
    exams="unplaced same_day next_day back_to_back grading room empty_seats crowding wrong_type same_week week_load missed_class".split(),
)


def _minutes(text):
    if not isinstance(text, str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", text):
        raise ValueError("is not a time such as 08:40")
    return int(text[:2]) * 60 + int(text[3:])


def _whole(value, low, high):
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def problems(config):
    """What is wrong with a configuration (the file, or a semester's own part of it), as sentences."""
    if not isinstance(config, dict):
        return ["The configuration must be an object"]
    out = [f"{k}: unknown setting" for k in config if k not in ("name", "campus", "days", "slots", "protected", "rules", "weights", "faculties")]

    def need(ok, text):
        if not ok:
            out.append(text)
        return ok

    def time(value, where):
        try:
            return _minutes(value)
        except ValueError as exc:
            out.append(f"{where} {exc}")

    for k in ("name", "campus"):
        need(isinstance(config.get(k, "-"), str) and config.get(k, "-").strip(), f"{k} must be a text")
    days = config.get("days", list(DAYS[:5]))
    if need(isinstance(days, list) and days and all(d in DAYS for d in days), "days must list days of the week in English, such as Monday"):
        need(len(set(days)) == len(days), "days names a day twice")
        place = [(DAYS.index(d) - DAYS.index(days[0])) % 7 for d in days]
        need(place == sorted(place), "days must be in the order of the week, beginning with its first day")
    rules = config.get("rules", {})
    if need(isinstance(rules, dict), "rules must be an object"):
        for k, v in rules.items():
            if not need(k in RULES, f"rules.{k}: unknown rule"):
                continue
            _, low, high = RULES[k]
            if low is None:
                time(v, f"rules.{k}")
            else:
                need(_whole(v, low, high), f"rules.{k} must be a whole number from {low} to {high}")
        length, pause = (rules.get(k, RULES[k][0]) for k in ("block_minutes", "max_break_minutes"))
        need(not (_whole(length, 5, 480) and _whole(pause, 0, 240)) or pause < length, "rules.max_break_minutes must be less than block_minutes")
    slots = config.get("slots")
    if slots is not None and need(isinstance(slots, dict) and set(slots) == {"first", "count", "minutes"}, "slots needs first, count and minutes"):
        first = time(slots["first"], "slots.first")
        ok = need(_whole(slots["count"], 1, 48), "slots.count must be a whole number from 1 to 48")
        ok = need(_whole(slots["minutes"], 5, 480), "slots.minutes must be a whole number from 5 to 480") and ok
        step = rules.get("block_minutes", 60) if isinstance(rules, dict) else 60
        if ok and first is not None and _whole(step, 5, 480):
            need(slots["minutes"] <= step, "slots.minutes must not be more than rules.block_minutes")
            pause, most = step - slots["minutes"], rules.get("max_break_minutes", RULES["max_break_minutes"][0]) if isinstance(rules, dict) else 10
            need(not _whole(most, 0, 240) or slots["count"] == 1 or pause <= most, f"{pause} minutes between two hours is more than rules.max_break_minutes, so no class could be longer than one hour")
            need(first + (slots["count"] - 1) * step + slots["minutes"] <= 1440, "slots go past midnight")
    protected = config.get("protected", [])
    if need(isinstance(protected, list) and all(isinstance(p, dict) for p in protected), "protected must be a list of day, start and end"):
        for i, p in enumerate(protected):
            where = f"protected[{i}]"
            if need(set(p) == {"day", "start", "end"} and p["day"] in DAYS, f"{where} needs day, start and end"):
                a, b = time(p["start"], where + ".start"), time(p["end"], where + ".end")
                need(a is None or b is None or a < b, f"{where} ends before it starts")
    weights = config.get("weights", {})
    if need(isinstance(weights, dict) and set(weights) <= {"courses", "exams"} and all(isinstance(w, dict) for w in weights.values()), "weights may have courses and exams"):
        for part, table in weights.items():
            for k, v in table.items():
                need(k in WEIGHTS[part], f"weights.{part}.{k}: unknown weight")
                need(isinstance(v, (int, float)) and not isinstance(v, bool) and isfinite(v) and v >= 0, f"weights.{part}.{k} must be a number of at least 0")
    faculties = config.get("faculties", {})
    if need(isinstance(faculties, dict) and all(isinstance(v, list) and all(isinstance(s, str) and s for s in v) for v in faculties.values()), "faculties must list subject codes for each faculty"):
        seen = {}
        for name, subjects in faculties.items():
            for s in subjects:
                need(s not in seen, f"faculties: {s} is in {seen.get(s)} and in {name}")
                seen[s] = name
    return out


def read(path=None):
    path = Path(path or os.environ.get("UNIVERSITY_CONFIG") or FILE)
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ValueError(f"The university configuration {path.name} cannot be read: {exc}") from exc
    if wrong := problems(config):
        raise ValueError(f"The university configuration {path.name} has errors: " + "; ".join(wrong))
    return config


_cache = {}


def config():
    """The installation's configuration. The file is read again only when another one is named."""
    path = os.environ.get("UNIVERSITY_CONFIG") or str(FILE)
    if path not in _cache:
        _cache[path] = read(path)
    return _cache[path]


def university(state=None):
    """The rules for one semester. days: ("MONDAY", ...), first day of the week first."""
    usual = config()
    own = ((state or {}).get("modelInputs") or {}).get("university") or {}
    if own and (wrong := problems(own)):
        raise ValueError("The university rules of this semester have errors: " + "; ".join(wrong))
    rules = {**{k: v[0] for k, v in RULES.items()}, **usual.get("rules", {}), **own.get("rules", {})}
    days = own.get("days") or usual.get("days") or list(DAYS[:5])
    name = own.get("name") or usual.get("name") or "University"
    u = SimpleNamespace(
        name=name,
        campus=own.get("campus") or usual.get("campus") or name,
        days=tuple(d.upper() for d in days),
        block=rules["block_minutes"],
        pause=rules["max_break_minutes"],
        morning=_minutes(rules["morning_until"]),
        short_break=rules["short_break_minutes"],
        exams_per_day=rules["exams_per_group_per_day"],
        midterm_gap=rules["midterm_gap_days"],
        weights=usual.get("weights", {}),
    )
    first = DAYS.index(days[0])
    order = {d.upper(): (i - first) % 7 for i, d in enumerate(DAYS)}
    u.order = order.__getitem__  # place of a day in this university's week
    u.week = lambda ordinal: (ordinal - 1 - first) // 7  # number of the week of a date (date.toordinal)
    u.length = lambda minutes: max(1, round((minutes + u.pause) / u.block))  # teaching blocks in so many minutes
    return u


def cells_at_40(state):
    """Whether hour h of an availability calendar means h:40 to (h+1):30 (a semester with a slot that
    starts at :40), or h:00 to (h+1):00."""
    return any(s["start"].endswith(":40") for s in state.get("timeStructure", []))


def calendar_hours(start, end, standard=True):
    """The hours of an availability calendar that a meeting touches."""
    shift, length = (40, 50) if standard else (0, 60)
    return [h for h in range(max(0, start // 60 - 1), min(24, (end + 59) // 60)) if 60 * h + shift < end and start < 60 * h + shift + length]


def stamp(state):
    """Writes the installation's rules into a semester that has none, for an import."""
    usual = config()
    state.setdefault("modelInputs", {}).setdefault("university", {k: usual[k] for k in ("name", "campus", "days", "rules") if k in usual})


def faculty_of():
    return {subject: name for name, subjects in config().get("faculties", {}).items() for subject in subjects}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        found = read(sys.argv[1] if len(sys.argv) > 1 else None)
    except ValueError as exc:
        sys.exit(str(exc))
    print(f"{found.get('name', 'The configuration')}: no errors.")
