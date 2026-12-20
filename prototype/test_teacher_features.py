import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import semester
import semester_check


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


if __name__ == "__main__":
    unittest.main()
