import base64
import io
import sys
import unittest
from pathlib import Path

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parent))

import relaxations
import room_stage
import scenario_report
import section_evidence
import semester
import semester_check
import workbooks


def _base_course_state():
    return {
        "campuses": [{"name": "Main"}],
        "buildings": [{"name": "FENS", "campus": "Main"}],
        "faculties": [{"name": "FENS"}],
        "departments": [{"name": "CS", "abbreviation": "CS", "faculty": "FENS"}],
        "buildingScores": [],
        "classroomTypes": [{"name": "Hall"}],
        "courseTypes": [{"name": "Core"}],
        "timeStructure": [
            {"day": "Monday", "start": "09:40", "end": "10:30"},
            {"day": "Monday", "start": "10:40", "end": "11:30"},
            {"day": "Tuesday", "start": "09:40", "end": "10:30"},
        ],
        "campusTravel": [],
        "buildingTravel": [],
        "campusBuildingTravel": [],
        "instructors": [
            {"name": "Ada", "surname": "Lovelace", "email": "ada@su", "role": "Instructor", "faculty": "FENS", "department": "CS", "min": 0, "max": 8},
            {"name": "Alan", "surname": "Turing", "email": "alan@su", "role": "Instructor", "faculty": "FENS", "department": "CS", "min": 0, "max": 8},
        ],
        "classrooms": [
            {"code": "G01", "name": "G01", "capacity": 100, "type": "Hall", "campus": "Main", "building": "FENS", "gap": 0},
            {"code": "G02", "name": "G02", "capacity": 100, "type": "Hall", "campus": "Main", "building": "FENS", "gap": 0},
        ],
        "courses": [
            {
                "code": "CS201",
                "name": "Intro",
                "department": "CS",
                "scheduleStatus": "On",
                "sections": [
                    {"name": "CS201-A", "demand": 40, "instructor": "Ada Lovelace", "day": "MONDAY", "start": "09:40", "end": "10:30", "classroom": "G01"}
                ],
                "labs": [],
                "distributions": [],
            },
            {
                "code": "CS204",
                "name": "Advanced",
                "department": "CS",
                "scheduleStatus": "On",
                "sections": [
                    {"name": "CS204-A", "demand": 40, "instructor": "Alan Turing", "day": "MONDAY", "start": "09:40", "end": "10:30", "classroom": "G02"}
                ],
                "labs": [],
                "distributions": [],
            },
        ],
        "standardRules": [],
        "orderRules": [],
        "exams": [],
        "examWindows": [],
        "hardConstraints": [],
        "softConstraints": [],
        "modelInputs": {
            "course": {
                "tables": {
                    "academic_blocks": [
                        {"block": "BLK_CS", "course": "CS201"},
                        {"block": "BLK_CS", "course": "CS204"},
                    ]
                },
                "blockPolicies": {},
            }
        },
    }


class TeacherFeaturesTest(unittest.TestCase):
    def test_exam_grading_workload_enforced_by_checker_and_solver(self):
        state = _base_course_state()
        state["examWindows"] = [
            {"type": "Final", "date": "2027-01-05", "start": "09:00", "end": "12:00"},
            {"type": "Final", "date": "2027-01-12", "start": "09:00", "end": "12:00"},
        ]
        # 200 students, 2 TAs, deadline 2027-01-15, maxGradingLoad = 20 students/TA/day:
        # On 2027-01-12: 3 days => 200 / (2 * 3) = 33.3 > 20 (invalid)
        # On 2027-01-05: 10 days => 200 / (2 * 10) = 10.0 <= 20 (valid)
        state["modelInputs"]["exam"] = {
            "gradingDeadline": "2027-01-15",
            "maxGradingLoad": 20,
        }
        state["exams"] = [
            {
                "course": "CS201",
                "type": "Final",
                "duration": 120,
                "demand": 200,
                "taCount": 2,
                "date": "2027-01-12",
                "start": "09:00",
                "end": "11:00",
                "classroom": "G01",
            }
        ]
        # Wait: G01 capacity is 100, let's raise G01 to 250 so only grading load triggers
        state["classrooms"][0]["examCapacity"] = 250
        errors = semester_check.verify_exams(state, {})
        self.assertTrue(any("grading load" in err for err in errors), errors)

        # Now unplace and let exam_run place it on 2027-01-05
        del state["exams"][0]["date"]
        del state["exams"][0]["start"]
        del state["exams"][0]["end"]
        del state["exams"][0]["classroom"]
        semester.exam_run(state, {"avoidTeaching": False}, float("inf"))
        placed = state["exams"][0]
        self.assertEqual(placed.get("date"), "2027-01-05")
        self.assertEqual(semester_check.verify_exams(state, {}), [])

    def test_exam_availability_follows_an_hourly_grid(self):
        # On an hourly grid "1-9" blocks Tuesday 09:00-10:00, so it reaches an exam that ends at 09:30.
        def semester_with(blocked, **exam):
            state = _base_course_state()
            state["timeStructure"] = [
                {"day": d, "start": f"{h:02}:00", "end": f"{h + 1:02}:00"} for d in ("Monday", "Tuesday") for h in range(8, 17)
            ]
            state["classrooms"] = state["classrooms"][:1]
            state["instructors"] = state["instructors"][:1]
            state[blocked][0]["availability"] = {"1-9": "Unavailable"}
            state["examWindows"] = [{"type": "Final", "date": "2027-01-05", "start": "08:00", "end": "09:30"}]
            email = state["instructors"][0]["email"]
            state["exams"] = [{"course": "CS201", "type": "Final", "duration": 90, "demand": 10, "invigilator": email, **exam}]
            return state

        room = _base_course_state()["classrooms"][0]["code"]
        at = {"date": "2027-01-05", "start": "08:00", "end": "09:30", "classroom": room}
        for blocked in ("classrooms", "instructors"):
            with self.subTest(blocked=blocked):
                self.assertTrue(any("unavailable" in e for e in semester_check.verify_exams(semester_with(blocked, **at), {})))
                state = semester_with(blocked)
                semester.exam_run(state, {"avoidTeaching": False}, float("inf"))
                self.assertFalse(state["exams"][0].get("date"))
                placed = semester_with(blocked, **at)
                report = relaxations.audit_exam_relaxations(placed, placed, {"relaxations": {"ignoreUnavailability": True}})
                self.assertEqual(report["totalExceptions"], 1)
        placed = semester_with("classrooms", **at)
        item = next(room_stage.exam_items(placed, placed, {"avoidTeaching": False}, {"room": 1}))
        self.assertEqual(item["costs"], {})

    def test_block_policy_off_and_soft_weighted_and_clash_weights(self):
        state = _base_course_state()
        # Default strict block fails because CS201 and CS204 overlap in BLK_CS
        self.assertTrue(semester_check.verify_courses(state, {"academicBlocks": "strict"}))

        # Overriding BLK_CS to Off removes the hard conflict
        state["modelInputs"]["course"]["blockPolicies"] = {"BLK_CS": "Off"}
        self.assertEqual(semester_check.verify_courses(state, {"academicBlocks": "strict"}), [])

        # Overriding BLK_CS to Soft (Weighted) also removes the hard conflict
        state["modelInputs"]["course"]["blockPolicies"] = {"BLK_CS": "Soft (Weighted)"}
        state["modelInputs"]["course"]["blockWeights"] = {"BLK_CS": 80}
        self.assertEqual(semester_check.verify_courses(state, {"academicBlocks": "strict"}), [])

        # With clashWeights = 100, course_run places CS201 and CS204 at different times
        for c in state["courses"]:
            for s in c["sections"]:
                s.pop("day", None)
                s.pop("start", None)
                s.pop("end", None)
                s.pop("classroom", None)
        state["modelInputs"]["course"]["blockPolicies"] = {"BLK_CS": "Off"}
        state["modelInputs"]["course"]["clashWeights"] = [{"courseA": "CS201", "courseB": "CS204", "weight": 100}]
        semester.course_run(state, {"academicBlocks": "strict"}, float("inf"))
        self.assertEqual(semester_check.verify_courses(state, {"academicBlocks": "strict"}), [])
        s1 = state["courses"][0]["sections"][0]
        s2 = state["courses"][1]["sections"][0]
        self.assertTrue(s1.get("day") and s2.get("day"))
        self.assertFalse(s1["day"] == s2["day"] and s1["start"] < s2["end"] and s2["start"] < s1["end"])

    def test_soft_weighted_standard_rule_penalized_in_solver_and_metrics(self):
        state = _base_course_state()
        state["modelInputs"]["course"]["tables"]["academic_blocks"] = []
        state["standardRules"] = [
            {
                "name": "Soft Cohort Block",
                "type": "Different Time",
                "elements": "CS201, CS204",
                "enforcement": "Hard",
                "importance": 80,
                "blockPolicy": "Soft (Weighted)",
            }
        ]
        # Overlapping placement has 0 hard errors but positive soft_rule metric
        self.assertEqual(semester_check.verify_courses(state, {}), [])
        overlapping_metrics = scenario_report.course_metrics(state, state, semester.COURSE_WEIGHTS)
        self.assertGreater(overlapping_metrics.get("soft_rule", 0), 0)

        # Unplace both and run solver: soft penalty drives them into separate slots
        for c in state["courses"]:
            for s in c["sections"]:
                s.pop("day", None)
                s.pop("start", None)
                s.pop("end", None)
                s.pop("classroom", None)
        semester.course_run(state, {}, float("inf"))
        separated_metrics = scenario_report.course_metrics(state, state, semester.COURSE_WEIGHTS)
        self.assertEqual(separated_metrics.get("soft_rule", 0), 0)

    def test_lectures_single_respects_off_and_soft_weighted_on_multi_vs_single_lecture_block(self):
        state = _base_course_state()
        # Only TWO time slots total; CS204 has two lecture sections occupying both slots,
        # while CS201 has one lecture section in the same block BLK_CS.
        state["timeStructure"] = [
            {"day": "Monday", "start": "09:40", "end": "10:30"},
            {"day": "Monday", "start": "10:40", "end": "11:30"},
        ]
        state["courses"][1]["sections"] = [
            {"name": "CS204-A", "demand": 40, "instructor": "Alan Turing"},
            {"name": "CS204-B", "demand": 40, "instructor": "Alan Turing"},
        ]
        state["courses"][0]["sections"] = [
            {"name": "CS201-A", "demand": 40, "instructor": "Ada Lovelace"},
        ]
        # When BLK_CS is Off or Soft (Weighted), default lectures_single mode must still place all 3 lectures
        # and section_evidence must not claim a hard bound < 3.
        for policy in ("Off", "Soft (Weighted)"):
            test_state = eval(repr(state))
            test_state["modelInputs"]["course"]["blockPolicies"] = {"BLK_CS": policy}
            test_state["modelInputs"]["course"]["blockWeights"] = {"BLK_CS": 50}
            evidence = section_evidence.build_course_evidence(test_state, test_state, {})
            self.assertEqual(evidence["groupBounds"], [])
            semester.course_run(test_state, {}, float("inf"))
            placed = [
                s
                for c in test_state["courses"]
                for s in c["sections"]
                if s.get("day") and s.get("start")
            ]
            self.assertEqual(len(placed), 3, f"Expected all 3 sections placed for policy={policy}")

    def test_workbook_reimport_preserves_planner_metadata(self):
        state = _base_course_state()
        state["modelInputs"]["course"].update(
            {
                "blockPolicies": {"BLK_CS": "Soft (Weighted)"},
                "blockWeights": {"BLK_CS": 65},
                "clashWeights": [{"courseA": "CS201", "courseB": "CS204", "weight": 75}],
            }
        )
        state["modelInputs"]["exam"] = {
            "gradingDeadline": "2027-01-20",
            "maxGradingLoad": 25,
        }

        # Build minimal course workbook and exam workbook and re-import both
        cwb = Workbook()
        cwb.remove(cwb.active)
        course_sheets = {
            "sections": ["section", "codes", "course", "type", "instructor", "dist_of_hours", "expected_enrollment", "class_req", "enrollment_source"],
            "rooms": ["room", "capacity", "equipment", "capacity_source"],
            "published_meetings": ["section", "part", "day", "start_slot", "length", "room"],
            "fixed_times": ["section", "part", "day", "start_slot"],
            "time_grid": ["day", "slot", "label"],
            "common_hours": ["day", "slot"],
            "instructor_preferences": ["instructor", "day", "slot", "penalty"],
            "instructor_unavailability": ["instructor", "day", "slot"],
            "academic_blocks": ["block", "course"],
            "weights": ["name", "weight"],
        }
        for title, cols in course_sheets.items():
            ws = cwb.create_sheet(title)
            ws.append(cols)
        cwb["time_grid"].append(["Mon", 1, "09:40-10:30"])
        buf = io.BytesIO()
        cwb.save(buf)
        res_course = workbooks.import_book(state, base64.b64encode(buf.getvalue()).decode("ascii"))
        cand = res_course["candidate"]
        self.assertEqual(cand["modelInputs"]["course"]["blockPolicies"], {"BLK_CS": "Soft (Weighted)"})
        self.assertEqual(cand["modelInputs"]["course"]["blockWeights"], {"BLK_CS": 65})
        self.assertEqual(
            cand["modelInputs"]["course"]["clashWeights"],
            [{"courseA": "CS201", "courseB": "CS204", "weight": 75}],
        )

        ewb = Workbook()
        ewb.remove(ewb.active)
        exam_sheets = {
            "exams": ["exam", "students", "hours", "grading_load", "teaching_assistants"],
            "exam_rooms": ["room", "capacity", "capacity_source"],
            "shared_students": ["exam_a", "exam_b", "shared_students"],
            "exam_slots": ["date", "weekday", "start"],
            "model_schedule": ["exam", "date", "start", "rooms", "students"],
            "comparison": ["schedule"],
            "real_2025_schedule": ["course"],
            "weights": ["name", "weight"],
        }
        for title, cols in exam_sheets.items():
            ws = ewb.create_sheet(title)
            ws.append(cols)
        ebuf = io.BytesIO()
        ewb.save(ebuf)
        res_exam = workbooks.import_book(cand, base64.b64encode(ebuf.getvalue()).decode("ascii"))
        cand2 = res_exam["candidate"]
        self.assertEqual(cand2["modelInputs"]["exam"]["gradingDeadline"], "2027-01-20")
        self.assertEqual(cand2["modelInputs"]["exam"]["maxGradingLoad"], 25)


if __name__ == "__main__":
    unittest.main()
