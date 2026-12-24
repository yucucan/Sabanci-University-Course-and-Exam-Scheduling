"""The small synthetic instances (run_synthetic.py), judged by both checkers and the exhaustive search.

The large ones ("planted", "packed") need minutes and are run by hand: python verification/run_synthetic.py
"""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE]

from run_synthetic import judge  # noqa: E402
from synthetic import instances  # noqa: E402


class Instances(unittest.TestCase):
    """One test for each family; the first instance with a note fails it."""


def family_test(family):
    def test(self):
        for inst in instances():
            if inst["family"] == family:
                self.assertEqual(judge((inst, False, 20))["notes"], [], inst["id"])

    return test


for name in sorted({i["family"] for i in instances()} - {"planted", "packed"}):
    setattr(Instances, "test_" + name.replace("-", "_"), family_test(name))


if __name__ == "__main__":
    unittest.main()
