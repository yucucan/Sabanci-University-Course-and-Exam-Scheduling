"""Tests of the independent checker, and regression tests for the solver bugs it found.

    .venv/Scripts/python -m unittest discover -s verification
"""

import ast
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model")]

import comet_sighted as M  # noqa: E402
from exact_oracle import best_objective, is_feasible  # noqa: E402
from feasibility_checker import check_tables, check_workspace, objective  # noqa: E402
from run_job import process  # noqa: E402
from run_synthetic import judge, workbook  # noqa: E402
from semester_check import verify_courses  # noqa: E402
from synthetic import book, instances, room, sec, web, workspace  # noqa: E402

ENGINE = os.environ.get("TEAM_MODEL_SOLVER", "auto")


def run(state, engine="team", seconds=10, **settings):
    return process(dict(kind="courses", state=deepcopy(state), settings=dict(settings, engine=engine, seconds=seconds)))


def rows(state):
    return {r["name"]: r for c in state["courses"] for r in c["sections"] + c["labs"]}


def place(state, **where):
    """Puts sections at 'DAY start end room' (several meetings separated by '|')."""
    state = deepcopy(state)
    for name, text in where.items():
        row = next(r for n, r in rows(state).items() if n.replace(" ", "").replace("-", "_") == name)
        spots = [t.split() for t in text.split("|")]
        row["additionalMeetings"] = [dict(fixedTime=False) for _ in spots[1:]]
        for m, (day, start, end, code) in zip([row, *row["additionalMeetings"]], spots):
            m.update({k: "" if v == "-" else v for k, v in zip(("day", "start", "end", "classroom"), (day, start, end, code))})
    return state


class Independence(unittest.TestCase):
    def test_checker_and_oracle_import_nothing_from_the_project(self):
        for name in ("feasibility_checker.py", "exact_oracle.py"):
            with open(os.path.join(HERE, name), encoding="utf-8") as f:
                tree = ast.parse(f.read())
            used = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
            used |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
            called = {n.func.id for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
            self.assertLessEqual(used, set(sys.stdlib_module_names) | {"feasibility_checker"}, name)
            self.assertFalse(called & {"exec", "eval", "__import__"}, name)
            self.assertNotIn("importlib", used)

    def test_there_are_more_than_200_distinct_instances_of_every_kind(self):
        found = list(instances())
        self.assertGreaterEqual(len(found), 200)
        self.assertEqual(len({i["id"] for i in found}), len(found))
        self.assertGreaterEqual(sum(i["expect"] == "infeasible" for i in found), 40)
        self.assertGreaterEqual(sum(i["family"] == "edge" for i in found), 30)


class CheckerCatchesFaults(unittest.TestCase):
    """A checker that reports nothing proves nothing: break a good timetable in every way."""

    R = [room("R1", 40), room("R2", 40, building="B2"), room("LAB", 40, "lab")]

    def codes(self, sections, moves, claimed=None, tweak=None, **extra):
        before = workspace(4, self.R, sections, **extra)
        after = place(before, **moves)
        if tweak:
            tweak(after)
        return {v.code for v in check_workspace(before, after, claimed=claimed)}

    def test_every_website_rule(self):
        A, B, T = sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2"), sec("B 1-0", "B 1")
        first, second = "MONDAY 08:40 09:30 ", "MONDAY 09:40 10:30 "
        block = dict(course=dict(tables=dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")])))
        rule = lambda kind: dict(standardRules=[dict(name="r", type=kind, elements="A 1, B 1")])
        cases = {
            "clean": ([A, B], dict(A1_0=first + "R1", B1_0=first + "R2"), {}),
            "partial": ([dict(A, distribution="1+1")], dict(A1_0=first + "R1|" + "- - - -"), {}),
            "lengths": ([A], dict(A1_0="MONDAY 08:40 10:30 R1"), {}),
            "grid": ([A], dict(A1_0="MONDAY 07:40 08:30 R1"), {}),
            "room": ([A], dict(A1_0=first + "NOWHERE"), {}),
            "capacity": ([dict(A, enrollment=41)], dict(A1_0=first + "R1"), {}),
            "equipment": ([dict(A, room_req="lab")], dict(A1_0=first + "R1"), {}),
            "room-clash": ([A, B], dict(A1_0=first + "R1", B1_0=first + "R1"), {}),
            "staff-clash": ([A, T], dict(A1_0=first + "R1", B1_0=first + "R2"), {}),
            "same-day": ([dict(A, distribution="1+1")], dict(A1_0=first + "R1|" + second + "R1"), {}),
            "own-lecture": ([A, sec("A 1-L", "A 1", "lab", staff="T2")], dict(A1_0=first + "R1", A1_L=first + "R2"), {}),
            "block": ([A, B], dict(A1_0=first + "R1", B1_0=first + "R2"), dict(modelInputs=block)),
            "rule": ([A, B], dict(A1_0=first + "R1", B1_0=second + "R2"), rule("Different Day")),
            "staff-closed": ([A], dict(A1_0=first + "R1"), dict(people=dict(T1=dict(availability={"0-8": "Unavailable"})))),
            "daily-limit": ([A, T], dict(A1_0=first + "R1", B1_0=second + "R1"), dict(people=dict(T1=dict(max=1)))),
            "travel": ([A, T], dict(A1_0=first + "R1", B1_0=second + "R2"),
                       dict(buildingTravel=[{"from": "B1", "to": "B2", "minutes": 30}])),
            "fixed-time": ([web(A, day="MONDAY", start="08:40", end="09:30", classroom="R1", fixedTime=True)],
                           dict(A1_0=second + "R1"), {}),
        }
        for code, (sections, moves, extra) in cases.items():
            with self.subTest(code):
                got = self.codes(sections, moves, **extra)
                self.assertEqual(got, set() if code == "clean" else {code})

    def test_rooms_with_opening_hours_type_and_turnover(self):
        A, B = sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2")
        one = place(workspace(3, [dict(room("R1", 40), web=dict(availability={"0-8": "Unavailable"}, gap=30))], [A, B]),
                    A1_0="MONDAY 08:40 09:30 R1", B1_0="MONDAY 09:40 10:30 R1")
        self.assertEqual({v.code for v in check_workspace(one, one)}, {"room-closed", "room-gap"})
        two = place(workspace(3, self.R, [A]), A1_0="MONDAY 08:40 09:30 R1")
        two["courses"][0]["classRequirements"] = "Laboratory"
        self.assertEqual({v.code for v in check_workspace(two, two)}, {"room-type"})

    def test_changed_input_missing_staff_and_false_metrics(self):
        A = sec("A 1-0", "A 1")
        spot = dict(A1_0="MONDAY 08:40 09:30 R1")
        self.assertIn("changed-input", self.codes([A], spot, tweak=lambda s: rows(s)["A 1-0"].update(demand=1)))
        self.assertIn("changed-input", self.codes([A], spot, tweak=lambda s: s["courses"][0]["sections"].clear()))
        self.assertIn("no-staff", self.codes([web(A, instructor="")], spot))
        self.assertIn("metrics", self.codes([A], spot, claimed=dict(sections=1, placed=0, unplaced=1)))

    def test_every_table_rule(self):
        tables = book(3, [room("R1", 40), room("LAB", 40, "lab")],
                      [sec("A 1-0", "A 1", dist="1+1"), sec("B 1-0", "B 1", staff="T2"), sec("A 1-L", "A 1", "lab", staff="T3", need="lab")],
                      academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")],
                      common_hours=[dict(day="Fri", slot=0)], order_required=[dict(course="A 1")],
                      instructor_unavailability=[dict(instructor="T2", day="Thu", slot=0)],
                      fixed_times=[dict(section="A 1-L", meeting=1, day="Wed", slot=1)])
        good = {("A 1-0", 1): ("Mon", 0, "R1"), ("A 1-0", 2): ("Tue", 0, "R1"), ("B 1-0", 1): ("Mon", 1, "R1"), ("A 1-L", 1): ("Wed", 1, "LAB")}

        def check(**change):
            spots = dict(good)
            for key, spot in change.items():
                spots[("A 1-0", 1) if key == "a1" else ("A 1-0", 2) if key == "a2" else ("B 1-0", 1) if key == "b" else ("A 1-L", 1)] = spot
            return {v.code for v in check_tables(tables, [dict(section=s, meeting=k, day=d, start_slot=h, room=r) for (s, k), (d, h, r) in spots.items() if d])}

        self.assertEqual(check(), set())
        self.assertIn("unplaced", check(b=("", 0, "")))
        self.assertIn("closed-hour", check(b=("Fri", 0, "R1")))
        self.assertIn("staff-closed", check(b=("Thu", 0, "R1")))
        self.assertIn("same-day", check(a2=("Mon", 2, "R1")))
        self.assertIn("block", check(b=("Mon", 0, "LAB")))
        self.assertIn("capacity", check(lab=("Wed", 1, "R1")))  # "no such room for it": seats or equipment
        self.assertIn("fixed-time", check(lab=("Wed", 2, "LAB")))
        self.assertIn("own-lecture", check(a2=("Wed", 1, "R1")))
        self.assertIn("order", check(a1=("Thu", 0, "R1"), a2=("Fri", 1, "R1")))
        self.assertIn("grid", check(b=("Mon", 3, "R1")))
        self.assertTrue(is_feasible(tables))
        self.assertGreaterEqual(best_objective(tables) + 1e-9, 0)
        self.assertGreater(objective(tables, [dict(section=s, meeting=k, day=d, start_slot=h, room=r) for (s, k), (d, h, r) in good.items()]), 0)


# Instances (by the reason written on them) that the website got wrong before December 2026.
FIXED = """
random-small:seed 0|random-small:seed 3|room closed except one hour (2 slots)|only room closed all week (1 slots)|two sections, room open one hour
Same Time rule|Different Day rule|Different Time rule|Same Day rule|Order rule|Order rule both ways|Same Time rule, one teacher
travel of 30 minutes|room needs 30 minutes between classes|room needs 30 minutes, two back-to-back hours
daily limit of one hour|daily limit, one teaching day|daily limit below the meeting length
two half-term courses share one hour|overlapping half-term courses|alternate-week labs share one hour|same-week labs in one hour
weekend grid only|needs the weekend|team-taught pool in one hour|two fixed times, one teacher|fixed on the weekend
block policy All-Pairs, one hour|block policy Lectures Only, one hour|block policy Multi-Section Choice, one hour
block policy All-Pairs, two hours for three|block policy All-Pairs keeps every section apart|joint course codes|joint course codes, one hour
""".replace("\n", "|").strip("|").split("|")


class RunsThatWentWrong(unittest.TestCase):
    def test_synthetic_instances_end_in_a_valid_timetable(self):
        pool = list(instances())
        todo = [i for i in pool if i["why"] in FIXED or f"{i['family']}:{i['why']}" in FIXED
                or i["family"] == "impossible" and i["why"].endswith(" 0")]
        self.assertGreater(len(todo), 45)
        for inst in todo:
            with self.subTest(inst["id"], why=inst["why"]):
                record = judge((inst, ENGINE, 8))
                self.assertEqual([n for n in record["notes"] if n["code"] != "wrong-solver"], [])

    def test_many_room_sizes_do_not_make_small_sections_unplaceable(self):
        # Ten rooms fit everybody, but the size limit kept only the eight smallest.
        state = workspace(1, [room(f"R{i}", 30 + i) for i in range(10)],
                          [sec(f"A{i} 1-0", f"A{i} 1", staff=f"T{i}") for i in range(10)], days=("Mon",))
        result = run(state)
        self.assertEqual(result["metrics"]["unplaced"], 0)
        self.assertEqual(check_workspace(state, result["candidate"]), [])

    def test_a_teacher_whose_hours_fit_exactly_loses_no_section(self):
        # Free: Monday 1-2, Tuesday 1 and Wednesday 1. A greedy guess puts A on Monday and Tuesday; B needs both Monday hours.
        closed = {f"{d}-{h}": "Unavailable" for d in range(5) for h in range(8, 12) if (d, h) not in ((0, 8), (0, 9), (1, 8), (2, 8))}
        state = workspace(4, [room("R1", 40)], [sec("A 1-0", "A 1", dist="1+1"), sec("B 1-0", "B 1", dist="2")],
                          people=dict(T1=dict(availability=closed)))
        self.assertEqual(run(state)["metrics"]["unplaced"], 0)

    def test_a_room_type_the_semester_does_not_define_is_ignored_like_everywhere_else(self):
        state = workspace(2, [room("LAB", 40, "lab"), room("R1", 60)], [sec("A 1-0", "A 1")])
        state["courses"][0]["classRequirements"] = "Classroom"
        result = run(state)
        self.assertEqual(result["violations"], [])
        self.assertEqual(rows(result["candidate"])["A 1-0"]["classroom"], "R1")

    def test_any_room_type_with_the_requested_equipment_will_do(self):
        state = workspace(2, [room("PC", 40, "lab")], [sec("A 1-0", "A 1", need="lab")])
        state["classroomTypes"].append(dict(name="Computer Laboratory"))
        state["classrooms"][0]["type"] = "Computer Laboratory"
        self.assertEqual(run(state)["metrics"]["placed"], 1)

    def test_equipment_other_than_lab_is_respected(self):
        state = workspace(2, [room("R1", 40), room("R2", 90)], [web(sec("A 1-0", "A 1"), equipment="projector")])
        state["classrooms"][1]["equipment"] = "projector;piano"
        result = run(state)
        self.assertEqual(result["violations"], [])
        self.assertEqual(rows(result["candidate"])["A 1-0"]["classroom"], "R2")

    def test_seat_margin_is_not_rounded_past_the_room(self):
        # 100 x 1.1 = 110.00000000000001 in floating point
        state = workspace(2, [room("R1", 110)], [sec("A 1-0", "A 1", size=100)])
        for engine in ("team", "builtin"):
            with self.subTest(engine):
                result = run(state, engine, capacityMargin=10)
                self.assertEqual((result["metrics"]["placed"], result["violations"]), (1, []))
                self.assertEqual(check_workspace(state, result["candidate"], capacity_margin=10), [])

    def test_a_locked_meeting_keeps_its_length_when_the_stored_block_count_is_stale(self):
        state = workspace(3, [room("R1", 40)], [web(sec("A 1-0", "A 1", dist="2"), day="MONDAY", start="08:40", end="09:30",
                                                     classroom="R1", fixedTime=True, blocks=2)])
        row = rows(run(state)["candidate"])["A 1-0"]
        self.assertEqual((row["day"], row["start"], row["end"]), ("MONDAY", "08:40", "09:30"))

    def test_the_website_checker_sees_a_moved_lock(self):
        lock = dict(day="SATURDAY", start="08:40", end="09:30", classroom="R1", fixedTime=True)
        state = workspace(3, [room("R1", 40)], [web(sec("A 1-0", "A 1"), **lock)], days=("Mon", "Sat"))
        self.assertEqual(verify_courses(state, {}, original=state), [])
        self.assertTrue(verify_courses(place(state, A1_0="MONDAY 08:40 09:30 R1"), {}, original=state))

    def test_a_lock_moved_after_the_import_is_the_lock_that_counts(self):
        tables = book(3, [room("R1", 40)], [sec("A 1-0", "A 1")], fixed_times=[dict(section="A 1-0", meeting=1, day="Mon", slot=0)])
        state = process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))["candidate"]
        rows(state)["A 1-0"].update(day="TUESDAY", start="09:40", end="10:30", classroom="R1")
        for engine in ("team", "builtin"):
            with self.subTest(engine):
                result = run(state, engine)
                self.assertEqual(result["violations"], [])
                self.assertEqual(rows(result["candidate"])["A 1-0"]["day"], "TUESDAY")

    def test_the_25th_section_of_a_course_can_solve_a_block(self):
        many = [sec(f"B 1-{i}", "B 1", staff=f"T{i + 2}") for i in range(25)]
        state = workspace(2, [room(f"R{i}", 40) for i in range(30)], [sec("A 1-0", "A 1"), *many], standardRules=[
            dict(name="r", type="Different Time", elements="A 1, B 1", enforcement="Hard", blockPolicy="Multi-Section Choice")])
        spots = {f"B1_{i}": f"MONDAY {'09:40 10:30' if i == 24 else '08:40 09:30'} R{i}" for i in range(25)}
        self.assertEqual(verify_courses(place(state, A1_0="MONDAY 08:40 09:30 R29", **spots)), [])

    def test_block_students_of_a_left_out_section_do_not_stop_the_run(self):
        seats = [dict(block="X", section=s, students=n) for s, n in (("A 1-0", 60), ("B 1-0", 20), ("B 1-1", 20), ("B 1-2", 20))]
        tables = book(4, [room("R1", 80)], [sec("A 1-0", "A 1", size=60), sec("B 1-0", "B 1", staff="T2"), sec("B 1-1", "B 1", staff="T3"),
                                            sec("B 1-2", "B 1", staff="T4", dist="5")],
                      academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")], block_enrollment=seats)
        state = process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))["candidate"]
        result = run(state)
        self.assertEqual((result["metrics"]["placed"], result["violations"]), (3, []))

    def test_an_expired_licence_falls_back_to_highs(self):
        expired = "# expired\nTYPE=ACADEMIC\nVERSION=14\nHOSTNAME=x\nHOSTID=0\nEXPIRATION=2020-01-01\nKEY=ABCDEFGH\nCKSUM=1\n"
        saved = {k: os.environ.get(k) for k in ("GRB_LICENSE_FILE", "TEAM_MODEL_SOLVER")}
        state = workspace(2, [room("R1", 40)], [sec("A 1-0", "A 1")])
        env, M._ENV = M._ENV, None
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "gurobi.lic")
            with open(path, "w") as f:
                f.write(expired)
            try:
                os.environ.update(GRB_LICENSE_FILE=path, TEAM_MODEL_SOLVER="auto")
                result = run(state)
            finally:
                M._ENV, M._LICENCE_NOTE = env, None
                for k, v in saved.items():
                    os.environ.pop(k, None) if v is None else os.environ.update({k: v})
        self.assertEqual((result["metrics"]["placed"], result["teamModel"]["solver"]), (1, "highs"))
        self.assertTrue(any("licence could not be used" in f for f in result["findings"]))

    def test_a_section_without_an_instructor_is_left_out_not_the_whole_run(self):
        # Only an assistant is listed: the workspace rules refuse meeting times without an instructor.
        state = workspace(2, [room("R1", 40)], [web(sec("A 1-0", "A 1"), instructor="", teachingAssistant="t1@x.invalid"), sec("B 1-0", "B 1")])
        for engine in ("team", "builtin"):
            with self.subTest(engine):
                got = rows(run(state, engine)["candidate"])
                self.assertEqual((bool(got["A 1-0"]["day"]), bool(got["B 1-0"]["day"])), (False, True))

    def test_superscript_digits_and_missing_equipment_do_not_crash(self):
        state = workspace(2, [room("R1", 40)], [web(sec("A 1-0", "A 1"), pattern="²", equipment=None, blocks=0)])
        for engine in ("team", "builtin"):
            with self.subTest(engine):
                self.assertEqual(run(state, engine)["violations"], [])

    @unittest.skipIf(ENGINE == "highs" or M.highs_needed(), "needs a full Gurobi licence")
    def test_a_run_out_of_time_still_returns_the_timetable_it_has(self):
        # Six two-hour sections for a room open two hours a day: one stays out. The real failure was a
        # large term (201201): proving that took all the time, and the run ended with an error.
        state = workspace(2, [room("R1", 30)], [sec(f"C{i} 1-0", f"C{i} 1", staff=f"T{i}", size=20, dist="2") for i in range(6)])
        solve, asked = M.solve, []

        def out_of_time(m, *args, **kwargs):
            if m.ModelName == "stage1_times" and not M.LEAVE_OUT:
                asked.append(m)
                return M.Solution("gurobi", M.GRB.TIME_LIMIT)
            return solve(m, *args, **kwargs)

        M.solve = out_of_time
        try:
            result = run(state)
        finally:
            M.solve = solve
        self.assertTrue(asked)
        self.assertEqual(result["metrics"]["placed"], 5)
        self.assertEqual(check_workspace(state, result["candidate"]), [])

    def test_the_import_keeps_every_room_request_and_reports_a_fourth_teacher(self):
        tables = book(2, [room("R1", 40), room("T1", 40, "teal")], [sec("A 1-0", "A 1", need="teal", staff="I1;I2;I3;I4")])
        done = process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))
        self.assertEqual(rows(done["candidate"])["A 1-0"]["equipment"], "teal")
        self.assertTrue(any("I4" in f for f in done["findings"]))
        self.assertEqual(rows(run(done["candidate"])["candidate"])["A 1-0"]["classroom"], "T1")


if __name__ == "__main__":
    unittest.main()
