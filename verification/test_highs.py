"""model/highs_mip.py: the layer between the course model and HiGHS."""

import contextlib
import io
import os
import random
import sys
import unittest
from itertools import product
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "model"), os.path.join(HERE, "..", "prototype")]

import comet_sighted as M  # noqa: E402
import highs_mip as H  # noqa: E402
from feasibility_checker import check_tables, objective  # noqa: E402
from run_synthetic import run_model_alone  # noqa: E402
from synthetic import instances, planted  # noqa: E402


def model(**params):
    m = H.Model("test")
    for k, v in dict(OutputFlag=0, MIPGap=0.0, **params).items():
        setattr(m.Params, k, v)
    return m


def knapsack(seed, n=8):
    """A random covering problem, and its best value by trying everything."""
    r = random.Random(seed)
    cost, rows = [r.randint(1, 9) for _ in range(n)], [[r.randint(0, 4) for _ in range(n)] for _ in range(4)]
    need = [r.randint(1, 8) for _ in rows]
    m = model()
    x = [m.addVar(vtype=H.GRB.BINARY, name=("x", i), group=i // 2) for i in range(n)]
    for i, (row, b) in enumerate(zip(rows, need)):
        m.addConstr(H.quicksum(a * v for a, v in zip(row, x)) >= b, name=f"cover[{i}]")
    m.setObjective(H.quicksum(c * v for c, v in zip(cost, x)) + 3)
    fits = [p for p in product((0, 1), repeat=n) if all(sum(a * v for a, v in zip(row, p)) >= b for row, b in zip(rows, need))]
    return m, min((3 + sum(c * v for c, v in zip(cost, p)) for p in fits), default=None)


class Solving(unittest.TestCase):
    def test_the_optimum_of_random_models_is_that_of_trying_everything(self):
        seen = set()
        for seed in range(60):
            m, best = knapsack(seed)
            m.optimize()
            seen.add(best is None)
            if best is None:
                self.assertEqual((m.Status, m.SolCount), (H.GRB.INFEASIBLE, 0))
            else:
                self.assertEqual((m.Status, round(m.ObjVal, 6), round(m.ObjBound, 6), m.MIPGap), (H.GRB.OPTIMAL, best, best, 0.0))
        self.assertIn(False, seen)

    def test_expressions(self):
        m = model()
        a, b = m.addVar(ub=9, name="a"), m.addVar(lb=-5, ub=5, name="b")
        m.addConstr(a + a - 2 * b + 1 >= 3 - b, name="twice")  # 2a - b >= 2
        m.addConstr(1 - a <= b / 2)
        m.setObjective(a - b * -1 + 10)
        m.optimize()
        self.assertAlmostEqual(m.ObjVal, a.X + b.X + 10)
        best = min(x / 100 + y / 100 + 10 for x in range(0, 901, 2) for y in range(-500, 501, 2) if 2 * x - y >= 200 and 100 - x <= y / 2)
        self.assertAlmostEqual(m.ObjVal, best, places=1)
        with self.assertRaises(TypeError):
            bool(a <= 1)
        with self.assertRaises(ValueError):
            m.setObjective(a, sense=-1)

    def test_an_empty_model_and_one_without_a_bound(self):
        m = model()
        m.optimize()
        self.assertEqual((m.Status, m.SolCount, m.ObjVal), (H.GRB.OPTIMAL, 1, 0.0))
        m = model()
        m.setObjective(-1 * m.addVar())
        m.optimize()
        self.assertEqual(m.SolCount, 0)
        self.assertIn(m.Status, (H.GRB.UNBOUNDED, H.GRB.INF_OR_UNBD))

    def test_the_number_of_threads_may_change(self):
        # HiGHS refuses a second number of threads in one process, and then returns no solution at all.
        for n in (1, 2, 0, 1):
            m, best = knapsack(0)
            m.Params.Threads = n
            m.optimize()
            self.assertEqual((m.Status, m.ObjVal), (H.GRB.OPTIMAL, best))

    def test_the_objective_is_that_of_the_solution_although_highs_reports_another(self):
        # HiGHS 1.16.0, given a start, says 0.1 for this instance; its solution costs 0.2, which is the optimum.
        tables = next(i["tables"] for i in instances() if i["id"].startswith("025-"))
        verdict, rows, out = run_model_alone(tables, 10)
        self.assertEqual((verdict, check_tables(tables, rows)), ("timetable", []))
        self.assertAlmostEqual(out["objective"], objective(tables, rows))

    def test_a_wrong_report_costs_the_bound_and_the_word_optimal(self):
        m, best = knapsack(1)
        read = H.Model.read
        def lying(self, h):
            read(self, h)
            self.ObjVal -= 0.5
        with mock.patch.object(H.Model, "read", lying):
            m.optimize()
        self.assertEqual((m.Status, m.ObjBound, m.ObjVal), (H.GRB.TIME_LIMIT, None, best))
        self.assertEqual(m.MIPGap, H.INF)


class Conflicts(unittest.TestCase):
    def test_the_rules_in_conflict_are_found_and_every_one_is_needed(self):
        m = model(TimeLimit=20)
        x = [m.addVar(vtype=H.GRB.BINARY, name=f"x{i}") for i in range(12)]
        for i in range(0, 12, 2):
            m.addConstr(x[i] + x[i + 1] <= 1, name=f"pair[{i}]")
        m.addConstr(H.quicksum(x) >= 1, name="some[all]")
        m.addConstr(x[4] >= 1, name="fixed[4]")
        m.addConstr(x[5] >= 1, name="fixed[5]")
        m.optimize()
        self.assertEqual(m.Status, H.GRB.INFEASIBLE)
        self.assertEqual(sorted(m.computeIIS()), ["fixed[4]", "fixed[5]", "pair[4]"])
        self.assertTrue(m.conflict_minimal)

    def test_without_time_the_answer_is_not_called_minimal(self):
        m = model(TimeLimit=0.0)
        x = m.addVar(vtype=H.GRB.BINARY)
        m.addConstr(x >= 1, name="a")
        m.addConstr(x <= 0, name="b")
        m.addConstr(x <= 1, name="c")
        self.assertEqual((m.computeIIS(), m.conflict_minimal), (["a", "b", "c"], False))


class Searching(unittest.TestCase):
    def test_the_search_ends_no_worse_than_it_starts_and_obeys_every_row(self):
        for seed in range(20):
            m, best = knapsack(seed)
            if best is None:
                continue
            search = m.neighbourhoods()
            start = search.complete(range(8))  # everything chosen
            if start is None:
                self.fail("choosing everything covers every row")
            dice = random.Random(seed)
            end = search.run(start, lambda v, size: dice.sample(range(4), 3), 5, patience=12)
            self.assertTrue(search.feasible(end))
            self.assertLessEqual(search.value(end), search.value(start))
            self.assertGreaterEqual(search.value(end), best - 1e-9)
            everything = search.run(start, lambda v, size: range(4), 5, patience=1)
            self.assertAlmostEqual(search.value(everything), best)

    def test_a_start_that_breaks_a_row_is_refused(self):
        m = model()
        x = [m.addVar(vtype=H.GRB.BINARY, group=i) for i in range(2)]
        m.addConstr(x[0] + x[1] <= 1)
        self.assertIsNone(m.neighbourhoods().complete([0, 1]))
        self.assertIsNotNone(m.neighbourhoods().complete([1]))

    def test_a_step_may_ask_for_more_classes_than_there_are(self):
        # It used to look for a further class for ever.
        with mock.patch.multiple(M, DIRECT_FIRST=0, DIRECT_MAX=0), contextlib.redirect_stdout(io.StringIO()):
            sections = dict(planted(0, 4))
            pick = []
            real = H.Search.run
            def run(self, v, chooser, *args, **kw):
                pick.append(len(chooser(v, 10_000)))
                return real(self, v, chooser, *args, **kw)
            with mock.patch.object(H.Search, "run", run):
                run_model_alone(sections, 1)
        self.assertEqual(pick, [len(sections["sections"])])

    def test_a_model_that_is_only_searched_gives_the_same_kind_of_timetable(self):
        # As in a whole term: never solved in one piece.
        with mock.patch.multiple(M, DIRECT_FIRST=0, DIRECT_MAX=0):
            for seed in range(3):
                tables = planted(seed, 8)
                with contextlib.redirect_stdout(io.StringIO()):
                    verdict, rows, out = run_model_alone(tables, 3)
                self.assertEqual((verdict, check_tables(tables, rows)), ("timetable", []))
                self.assertAlmostEqual(out["objective"], objective(tables, rows), places=6)
                self.assertIsNone(out["gap"])  # nothing was proved


if __name__ == "__main__":
    unittest.main()
