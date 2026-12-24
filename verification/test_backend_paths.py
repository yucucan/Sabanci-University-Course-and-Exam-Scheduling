"""Paths of the planner that an ordinary run does not take: no time left, relaxed exam runs, odd grading dates,
a result merged with later edits, a room list with mistakes, and a start that fails."""

import contextlib
import io
import os
import sys
import tempfile
import time
import unittest
from copy import deepcopy
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "model"), os.path.join(HERE, "..", "prototype")]

import pandas as pd  # noqa: E402
import real_rooms  # noqa: E402
import semester  # noqa: E402
import team_model  # noqa: E402
from check_merge import new_conflicts  # noqa: E402
from synthetic import MON, TUE, exam, exam_term, period, room, sec, workspace  # noqa: E402

ROOMS = [room("R1", 40), room("R2", 40)]


def placed(state, **where):
    """where: section name with _ for the space and the hyphen -> (day, hour of the grid, room)."""
    for c in state["courses"]:
        for r in c["sections"] + c["labs"]:
            for key, (day, hour, place) in where.items():
                if r["name"].replace(" ", "_").replace("-", "_") == key:
                    r.update(day=day, start=f"{8 + hour:02d}:40", end=f"{9 + hour:02d}:30", classroom=place)
    return state


def places(state):
    return {r["name"]: (r["day"], r["start"], r["classroom"]) for c in state["courses"] for r in c["sections"] + c["labs"]}


class NoTimeLeft(unittest.TestCase):
    """course_run after its deadline: a place that still holds is kept, any other is given up."""

    def run_late(self, state, **settings):
        out = semester.course_run(deepcopy(state), dict(dict(reschedule=True, weights={}), **settings), time.monotonic() - 1)
        return places(out["candidate"]), out["findings"]

    def term(self, rooms=ROOMS, people=None):
        return placed(workspace(3, rooms, [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2")], people=people),
                      A_1_0=("MONDAY", 0, "R1"), B_1_0=("TUESDAY", 1, "R2"))

    def test_good_places_stay(self):
        got, _ = self.run_late(self.term())
        self.assertEqual(got, places(self.term()))

    def test_places_that_break_a_rule_do_not(self):
        closed = {"0-8": "Unavailable", "0-9": "Unavailable"}
        cases = {
            "room too small": self.term([room("R1", 10), room("R2", 40)]),
            "room closed": self.term([dict(ROOMS[0], web=dict(availability=closed)), ROOMS[1]]),
            "teacher away": self.term(people=dict(T1=dict(availability=closed))),
            "no such room": self.term([ROOMS[1]]),
            "hours of the day": self.term(people=dict(T1=dict(max=0.5))),
        }
        for why, state in cases.items():
            with self.subTest(why):
                got, findings = self.run_late(state)
                self.assertEqual(got["A 1-0"], ("", "", ""))
                self.assertEqual(got["B 1-0"][0], "TUESDAY")
                self.assertTrue(any(f.startswith("A 1-0") for f in findings), findings)

    def test_one_of_two_in_the_same_room_and_hour(self):
        state = placed(self.term(), B_1_0=("MONDAY", 0, "R1"))
        got, _ = self.run_late(state)
        self.assertEqual(sorted(v[0] for v in got.values()), ["", "MONDAY"])


class GradingDates(unittest.TestCase):
    def test_every_answer(self):
        final = lambda **k: dict(dict(type="Final", demand=100, taCount=2), **k)
        ask = semester.exam_grading_violation
        self.assertIsNone(ask(final(type="Midterm"), MON, "2027-01-01", 1))
        self.assertIsNone(ask(final(), "", "2027-01-01", 1))
        self.assertIsNone(ask(final(), MON, None, 1))
        self.assertIn("invalid grading deadline", ask(final(), MON, "soon", 1))
        self.assertIn("no grading days available", ask(final(), MON, "2027-01-03", 50))
        self.assertIn("no grading days available", ask(final(), MON, MON, 50))
        self.assertIsNone(ask(final(), MON, MON, None))
        self.assertIn("only 1 grading days", ask(final(minGradingDays=2), MON, TUE, None))
        self.assertIsNone(ask(final(), MON, TUE, 50))  # 100 / (2 x 1)
        self.assertIn("grading load 50.0 exceeds limit 49", ask(final(), MON, TUE, 49))
        self.assertIsNone(ask(final(), MON, TUE, "many"))
        self.assertIn("grading load 25.0 exceeds limit 24", ask(final(minGradingDays=2), MON, None, 24))
        self.assertIsNone(ask(final(taCount="", assistantCount=4), MON, TUE, 25))
        # Exactly at a limit, and no rule without a number to compare with.
        self.assertIsNone(ask(final(minGradingDays=1), MON, TUE, None))
        self.assertIsNone(ask(final(minGradingDays=0), MON, MON, None))
        self.assertIsNone(ask(final(taCount=0), MON, MON, 1))
        self.assertIsNone(ask(final(demand=0), MON, MON, 1))
        self.assertIsNone(ask(final(minGradingDays=0), MON, None, 1))

    def test_a_class_is_held_on_its_first_and_last_day(self):
        class_ = dict(fromDate=MON, toDate=TUE)
        self.assertEqual([semester.active_on(class_, d) for d in ("2027-01-03", MON, TUE, "2027-01-06")], [False, True, True, False])


class OutOfTime(unittest.TestCase):
    def test_exams_that_are_placed_again_keep_their_old_places_when_the_time_is_up(self):
        from semester import exam_run
        state = exam_term(ROOMS, [exam("A 1"), exam("B 1"), exam("C 1")], [period(MON), period(TUE)])
        for e, d, r in zip(state["exams"], (MON, TUE), ("R1", "R2")):
            e.update(date=d, start="09:00", end="11:00", classroom=r, extraRooms=[], roomDetails=[])
        out = exam_run(deepcopy(state), dict(reschedule=True), 0)
        self.assertEqual([(e.get("date") or "", e.get("classroom") or "") for e in out["candidate"]["exams"]], [(MON, "R1"), (TUE, "R2"), ("", "")])
        self.assertEqual((out["metrics"]["placed"], out["changes"]), (2, []))
        self.assertTrue(any("keep their old places" in f for f in out["findings"]), out["findings"])


class Summary(unittest.TestCase):
    def test_the_numbers_of_an_exam_plan(self):
        from semester import exam_run
        placed = dict(classroom="R1", extraRooms=[], roomDetails=[])
        exams = [exam("A 1", date=MON, start="09:00", end="11:00", **placed), exam("B 1", date=MON, start="15:00", end="17:00", **dict(placed, extraRooms=["R2"])),
                 exam("C 1", date=TUE, start="09:00", end="11:00", **placed), exam("D 1", type="Midterm", date=TUE, start="15:00", end="17:00", **placed), exam("E 1", 900)]
        shared = [("A 1", "B 1", 3), ("B 1", "C 1", 5), ("A 1", "C 1", 7), ("C 1", "D 1", 11)]  # the last: a final and a midterm
        out = exam_run(exam_term(ROOMS, exams, [period(MON), period(TUE)], shared=shared), {}, 0)["metrics"]
        self.assertEqual({k: out[k] for k in ("exams", "placed", "unplaced", "multiRoom", "sameDayShared", "consecutiveDayShared", "roomBookings")},
                         dict(exams=5, placed=4, unplaced=1, multiRoom=1, sameDayShared=3, consecutiveDayShared=12, roomBookings=5))

    def test_a_proctor_of_a_room_stays_with_the_room(self):
        from semester import exam_run
        exams = [exam("A 1", 70, roomDetails=[dict(room="R2", staff="s0@x.edu", students=20), dict(room="GONE", staff="s0@x.edu", students=20)])]
        state = exam_term(ROOMS, exams, [period(MON)])
        state["classrooms"][0]["capacity"], state["classrooms"][1]["capacity"] = 50, 30
        e = exam_run(state, dict(weights=dict(empty_seats=0.01)), time.monotonic() + 5)["candidate"]["exams"][0]
        self.assertEqual((e["classroom"], e["extraRooms"], e["roomDetails"]), ("R1", ["R2"], [dict(room="R2", staff="s0@x.edu", students=20)]))


class Merge(unittest.TestCase):
    def test_exams_only_the_new_conflict(self):
        state = exam_term(ROOMS, [exam("A 1"), exam("B 1"), exam("C 1")], [period(MON), period(TUE)], shared=[("A 1", "B 1", 3), ("B 1", "C 1", 3)])
        a, b, c = state["exams"]
        a.update(date=MON, start="09:00", end="11:00", classroom="R1")
        b.update(date=MON, start="09:00", end="11:00", classroom="R2")   # clashes with A 1 before and after
        c.update(date=TUE, start="09:00", end="11:00", classroom="R1")
        now = deepcopy(state)
        self.assertEqual(new_conflicts("exams", state, now, {}), [])
        c.update(date=MON, classroom="R1")
        found = new_conflicts("exams", state, now, {})
        self.assertTrue(any("C 1" in f and "B 1" in f for f in found), found)

    def test_courses_with_the_team_rule(self):
        state = placed(workspace(3, ROOMS, [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2")]), A_1_0=("MONDAY", 0, "R1"), B_1_0=("MONDAY", 1, "R1"))
        now = deepcopy(state)
        placed(state, B_1_0=("MONDAY", 0, "R1"))
        for settings in (None, dict(engine="team", relaxations=dict(academicBlocks="strict")), dict(relaxations=dict(teamLectures=True))):
            with self.subTest(settings):
                self.assertEqual(new_conflicts("courses", now, now, settings), [])
                self.assertTrue(any("B 1-0" in f for f in new_conflicts("courses", state, now, settings)))


class RoomList(unittest.TestCase):
    HEAD = ["BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"]

    def test_mistakes_and_the_written_copy(self):
        with tempfile.TemporaryDirectory() as d:
            path = lambda n: os.path.join(d, n)
            write = lambda rows, head=self.HEAD: pd.DataFrame(rows, columns=head).to_excel(path("rooms.xlsx"), index=False)
            cases = [([("A", "1", "Classroom")], self.HEAD[:3], "CAPACITY"),
                     ([(None, "1", "Classroom", 5)], self.HEAD, "satır 2: bina ya da derslik kodu boş"),
                     ([("A", "1", "Cinema", 5)], self.HEAD, "kategori 'Cinema'"),
                     ([("A", "1", "Classroom", "big")], self.HEAD, "kapasite 'big'"),
                     ([("A", "1", "Classroom", 5), ("A", "1", "Classroom", 6)], self.HEAD, "birden fazla kez")]
            for rows, head, message in cases:
                write(rows, head)
                with self.subTest(message), self.assertRaises(ValueError) as caught:
                    real_rooms.real_rooms(path("rooms.xlsx"))
                self.assertIn(message, str(caught.exception))
            write([("A", "1", "Laboratory", 5)])
            with pd.ExcelWriter(path("in.xlsx")) as xw:
                pd.DataFrame([dict(room="old", capacity=1, equipment="none")]).to_excel(xw, sheet_name="rooms", index=False)
                pd.DataFrame([dict(slot=0, start="08:40")]).to_excel(xw, sheet_name="time_grid", index=False)
            with contextlib.redirect_stdout(io.StringIO()):
                real_rooms.main(path("rooms.xlsx"), path("in.xlsx"), path("out.xlsx"))
            out = pd.read_excel(path("out.xlsx"), sheet_name=None)
            self.assertEqual((list(out), list(out["rooms"]["room"]), list(out["rooms"]["equipment"])), (["rooms", "time_grid"], ["A 1"], ["lab"]))


class ModelTables(unittest.TestCase):
    """team_model.build_tables: what the website's semester becomes for the course model."""

    def tables(self, state, **settings):
        sheets, unplaced, findings, *_ = team_model.build_tables(state, dict(settings))
        return sheets, unplaced, findings

    def test_closed_rooms_and_absent_people(self):
        shut = {"0-8": "Unavailable"}
        state = workspace(3, [dict(ROOMS[0], web=dict(availability=shut)), ROOMS[1]], [sec("A 1-0", "A 1")], people=dict(T1=dict(availability={"1-9": "Unavailable"})))
        sheets, _, _ = self.tables(state)
        self.assertEqual(sheets["site_rules"]["room_closed"], {"R1": [("Mon", 0)]})
        self.assertEqual(sheets["instructor_unavailability"].values.tolist(), [["t1@x.invalid", "Tue", 1]])
        sheets, _, _ = self.tables(state, relaxations=dict(ignoreUnavailability=True))
        self.assertEqual((sheets["site_rules"]["room_closed"], len(sheets["instructor_unavailability"])), ({}, 0))

    def test_kinds_of_classes(self):
        state = workspace(3, ROOMS, [sec("A 1-0", "A 1"), sec("A 1-S", "A 1", "lab", staff="T2"), sec("A 1-T", "A 1", "lab", staff="T3")])
        lecture, (studio, tutorial) = state["courses"][0]["sections"][0], state["courses"][0]["labs"]
        lecture["sourceType"], studio["sourceType"], tutorial["sourceType"] = "Seminar", "Studio", "Discussion"
        kinds = dict(zip(*(self.tables(state)[0]["sections"][k] for k in ("section", "type"))))
        self.assertEqual(kinds, {"A 1-0": "lecture", "A 1-S": "recitation", "A 1-T": "discussion"})

    def test_wishes_that_can_be_used(self):
        state = workspace(3, ROOMS, [sec("A 1-0", "A 1")])
        row = dict(instructor="T1", day="Mon", slot=1, penalty=3)
        state["modelInputs"] = dict(course=dict(tables=dict(instructor_preferences=[row, dict(row, instructor="nobody"), dict(row, day="Sun"), dict(row, slot=9)])))
        self.assertEqual(self.tables(state)[0]["instructor_preferences"].values.tolist(), [["t1@x.invalid", "Mon", 1, 3]])

    def test_the_hours_of_a_faculty(self):
        state = workspace(3, ROOMS, [sec("A 1-0", "A 1")])
        hours = lambda *rows: self.tables(dict(state, modelInputs=dict(course=dict(tables=dict(faculty_hours=[dict(faculty="F", day=d, slot=h) for d, h in rows])))))[0].get("faculty_hours")
        self.assertEqual(hours(("Mon", 1), ("Sun", 1), ("Mon", 9)).values.tolist(), [["F", "Mon", 1]])
        self.assertIsNone(hours(("Sun", 1)))

    def test_who_may_teach_two_classes_at_once(self):
        state = workspace(3, ROOMS, [sec(f"A 1-{i}", "A 1") for i in range(3)] + [sec("A 1-L", "A 1", "lab"), sec("A 1-M", "A 1", "lab")])
        lectures, labs = state["courses"][0]["sections"], state["courses"][0]["labs"]
        pairs = lambda **k: {tuple(sorted(p)) for p in self.tables(state, **k)[0]["site_rules"]["pooled"]}
        every = {("A 1-0", "A 1-1"), ("A 1-0", "A 1-2"), ("A 1-1", "A 1-2")}
        together = dict(relaxations=dict(teamLectures=True), _teamCap={("A 1", "t1@x.invalid"): 2})
        self.assertEqual(pairs(), set())
        self.assertEqual(pairs(**together), every)
        self.assertEqual(self.tables(state, **together)[0]["site_rules"]["at_once"], together["_teamCap"])
        self.assertEqual(pairs(relaxations=dict(teamLectures=True), _teamCap={}), set())
        for r in labs:
            r["staffPolicy"] = "Team-Taught Pool"
        self.assertEqual(pairs(), {("A 1-L", "A 1-M")})
        del lectures[2]
        self.assertEqual(self.tables(state, **together)[0]["site_rules"]["at_once"], {})  # never more than two anyway


class OptionalHelp(unittest.TestCase):
    def test_a_start_that_fails_does_not_stop_the_run(self):
        from run_job import process

        state = workspace(2, ROOMS[:1], [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2"), sec("C 1-0", "C 1", staff="T3")], days=("Mon",))
        with mock.patch.object(team_model, "course_run", side_effect=RuntimeError("broken")) as search:
            out = process(dict(kind="courses", state=state, settings=dict(engine="team", seconds=30, leaveOut=True)))
        self.assertEqual(search.call_count, 2)  # the start, and the places for what is left out
        self.assertEqual((out["metrics"]["placed"], out["metrics"]["hardViolations"]), (2, 0))


if __name__ == "__main__":
    unittest.main()
