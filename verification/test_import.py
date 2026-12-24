"""What a workbook does to a semester that is already there. Each case was a fault found by the review of the backend."""

import base64
import io
import json
import os
import sys
import tempfile
import unittest
import unittest.mock

from openpyxl import Workbook

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model")]

import university as U  # noqa: E402
from run_job import process  # noqa: E402
from semester import EXAM_WEIGHTS, COURSE_WEIGHTS, unavailable  # noqa: E402
from synthetic import exam, period, room, sec, workspace  # noqa: E402
from team_model import WEIGHT_MAP, model_weights  # noqa: E402
from workbooks import import_book  # noqa: E402

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri")


def book(**sheets):
    out, made = io.BytesIO(), Workbook()
    made.remove(made.active)
    for name, rows in sheets.items():
        sheet = made.create_sheet(name)
        columns = list(dict.fromkeys(k for row in rows for k in row))
        sheet.append(columns)
        for row in rows:
            sheet.append([row.get(c) for c in columns])
    made.save(out)
    return base64.b64encode(out.getvalue()).decode()


def exams(state, rows, rooms=(("A 1", 30),), slots=(("2027-01-04", "Mon", "09:00"),), **more):
    sheets = dict(
        exams=[dict(dict(exam=n, students=20, hours=h, grading_load=0, teaching_assistants=1)) for n, h in rows],
        exam_rooms=[dict(room=r, capacity=c, capacity_source="list") for r, c in rooms],
        exam_slots=[dict(date=d, weekday=w, start=s) for d, w, s in slots],
        shared_students=[dict(exam_a=rows[0][0], exam_b=rows[0][0], shared_students=0)], model_schedule=[dict(exam="", date="", start="", rooms="", students=0)],
        comparison=[dict(schedule="x")], real_2025_schedule=[dict(course="A 1")], weights=[dict(name="same_day", weight=5)])
    return import_book(state, book(**{**sheets, **more}))


def courses(state, starts, length, rooms, away=()):
    """One class of Ann's; away: the slots in which Ann cannot teach on Monday."""
    clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    return import_book(state, book(
        sections=[dict(section="A 1-1", codes="A 1", course="A 1", type="lecture", instructor="Ann B", dist_of_hours="1", expected_enrollment=10, class_req="", enrollment_source="x")],
        rooms=[dict(dict(equipment="", capacity_source="x"), **r) for r in rooms],
        published_meetings=[dict(section="A 1-1", part=0, day="Tue", start_slot=0, length=1, room=rooms[0]["room"])],
        fixed_times=[dict(section=None, part=None, day=None, start_slot=None)],
        time_grid=[dict(day=d, slot=i, label=f"{clock(s)}-{clock(s + length)}") for d in DAYS for i, s in enumerate(starts)],
        common_hours=[dict(day=None, slot=None)], instructor_preferences=[dict(instructor=None, day=None, slot=None, penalty=None)],
        instructor_unavailability=[dict(instructor="Ann B", day="Mon", slot=s) for s in away] or [dict(instructor=None, day=None, slot=None)],
        academic_blocks=[dict(block=None, course=None)], weights=[dict(name="moved", weight=10)]))


class Rooms(unittest.TestCase):
    def two_campuses(self):
        state = workspace(1, [room("A 1", 30), room("B 1", 30)], [])
        state["campuses"] = [dict(name="Tuzla"), dict(name="Karaköy")]
        state["buildings"] = [dict(name="FENS", campus="Tuzla"), dict(name="B", campus="Karaköy")]
        for r, campus, building in zip(state["classrooms"], ("Tuzla", "Karaköy"), ("FENS", "B")):
            r.update(campus=campus, building=building)
        return state

    def where(self, state):
        return [(r["code"], r["campus"], r["building"]) for r in state["classrooms"]]

    def test_an_exam_file_leaves_the_campus_and_the_corrected_building(self):
        state = self.two_campuses()
        got = exams(state, [("A 1", 2)], rooms=(("A 1", 25), ("B 1", 25), ("B 2", 25)))["candidate"]
        self.assertEqual(self.where(got), [("A 1", "Tuzla", "FENS"), ("B 1", "Karaköy", "B"), ("B 2", "Karaköy", "B")])
        pairs = {(b["name"], b["campus"]) for b in got["buildings"]}
        self.assertTrue(all((r["building"], r["campus"]) in pairs for r in got["classrooms"]), pairs)

    def test_a_course_file_can_name_the_campus(self):
        rooms = [dict(room="A 1", capacity=30, building="FENS", campus="Tuzla"), dict(room="B 1", capacity=30, building="B", campus="Karaköy")]
        got = courses(workspace(1, [], []), [520, 580], 50, rooms)["candidate"]
        self.assertEqual(self.where(got), [("A 1", "Tuzla", "FENS"), ("B 1", "Karaköy", "B")])
        self.assertLessEqual({"Tuzla", "Karaköy"}, {c["name"] for c in got["campuses"]})

    def test_the_room_list_of_the_university(self):
        rows = [{"BUILDING CODE": "B", "ROOM CODE": n, "CATEGORY": "Classroom", "CAPACITY": 40} for n in (1, 2)]
        got = import_book(self.two_campuses(), book(rooms=rows))["candidate"]
        self.assertEqual(self.where(got)[1:], [("B 1", "Karaköy", "B"), ("B 2", "Karaköy", "B")])


class Hours(unittest.TestCase):
    def test_an_hour_in_which_someone_cannot_teach_is_never_lost(self):
        for length, gap, first, count in ((40, 10, 480, 8), (50, 10, 520, 8), (60, 0, 480, 8), (25, 5, 480, 12), (90, 20, 510, 5)):
            starts = [first + i * (length + gap) for i in range(count)]
            for away in range(count):
                got = courses(workspace(1, [], []), starts, length, [dict(room="A 1", capacity=30)], [away])
                ann, standard = got["candidate"]["instructors"][0], any(s % 60 == 40 for s in starts)
                blocked = [i for i, s in enumerate(starts) if unavailable(ann, "MONDAY", s, s + length, standard)]
                with self.subTest(length=length, slot=away):
                    self.assertIn(away, blocked)
                    # A neighbour that shares the cell is closed too, and the import says so.
                    self.assertEqual(blocked != [away], any("also closes" in f for f in got["findings"]), blocked)


class Exams(unittest.TestCase):
    def placed(self, hours):
        state = workspace(1, [room("A 1", 30)], [])
        state["exams"] = [exam("A 1", date="2027-01-04", start="09:00", end="11:00", classroom="A 1", extraRooms=[], roomDetails=[])]
        state["examWindows"] = [period("2027-01-04", "09:00", "11:30", workbookPeriod=True)]
        got = exams(state, [("A 1", hours)])
        return got["candidate"]["exams"][0], got["findings"]

    def test_a_placed_exam_whose_length_changed(self):
        e, _ = self.placed(1.5)
        self.assertEqual((e["duration"], e["date"], e["start"], e["end"], e["classroom"]), (90, "2027-01-04", "09:00", "10:30", "A 1"))

    def test_a_placed_exam_that_no_longer_fits_its_period_waits_again(self):
        state = workspace(1, [room("A 1", 30)], [])
        state["exams"] = [exam("A 1", date="2027-01-04", start="09:00", end="11:00", classroom="A 1", extraRooms=[], roomDetails=[])]
        got = exams(state, [("A 1", 3)], slots=(("2027-01-04", "Mon", "09:00"), ("2027-01-04", "Mon", "11:40")))
        e = got["candidate"]["exams"][0]
        self.assertEqual((e["duration"], e["date"], e["classroom"]), (180, "", ""))
        self.assertTrue(any("A 1" in f and "no longer fits" in f for f in got["findings"]), got["findings"])

    def test_a_long_exam_has_a_period_when_there_is_room_for_one(self):
        """The file names only the start of a period. It was always given 150 minutes."""
        slots = (("2027-01-04", "Mon", "09:00"), ("2027-01-04", "Mon", "14:00"), ("2027-01-05", "Tue", "09:00"), ("2027-01-05", "Tue", "11:40"))
        state = exams(workspace(1, [room("A 1", 30)], []), [("A 1", 3), ("B 1", 2)], slots=slots)["candidate"]
        self.assertEqual([(w["start"], w["end"]) for w in state["examWindows"]], [("09:00", "12:00"), ("14:00", "17:00"), ("09:00", "11:40"), ("11:40", "14:40")])
        self.assertEqual(process(dict(kind="exams", state=state, settings=dict(seconds=3)))["metrics"]["unplaced"], 0)

    def test_the_periods_of_an_ordinary_file_stay_150_minutes_long(self):
        state = exams(workspace(1, [room("A 1", 30)], []), [("A 1", 2.5)], slots=(("2027-01-04", "Mon", "09:00"), ("2027-01-04", "Mon", "11:20")))["candidate"]
        self.assertEqual([w["end"] for w in state["examWindows"]], ["11:30", "13:50"])

    def test_the_file_can_say_when_a_period_ends(self):
        state = exams(workspace(1, [room("A 1", 30)], []), [("A 1", 1)], exam_slots=[dict(date="2027-01-04", weekday="Mon", start="09:00", end="10:15")])["candidate"]
        self.assertEqual([w["end"] for w in state["examWindows"]], ["10:15"])

    def test_an_exam_without_a_course_is_named(self):
        for name in ("/ X 1", "/"):
            with self.subTest(name), self.assertRaisesRegex(ValueError, "^exams row 2: invalid"):
                exams(workspace(1, [room("A 1", 30)], []), [(name, 1)])


class Configuration(unittest.TestCase):
    GOOD = json.loads(U.FILE.read_text(encoding="utf-8"))

    def use(self, **changed):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = os.path.join(folder.name, "other.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(dict(self.GOOD, **changed), f)
        return unittest.mock.patch.dict(os.environ, UNIVERSITY_CONFIG=path)

    def test_the_weights_of_the_file_reach_the_team_model(self):
        with self.use(weights=dict(courses=dict(moved=77, morning_rec=55))):
            state = workspace(1, [], [])
            self.assertEqual(model_weights(state, {}), dict(moved=77, morning=55))
            self.assertEqual(model_weights(state, dict(weights=dict(moved=3)))["moved"], 3)
            state["modelInputs"] = dict(course=dict(tables=dict(weights=[dict(name="moved", weight=8)])))
            self.assertEqual(model_weights(state, {})["moved"], 8)

    def test_a_weight_that_nothing_reads_is_refused(self):
        for part, name in (("courses", "mooved"), ("exams", "moved")):
            self.assertTrue(any(f"weights.{part}.{name}: unknown weight" in p for p in U.problems(dict(weights={part: {name: 1}}))))
        self.assertEqual(set(U.WEIGHTS["exams"]), set(EXAM_WEIGHTS))
        self.assertEqual(set(U.WEIGHTS["courses"]), set(COURSE_WEIGHTS) | set(WEIGHT_MAP))

    def test_a_break_that_no_class_may_go_on_over_is_named(self):
        """With hours of 45 minutes every 60 and breaks of at most 10, no class of two hours has a place."""
        config = dict(slots=dict(first="08:00", count=8, minutes=45), rules=dict(block_minutes=60, max_break_minutes=10))
        self.assertTrue(any("15 minutes between two hours" in p for p in U.problems(config)))
        self.assertEqual(U.problems(dict(config, rules=dict(block_minutes=60, max_break_minutes=15))), [])

    def test_a_team_workbook_keeps_the_week_of_the_semester(self):
        from run_synthetic import workbook
        tables = dict(time_grid=[dict(slot=0, start="08:00"), dict(slot=1, start="09:30")], rooms=[room("R1", 40)], sections=[sec("A 1-1", "A 1", dist="1")])
        state = workspace(0, [], [])
        state["modelInputs"] = dict(university=dict(name="X", campus="X", days=["Sunday", "Monday", "Tuesday"], rules=dict(block_minutes=90, max_break_minutes=15)))
        got = import_book(state, workbook(tables))["candidate"]
        self.assertEqual(list(dict.fromkeys(s["day"] for s in got["timeStructure"])), ["Sunday", "Monday", "Tuesday"])
        self.assertEqual({(s["start"], s["end"]) for s in got["timeStructure"]}, {("08:00", "09:15"), ("09:30", "10:45")})


if __name__ == "__main__":
    unittest.main()
