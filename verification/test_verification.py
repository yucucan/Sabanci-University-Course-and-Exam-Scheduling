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
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model")]

import comet_sighted as M  # noqa: E402
from exact_oracle import best_objective, is_feasible  # noqa: E402
from feasibility_checker import check_kept, check_tables, check_workspace, objective  # noqa: E402
from fuzzing import refusal  # noqa: E402
from run_job import process  # noqa: E402
from run_synthetic import judge, workbook  # noqa: E402
from semester_check import verify_courses  # noqa: E402
from team_model import order_broken  # noqa: E402
from synthetic import SITE, book, instances, room, sec, web, workspace  # noqa: E402


def run(state, engine="team", seconds=10, **settings):
    return process(dict(kind="courses", state=deepcopy(state), settings=dict(dict(leaveOut=True) if engine == "team" else {}, **settings, engine=engine, seconds=seconds)))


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
        for name in ("feasibility_checker.py", "exact_oracle.py", "exam_checker.py", "quality.py"):
            with open(os.path.join(HERE, name), encoding="utf-8") as f:
                tree = ast.parse(f.read())
            used = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
            used |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
            called = {n.func.id for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
            self.assertLessEqual(used, set(sys.stdlib_module_names) | {"feasibility_checker"}, name)
            self.assertFalse(called & {"exec", "eval", "__import__"}, name)
            self.assertNotIn("importlib", used)

    def test_there_are_more_than_400_distinct_instances_of_every_kind(self):
        found = list(instances())
        self.assertGreaterEqual(len(found), 400)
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
                record = judge((inst, False, 8))
                self.assertEqual(record["notes"], [])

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

    def test_a_run_out_of_time_still_returns_the_timetable_it_has(self):
        # Six two-hour sections for a room open two hours a day: one stays out. The real failure was a
        # large term (201201): proving that took all the time, and the run ended with an error.
        state = workspace(2, [room("R1", 30)], [sec(f"C{i} 1-0", f"C{i} 1", staff=f"T{i}", size=20, dist="2") for i in range(6)])
        solve, asked = M.solve, []

        def out_of_time(m, *args, **kwargs):
            if m.ModelName == "stage1_times" and not M.LEAVE_OUT:
                asked.append(m)
                return M.Solution("highs", M.GRB.TIME_LIMIT)
            return solve(m, *args, **kwargs)

        M.solve = out_of_time
        try:
            result = run(state)
        finally:
            M.solve = solve
        self.assertTrue(asked)
        self.assertEqual(result["metrics"]["placed"], 5)
        self.assertEqual(check_workspace(state, result["candidate"]), [])

    def test_one_person_teaches_no_more_lectures_at_once_than_were_published(self):
        # Three hours a day: the three lectures fit one after another, but not all at once.
        rooms = [room(f"R{i}", 40) for i in range(3)]
        lectures = [sec(f"A 1-{i}", "A 1") for i in range(3)]
        at = dict(day="MONDAY", start="08:40", end="09:30")
        published = [web(x, **at, classroom=f"R{i}") if i < 2 else x for i, x in enumerate(lectures)]
        for hours, group, placed in ((1, lectures, 1), (1, published, 2), (2, published, 3)):
            state = workspace(hours, rooms, group, days=("Mon",))
            result = run(state, **SITE)
            self.assertEqual(check_workspace(state, result["candidate"], site_settings=True), [])
            self.assertEqual(result["metrics"]["placed"], placed)

    def test_the_website_check_counts_parallel_lectures_against_the_semester_the_run_started_from(self):
        from semester_check import verify_courses

        lectures = [sec(f"A 1-{i}", "A 1") for i in range(2)]
        before = workspace(1, [room(f"R{i}", 40) for i in range(2)], lectures, days=("Mon",))
        after = place(before, A1_0="MONDAY 08:40 09:30 R0", A1_1="MONDAY 08:40 09:30 R1")
        self.assertTrue(any("multiplicity" in e for e in verify_courses(after, SITE, before)))

    def test_switching_the_block_rule_off_reaches_the_team_model(self):
        for policy in ({}, dict(X="All-Pairs")):
            state = workspace(1, [room(f"R{i}", 40) for i in range(2)], [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2")], days=("Mon",))
            state["modelInputs"] = dict(course=dict(blockPolicies=policy, tables=dict(
                academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")])))
            self.assertEqual(run(state)["metrics"]["placed"], 1)
            result = run(state, relaxations=dict(academicBlocks="soft"))
            self.assertEqual((result["metrics"]["placed"], result["violations"]), (2, []))

    def test_a_grading_limit_without_a_due_date_does_not_stop_the_finals(self):
        from synthetic import exam, exam_term, period

        state = exam_term([room("R1", 40)], [exam("A 1", 40, assistantCount=1)], [period("2027-01-04")], inputs=dict(maxGradingLoad=10))
        result = process(dict(kind="exams", state=state, settings=dict(seconds=2)))
        self.assertEqual((result["metrics"]["placed"], result["violations"]), (1, []))

    def test_a_group_of_the_rules_page_keeps_a_free_choice_for_its_students(self):
        rooms = [room(f"R{i}", 40) for i in range(3)]
        rule = [dict(name="Year 1", type="Different Time", elements="A 1, B 1", enforcement="Hard", importance=50, blockPolicy="Multi-Section Choice")]
        classes = [sec("A 1-0", "A 1", size=30), sec("B 1-0", "B 1", staff="T2"), sec("B 1-1", "B 1", staff="T3")]
        only = lambda day: dict(availability={f"{d}-{h}": "Unavailable" for d in range(5) for h in range(8, 11) if (d, h) != (day, 8)})
        for people in ({}, dict(T1=only(0))):
            state = workspace(3, rooms, classes, standardRules=rule, people=people)
            if people:  # both sections of B stand where A has to go
                state = place(state, B1_0="MONDAY 08:40 09:30 R0", B1_1="MONDAY 08:40 09:30 R1")
            for engine in ("team", "builtin"):
                result = run(state, engine, seconds=5)
                self.assertEqual((result["metrics"]["placed"], result["violations"]), (3, []), engine)
                self.assertEqual(check_workspace(state, result["candidate"]), [], engine)
        # Three courses with a choice each, in one hour: the sections that break the rule are left out.
        many = [sec(f"{c} 1-{i}", f"{c} 1", staff=f"T{c}{i}") for c in "AB" for i in range(2)]
        state = workspace(1, [*rooms, room("R3", 40)], many, days=("Mon",), standardRules=rule)
        for engine in ("team", "builtin"):
            result = run(state, engine, seconds=5)
            self.assertEqual((result["violations"], result["metrics"]["placed"]), ([], 2), engine)

    def test_a_group_of_courses_from_different_halves_of_the_term_may_share_an_hour(self):
        halves = dict(fromDate="2026-09-28", toDate="2026-11-15"), dict(fromDate="2026-11-16", toDate="2027-01-10")
        rule = [dict(name="Year 1", type="Different Time", elements="A 1, B 1", enforcement="Hard", importance=50, blockPolicy="Multi-Section Choice")]
        state = workspace(1, [room("R0", 40), room("R1", 40)], [web(sec("A 1-0", "A 1"), **halves[0]), web(sec("B 1-0", "B 1", staff="T2"), **halves[1])],
                          days=("Mon",), standardRules=rule)
        result = run(state)
        self.assertEqual((result["violations"], result["metrics"]["placed"]), ([], 2))

    def test_filling_the_gaps_never_costs_a_placed_class_its_place_or_room(self):
        mon = lambda x, end, where="R1": web(x, day="MONDAY", start="08:40", end=end, classroom=where)
        long = mon(sec("A 1-0", "A 1", dist="3", staff="T9"), "11:30")
        small = [sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}") for c in "BCD"]
        state = workspace(3, [room("R1", 40)], [long, *small], days=("Mon",))
        for mode in ("fill", "fix"):
            result = run(state, seconds=20, keep=mode, **SITE)
            self.assertEqual(rows(result["candidate"])["A 1-0"]["day"], "MONDAY", mode)
        # The large room is taken by a class that a small room would hold.
        state = workspace(1, [room("R1", 40), room("R2", 20)], [mon(sec("A 1-0", "A 1"), "09:30"), sec("B 1-0", "B 1", staff="T2", size=40)], days=("Mon",))
        result = run(state, seconds=20, keep="fill", **SITE)
        self.assertEqual(check_kept(state, result["candidate"]), [])
        self.assertEqual(run(state, seconds=20, keep="fix", **SITE)["metrics"]["placed"], 2)

    def test_a_run_that_keeps_the_timetable_leaves_unfinished_classes_as_they_are(self):
        mon = dict(day="MONDAY", start="08:40", end="09:30", classroom="R0")
        nobody = web(sec("A 1-0", "A 1"), instructor="", **mon)
        state = workspace(3, [room("R0", 40)], [nobody, sec("B 1-0", "B 1", staff="T2")])
        result = run(state, "builtin", keep="fill")
        self.assertEqual(rows(result["candidate"])["A 1-0"]["day"], "MONDAY")
        self.assertEqual((result["violations"], rows(result["candidate"])["B 1-0"]["day"] != ""), ([], True))
        # One of its two meetings has no place: the other one keeps its own.
        away = dict(T1=dict(availability={f"{d}-{h}": "Unavailable" for d in range(1, 5) for h in (8, 9)}))
        state = workspace(2, [room("R0", 40)], [sec("A 1-0", "A 1", dist="1+1")], people=away)
        rows(state)["A 1-0"].update(mon)
        result = run(state, "builtin", keep="fill")
        self.assertEqual((rows(result["candidate"])["A 1-0"]["day"], result["violations"]), ("MONDAY", []))

    def test_a_block_conflict_between_courses_is_solved_by_moving_a_class(self):
        spots = [web(sec(n, n[:3], staff=t), day="MONDAY", start="08:40", end="09:30", classroom=r)
                 for n, t, r in (("A 1-0", "T1", "R0"), ("B 1-0", "T2", "R1"), ("B 1-1", "T3", "R2"))]
        block = dict(course=dict(tables=dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")])))
        group = [dict(name="Year 1", type="Different Time", elements="A 1, B 1", enforcement="Hard", importance=50, blockPolicy="Multi-Section Choice")]
        for extra in (dict(modelInputs=block), dict(standardRules=group)):
            state = workspace(3, [room(f"R{i}", 40) for i in range(3)], spots, **extra)
            result = run(state, "builtin", keep="fix")
            self.assertEqual((result["metrics"]["placed"], result["violations"]), (3, []))

    def test_many_conflicts_are_found_in_a_few_checks(self):
        import keep_places

        spots = [web(sec(f"C{i} 1-0", f"C{i} 1", staff=f"T{i // 2}"), day=("MONDAY", "TUESDAY", "WEDNESDAY")[i // 20], start="08:40", end="09:30",
                     classroom=f"R{i % 20}") for i in range(60)]
        state = workspace(3, [room(f"R{i}", 40) for i in range(20)], spots)
        checks, real = [], keep_places.verify_courses
        keep_places.verify_courses = lambda *a, **k: checks.append(1) or real(*a, **k)
        try:
            self.assertEqual(len(keep_places.in_conflict(state, {})), 30)
        finally:
            keep_places.verify_courses = real
        self.assertLessEqual(len(checks), 4)

    def test_an_exam_without_a_grading_load_is_placed(self):
        from synthetic import exam, exam_term, period

        for load in (None, ""):
            state = exam_term([room("R1", 40)], [exam("A 1", 40, gradingLoad=load)], [period("2027-01-04")])
            self.assertEqual(process(dict(kind="exams", state=state, settings=dict(seconds=2)))["metrics"]["placed"], 1)

    def test_a_run_whose_time_goes_into_building_the_model_still_returns_a_timetable(self):
        # Semesters 200902 and 201202 in 60 seconds: 25 for each of two builds, nothing left to solve.
        state = workspace(2, [room("R0", 40)], [sec(f"{c} 1-0", f"{c} 1") for c in "ABC"], days=("Mon",))
        solve, stages = M.solve, []

        def out_of_time(m, *args, **kwargs):
            stages.append((m.ModelName, M.LEAVE_OUT))
            if not m.ModelName.startswith("stage1"):
                return solve(m, *args, **kwargs)
            if M.LEAVE_OUT:
                M.BUILD_SECONDS = 1e6
                return M.Solution("highs", M.GRB.TIME_LIMIT)
            return M.Solution("highs", M.GRB.INFEASIBLE)

        M.solve = out_of_time
        try:
            result = run(state, seconds=20)
        finally:
            M.solve = solve
        self.assertEqual((result["metrics"]["placed"], check_workspace(state, result["candidate"])), (2, []))
        self.assertEqual([s for s in stages if s[0].startswith("stage1")][-1][1], True, "built once more without the time for it")

    def test_an_incomplete_start_of_a_large_term_is_noticed_before_the_model_is_built(self):
        block = dict(course=dict(tables=dict(academic_blocks=[dict(block="X", course=f"{c} 1") for c in "ABC"])))
        state = workspace(2, [room(f"R{i}", 40) for i in range(3)], [web(sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}"), day="MONDAY", start="08:40", end="09:30", classroom=f"R{i}")
                                                                            for i, c in enumerate("ABC")], days=("Mon",), modelInputs=block)
        limit, solve, stages = M.REPAIR_MAX_VARS, M.solve, []
        M.REPAIR_MAX_VARS = 0
        M.solve = lambda m, *a, **k: stages.append((m.ModelName, M.LEAVE_OUT)) or solve(m, *a, **k)
        built, model = [], M.gp.Model
        M.gp.Model = lambda name, **k: built.append((name, M.LEAVE_OUT)) or model(name, **k)
        try:
            result = run(state, seconds=20)
        finally:
            M.REPAIR_MAX_VARS, M.solve, M.gp.Model = limit, solve, model
        self.assertEqual(result["metrics"]["placed"], 2)
        self.assertEqual([x for x in built if x[0] == "stage1_times"], [("stage1_times", True), ("stage1_times", False)])

    def test_one_choice_of_a_group_stays_free_although_other_places_cost_less(self):
        # Two sections of each of three courses. In the first two hours any two of the courses can be taken
        # together, but not all three; the third hour costs a little. The model did not plan this rule, and
        # its sections were taken out afterwards.
        classes = [sec(f"{c} 1-{i}", f"{c} 1", staff=f"T{c}{i}") for c in "ABC" for i in range(2)]
        rule = dict(name="Year 1", type="Different Time", elements="A 1, B 1, C 1", enforcement="Hard", importance=50, blockPolicy="Multi-Section Choice")
        dear = dict(course=dict(tables=dict(instructor_preferences=[dict(instructor=f"T{c}{i}", day="Mon", slot=2, penalty=5) for c in "ABC" for i in range(2)])))
        state = workspace(3, [room(f"R{i}", 40) for i in range(6)], classes, days=("Mon",), standardRules=[rule], modelInputs=dear)
        result = run(state)
        self.assertEqual((result["metrics"]["placed"], result["teamModel"]["keptFromBuiltin"], check_workspace(state, result["candidate"])), (6, [], []))

    def test_clash_weights_the_team_model_cannot_use_are_named(self):
        weights = dict(course=dict(tables={}, clashWeights=[dict(courseA="A 1", courseB="B 1", weight=80), dict(courseA="A 1", courseB="C 1", weight=80)]))
        classes = [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2"), sec("B 1-1", "B 1", staff="T3"), sec("C 1-0", "C 1", staff="T4")]
        result = run(workspace(3, [room("R0", 40)], classes, modelInputs=weights))
        self.assertEqual([f for f in result["findings"] if f.startswith("Clash weights")],
                         ["Clash weights have no effect in the team model where a course has several lectures: A 1 and B 1"])

    def test_without_the_setting_a_block_that_cannot_fit_stops_the_run_and_names_the_rule(self):
        # Two courses of one block, each with a two-hour lecture on a day that has two hours.
        lectures = [web(sec(f"{c}-0", c, staff=f"T{i}", dist="2"), day="MONDAY", start="08:40", end="10:30", classroom=f"R{i}", fixedTime=True)
                    for i, c in enumerate(("A 1", "B 1"))]
        state = workspace(2, [room("R0", 40), room("R1", 40)], lectures)
        state["modelInputs"] = {"course": {"tables": {"academic_blocks": [dict(block="P", course=c) for c in ("A 1", "B 1")]}}}
        with self.assertRaisesRegex(ValueError, r"block\[P.*Leave out sections that do not fit"):
            run(state, leaveOut=False)
        result = run(state)
        self.assertEqual((result["metrics"]["placed"], check_workspace(state, result["candidate"])), (1, []))

    def test_the_import_keeps_every_room_request_and_reports_a_fourth_teacher(self):
        tables = book(2, [room("R1", 40), room("T1", 40, "teal")], [sec("A 1-0", "A 1", need="teal", staff="I1;I2;I3;I4")])
        done = process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))
        self.assertEqual(rows(done["candidate"])["A 1-0"]["equipment"], "teal")
        self.assertTrue(any("I4" in f for f in done["findings"]))
        self.assertEqual(rows(run(done["candidate"])["candidate"])["A 1-0"]["classroom"], "T1")


def on(hour, code="R1", day="MONDAY", length=1):
    return dict(day=day, start=f"{hour:02d}:40", end=f"{hour + length:02d}:30", classroom=code)


def only_at(*hours):
    return dict(availability={f"{d}-{h}": "Unavailable" for d in range(5) for h in range(8, 14) if h not in hours})


class Review2026(unittest.TestCase):
    """Bugs confirmed in the review of December 23, 2026, each with the smallest semester that shows it."""

    HALVES = (dict(fromDate="2026-09-28", toDate="2026-11-15"), dict(fromDate="2026-11-16", toDate="2027-01-10"))

    def without_time(self, state, small=False, **settings):
        """A run in which the model that may leave sections out gets no time at all."""
        solve, limit = M.solve, M.REPAIR_MAX_VARS
        M.solve = lambda m, *a, **k: M.Solution("highs", M.GRB.TIME_LIMIT) if M.LEAVE_OUT and m.ModelName.startswith("stage1") else solve(m, *a, **k)
        if small:
            M.REPAIR_MAX_VARS = 0
        try:
            return run(state, seconds=20, **settings)
        finally:
            M.solve, M.REPAIR_MAX_VARS = solve, limit

    def test_seats_of_a_section_that_is_left_out_do_not_count(self):
        counts = [dict(block="X", section=s, students=10) for s in ("A 1-1", "A 1-2", "B 1-1", "B 1-2")]
        tables = dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")], block_enrollment=counts)
        state = workspace(2, [room(f"R{i}", 40) for i in range(3)], [
            sec("A 1-1", "A 1", staff="TA"), sec("A 1-2", "A 1", staff="TC"), sec("B 1-1", "B 1", staff="TB1"), sec("B 1-2", "B 1", staff="TB2"),
            web(sec("C 1-0", "C 1", staff="TC"), **on(9, "R0"), fixedTime=True)], days=("Mon",),
            people=dict(TC=only_at(9), TB1=only_at(8), TB2=only_at(9)), modelInputs=dict(course=dict(tables=tables)))
        got = {n: r["start"] for n, r in rows(run(state, seconds=20)["candidate"]).items()}
        for b in ("B 1-1", "B 1-2"):  # its ten block students need ten seats of course A at another hour
            if got[b]:
                self.assertTrue(any(got[a] and got[a] != got[b] for a in ("A 1-1", "A 1-2")) or not (got["A 1-1"] or got["A 1-2"]), got)

    def test_classes_of_different_halves_do_not_disturb_the_start(self):
        state = workspace(1, [room(f"R{i}", 40) for i in range(3)], [
            web(sec("A 1-0", "A 1", staff="TA"), **on(8, "R0"), **self.HALVES[0]), web(sec("B 1-0", "B 1", staff="TB"), **on(8, "R1"), **self.HALVES[1]),
            web(sec("C 1-0", "C 1", staff="TA;TB"), **on(8, "R2"))], days=("Mon",),
            modelInputs=dict(course=dict(tables=dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")]))))
        limit, M.REPAIR_MAX_VARS = M.REPAIR_MAX_VARS, 0
        try:
            result = run(state, seconds=20)
        finally:
            M.REPAIR_MAX_VARS = limit
        self.assertEqual(result["metrics"]["placed"], 2)
        self.assertTrue(result["teamModel"]["blocksFeasible"])

    def test_a_start_used_as_the_result_keeps_the_time_between_classes(self):
        state = workspace(2, [dict(room("R1", 40), web=dict(gap=30))], [web(sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}"), **on(h)) for c, h in (("A", 8), ("B", 9))], days=("Mon",))
        result = self.without_time(state)
        self.assertEqual((result["metrics"]["placed"], result["violations"]), (1, []))
        self.assertIn("time ran out", result["teamModel"]["leftOut"][0]["reason"])

    def test_a_start_used_as_the_result_follows_the_rules_page_and_the_daily_limit(self):
        two = [web(sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}"), **on(h)) for c, h in (("A", 8), ("B", 9))]
        rule = dict(standardRules=[dict(name="r", type="Different Day", elements="A 1, B 1")])
        same = [web(sec(f"{c} 1-0", f"{c} 1"), **on(h)) for c, h in (("A", 8), ("B", 9))]
        for state in (workspace(2, [room("R1", 40)], two, days=("Mon",), **rule), workspace(2, [room("R1", 40)], same, days=("Mon",), people=dict(T1=dict(max=1)))):
            result = self.without_time(state)
            self.assertEqual((result["metrics"]["placed"], result["violations"]), (1, []))
            self.assertIn("time ran out", result["teamModel"]["leftOut"][0]["reason"])

    def test_the_daily_limit_counts_only_classes_of_the_same_weeks(self):
        state = workspace(2, [room("R0", 40), room("R1", 40)], [web(sec("A 1-0", "A 1"), **on(8, "R0"), **self.HALVES[0]),
                                                               web(sec("B 1-0", "B 1"), **on(9, "R1"), **self.HALVES[1])], days=("Mon",), people=dict(T1=dict(max=1)))
        self.assertEqual(check_workspace(state, state), [])
        self.assertEqual(run(state, seconds=20, leaveOut=False)["metrics"]["placed"], 2)

    def test_a_block_check_without_an_answer_is_not_a_no(self):
        state = workspace(2, [room("R0", 40), room("R1", 40)], [sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}") for c in "AB"], days=("Mon",),
                          modelInputs=dict(course=dict(tables=dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")]))))
        solve = M.solve
        M.solve = lambda m, *a, **k: M.Solution("highs", M.GRB.TIME_LIMIT) if m.ModelName.startswith("blockcheck") else solve(m, *a, **k)
        try:
            self.assertFalse([f for f in run(state, seconds=20)["findings"] if "block check" in f])
        finally:
            M.solve = solve

    def test_a_run_that_keeps_the_timetable_follows_the_lecture_first_rule(self):
        state = workspace(2, [room("R0", 40)], [web(sec("A 1-0", "A 1", staff="TA"), **on(9, "R0")), sec("A 1-L", "A 1", "lab", staff="TB")], days=("Mon",),
                          people=dict(TA=only_at(9)), modelInputs=dict(course=dict(tables=dict(order_required=[dict(course="A 1")]))))
        for keep in ("fill", "fix"):
            with self.subTest(keep):
                result = run(state, seconds=20, keep=keep)
                self.assertEqual(result["metrics"]["placed"], 1)
                self.assertEqual(check_workspace(state, result["candidate"], claimed=result["metrics"], team=True), [])

    def test_the_checker_knows_the_lecture_first_rule(self):
        state = workspace(2, [room("R0", 40)], [web(sec("A 1-0", "A 1", staff="TA"), **on(9, "R0")), web(sec("A 1-L", "A 1", "lab", staff="TB"), **on(8, "R0"))],
                          days=("Mon",), modelInputs=dict(course=dict(tables=dict(order_required=[dict(course="A 1")]))))
        self.assertEqual([v.code for v in check_workspace(state, state, team=True)], ["order"])
        self.assertEqual(check_workspace(state, state), [])

    def test_no_final_exam_after_the_day_the_grades_are_due(self):
        # Found by test_fuzz.py: neither the search nor the website's checker minded.
        from exam_checker import check_exams
        from semester_check import verify_exams
        from synthetic import exam, exam_term, period

        state = exam_term([room("R1", 40)], [exam("A 1")], [period("2027-01-05")], inputs=dict(gradingDeadline="2027-01-04"))
        late = deepcopy(state)
        late["exams"][0].update(date="2027-01-05", start="09:00", end="11:00", classroom="R1")
        self.assertTrue(check_exams(state, late, {}))
        self.assertTrue(verify_exams(late, {}))
        self.assertEqual(process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=1)))["metrics"]["placed"], 0)
        same_day = dict(state, modelInputs=dict(exam=dict(gradingDeadline="2027-01-05")))
        self.assertEqual(process(dict(kind="exams", state=deepcopy(same_day), settings=dict(seconds=1)))["metrics"]["placed"], 1)

    def test_an_exam_outside_its_period_does_not_stop_the_other_exams(self):
        # Found by test_fuzz.py: the periods were changed after the exam had its place.
        from exam_checker import check_exams
        from synthetic import exam, exam_term, period

        state = exam_term([room("R1", 40)], [exam("A 1", date="2027-01-04", start="09:00", end="11:00", classroom="R1"), exam("B 1")], [period("2027-01-05")])
        result = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=1)))
        self.assertEqual((result["metrics"]["placed"], result["violations"]), (2, []))
        self.assertIn("Already so before this run: A 1 is outside its allowed period", result["findings"])
        self.assertEqual(check_exams(state, result["candidate"], {}, result["metrics"]), [])
        again = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=1, reschedule=True)))["candidate"]
        self.assertEqual(check_exams(state, again, dict(reschedule=True)), [])


class OlderChecker(unittest.TestCase):
    """What the independent checker judged and feasibility_checker.py or exam_checker.py did not."""

    def test_the_most_exams_of_a_group_on_a_day_is_the_universitys_number(self):
        from exam_checker import check_exams
        from synthetic import exam, exam_term, period

        for limit, allowed in ((1, False), (2, True)):
            before = exam_term([room("R1", 40)], [exam("A 1", confirmedGroups="G"), exam("B 1", confirmedGroups="G")], [period("2027-01-05", "09:00", "15:00")])
            before["modelInputs"]["university"] = dict(rules=dict(exams_per_group_per_day=limit))
            after = deepcopy(before)
            for e, (a, b) in zip(after["exams"], (("09:00", "11:00"), ("12:00", "14:00"))):
                e.update(date="2027-01-05", start=a, end=b, classroom="R1")
            self.assertEqual([v.code for v in check_exams(before, after, {})], [] if allowed else ["exam-daily"])

    def test_a_run_that_ignores_closed_hours_may_use_them(self):
        from exam_checker import check_exams
        from synthetic import exam, exam_term, period

        before = exam_term([room("R1", 40)], [exam("A 1")], [period("2027-01-05")])
        before["classrooms"][0]["availability"] = {"1-9": "Unavailable"}
        after = deepcopy(before)
        after["exams"][0].update(date="2027-01-05", start="09:00", end="11:00", classroom="R1")
        self.assertEqual([v.code for v in check_exams(before, after, {})], ["exam-room-closed"])
        self.assertEqual(check_exams(before, after, dict(ignoreUnavailability=True)), [])

    def test_a_lab_keeps_clear_of_its_linked_lecture_in_another_course(self):
        at = lambda hour, code: dict(day="MONDAY", start=f"{hour:02d}:40", end=f"{hour + 1}:30", classroom=code)
        for hour, codes in ((9, ["own-lecture"]), (10, [])):
            state = workspace(4, [room("R1", 40), room("R2", 40)], [web(sec("A 1.1", "A 1", "lecture", "I1", 10), **at(9, "R1")),
                                                                  web(sec("B 1.L", "B 1", "lab", "I2", 10), linkedSection="A 1.1", **at(hour, "R2"))])
            self.assertEqual([v.code for v in check_workspace(state, state)], codes)

    def test_before_and_after_count_from_the_first_day_of_the_universitys_week(self):
        at = lambda day: dict(day=day, start="09:40", end="10:30", classroom="R1")
        state = workspace(1, [room("R1", 40)], [web(sec("A 1.1", "A 1", "lecture", "I1", 10), **at("SUNDAY")), web(sec("B 1.1", "B 1", "lecture", "I2", 10), **at("MONDAY"))])
        state["timeStructure"] = [dict(day=d, start="09:40", end="10:30") for d in ("Sunday", "Monday")]
        state["orderRules"] = [dict(name="first A", before="A 1", after="B 1", enforcement="Hard")]
        self.assertEqual([v.code for v in check_workspace(state, state)], ["rule"])
        state.setdefault("modelInputs", {})["university"] = dict(days=["Sunday", "Monday"])
        self.assertEqual(check_workspace(state, state), [])


class MergedResults(unittest.TestCase):
    """check_merge.py: a clash that reads like one the semester already had is still a new one."""

    def test_two_classes_that_clash_again_elsewhere(self):
        from check_merge import new_conflicts

        A, B = sec("A 1-0", "A 1", staff="TA", dist="2"), sec("B 1-0", "B 1", staff="TB")
        now = workspace(4, [room("R1", 40)], [web(A, **on(8, length=2)), web(B, **on(9))], days=("Mon",))
        merged = workspace(4, [room("R1", 40)], [web(A, **on(9, length=2)), web(B, **on(9))], days=("Mon",))
        self.assertTrue(new_conflicts("courses", merged, now, {}))
        self.assertEqual(new_conflicts("courses", now, now, {}), [])

    def test_the_midterms_of_an_exam_workbook(self):
        import base64
        import datetime as dt
        import io

        from openpyxl import Workbook
        from workbooks import import_book

        def read(state, **changed):
            sheets = dict(exams=[dict(exam="A 1", students=20, hours=2, grading_load=0, teaching_assistants=1)],
                          exam_rooms=[dict(room="R1", capacity=30, capacity_source="list")], exam_slots=[dict(date="2027-01-04", weekday="Mon", start="09:00")],
                          shared_students=[dict(exam_a="A 1", exam_b="B 2", shared_students=5)], model_schedule=[dict(exam="A 1", date="2027-01-04", start="09:00", rooms="R1", students=20)],
                          comparison=[dict(schedule="x")], real_2025_schedule=[dict(course="A 1")], weights=[dict(name="same_day", weight=1)],
                          midterms=[dict(exam="A 1", number=1, students=20, hours=1.5, teaching_assistants=2), dict(exam="A 1", number=2, students=20, hours=1, teaching_assistants=2),
                                    dict(exam="B 2", number=None, students=9, hours=1, teaching_assistants=None)],
                          midterm_slots=[dict(date=dt.date(2026, 11, 2), start=dt.time(8, 40), end="19:30")])
            sheets.update(changed)
            book, out = Workbook(), io.BytesIO()
            book.remove(book.active)
            for name, rows in sheets.items():
                sheet = book.create_sheet(name)
                sheet.append(list(rows[0]))
                for row in rows:
                    sheet.append(list(row.values()))
            book.save(out)
            return import_book(state, base64.b64encode(out.getvalue()).decode())["candidate"]

        got = read(workspace(1, [room("R1", 30)], []))
        self.assertEqual([(e["type"], e["course"], e.get("number"), e["duration"]) for e in got["exams"]],
                         [("Final", "A 1", None, 120), ("Midterm", "A 1", 1, 90), ("Midterm", "A 1", 2, 60), ("Midterm", "B 2", 1, 60)])
        self.assertEqual([w for w in got["examWindows"] if w["type"] == "Midterm"], [dict(type="Midterm", date="2026-11-02", start="08:40", end="19:30")])
        # The same exams again: each finds its own record, and one with a place keeps it with its new length.
        got["exams"][1].update(date="2026-11-02", start="09:00", end="10:30", classroom="R1", extraRooms=[], roomDetails=[])
        again = read(got, midterms=[dict(exam="A 1", number=1, students=25, hours=2, teaching_assistants=2), dict(exam="B 2", number=1, students=9, hours=1, teaching_assistants=0)])
        self.assertEqual(len(again["exams"]), 4)
        self.assertEqual((again["exams"][1]["demand"], again["exams"][1]["end"], again["exams"][0]["demand"]), (25, "11:00", 20))
        for sheet, rows in dict(midterms=[dict(exam="A 1", number=1, students=20, hours=1, teaching_assistants=0)] * 2,
                                midterm_slots=[dict(date="2026-11-02", start="19:30", end="08:40")]).items():
            with self.subTest(sheet), self.assertRaisesRegex(ValueError, f"^{sheet} row [23]: invalid or duplicate"):
                read(workspace(1, [room("R1", 30)], []), **{sheet: rows})

    def test_an_exam_that_meets_another_class_on_its_new_day(self):
        from check_merge import new_conflicts
        from synthetic import exam, exam_term, period

        def state(date):
            s = exam_term([room("R1", 40)], [exam("Q 1", minutes=60, date=date, start="09:00", end="10:00", classroom="R1")], [period("2027-01-04"), period("2027-01-05")],
                          sections=[web(sec("A 1-0", "A 1", staff="TA"), **on(8)), web(sec("B 1-0", "B 1", staff="TB"), **on(8, day="TUESDAY"))])
            return s

        self.assertTrue(new_conflicts("exams", state("2027-01-05"), state("2027-01-04"), {}))
        self.assertEqual(new_conflicts("exams", state("2027-01-04"), state("2027-01-04"), {}), [])


class SecondReview2026(unittest.TestCase):
    """What the score sweep and a second reviewer found on 23 December 2026."""

    def test_a_poor_answer_at_the_end_of_the_time_does_not_replace_a_good_start(self):
        # Fall 2026: 645 of 786 classes were left out, although the start had nearly all of them.
        state = workspace(2, [room("R0", 40)], [sec(f"{c} 1-0", f"{c} 1") for c in "ABC"], days=("Mon",))
        solve, left = M.solve, []

        def hurried(m, *args, **kwargs):
            if not m.ModelName.startswith("stage1"):
                return solve(m, *args, **kwargs)
            if M.LEAVE_OUT:
                return M.Solution("highs", M.GRB.TIME_LIMIT, values=lambda v: float(v.VarName.startswith("out")), obj=3.0, gap=1.0)
            return M.Solution("highs", M.GRB.INFEASIBLE) if not left else solve(m, *args, **kwargs)

        stage1 = M.solve_stage1

        def watched(D):
            try:
                return stage1(D)
            except M.LeftOut as best:
                left.append(len(best.sections))
                raise

        with mock.patch.object(M, "solve", hurried), mock.patch.object(M, "solve_stage1", watched):
            result = run(state, seconds=30)
        self.assertEqual((left, result["metrics"]["placed"], check_workspace(state, result["candidate"])), ([1], 2, []))

    LECTURE_FIRST = dict(course=dict(tables=dict(order_required=[dict(course="A 1")])))

    def test_the_lecture_first_rule_is_not_for_discussions(self):
        state = workspace(2, [room("R0", 40)], [web(sec("A 1-0", "A 1", staff="TA"), **on(9, "R0")), web(sec("A 1-D", "A 1", "discussion", staff="TB"), **on(8, "R0"))],
                          days=("Mon",), modelInputs=self.LECTURE_FIRST)
        self.assertEqual((check_workspace(state, state, team=True), order_broken(state)), ([], set()))

    def test_a_clash_weight_that_is_not_a_number_from_0_to_100_does_not_stop_a_run(self):
        classes = [sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}") for c in "AB"]
        for weight in (None, "", "80", 0.5, 500, -3, True):
            inputs = dict(course=dict(tables={}, clashWeights=[dict(courseA="A 1", courseB="B 1", weight=weight)]))
            with self.subTest(weight):
                self.assertEqual(run(workspace(2, [room("R0", 40), room("R1", 40)], classes, modelInputs=inputs))["metrics"]["placed"], 2)

    def test_a_class_with_more_empty_meetings_than_its_pattern_is_planned(self):
        state = workspace(3, [room("R0", 40)], [sec("A 1-0", "A 1", dist="1+1")])
        row = rows(state)["A 1-0"]
        for m in (row, *row["additionalMeetings"]):
            m.pop("blocks", None)
        row["additionalMeetings"].append(dict(row["additionalMeetings"][0]))
        for engine in ("builtin", "team"):
            with self.subTest(engine):
                result = run(state, engine)
                self.assertEqual((result["metrics"]["placed"], result["violations"]), (1, []))

    def test_a_block_that_is_off_has_no_seat_rule(self):
        block = [dict(block="X", course=c) for c in ("A 1", "B 1")]
        classes = [web(sec("A 1-0", "A 1", staff="TA"), **on(8, "R0")), web(sec("B 1-0", "B 1", staff="TB"), **on(8, "R1")), web(sec("B 1-1", "B 1", staff="TC"), **on(8, "R2"))]
        for policy, broken in (("Multi-Section Choice", True), ("Off", False), ("Soft (Weighted)", False)):
            state = workspace(2, [room(f"R{i}", 40) for i in range(3)], classes, days=("Mon",),
                              modelInputs=dict(course=dict(tables=dict(academic_blocks=block), blockPolicies=dict(X=policy))))
            with self.subTest(policy):
                self.assertEqual("block-seats" in {v.code for v in check_workspace(state, state, team=True)}, broken)

    def test_a_run_that_keeps_the_timetable_says_which_planner_made_it(self):
        # The merge check after later edits follows these settings.
        state = workspace(2, [room("R0", 40)], [sec("A 1-0", "A 1")], days=("Mon",))
        from keep_places import keep_run
        from run_job import solve_once
        import time

        def first_pass_fails(kind, s, settings, a, b):
            out = solve_once(kind, s, settings, a, b)
            if settings.get("engine") != "team":
                result = out[0]
                for r in rows(result["candidate"]).values():
                    r.update(day="", start="", end="", classroom="")
                result["metrics"].update(placed=0, unplaced=1)
                result["metrics"]["sections"] = 2
            return out

        settings = dict(engine="team", keep="fix", leaveOut=True, seconds=30, relaxations=dict(academicBlocks="strict"))
        result, used, errors = keep_run(state, settings, time.monotonic(), 30, first_pass_fails)
        self.assertEqual((result["metrics"]["placed"], errors, used.get("engine"), used["relaxations"]["academicBlocks"]), (1, [], "team", "lectures_single"))

    def test_a_run_that_keeps_the_timetable_leaves_seats_for_the_students_of_a_block(self):
        # All 20 students of A need B at another hour, and the first section of B has ten seats.
        counts = [dict(block="X", section=s, students=n) for s, n in (("A 1-0", 20), ("B 1-0", 10), ("B 1-1", 10))]
        tables = dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")], block_enrollment=counts)
        state = workspace(3, [room(f"R{i}", 40) for i in range(3)], [
            web(sec("A 1-0", "A 1", staff="TA"), **on(8, "R0")), web(sec("B 1-0", "B 1", staff="TB"), **on(9, "R1")), sec("B 1-1", "B 1", staff="TC")],
            days=("Mon",), people=dict(TC=only_at(8)), modelInputs=dict(course=dict(tables=tables)))
        for keep, placed in (("fill", 2), ("fix", 3)):  # with "fix", A may move to the third hour
            with self.subTest(keep):
                result = run(state, seconds=30, keep=keep)
                self.assertEqual(check_workspace(state, result["candidate"], claimed=result["metrics"], team=True), [])
                self.assertEqual(result["metrics"]["placed"], placed)

    def test_no_limit_in_a_run_wins_over_the_limit_of_the_semester(self):
        from exam_checker import check_exams
        from synthetic import exam, exam_term, period

        state = exam_term([room("R1", 400)], [exam("A 1", 300, taCount=1)], [period("2027-01-05")], inputs=dict(gradingDeadline="2027-01-06", maxGradingLoad=10))
        after = deepcopy(state)
        after["exams"][0].update(date="2027-01-05", start="09:00", end="11:00", classroom="R1")
        self.assertTrue(check_exams(state, after, {}))
        self.assertEqual(check_exams(state, after, dict(maxGradingLoad=0)), [])
        result = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=1, maxGradingLoad=0)))
        self.assertEqual(result["metrics"]["placed"], 1)

    def test_one_person_named_for_two_rooms_of_an_exam_does_not_stop_the_run(self):
        from synthetic import exam, exam_term, period

        state = exam_term([room("R1", 40), room("R2", 40)], [exam("A 1", 70)], [period("2027-01-05")], people=dict(P={}))
        for named in (dict(invigilator="p@x.invalid", roomDetails=[dict(room="R2", staff="p@x.invalid")]), dict(roomDetails=[dict(room=r, staff="p@x.invalid") for r in ("R1", "R2")])):
            state["exams"][0].update(dict(date="2027-01-05", start="09:00", end="11:00", classroom="R1", extraRooms=["R2"], invigilator=""), **named)
            with self.subTest(named):
                result = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=1, reschedule=True)))
                self.assertEqual((result["metrics"]["placed"], result["violations"]), (1, []))

    def test_shared_students_listed_both_ways_count_once(self):
        from scenario_report import add_report
        from synthetic import exam, exam_term, period

        state = exam_term([room("R1", 40), room("R2", 40)], [exam("A 1"), exam("B 1")], [period("2027-01-05"), period("2027-01-06")], shared=[("A 1", "B 1", 7), ("B 1", "A 1", 7)])
        result = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=1)))
        text = repr(result["comparisons"])
        self.assertIn("'shared students, next day': 7", text.replace("consecutive days", "next day"))


class FoundByFuzzing(unittest.TestCase):
    """The smallest input of each failure that the random tests (test_fuzz.py) ran into."""

    def read(self, **sheets):
        tables = {**book(2, [room("R1", 30)], [sec("A 1-0", "A 1")]), **sheets}
        return process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))

    def test_a_column_missing_from_fixed_times_is_named(self):
        for gone in ("section", "meeting", "day", "slot"):
            row = dict(section="A 1-0", meeting=1, day="Mon", slot=0)
            del row[gone]
            with self.subTest(gone), self.assertRaisesRegex(ValueError, f"^fixed_times row 1: missing columns {gone}$"):
                self.read(fixed_times=[row])

    REGISTRAR = dict(
        time_grid=[dict(day="Mon", slot=0, label="08:40-09:30"), dict(day="Mon", slot=1, label="09:40-10:30")],
        rooms=[dict(room="R1", capacity=30, equipment="none", capacity_source="list")],
        sections=[dict(section="A 1-0", codes="A 1", course="A 1", type="lecture", instructor="T1", dist_of_hours="1", expected_enrollment=10,
                       class_req="none", enrollment_source="registrar")],
        academic_blocks=[dict(block="B", course="A 1")], weights=[dict(name="room", weight=1)],
        **{sheet: [] for sheet in ("published_meetings", "fixed_times", "common_hours", "instructor_preferences", "instructor_unavailability")})

    def registrar(self, sheet, **cells):
        tables = deepcopy(self.REGISTRAR)
        tables[sheet][-1].update(cells)
        return process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))["candidate"]

    def test_a_number_where_the_registrar_writes_text_is_read_as_text(self):
        for column, kept in dict(codes="codes", dist_of_hours="pattern", class_req="equipment", enrollment_source="enrollmentSource").items():
            state = self.registrar("sections", **{column: 2})
            with self.subTest(column):
                self.assertEqual((rows(state)["A 1-0"][kept], refusal(state)), ("2", ""))
        with self.assertRaisesRegex(ValueError, "^sections row 2: type '2' should be lecture, recitation, lab or discussion$"):
            self.registrar("sections", type=2)

    def test_an_hour_without_a_readable_label_is_named(self):
        for label in (None, 5, "08:40", "noon-13:00", "8-9", "09:30-08:40", "25:00-26:00"):
            with self.subTest(label), self.assertRaisesRegex(ValueError, "^time_grid row 3: invalid day, slot or interval$"):
                self.registrar("time_grid", label=label)

    def test_a_locked_class_without_a_possible_place_is_left_out_and_not_moved(self):
        state = workspace(3, [room("R1", 30)], [sec("A 1-0", "A 1", dist="3")], days=("Mon",))
        rows(state)["A 1-0"].update(day="MONDAY", start="09:40", end="12:30", classroom="R1", fixedTime=True)
        for keep in ("fill", "fix"):
            with self.subTest(keep):
                result = run(state, keep=keep, seconds=16)
                self.assertEqual((result["violations"], result["metrics"]["placed"], len(result["findings"])), ([], 0, 1))

    def test_a_lab_keeps_its_place_when_a_lecture_of_its_course_finds_none(self):
        # The lecture must come first (order_required), but one that is not held at all is in nobody's way.
        parts_of = [sec("A 1-0", "A 1"), sec("A 1-1", "A 1", size=31), sec("A 1-L", "A 1", "lab", size=20)]
        state = workspace(4, [room("R1", 30)], parts_of, days=("Mon",))
        state["modelInputs"] = {"course": {"tables": {"order_required": [dict(course="A 1")]}}}
        result = run(state)
        self.assertEqual(result["metrics"]["placed"], 2)
        self.assertEqual((check_workspace(state, result["candidate"], team=True), order_broken(result["candidate"])), ([], set()))

    def test_a_message_about_a_cell_with_a_line_break_stays_on_one_line(self):
        with self.assertRaisesRegex(ValueError, r"^sections row 2: dist_of_hours '1 1' should look like 2\+1$"):
            self.registrar("sections", dist_of_hours="1\n1")

    def test_a_class_with_dates_is_planned_on_a_weekday_that_lies_within_them(self):
        # December 31, 2026 is a Thursday. Two classes of that day, and one that can use both days.
        dated = dict(fromDate="2026-12-31", toDate="2026-12-31")
        state = workspace(2, [room("R1", 30)], [web(sec("A 1-0", "A 1", dist="2")), web(sec("A 1-1", "A 1"), **dated), web(sec("A 1-2", "A 1"), **dated)], days=("Mon", "Thu"))
        result = run(state)
        self.assertEqual((result["metrics"]["placed"], result["findings"], check_workspace(state, result["candidate"])), (3, [], []))

    def test_a_slash_in_a_course_code_does_not_take_it_out_of_its_block(self):
        parts_of = [sec("A/B 1-1", "A/B 1", staff="T1"), sec("A/B 1-2", "A/B 1", staff="T2"), sec("C 1-0", "C 1", staff="T3")]
        state = workspace(2, [room("R1", 30), room("R2", 30), room("R3", 30)], parts_of, days=("Mon",))
        state["modelInputs"] = {"course": {"tables": {"academic_blocks": [dict(block="P", course=c) for c in ("A/B 1", "C 1")]}}}
        for engine in ("builtin", "team"):
            result = run(state, engine=engine, seconds=2)
            with self.subTest(engine):
                self.assertEqual((result["violations"], result["metrics"]["placed"]), ([], 3))
                self.assertEqual(check_workspace(state, result["candidate"], team=True), [])

    def test_a_room_with_an_empty_equipment_cell_can_be_stored(self):
        for has, kept in ((None, ""), (5, "5"), ("\u00a0", ""), (" lab ", "lab")):
            state = self.registrar("rooms", equipment=has)
            self.assertEqual((state["classrooms"][0]["equipment"], refusal(state)), (kept, ""))

    def test_a_number_as_faculty_is_read_as_text(self):
        state = self.registrar("sections", faculty=5)
        self.assertEqual(([f["name"] for f in state["faculties"]], refusal(state)), (["5"], ""))

    def test_a_cell_of_an_exam_workbook_that_cannot_be_used_is_named(self):
        def read(sheet=None, **cells):
            tables = dict(exams=[dict(exam="A 1", students=20, hours=2, grading_load=5.5, teaching_assistants=1)],
                          exam_rooms=[dict(room="R1", capacity=30, capacity_source="list")], exam_slots=[dict(date="2027-01-04", weekday="Mon", start="09:00")],
                          shared_students=[], model_schedule=[], comparison=[], real_2025_schedule=[], weights=[dict(name="same_day", weight=5)])
            if sheet:
                tables[sheet][0].update(cells)
            return process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))["candidate"]

        self.assertEqual(refusal(read()), "")
        for start in (None, "noon", "25:00", "23:00", 9):
            with self.subTest(start), self.assertRaisesRegex(ValueError, "^exam_slots row 2: invalid or duplicate period$"):
                read("exam_slots", start=start)
        for date in (None, "2027-02-30", "Monday", 7):
            with self.subTest(date), self.assertRaisesRegex(ValueError, "^exam_slots row 2: invalid or duplicate period$"):
                read("exam_slots", date=date)
        for load in (None, "much", -1):
            with self.subTest(load), self.assertRaisesRegex(ValueError, "^exams row 2: grading_load must be a number from 0$"):
                read("exams", grading_load=load)
        for cells in (dict(exam=5), dict(hours=10**9), dict(hours=0.001)):
            with self.subTest(cells), self.assertRaisesRegex(ValueError, "^exams row 2: invalid or duplicate exam$"):
                read("exams", **cells)

    def test_a_weight_or_room_without_a_name_is_named(self):
        with self.assertRaisesRegex(ValueError, "^weights row 2: name is empty$"):
            self.registrar("weights", name=None)
        for blank in (None, " "):
            with self.assertRaisesRegex(ValueError, "^rooms row 2: invalid room or capacity$"):
                self.registrar("rooms", room=blank)

    def test_an_empty_cell_that_a_run_needs_is_named(self):
        for sheet, row in (("academic_blocks", dict(block="B", course="A 1")), ("fixed_times", dict(section="A 1-0", meeting=1, day="Mon", slot=0)),
                           ("instructor_preferences", dict(instructor="T1", day="Mon", slot=0, penalty=3)),
                           ("instructor_unavailability", dict(instructor="T1", day="Mon", slot=0))):
            self.read(**{sheet: [row]})
            for empty in row:
                with self.subTest(f"{sheet} {empty}"), self.assertRaisesRegex(ValueError, f"^{sheet} row 3: {empty} is empty$"):
                    self.read(**{sheet: [row, {**row, empty: None}]})


class LargeTerms(unittest.TestCase):
    """The scaling benchmark showed longer runs of a large term ending in worse timetables: the start was
    incomplete, and the step that then looks for room for every section moves the others without need."""

    def built(self, state, **settings):
        """The run's result, and whether each time model it built was the one that may leave sections out."""
        built, model, limit = [], M.gp.Model, M.REPAIR_MAX_VARS
        M.REPAIR_MAX_VARS = 0  # as in a large term
        M.gp.Model = lambda name, **k: built.append((name, M.LEAVE_OUT)) or model(name, **k)
        try:
            return run(state, seconds=30, **settings), [leave_out for name, leave_out in built if name == "stage1_times"]
        finally:
            M.gp.Model, M.REPAIR_MAX_VARS = model, limit

    def test_a_class_published_on_saturday_starts_on_a_weekday(self):
        state = workspace(3, [room("R1", 40)], [web(sec("A 1-0", "A 1"), **on(8)), web(sec("B 1-0", "B 1", staff="T2"), **on(9, day="SATURDAY")),
                                                sec("C 1-0", "C 1", staff="T3")])
        state["timeStructure"] += [dict(x, day="Saturday") for x in state["timeStructure"] if x["day"] == "Monday"]
        result, built = self.built(state)
        self.assertEqual((result["metrics"]["placed"], check_workspace(state, result["candidate"])), (3, []))
        self.assertEqual(built, [False])
        self.assertEqual({k: rows(result["candidate"])["A 1-0"][k] for k in ("day", "start")}, dict(day="MONDAY", start="08:40"))

    def test_a_class_may_keep_a_room_beyond_the_smallest_ones(self):
        state = workspace(2, [room("R1", 30), room("R2", 40)], [web(sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}"), **on(8, r)) for c, r in (("A", "R1"), ("B", "R2"))])
        with mock.patch.dict(os.environ, TEAM_MODEL_ROOM_CLASSES="1"):
            result, built = self.built(state)
        self.assertEqual((built, result["metrics"]["changedMeetings"], check_workspace(state, result["candidate"])), ([False], 0, []))

    def test_leaving_a_class_out_does_not_move_the_others(self):
        # Eight hours for nine classes: seven have a place, and one of the other two finds the free hour.
        state = workspace(8, [room("R1", 40)], [*(web(sec(f"C{i} 1-0", f"C{i} 1", staff=f"T{i}"), **on(8 + i)) for i in (0, 1, 2, 4, 5, 6, 7)),
                                                *(sec(f"N{i} 1-0", f"N{i} 1", staff=f"S{i}") for i in range(2))], days=("Mon",))
        found, solve = [], M.solve_stage1

        def watch(D):
            try:
                return solve(D)
            except M.LeftOut as best:
                found.append(best)
                raise

        limit, M.REPAIR_MAX_VARS, M.solve_stage1 = M.REPAIR_MAX_VARS, 0, watch
        try:
            run(state, seconds=15)  # too short for the quick search, so the published timetable is the start
        finally:
            M.REPAIR_MAX_VARS, M.solve_stage1 = limit, solve
        (best,) = found
        self.assertEqual((len(best.sections), best.proven), (1, True))
        self.assertEqual({s: best.where[s, 0][1] for s, _ in best.where if s[0] == "C"}, {f"C{i} 1-0": i for i in (0, 1, 2, 4, 5, 6, 7)})

    def test_one_clash_does_not_mean_a_check_for_every_class_left_out(self):
        import team_model

        spots = [web(sec(f"C{i} 1-0", f"C{i} 1", staff=f"T{i}"), **on(8 + i // 20, f"R{i % 20}")) for i in range(60)]
        full = workspace(3, [room(f"R{i}", 40) for i in range(20)], spots)
        state = place(full, **{f"C{i}1_0": "- - - -" for i in range(60)})
        rows(state)["C7 1-0"].update(on(8, "R3"))  # where C3 would go
        left = {n: "" for n in rows(full) if n != "C7 1-0"}
        checks, real = [], team_model.verify_courses
        team_model.verify_courses = lambda *a, **k: checks.append(1) or real(*a, **k)
        try:
            filled = team_model.fill_from_builtin(state, full, left, {}, dict(blocks={}))
        finally:
            team_model.verify_courses = real
        self.assertEqual((set(left) - filled, check_workspace(full, state)), ({"C3 1-0"}, []))
        self.assertLessEqual(len(checks), 15)


if __name__ == "__main__":
    unittest.main()
