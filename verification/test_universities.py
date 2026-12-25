"""The invented universities: the timetables they are built from break no rule, and the impossible ones are impossible."""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..")]

from independent.checker import check_courses, check_exams  # noqa: E402
from universities import FIXTURE, HELD_OUT, SPECS, fixture, planted, term  # noqa: E402


def classes(state):
    return [s for c in state["courses"] for s in c["sections"] + c["labs"]]


class Universities(unittest.TestCase):
    def test_the_planted_timetables_break_no_rule(self):
        for name in SPECS:
            for scale, tight in ((0.2, False), (0.2, True), (1.0, False)):
                with self.subTest(name=name, scale=scale, tight=tight):
                    state = planted(name, 5, scale, tight)
                    self.assertTrue(classes(state) and state["exams"])
                    self.assertEqual(check_courses(state, state, engine="team"), [])
                    self.assertEqual(check_exams(state, state), [])

    def test_the_website_tests_read_what_the_generator_writes(self):
        with open(FIXTURE, encoding="utf-8") as f:
            self.assertEqual(f.read(), fixture(), "run: python verification/universities.py --fixture")

    def test_a_term_has_no_places_left_and_is_the_same_every_time(self):
        for name in SPECS:
            state, _ = term(name, 3, 0.3)
            self.assertEqual(state, term(name, 3, 0.3)[0])
            self.assertFalse([s for s in classes(state) if s["day"]] + [e for e in state["exams"] if e.get("date")])

    def test_the_impossible_terms_are_impossible(self):
        # At most one class of this person fits a slot, and there is one class more than there are slots.
        for name in SPECS:
            state, _ = term(name, 1, 0.2, "infeasible")
            mine = [s for s in classes(state) if s["name"].startswith("Z 1.")]
            self.assertEqual(len({s["instructor"] for s in mine}), 1)
            self.assertGreater(len(mine), len({(x["day"], x["start"]) for x in state["timeStructure"]}))

    def test_empty_and_single_terms(self):
        for name in SPECS:
            empty, one = term(name, 1, 0.2, "empty")[0], term(name, 1, 0.2, "singleton")[0]
            self.assertEqual((classes(empty), empty["exams"], len(classes(one)), len(one["exams"])), ([], [], 1, 1))

    def test_they_differ_where_a_general_model_must_not_assume(self):
        rules = [s["rules"] for s in SPECS.values()]
        self.assertGreaterEqual(len({r.get("block_minutes", 60) for r in rules}), 4)
        self.assertGreaterEqual(len({s["days"] for s in SPECS.values()}), 4)
        self.assertGreaterEqual(len(SPECS) - len(HELD_OUT), 5)


if __name__ == "__main__":
    unittest.main()
