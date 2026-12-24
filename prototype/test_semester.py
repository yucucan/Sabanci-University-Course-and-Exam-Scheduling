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
        strict = {"seconds": 10, "relaxations": {"academicBlocks": "strict"}}
        result = process(dict(kind="courses", state=s, settings=strict))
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

    def test_the_assistants_of_a_practice_class_free_its_lead(self):
        s = small()
        s["instructors"] = [dict(name="INS1", surname="Lead", email="ins1@b.edu", max=8)]
        s["courses"] = [
            dict(
                code="C1",
                sections=[
                    dict(
                        name="C1-A",
                        demand=30,
                        instructor="INS1 Lead",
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
            ),
            dict(
                code="C2",
                sections=[],
                labs=[
                    dict(
                        name="C2-R1",
                        demand=50,
                        instructor="INS1 Lead",
                        blocks=1,
                        day="",
                        start="",
                        end="",
                        classroom="",
                    )
                ],
                distributions=[],
            ),
        ]
        s["modelInputs"] = {
            "course": {
                "tables": {
                    "academic_blocks": [
                        dict(block="BLK1", course="C1"),
                        dict(block="BLK1", course="C2"),
                    ]
                }
            }
        }
        strict = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5}))
        self.assertEqual(strict["metrics"]["placed"], 1)
        self.assertEqual(strict["metrics"]["unplaced"], 1)
        self.assertEqual([x["section"] for x in strict["leftOut"]], ["C2-R1"])
        self.assertTrue(strict["leftOut"][0]["reason"])

        fitted = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5, "relaxations": {"nonLectureStaff": True, "allowOverflow": True, "academicBlocks": "soft"}}))
        without = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5, "relaxations": {"allowOverflow": True, "academicBlocks": "soft"}}))
        self.assertEqual(without["metrics"]["placed"], 1)
        self.assertEqual(fitted["metrics"]["placed"], 2, fitted["leftOut"])
        self.assertEqual(fitted["metrics"]["unplaced"], 0)
        self.assertEqual(fitted["violations"], [])
        self.assertEqual(fitted["leftOut"], [])

    def test_a_soft_group_lets_two_of_its_courses_meet_at_once(self):
        s = small()
        s["instructors"] = [
            dict(name="INS1", surname="Staff", email="ins1@b.edu", max=8),
            dict(name="INS2", surname="Staff", email="ins2@b.edu", max=8),
        ]
        s["courses"] = [
            dict(
                code="C1",
                sections=[
                    dict(
                        name="C1-A",
                        demand=30,
                        instructor="INS1 Staff",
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
            ),
            dict(
                code="C2",
                sections=[
                    dict(
                        name="C2-A",
                        demand=55,
                        instructor="INS2 Staff",
                        blocks=1,
                        day="",
                        start="",
                        end="",
                        classroom="",
                    )
                ],
                labs=[],
                distributions=[],
            ),
        ]
        s["modelInputs"] = {
            "course": {
                "tables": {
                    "academic_blocks": [
                        dict(block="BLK1", course="C1"),
                        dict(block="BLK1", course="C2"),
                    ]
                }
            }
        }
        strict_res = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5}))
        self.assertEqual(strict_res["metrics"]["placed"], 1)
        self.assertEqual(strict_res["metrics"]["unplaced"], 1)
        self.assertEqual([x["section"] for x in strict_res["leftOut"]], ["C2-A"])

        fit_res = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5, "relaxations": {"academicBlocks": "soft", "allowOverflow": True}}))
        self.assertEqual(fit_res["metrics"]["placed"], 2)
        self.assertEqual(fit_res["metrics"]["unplaced"], 0)
        self.assertEqual(fit_res["violations"], [])
        placed_rooms = {c["sections"][0]["classroom"] for c in fit_res["candidate"]["courses"]}
        self.assertEqual(placed_rooms, {"A", "B"})

    def test_teaching_date_weekday_and_biweekly_overlap(self):
        # Two Monday sections whose date ranges touch on Sunday Jan 10 meet on different Mondays (Jan 4 vs Jan 11).
        s = small()
        s["classrooms"] = [dict(code="A", capacity=40, examCapacity=25, type="Classroom", building="Main")]
        s["instructors"] = [dict(name="INS1", surname="Staff", email="ins1@b.edu", max=8)]
        s["courses"] = [
            dict(
                code="M1",
                sections=[
                    dict(
                        name="M1-A",
                        demand=25,
                        instructor="INS1 Staff",
                        blocks=1,
                        fromDate="2027-01-04",
                        toDate="2027-01-10",
                        day="",
                        start="",
                        end="",
                        classroom="",
                    )
                ],
                labs=[],
                distributions=[],
            ),
            dict(
                code="M2",
                sections=[
                    dict(
                        name="M2-A",
                        demand=25,
                        instructor="INS1 Staff",
                        blocks=1,
                        fromDate="2027-01-10",
                        toDate="2027-01-17",
                        day="",
                        start="",
                        end="",
                        classroom="",
                    )
                ],
                labs=[],
                distributions=[],
            ),
        ]
        res_disjoint = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5}))
        self.assertEqual(res_disjoint["metrics"]["placed"], 2)
        self.assertEqual(res_disjoint["violations"], [])

        # Extending M1 through Monday Jan 11 creates a genuine Monday collision -> places 1 of 2.
        s["courses"][0]["sections"][0]["toDate"] = "2027-01-11"
        res_collide = process(dict(kind="courses", state=deepcopy(s), settings={"seconds": 5}))
        self.assertEqual(res_collide["metrics"]["placed"], 1)
        forced = deepcopy(res_disjoint["candidate"])
        forced["courses"][0]["sections"][0]["toDate"] = "2027-01-11"
        self.assertTrue(any("conflicts" in err for err in verify_courses(forced)))

        # Biweekly odd-week lab (anchor Jan 4 -> meets Jan 4, Jan 18) vs 1-week off-week lab (Jan 11..Jan 17) -> places 2 of 2.
        bi = small()
        bi["classrooms"] = [dict(code="A", capacity=40, examCapacity=25, type="Classroom", building="Main")]
        bi["instructors"] = [dict(name="INS1", surname="Staff", email="ins1@b.edu", max=8)]
        bi["courses"] = [
            dict(
                code="L1",
                sections=[],
                labs=[
                    dict(
                        name="L1-ODD",
                        demand=20,
                        instructor="INS1 Staff",
                        blocks=1,
                        scheduleType="Biweekly",
                        fromDate="2027-01-04",
                        toDate="2027-01-24",
                        weekAnchor="2027-01-04",
                        day="",
                        start="",
                        end="",
                        classroom="",
                    )
                ],
                distributions=[],
            ),
            dict(
                code="L2",
                sections=[],
                labs=[
                    dict(
                        name="L2-OFFWEEK",
                        demand=20,
                        instructor="INS1 Staff",
                        blocks=1,
                        fromDate="2027-01-11",
                        toDate="2027-01-17",
                        day="",
                        start="",
                        end="",
                        classroom="",
                    )
                ],
                distributions=[],
            ),
        ]
        res_bi = process(dict(kind="courses", state=bi, settings={"seconds": 5}))
        self.assertEqual(res_bi["metrics"]["placed"], 2)
        self.assertEqual(res_bi["violations"], [])

    def test_an_exam_that_all_rooms_together_cannot_seat_stays_out(self):
        # 70-student exam in two 25-seat exam rooms (total 50 exam seats).
        s = small()
        s["exams"] = [dict(course="C1", type="Final", duration=90, demand=70)]
        strict = process(dict(kind="exams", state=deepcopy(s), settings={"avoidTeaching": False}))
        self.assertEqual(strict["metrics"]["placed"], 0)
        self.assertEqual(strict["metrics"]["unplaced"], 1)
        self.assertTrue(any(f.startswith("C1 — ") for f in strict["findings"]))


    def test_shared_two_room_duplicate_proctor_fixture(self):
        import json
        from pathlib import Path

        fx_path = Path(__file__).resolve().parent / "fixtures" / "two_room_duplicate_proctor.json"
        fx = json.loads(fx_path.read_text(encoding="utf-8"))
        s = small()
        s["classrooms"] = fx["classrooms"]
        s["instructors"] = fx["instructors"]
        s["examWindows"] = [fx["window"]]
        s["exams"] = [deepcopy(fx["exam"])]
        errs_dup = verify_exams(s, {"avoidTeaching": False})
        self.assertTrue(any("proctors" in e for e in errs_dup), errs_dup)

        s["exams"][0]["roomDetails"][0]["staff"] = fx["distinctProctor"]
        self.assertEqual(verify_exams(s, {"avoidTeaching": False}), [])

    def test_bannerweb_scraper_parser_and_defterdar_conversion(self):
        from scrape_bannerweb import SUcheduleCourseScraper, suchedule_to_defterdar_workspace

        sample_html = """
        <TABLE CLASS="datadisplaytable" SUMMARY="This layout table is used to present the sections found">
          <TR><TH CLASS="ddlabel" scope="row"><A HREF="/prod/bwckschd.p_disp_detail_sched">Object-Oriented Programming - 10234 - CS 204 - A</A></TH></TR>
          <TR><TD CLASS="dddefault">
            <TABLE CLASS="datadisplaytable" SUMMARY="This table lists the scheduled meeting times and assigned instructors for this class..">
              <TR><TH>Type</TH><TH>Time</TH><TH>Days</TH><TH>Where</TH><TH>Date Range</TH><TH>Schedule Type</TH><TH>Instructors</TH></TR>
              <TR>
                <TD CLASS="dddefault">Class</TD>
                <TD CLASS="dddefault">10:40 am - 12:30 pm</TD>
                <TD CLASS="dddefault">M</TD>
                <TD CLASS="dddefault">Fac. of Engin. and Nat. Sci. G077</TD>
                <TD CLASS="dddefault">Sep 21, 2026 - Dec 25, 2026</TD>
                <TD CLASS="dddefault">Lecture</TD>
                <TD CLASS="dddefault">Ada Lovelace (<ABBR title="Primary">P</ABBR>)</TD>
              </TR>
              <TR>
                <TD CLASS="dddefault">Class</TD>
                <TD CLASS="dddefault">1:40 pm - 2:30 pm</TD>
                <TD CLASS="dddefault">W</TD>
                <TD CLASS="dddefault">Fac.of Arts and Social Sci. G062</TD>
                <TD CLASS="dddefault">Sep 21, 2026 - Dec 25, 2026</TD>
                <TD CLASS="dddefault">Lecture</TD>
                <TD CLASS="dddefault">Ada Lovelace (<ABBR title="Primary">P</ABBR>)</TD>
              </TR>
            </TABLE>
          </TD></TR>
          <TR><TH CLASS="ddlabel" scope="row"><A HREF="/prod/bwckschd.p_disp_detail_sched">Object-Oriented Programming Lab - 10235 - CS 204L - A1</A></TH></TR>
          <TR><TD CLASS="dddefault">
            <TABLE CLASS="datadisplaytable" SUMMARY="This table lists the scheduled meeting times and assigned instructors for this class..">
              <TR>
                <TD CLASS="dddefault">Class</TD>
                <TD CLASS="dddefault">4:40 pm - 6:30 pm</TD>
                <TD CLASS="dddefault">TR</TD>
                <TD CLASS="dddefault">Sabancı Business School L014</TD>
                <TD CLASS="dddefault">Sep 21, 2026 - Dec 25, 2026</TD>
                <TD CLASS="dddefault">Laboratory</TD>
                <TD CLASS="dddefault">Alan Turing (<ABBR title="Primary">P</ABBR>)</TD>
              </TR>
            </TABLE>
          </TD></TR>
        </TABLE>
        """
        scraper = SUcheduleCourseScraper(term=202501)
        courses = scraper.parse_courses_html(sample_html)
        self.assertEqual(len(courses), 1)
        self.assertEqual(courses[0]["code"], "CS 204")
        self.assertEqual(courses[0]["name"], "Object-Oriented Programming")
        self.assertEqual(scraper.instructors, ["Ada Lovelace", "Alan Turing"])
        self.assertEqual(scraper.places, ["FENS G077", "FASS G062", "FMAN L014"])

        lec_cls = next(c for c in courses[0]["classes"] if c["type"] == "")
        lab_cls = next(c for c in courses[0]["classes"] if c["type"] == "L")
        self.assertEqual(len(lec_cls["sections"][0]["schedule"]), 2)
        self.assertEqual(lec_cls["sections"][0]["schedule"][0], {"day": 0, "place": 0, "start": 2, "duration": 2})
        self.assertEqual(len(lab_cls["sections"][0]["schedule"]), 2)  # TR split into T (1) and R (3)

        ws = suchedule_to_defterdar_workspace(
            {"courses": courses, "instructors": scraper.instructors, "places": scraper.places},
            "202501",
            "Fall 2025-2026",
        )
        self.assertEqual(len(ws["courses"]), 1)
        self.assertEqual(len(ws["courses"][0]["sections"]), 1)
        self.assertEqual(len(ws["courses"][0]["labs"]), 1)
        self.assertEqual(ws["instructors"][0]["name"], "INS001")
        self.assertEqual(ws["courses"][0]["sections"][0]["day"], "MONDAY")
        self.assertEqual(ws["courses"][0]["sections"][0]["start"], "10:40")
        self.assertEqual(ws["courses"][0]["sections"][0]["end"], "12:30")
        self.assertEqual(len(ws["courses"][0]["sections"][0]["additionalMeetings"]), 1)

    def test_past_term_conversion_merges_joint_sections_and_uses_real_rooms(self):
        from scrape_bannerweb import suchedule_to_defterdar_workspace

        def sec(crn, group, ins, day, place, start, duration, cap):
            schedule = [{"day": day, "place": place, "start": start, "duration": duration}]
            return {"crn": crn, "group": group, "instructors": ins, "capacity": cap, "schedule": schedule}

        def course(code, *sections):
            return {"code": code, "name": code, "classes": [{"type": "", "sections": list(sections)}]}

        data = {
            "instructors": ["Ada", "Alan"],
            "places": ["FENS G077", "TBA", "FMAN", "FASS G062"],
            "placeCapacities": {"FENS G077": 400},
            "courses": [
                # cross-listed: same person, same time, same room -> one booking
                course("CS 412", sec("1", "0", 0, 0, 0, 2, 2, 40)),
                course("CS 512", sec("2", "0", 0, 0, 0, 2, 2, 30)),
                # one person listed on two parallel sections -> a coordinator, not a clash
                course("HIST 191", sec("3", "A", 1, 1, 0, 0, 2, 50), sec("4", "B", 1, 1, 3, 0, 2, 50)),
                # no bookable room (TBA, a building name) -> imported unplaced
                course("CIP 101", sec("5", "A", 1, 2, 1, 0, 3, 60), sec("6", "B", 1, 3, 2, 0, 3, 60)),
            ],
        }
        ws = suchedule_to_defterdar_workspace(
            data, "202501", "Fall", university_rooms={"FENS G077": 60, "FASS G062": 45}
        )
        by_code = {c["code"]: c for c in ws["courses"]}
        merged = by_code["CS 412"]["sections"]
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["codes"], "CS 412/CS 512")
        self.assertEqual(merged[0]["demand"], 60)  # quota 70, capped to the room's official 60 seats
        self.assertEqual(by_code["CS 512"]["sections"], [])
        hist = by_code["HIST 191"]["sections"]
        self.assertEqual([r["staffPolicy"] for r in hist], ["Coordinator Only"] * 2)
        self.assertEqual(hist[1]["demand"], 45)
        cip = by_code["CIP 101"]["sections"]
        self.assertEqual([(r["day"], r["classroom"]) for r in cip], [("", ""), ("", "")])
        self.assertEqual(by_code["CIP 101"]["scheduleStatus"], "On")
        rooms = {r["code"]: r["capacity"] for r in ws["classrooms"]}
        self.assertEqual(rooms, {"FENS-G077": 60, "FASS-G062": 45})

    def test_past_term_conversion_marks_impossible_weekly_load_as_coordinator(self):
        from scrape_bannerweb import suchedule_to_defterdar_workspace

        def sec(crn, ins, day, start):
            schedule = [{"day": day, "place": 0, "start": start, "duration": 3}]
            return {"crn": crn, "group": crn, "instructors": ins, "capacity": 30, "schedule": schedule}

        # 21 three-hour groups that never overlap, all on one person: a week holds at most
        # 20 disjoint three-hour runs (Friday's lunch gap splits its day), so this person is
        # the coordinator. Three groups on another person stay ordinary teaching sections.
        mass = [sec(str(100 + i), 0, i % 7, (i // 7) * 3) for i in range(21)]
        small_load = [sec(str(200 + i), 1, i, 0) for i in range(3)]
        data = {
            "instructors": ["Coord", "Teacher"],
            "places": ["TBA"],
            "courses": [
                {"code": "CIP 101", "name": "CIP", "classes": [{"type": "", "sections": mass}]},
                {"code": "SPS 101", "name": "SPS", "classes": [{"type": "", "sections": small_load}]},
            ],
        }
        ws = suchedule_to_defterdar_workspace(data, "202501", "Fall", university_rooms={})
        by_code = {c["code"]: c for c in ws["courses"]}
        self.assertEqual({r.get("staffPolicy") for r in by_code["CIP 101"]["sections"]}, {"Coordinator Only"})
        self.assertNotIn("Coordinator Only", {r.get("staffPolicy") for r in by_code["SPS 101"]["sections"]})

    def test_role_aware_staff_block_policies_and_minimal_repair(self):
        state = small()
        state["timeStructure"] = [
            dict(day="Monday", start="08:40", end="09:30"),
            dict(day="Tuesday", start="08:40", end="09:30"),
        ]
        state["instructors"] = [
            dict(name="Ada", surname="L", email="ada@su.edu", role="Instructor", min=0, max=8),
        ]
        # Two parallel Team-Taught Pool sections of C1 sharing Ada at Monday 08:40 in rooms A and B
        state["courses"] = [
            dict(
                code="C1",
                name="Course 1",
                department="CS",
                patterns="1",
                sections=[
                    dict(name="C1-A", demand=20, instructor="Ada L", staffPolicy="Team-Taught Pool", day="MONDAY", start="08:40", end="09:30", classroom="A"),
                    dict(name="C1-B", demand=20, instructor="Ada L", staffPolicy="Team-Taught Pool", day="MONDAY", start="08:40", end="09:30", classroom="B"),
                ],
                labs=[],
                distributions=[],
            ),
            dict(
                code="C2",
                name="Course 2",
                department="CS",
                patterns="1",
                sections=[
                    dict(name="C2-A", demand=20, instructor="Ada L", staffPolicy="Coordinator Only", day="MONDAY", start="08:40", end="09:30", classroom="A"),
                ],
                labs=[],
                distributions=[],
            ),
        ]
        state["standardRules"] = [
            dict(name="B1", type="Different Time", elements="C1, C2", enforcement="Hard", importance=100, blockPolicy="Multi-Section Choice")
        ]
        # Currently C2-A shares room A with C1-A and blocks all C1 sections on Monday -> verify_courses catches both room + cohort infeasibility
        errs_before = verify_courses(state)
        self.assertTrue(any("conflicts with" in e for e in errs_before))
        self.assertTrue(any("no conflict-free cohort" in e for e in errs_before))

        # A normal run: C1-A and C1-B stay on Monday, C2-A moves to Tuesday (or C1-B moves), resolving all errors with disruption scorecard!
        res = process(dict(kind="courses", state=state, settings=dict(seconds=5)))
        self.assertEqual(res["violations"], [])
        self.assertEqual(res["metrics"]["placed"], 3)
        self.assertIn("disruption", res)
        self.assertGreaterEqual(res["disruption"]["unchangedMeetings"], 2)
