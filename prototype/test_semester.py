import unittest
from copy import deepcopy
from semester_check import verify_exams, verify_courses
from run_job import process


def small():
    rooms = [
        dict(code=k, capacity=40, examCapacity=25, type="Classroom", building="Main") for k in ["A", "B"]
    ]
    return dict(
        courses=[],
        instructors=[],
        classrooms=rooms,
        classroomTypes=[],
        buildingTravel=[],
        standardRules=[],
        orderRules=[],
        timeStructure=[dict(day="Monday", start="08:40", end="09:30")],
        exams=[dict(course="C1", type="Final", duration=90, demand=45)],
        examWindows=[
            dict(date="2027-01-04", type="Final", start="09:00", end="11:30", workbookPeriod=True)
        ],
    )


class SemesterTests(unittest.TestCase):
    def test_room_optimizer_swaps_competing_rooms(self):
        from room_stage import refine
        from time import monotonic

        s = small()
        for first, preferred in [("A", "B"), ("B", "A")]:
            staff = first + "@example.test"
            s["instructors"].append(dict(name=first, surname="Teacher", email=staff, max=8))
            section = dict(
                name="Section " + first,
                instructor=first + " Teacher",
                demand=20,
                blocks=1,
                day="MONDAY",
                start="08:40",
                end="09:30",
                classroom=first,
            )
            s["courses"].append(
                dict(code=first, sections=[section], labs=[], distributions=[], roomRequest=preferred)
            )
        weights = dict(empty_seats=0, room_change=0, room_request=5, accessibility=50)
        result = refine("courses", s, deepcopy(s), {}, weights, monotonic() + 10)
        self.assertTrue(result["improved"])
        self.assertEqual(result["proposedRoomCost"], 0)
        self.assertEqual([c["sections"][0]["classroom"] for c in s["courses"]], ["B", "A"])
        self.assertFalse(verify_courses(s))

    def test_multiroom_validation_and_weights(self):
        result = process(dict(kind="exams", state=small(), settings={"avoidTeaching": False}))
        self.assertEqual(result["metrics"]["placed"], 1)
        self.assertEqual(result["metrics"]["unassignedProctors"], 2)
        self.assertEqual(sum(a["students"] for a in result["allocations"]), 45)
        state = result["candidate"]
        exam = state["exams"][0]
        state["exams"].append({**exam, "course": "C2", "classroom": "B", "extraRooms": [], "demand": 20})
        self.assertTrue(any("overlaps" in x for x in verify_exams(state, {})))
        exam["extraRooms"] = []
        self.assertTrue(any("insufficient" in x for x in verify_exams(state, {})))
        low = process(dict(kind="exams", state=small(), settings={"weights": {"unplaced": 0}}))
        self.assertEqual(low["metrics"]["placed"], 0)

    def test_confirmed_daily_limit_and_week_boundaries(self):
        state = small()
        state["exams"] = [
            dict(course=str(n), type="Final", duration=50, demand=20, confirmedGroups="G1")
            for n in range(3)
        ]
        state["examWindows"][0]["workbookPeriod"] = False
        state["examWindows"][0]["end"] = "16:00"
        result = process(dict(kind="exams", state=state, settings={}))
        self.assertEqual(result["metrics"]["placed"], 2)
        self.assertEqual(result["violations"], [])

    def test_locked_course_and_independent_checker(self):
        s = small()
        s["instructors"] = [dict(name="A", surname="B", email="a@b.edu", max=8)]
        r = dict(
            name="Section A",
            demand=30,
            instructor="A B",
            day="MONDAY",
            start="08:40",
            end="09:30",
            classroom="A",
            fixedTime=True,
        )
        s["courses"] = [dict(code="C1", sections=[r], labs=[], distributions=[])]
        result = process(dict(kind="courses", state=s, settings={"freezeTimes": True}))
        self.assertEqual(result["metrics"]["placed"], 1)
        other = deepcopy(r)
        other["name"] = "Section B"
        s["courses"][0]["sections"].append(other)
        self.assertTrue(any("conflicts" in x for x in verify_courses(s)))

    def test_block_packing_protects_pairs_and_aligns_parallel_teams(self):
        s = small()
        s["timeStructure"] = [
            dict(day="Monday", start="08:40", end="09:30"),
            dict(day="Monday", start="09:40", end="10:30"),
            dict(day="Monday", start="10:40", end="11:30"),
            dict(day="Monday", start="11:40", end="12:30"),
            dict(day="Monday", start="12:40", end="13:30"),
            dict(day="Tuesday", start="08:40", end="09:30"),
            dict(day="Tuesday", start="09:40", end="10:30"),
        ]
        s["instructors"] = [
            dict(name=code, surname="Staff", email=f"{code.lower()}@b.edu", max=8)
            for code in ("FIX", "SPL", "P1", "P2")
        ]
        s["courses"] = [
            dict(
                code="C_FIX",
                sections=[
                    dict(
                        name="C_FIX-A",
                        demand=25,
                        instructor="FIX Staff",
                        pattern="2",
                        blocks=2,
                        day="MONDAY",
                        start="09:40",
                        end="11:30",
                        classroom="A",
                        fixedTime=True,
                    )
                ],
                labs=[],
                distributions=[],
            ),
            dict(
                code="C_SPL",
                sections=[
                    dict(
                        name="C_SPL-A",
                        demand=35,
                        instructor="SPL Staff",
                        pattern="1+2",
                        blocks=1,
                        day="MONDAY",
                        start="11:40",
                        end="12:30",
                        classroom="A",
                        additionalMeetings=[
                            dict(blocks=2, day="TUESDAY", start="08:40", end="10:30", classroom="A")
                        ],
                    )
                ],
                labs=[],
                distributions=[],
            ),
            dict(
                code="C_PAR",
                sections=[
                    dict(
                        name="C_PAR-1",
                        demand=20,
                        instructor="P1 Staff",
                        pattern="2",
                        blocks=2,
                        day="MONDAY",
                        start="08:40",
                        end="10:30",
                        classroom="A",
                    ),
                    dict(
                        name="C_PAR-2",
                        demand=20,
                        instructor="P2 Staff",
                        pattern="2",
                        blocks=2,
                        day="TUESDAY",
                        start="08:40",
                        end="10:30",
                        classroom="B",
                    ),
                ],
                labs=[],
                distributions=[],
            ),
        ]
        s["modelInputs"] = {
            "course": {
                "tables": {
                    "academic_blocks": [
                        dict(block="BLK1", course="C_FIX"),
                        dict(block="BLK1", course="C_SPL"),
                        dict(block="BLK1", course="C_PAR"),
                    ]
                }
            }
        }
        result = process(dict(kind="courses", state=s, settings={"seconds": 10}))
        self.assertEqual(result["metrics"]["placed"], 4)
        self.assertEqual(result["metrics"]["unplaced"], 0)
        self.assertEqual(result["violations"], [])
        cand = result["candidate"]
        split_sec = cand["courses"][1]["sections"][0]
        self.assertEqual(split_sec["blocks"], 1)
        self.assertEqual((split_sec["day"], split_sec["start"], split_sec["end"]), ("MONDAY", "08:40", "09:30"))
        self.assertEqual(split_sec["additionalMeetings"][0]["blocks"], 2)
        par_slots = {
            (sec["day"], sec["start"], sec["end"]) for sec in cand["courses"][2]["sections"]
        }
        self.assertEqual(len(par_slots), 1)

    def test_workbook_fixed_times_checked_without_locked_slot(self):
        s = small()
        s["timeStructure"].append(dict(day="Tuesday", start="08:40", end="09:30"))
        s["instructors"] = [dict(name="INS1", surname="(coded)", email="ins1@b.edu", max=8)]
        s["courses"] = [
            dict(
                code="C1",
                sections=[
                    dict(
                        name="C1-A",
                        demand=20,
                        instructor="INS1 (coded)",
                        blocks=1,
                        day="MONDAY",
                        start="08:40",
                        end="09:30",
                        classroom="A",
                        fixedTime=True,
                    )
                ],
                labs=[],
                distributions=[],
            )
        ]
        s["modelInputs"] = {
            "course": {
                "tables": {
                    "time_grid": [
                        dict(day="Mon", slot=0, label="08:40-09:30"),
                        dict(day="Tue", slot=0, label="08:40-09:30"),
                    ],
                    "fixed_times": [dict(section="C1-A", part=0, day="Mon", start_slot=0)],
                }
            }
        }
        self.assertEqual(verify_courses(s), [])
        s["courses"][0]["sections"][0]["day"] = "TUESDAY"
        self.assertTrue(any("requirement" in err for err in verify_courses(s)))
