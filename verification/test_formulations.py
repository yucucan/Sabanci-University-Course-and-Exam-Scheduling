"""Each simplified formulation gives the same value as the rule it stands for, for every possible timetable of a small case."""

import itertools
import os
import random
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "model")]

import comet_sighted as M  # noqa: E402
from highs_mip import GRB, Model  # noqa: E402


def least(m, cost):
    m.setObjective(cost)
    m.optimize()
    assert m.Status == GRB.OPTIMAL, m.Status
    return m.ObjVal


class PairsTogether(unittest.TestCase):
    def test_it_counts_the_pairs_that_overlap(self):
        r = random.Random(4)
        shapes = set()
        for case in range(40):
            n = r.randint(2, 6)
            pairs = list(itertools.combinations(range(n), 2))
            exempt = r.sample(pairs, r.randint(0, min(len(pairs), 5)))
            counts = [p for p in pairs if p not in exempt]
            most = r.randint(2, 7)
            for on in itertools.product((0, 1), repeat=n):
                if sum(on) > most:
                    continue
                m = Model()
                here = {s: m.addVar(lb=v, ub=v) for s, v in enumerate(on)}
                got = least(m, 0.5 * M.pairs_together(m, here, counts, exempt, most, ""))
                self.assertAlmostEqual(got, 0.5 * sum(on[i] and on[j] for i, j in counts), msg=(on, counts, exempt, most))
                shapes.add((len(counts) > 2 * len(exempt), bool(exempt)))
        self.assertEqual(shapes, {(True, True), (True, False), (False, True)})


if __name__ == "__main__":
    unittest.main()
