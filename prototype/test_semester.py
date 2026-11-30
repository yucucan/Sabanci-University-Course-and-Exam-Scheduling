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
        examWindows=[dict(date="2027-01-04", type="Final", start="09:00", end="11:30", workbookPeriod=True)],
    )


class SemesterTests(unittest.TestCase):
    def test_independent_sections_share_a_block_to_make_room_for_another_course(self):
        from semester import course_run
        from time import monotonic

        s = small()
        s["timeStructure"].append(dict(day="Tuesday", start="08:40", end="09:30"))
        s["modelInputs"] = {
            "course": {
                "tables": {"academic_blocks": [{"block": "Year 1", "course": code} for code in ("A", "B")]}
            }
        }
        for code, count in [("A", 2), ("B", 1)]:
            rows = []
            for i in range(count):
                name = code + str(i)
                s["instructors"].append(dict(name=name, surname="Staff", email=name + "@example.test"))
                rows.append(
                    dict(
                        name=name,
                        demand=30 if code == "A" else 20,
                        blocks=1,
                        instructor=name + " Staff",
                        classroom="A",
                        start="08:40",
                        end="09:30",
                        day="TUESDAY" if i else "MONDAY",
                    )
                )
            s["courses"].append(dict(code=code, sections=rows, labs=[], distributions=[]))
        self.assertEqual(course_run(deepcopy(s), {}, monotonic() + 10)["metrics"]["placed"], 2)
        result = process(dict(kind="courses", state=deepcopy(s), settings={}))
        self.assertEqual(result["metrics"]["placed"], 3)
        self.assertEqual(result["violations"], [])
        a, b = result["candidate"]["courses"][0]["sections"]
        self.assertEqual(a["day"], b["day"])
        self.assertNotEqual(a["classroom"], b["classroom"])
        frozen = process(dict(kind="courses", state=s, settings={"freezeTimes": True}))
        self.assertEqual(frozen["metrics"]["placed"], 2)

    def test_course_limit_excludes_dated_sections_and_shared_witnesses(self):
        from course_limits import placement_limit

        s = small()
        s["timeStructure"].append(dict(day="Monday", start="09:40", end="10:30"))
        s["instructors"] = [dict(name="A", surname="B", email="a@b.edu")]
        rows = [dict(name=str(i), instructor="A B", demand=5, blocks=2) for i in range(5)]
        rows[3]["weekAnchor"] = "2027-01-04"
        rows[3]["scheduleType"] = "Biweekly"
        rows[4]["fromDate"] = "2027-01-04"
        s["courses"] = [dict(code="A", sections=rows, labs=[], distributions=[])]
        s["modelInputs"] = {
            "course": {
                "tables": {
                    "academic_blocks": [{"block": name, "course": "A"} for name in ("First", "Second")]
                }
            }
        }
        report = placement_limit(s)
        self.assertEqual(report["maximumPlaced"], 3)
        self.assertEqual(len(report["evidence"]), 1)
        self.assertEqual(report["evidence"][0]["minimumUnplaced"], 2)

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
