"""What must happen to the optimum when an instance changes in a known way. No expected values: only the relation counts."""

import contextlib
import io
import os
import random
import sys
import unittest
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "model")]

import comet_sighted as M  # noqa: E402
import pandas as pd  # noqa: E402
from same_optimum import rich  # noqa: E402
from synthetic import room  # noqa: E402

NONE = float("inf")
SEEDS = range(1000, 1040)


def optimum(tables, **weights):
    """The best objective, proven; infinite when there is no timetable."""
    old = {k: getattr(M, k) for k in ("VERBOSE", "EXPLAIN", "TIME_LIMIT", "MIP_GAP", "WARM_START", "DEADLINE", "LEAVE_OUT", "WEIGHT_OVERRIDES", "MAX_ROOM_CLASSES", "DAYS", "KEEP_PUBLISHED", "DIFF_DAYS")}
    M.VERBOSE, M.EXPLAIN, M.TIME_LIMIT, M.MIP_GAP, M.WARM_START, M.DEADLINE, M.LEAVE_OUT, M.MAX_ROOM_CLASSES, M.KEEP_PUBLISHED, M.DIFF_DAYS = False, False, 60, 0.0, None, None, False, None, False, True
    M.WEIGHT_OVERRIDES, M.DAYS = weights, ["Mon", "Tue", "Wed", "Thu", "Fri"]
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            D = M.prepare_data({k: pd.DataFrame(v) for k, v in tables.items() if v})
            value = M.solve_stage1(D)[2]
            assert not D["stage1_gap"], D["stage1_gap"]
            return value
    except M.InfeasibleProgram:
        return NONE
    finally:
        for k, v in old.items():
            setattr(M, k, v)


def terms():
    """Small instances whose optimum is known; half have a timetable."""
    for seed in SEEDS:
        t = rich(seed)
        yield seed, t, optimum(t)


class Metamorphic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.terms = list(terms())
        assert sum(v < NONE for _, _, v in cls.terms) >= 10 and sum(v == NONE for _, _, v in cls.terms) >= 5

    def each(self, feasible=True):
        for seed, t, best in self.terms:
            if best < NONE or not feasible:
                with self.subTest(seed=seed):
                    yield random.Random(seed), deepcopy(t), best

    def same(self, a, b):
        self.assertTrue(a == b or abs(a - b) < 1e-6, (a, b))

    def test_new_names_and_another_order_change_nothing(self):
        for r, t, best in self.each(feasible=False):
            new = {}
            name = lambda old, what: new.setdefault((what, old), f"{what}{r.randrange(10**9)}")
            # Two subjects stay two subjects, and the codes keep their form "SUBJECT number".
            course = lambda c: f"{name(c.split()[0], 'S')} {name(c, '')}"
            for s in t["sections"]:
                s.update(section=name(s["section"], "sec"), course=course(s["course"]), instructor=name(s["instructor"], "p"))
            for x in t["rooms"]:
                x["room"] = name(x["room"], "room")
            for table in ("academic_blocks", "order_required"):
                for row in t.get(table, ()):
                    row["course"] = course(row["course"])
            for rows in t.values():
                r.shuffle(rows)
            self.same(optimum(t), best)

    def test_one_more_room_is_not_worse(self):
        for r, t, best in self.each(feasible=False):
            t["rooms"].append(room("another", r.choice((20, 40, 200))))
            self.assertLessEqual(optimum(t), best + 1e-6)

    def test_one_more_hard_rule_is_not_better(self):
        changed = 0
        for r, t, best in self.each():
            s = r.choice(t["sections"])
            kind = r.choice(("busy", "group", "fixed", "order", "common"))
            if kind == "busy":
                t["instructor_unavailability"] = [dict(instructor=s["instructor"], day="Mon", slot=h) for h in range(2)]
            elif kind == "group":
                t["academic_blocks"] = t.get("academic_blocks", []) + [dict(block="New", course=c) for c in {x["course"] for x in t["sections"]}]
            elif kind == "fixed":
                t["fixed_times"] = [dict(section=s["section"], meeting=1, day="Mon", slot=0)]
            elif kind == "order":
                t["order_required"] = [dict(course=c) for c in {x["course"] for x in t["sections"]}]
            else:
                t["common_hours"].append(dict(day="Mon", slot=len(t["time_grid"]) - 1))
            value = optimum(t)
            # Under order_required the soft price of the same rule disappears, but the rule holds: nothing to pay either way.
            self.assertGreaterEqual(value, best - 1e-6, kind)
            changed += value > best + 1e-6
        self.assertGreater(changed, 3)  # otherwise the test shows nothing

    def test_twice_the_weights_is_twice_the_objective(self):
        double = {k: 2 * v for k, v in M.DEFAULT_WEIGHTS.items()}
        for _, t, best in self.each():
            self.same(optimum(t, **double), 2 * best)

    def test_a_free_rule_costs_nothing_and_a_dearer_one_not_less(self):
        for r, t, best in self.each():
            k = r.choice(("order", "samecode", "spread_lec", "spread_other", "morning", "empty"))
            free, dearer = optimum(t, **{k: 0}), optimum(t, **{k: 3 * M.DEFAULT_WEIGHTS[k]})
            self.assertLessEqual(free, best + 1e-6, k)
            self.assertGreaterEqual(dearer, best - 1e-6, k)

    def test_an_optimal_timetable_that_is_fixed_stays_optimal(self):
        for _, t, best in self.each():
            with contextlib.redirect_stdout(io.StringIO()):
                M.VERBOSE, M.MIP_GAP, M.TIME_LIMIT = False, 0.0, 60
                M.WARM_START, M.DEADLINE, M.LEAVE_OUT, M.MAX_ROOM_CLASSES, M.WEIGHT_OVERRIDES = None, None, False, None, {}
                D = M.prepare_data({k: pd.DataFrame(v) for k, v in t.items() if v})
                start = M.solve_stage1(D)[0]
            t["fixed_times"] = [dict(section=s, meeting=k + 1, day=d, slot=h) for (s, k), (d, h) in start.items()]
            self.same(optimum(t), best)


if __name__ == "__main__":
    unittest.main()
