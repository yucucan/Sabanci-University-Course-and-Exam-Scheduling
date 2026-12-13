"""Regression tests for the December 2026 audit fixes."""
import unittest

from semester import block_pair_conflict, block_policy, busy_minutes, preference_ids


class AuditFixTests(unittest.TestCase):
    def test_unset_block_policy_follows_run_mode(self):
        self.assertEqual(block_policy("B1", "lectures_single", {}), "Team rule")
        self.assertEqual(block_policy("B1", "strict", {}), "All-Pairs")
        self.assertEqual(block_policy("B1", "strict", {"B1": "Lectures Only"}), "Lectures Only")
        self.assertEqual(block_policy("B1", "soft", {"B1": "bogus"}), "Team rule")

    def test_team_rule_only_blocks_single_sections(self):
        single = dict(kind="sections", single=True)
        multi = dict(kind="sections", single=False)
        self.assertTrue(block_pair_conflict("Team rule", single, single))
        self.assertFalse(block_pair_conflict("Team rule", single, multi))
        self.assertTrue(block_pair_conflict("All-Pairs", single, multi))
        self.assertFalse(block_pair_conflict("Lectures Only", single, dict(kind="labs", single=True)))

    def test_parallel_classes_count_once_toward_daily_hours(self):
        self.assertEqual(busy_minutes([(520, 570), (520, 570), (580, 630)]), 100)
        self.assertEqual(busy_minutes([(520, 640), (580, 700)]), 180)
        self.assertEqual(busy_minutes([]), 0)

    def test_preferences_match_coded_staff_by_email(self):
        state = dict(
            instructors=[dict(name="Instructor", surname="007 (ACC)", email="ins007@example.edu")],
            modelInputs=dict(course=dict(tables=dict(instructor_preferences=[dict(instructor="INS007", day="Mon", slot=0, penalty=1)]))),
        )
        self.assertEqual(preference_ids(state), {"Instructor 007 (ACC)": "INS007"})

    def test_team_rule_ignores_sections_that_never_meet_on_the_same_dates(self):
        from collections import defaultdict
        from semester import team_rule_breaks

        def ev(start, **dates):
            return dict(day="MONDAY", start=start, end=start + 50, **dates)

        placed = defaultdict(dict)
        placed["A"]["A-1"] = [ev(520, fromDate="2026-09-01", toDate="2026-10-15")]
        placed["B"]["B-1"] = [ev(520, fromDate="2026-10-20", toDate="2026-12-31")]
        placed["B"]["B-2"] = [ev(520)]
        self.assertEqual(team_rule_breaks([], placed, {"G": {"A", "B"}}, {"A": 1, "B": 2}), [])
        placed["B"]["B-1"] = [ev(520)]
        self.assertEqual(team_rule_breaks([], placed, {"G": {"A", "B"}}, {"A": 1, "B": 2}), [("A", "A-1")])

if __name__ == "__main__":
    unittest.main()
