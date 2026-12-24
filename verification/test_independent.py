"""The checker in independent/ on a whole term."""

import os
import sys
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..")]

from independent.checker import check_courses, check_exams  # noqa: E402
from scale import fall_courses  # noqa: E402


class WholeTerm(unittest.TestCase):
    def test_a_term_of_780_classes_is_checked_in_seconds(self):
        state = fall_courses(1)
        start = time.perf_counter()
        self.assertEqual(check_courses(state, state, engine="team") + check_exams(state, state), [])
        self.assertLess(time.perf_counter() - start, 5)


if __name__ == "__main__":
    unittest.main()
