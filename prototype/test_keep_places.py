"""Classes that wait for a place: the course workbook may leave their time and instructor out, and a
"fill" or "fix" run (keep_places.py) finds them one without moving the rest."""

from copy import deepcopy
import unittest

from check_merge import new_conflicts
from run_job import process
from semester_check import verify_courses
from test_team import KEYS, book, meetings
from workbooks import rows_of

HOURS = [f"{8 + i:02d}:40-{9 + i:02d}:30" for i in range(4)]
COURSE = {
    "sections": [
        "section codes course type instructor dist_of_hours expected_enrollment class_req enrollment_source".split(),
        ["A-0", "A 101", "A 101", "lecture", "Ada Kaya", "2+1", 40, None, "test"],
        ["B-0", "B 101", "B 101", "lecture", "Bora Demir", "2", 30, None, "test"],
        ["C-0", "C 101", "C 101", "lecture", None, "1", 20, None, "test"],
    ],
    "rooms": ["room capacity equipment capacity_source".split(), ["R1", 50, None, "test"], ["R2", 50, None, "test"]],
    "published_meetings": [
        "section part day start_slot length room".split(),
        ["A-0", 0, "Mon", 0, 2, "R1"],
        ["B-0", 0, "Tue", 1, 2, "R1"],
    ],
    "fixed_times": ["section part day start_slot".split()],
    "time_grid": ["day slot label".split(), *([d, i, h] for d in ("Mon", "Tue") for i, h in enumerate(HOURS))],
    "common_hours": ["day slot".split()],
    "instructor_preferences": ["instructor day slot penalty".split()],
    "instructor_unavailability": ["instructor day slot".split()],
    "academic_blocks": ["block course source".split()],
    "weights": ["name weight".split()],
}


def load(sheets, state=None):
    return process(dict(kind="import", state=state or {k: [] for k in KEYS}, settings={}, upload=book(sheets)))


def run(state, keep, engine="builtin"):
    return process(dict(kind="courses", state=state, settings=dict(keep=keep, seconds=5, engine=engine, seed=1)))


class KeepPlacesTests(unittest.TestCase):
    def test_import_leaves_missing_times_and_people_open(self):
        result = load(COURSE)
        rows = {s["name"]: s for c in result["candidate"]["courses"] for s in c["sections"]}
        self.assertEqual(rows["A-0"]["day"], "MONDAY")
        self.assertEqual((rows["A-0"]["additionalMeetings"][0]["day"], rows["A-0"]["additionalMeetings"][0]["blocks"]), ("", 1))
        self.assertEqual((rows["C-0"]["day"], rows["C-0"]["instructor"]), ("", ""))
        self.assertEqual(len(result["candidate"]["instructors"]), 2)
        self.assertIn("2 meeting(s) have no published time yet. They wait for a place.", result["findings"])

    def test_a_row_may_end_before_its_empty_cells(self):
        class Sheet:
            title, values = "rooms", [("room", "capacity", "equipment"), ("R1", 50)]

        self.assertEqual(rows_of([Sheet]), {"rooms": [{"room": "R1", "capacity": 50, "equipment": None}]})

        class Wide(Sheet):
            values = [("room", "capacity", None, None), ("R1", 50, None, None)]

        self.assertEqual(rows_of([Wide]), {"rooms": [{"room": "R1", "capacity": 50}]})

    def test_a_locked_time_places_a_meeting_and_must_exist(self):
        locked = {**COURSE, "fixed_times": [COURSE["fixed_times"][0], ["C-0", 0, "Mon", 3]]}
        result = load(locked)
        self.assertIn("1 meeting(s) have no published time yet. They wait for a place.", result["findings"])
        for row in (["B-0", 0, "Tue", 9], ["C-0", 0, "Tue", 9]):
            with self.assertRaisesRegex(ValueError, "does not fit the time grid"):
                load({**COURSE, "fixed_times": [COURSE["fixed_times"][0], row]})

    def test_a_blank_or_text_start_slot_names_its_row(self):
        for value in (None, "", "first"):
            meetings_sheet = [COURSE["published_meetings"][0], ["A-0", 0, "Mon", value, 2, "R1"]]
            with self.assertRaisesRegex(ValueError, "published_meetings row 2: start_slot"):
                load({**COURSE, "published_meetings": meetings_sheet})
            # A locked time of a meeting that is placed, and of one that is not.
            for section in ("B-0", "C-0"):
                with self.assertRaisesRegex(ValueError, "fixed_times row 2: start_slot"):
                    load({**COURSE, "fixed_times": [COURSE["fixed_times"][0], [section, 0, "Tue", value]]})

    def test_true_is_not_a_number(self):
        for sheet, row, column in (("rooms", 1, 1), ("sections", 1, 6), ("published_meetings", 1, 3), ("time_grid", 2, 1)):
            rows = [list(r) for r in COURSE[sheet]]
            rows[row][column] = True
            with self.assertRaises(ValueError):
                load({**COURSE, sheet: rows})

    def test_exam_numbers_are_checked(self):
        good = ["A 101", 40, 2, 0, 1, 3]
        sheets = {
            "exams": ["exam students hours grading_load teaching_assistants grading_days".split(), good],
            "exam_rooms": ["room capacity capacity_source".split(), ["R1", 50, "test"]],
            "shared_students": ["exam_a exam_b shared_students".split()],
            "exam_slots": ["date weekday start".split(), ["2027-01-04", "Mon", "09:00"]],
            "model_schedule": ["exam date start rooms students".split()],
            "comparison": [["schedule"]], "real_2025_schedule": [["course"]], "weights": ["name weight".split()],
        }
        exam = load(sheets)["candidate"]["exams"][0]
        self.assertEqual((exam["demand"], exam["taCount"], exam["minGradingDays"]), (40, 1, 3))
        for column, value in ((1, None), (1, True), (1, "many"), (2, None), (2, True), (4, "two"), (5, -1)):
            bad = [*good]
            bad[column] = value
            with self.assertRaisesRegex(ValueError, "exams row 2"):
                load({**sheets, "exams": [sheets["exams"][0], bad]})

    def test_a_corrected_type_or_course_moves_the_section(self):
        state = load(COURSE)["candidate"]
        rows = [list(r) for r in COURSE["sections"]]
        rows[2][1] = rows[2][2] = "A 102"
        rows[3][3] = "lab"
        again = load({**COURSE, "sections": rows}, state)["candidate"]
        places = sorted((r["name"], c["code"], k) for c in again["courses"] for k in ("sections", "labs") for r in c[k])
        self.assertEqual(places, [("A-0", "A 101", "sections"), ("B-0", "A 102", "sections"), ("C-0", "C 101", "labs")])

    def test_a_section_made_on_the_website_keeps_its_place_beside_the_file(self):
        state = load(COURSE)["candidate"]
        c = next(c for c in state["courses"] if c["code"] == "C 101")
        own = {k: v for k, v in c["sections"][0].items() if k != "sourceType"}
        c["sections"].append(dict(own, name="A-0"))
        again = load(COURSE, state)["candidate"]
        self.assertEqual(sum(r["name"] == "A-0" for c in again["courses"] for r in c["sections"]), 2)

    def test_the_columns_the_website_adds_come_back(self):
        rows = [[*COURSE["sections"][0], "linked_section", "alternate_weeks_from"], *([*r, None, None] for r in COURSE["sections"][1:])]
        rows[1][COURSE["sections"][0].index("instructor")] = ";Ada Kaya"
        rows[3][3:4] = ["lab"]
        rows[3][-2:] = ["A-0", "2026-10-05"]
        halls = [[*COURSE["rooms"][0], "room_type"], *([*r, "Studio"] for r in COURSE["rooms"][1:])]
        state = load({**COURSE, "sections": rows, "rooms": halls})["candidate"]
        first = next(c for c in state["courses"] if c["code"] == "A 101")["sections"][0]
        self.assertEqual((first["instructor"], first["teachingAssistant"] != ""), ("", True))
        lab = next(c for c in state["courses"] if c["code"] == "C 101")["labs"][0]
        week = (lab["scheduleType"], lab["weekAnchor"], lab["linkedSection"])
        self.assertEqual(week, ("Biweekly", "2026-10-05", "A-0"))
        self.assertEqual({r["type"] for r in state["classrooms"]}, {"Studio"})
        # A file without these columns leaves what is there alone.
        plain = [list(r) for r in COURSE["sections"]]
        plain[3][3] = "lab"
        again = load({**COURSE, "sections": plain}, state)["candidate"]
        lab = next(c for c in again["courses"] if c["code"] == "C 101")["labs"][0]
        self.assertEqual((lab["scheduleType"], lab["weekAnchor"], lab["linkedSection"]), week)

    def test_new_unavailable_hours_reach_a_person_who_is_already_there(self):
        state = load(COURSE)["candidate"]
        person = next(p for p in state["instructors"] if p["code"] == "Ada Kaya")
        person["availability"] = {"1-9": "Preferred"}
        sheet = [COURSE["instructor_unavailability"][0], ["Ada Kaya", "Mon", 0]]
        again = load({**COURSE, "instructor_unavailability": sheet}, state)["candidate"]
        person = next(p for p in again["instructors"] if p["code"] == "Ada Kaya")
        self.assertEqual(person["availability"], {"1-9": "Preferred", "0-8": "Unavailable"})

    def test_an_old_problem_does_not_hide_a_new_one_of_the_same_class(self):
        now = load(COURSE)["candidate"]
        section = next(c for c in now["courses"] if c["code"] == "A 101")["sections"][0]
        person = next(p for p in now["instructors"] if section["instructor"].startswith(p["name"]))
        person["availability"] = {f"{d}-{h}": "Unavailable" for d in range(5) for h in range(8, 20)}
        self.assertEqual(new_conflicts("courses", now, now, {}), [])
        merged = deepcopy(now)
        moved = next(c for c in merged["courses"] if c["code"] == "A 101")["sections"][0]
        other = next(t for t in now["timeStructure"] if (t["day"].upper(), t["start"]) != (moved["day"], moved["start"]))
        moved.update(day=other["day"].upper(), start=other["start"], end=other["end"])
        self.assertEqual(new_conflicts("courses", merged, now, {}), ["A-0 violates a time, staff or space requirement"])

    def test_merging_reports_only_new_conflicts(self):
        current = load(COURSE)["candidate"]
        clash = deepcopy(current)
        rows = {s["name"]: s for c in clash["courses"] for s in c["sections"]}
        rows["B-0"].update(day="MONDAY", start=rows["A-0"]["start"], end=rows["A-0"]["end"])
        self.assertTrue(new_conflicts("courses", clash, current, {}))
        self.assertEqual(new_conflicts("courses", clash, clash, {}), [])
        self.assertEqual(new_conflicts("exams", current, current, {}), [])

    def test_a_group_added_on_the_website_can_be_switched_off_with_the_others(self):
        state = load(COURSE)["candidate"]
        rows = {s["name"]: s for c in state["courses"] for s in c["sections"]}
        rows["B-0"].update(day="MONDAY", start=rows["A-0"]["start"], end=rows["A-0"]["end"], classroom="R2")
        for policy in ("All-Pairs", "Multi-Section Choice"):
            state["standardRules"] = [dict(name="Year 1", type="Different Time", elements="A 101, B 101", enforcement="Hard", importance=50, blockPolicy=policy)]
            hard = set(verify_courses(state, {}))
            self.assertTrue(hard - set(verify_courses(state, {"relaxations": {"academicBlocks": "soft"}})), policy)

    def test_fill_places_the_waiting_classes_and_moves_nothing_else(self):
        state = load(COURSE)["candidate"]
        before = set(meetings(state))
        result = run(state, "fill")
        done = result["candidate"]
        self.assertLessEqual(before, set(meetings(done)))
        self.assertEqual([m[0] for m in meetings(done)].count("A-0"), 2)
        # Without an instructor there is nobody to plan for.
        self.assertEqual(result["findings"], ["C-0 — No lead instructor"])
        self.assertEqual(verify_courses(done, {}), [])

    def test_fill_moves_only_the_smaller_class_of_a_conflict(self):
        sheets = {**COURSE, "published_meetings": [*COURSE["published_meetings"][:2], ["B-0", 0, "Mon", 1, 2, "R1"]]}
        state = load(sheets)["candidate"]
        done = run(state, "fill")["candidate"]
        self.assertIn(("A-0", "MONDAY", "08:40", "10:30", "R1"), meetings(done))
        self.assertEqual(verify_courses(done, {}), [])

    def test_fill_keeps_unlocked_classes_unlocked(self):
        done = run(load(COURSE)["candidate"], "fill")["candidate"]
        self.assertFalse(any(s.get("fixedTime") for c in done["courses"] for s in c["sections"]))

    def test_a_row_of_the_example_exam_schedule_that_does_not_fit_is_left_out(self):
        exams = {
            "exams": ["exam students hours grading_load teaching_assistants".split(), ["A 101", 40, 2, 5, 1]],
            "exam_rooms": ["room capacity capacity_source".split(), ["R1", 50, "test"]],
            "shared_students": ["exam_a exam_b shared_students".split()],
            "exam_slots": ["date weekday start".split(), ["2027-01-04", "Mon", "09:00"]],
            "model_schedule": ["exam date start rooms students".split(), ["A 101", "2027-01-05", "09:00", "R1", 40]],
            "comparison": [["schedule"]],
            "real_2025_schedule": [["course"]],
            "weights": ["name weight".split()],
        }
        result = load(exams, load(COURSE)["candidate"])
        self.assertEqual((result["metrics"]["exams"], result["metrics"]["referencePlacements"]), (1, 0))
        self.assertTrue(any("model_schedule" in f for f in result["findings"]))


if __name__ == "__main__":
    unittest.main()
