"""The site's own last check of a plan (prototype/semester_check.py) against the independent checker, on timetables of the
invented universities that were damaged at random: each says that a rule is broken exactly when the other does."""

import os
import random
import sys
import unittest
from copy import deepcopy
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..")]

from independent.checker import check_courses, check_exams  # noqa: E402
from semester_check import verify_courses, verify_exams  # noqa: E402
from universities import HELD_OUT, SPECS, planted  # noqa: E402

OPEN = [n for n in SPECS if n not in HELD_OUT]
FIRST, LAST = map(int, os.environ.get("GATE_SEEDS", "0-39").split("-"))


def rows(state):
    return [s for c in state["courses"] for s in c["sections"] + c["labs"]]


def damage_courses(state, r):
    """One to three changes, most of which break something."""
    everyone = [f"{p['name']} {p['surname']}" for p in state["instructors"]]
    for _ in range(r.randint(1, 3)):
        s = r.choice(rows(state))
        m = r.choice([s, *s["additionalMeetings"]])
        what = r.randrange(7)
        if what == 0:
            slot = r.choice(state["timeStructure"])
            m.update(day=slot["day"].upper(), start=slot["start"], end=slot["end"], blocks=1)
        elif what == 1:
            m["classroom"] = r.choice(state["classrooms"])["code"]
        elif what == 2:
            s["instructor"] = r.choice(everyone)
        elif what == 3:
            s["demand"] = r.choice((1, 40, 400))
        elif what == 4:
            other = r.choice(rows(state))
            m.update({k: other[k] for k in ("day", "start", "end", "blocks")})
        elif what == 5:
            a, b = r.sample([c["code"] for c in state["courses"]], 2)
            state["orderRules"].append(dict(name="order", before=a, after=b, enforcement="Hard"))
        else:
            a, b = r.sample(state["courses"], 2)
            # "Same Day" and "Same Time" of classes with several meetings: the site asks it of every pair of meetings, the
            # independent checker of one partner each. Which is meant is an open question (docs/DECISIONS.md, D23).
            single = not any(s["additionalMeetings"] for c in (a, b) for s in c["sections"] + c["labs"])
            kinds = ("Same Day", "Same Time", "Different Day", "Different Time") if single else ("Different Day", "Different Time")
            state["standardRules"].append(dict(name="rule", type=r.choice(kinds), elements=f"{a['code']},{b['code']}", enforcement="Hard"))


def damage_exams(state, r):
    for _ in range(r.randint(1, 3)):
        e = r.choice(state["exams"])
        what = r.randrange(6)
        if what == 0:
            e["classroom"] = r.choice(state["classrooms"])["code"]
        elif what == 1:
            other = r.choice([x for x in state["exams"] if x["type"] == e["type"]])
            start = sum(int(x) * y for x, y in zip(other["start"].split(":"), (60, 1)))
            end = min(start + e["duration"], 1439)
            e.update(date=other["date"], start=other["start"], end=f"{end // 60:02d}:{end % 60:02d}")
        elif what == 2:
            e["demand"] = r.choice((1, 50, 500))
        elif what == 3:
            e["confirmedGroups"] = r.choice(("P0", "P1", "P0,P1"))
        elif what == 4:
            e["date"] = (date.fromisoformat(e["date"]) + timedelta(r.choice((-7, -1, 1, 7)))).isoformat()
        else:
            e["extraRooms"] = [r.choice(state["classrooms"])["code"]]


class Gate(unittest.TestCase):
    def compare(self, damage, ours, theirs):
        seen = {True: 0, False: 0}
        for name in OPEN:
            for seed in range(FIRST, LAST + 1):
                state = deepcopy(planted(name, seed % 4, 0.25))
                damage(state, random.Random(f"{name} {seed}"))
                a, b = ours(state), theirs(state)
                seen[bool(a)] += 1
                with self.subTest(name, seed=seed):
                    self.assertEqual(bool(a), bool(b), f"site: {a[:3]}\nindependent: {[str(x) for x in b[:3]]}")
        self.assertGreater(min(seen.values()), 10, seen)  # both answers are common

    def test_courses(self):
        self.compare(damage_courses, lambda s: verify_courses(s, {}, s), lambda s: check_courses(s, s))

    def test_exams(self):
        self.compare(damage_exams, lambda s: verify_exams(s, {}), lambda s: check_exams(s, s))


if __name__ == "__main__":
    unittest.main()
