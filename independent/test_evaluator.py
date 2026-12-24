"""Numbers worked out by hand; the arithmetic is in the comments."""
import unittest

from independent.evaluator import course_objective, evaluate_courses, evaluate_exams, exam_objective
from independent.test_checker import MON, SUN_TO_THU, TUE, blocks, cls, course, exam, midterm, plan, semester, term

THU = "2027-01-07"


class Exams(unittest.TestCase):
    def setUp(self):
        # Mon: A 09-11 in R1+R2 (60 seats, 45 people), B 11:30-13:30 in R1 (30, 30), D 12-14 in R2 (30, 15)
        # Tue: C 09-11 in R1 (30, 15).  Thu: E 09-11 in R3 (30, 30).  F has no place.
        shared = [("A", "B", 100), ("B", "C", 50), ("B", "D", 10), ("A", "D", 20), ("C", "E", 70)]
        self.s = plan(
            exam("A", f"{MON} 09:00-11:00 R1 R2", demand=45, invigilator="ann@x.invalid", roomDetails=[{"room": "R2", "staff": "bob@x.invalid"}], confirmedGroups=["G"]),
            exam("B", f"{MON} 11:30-13:30 R1", demand=30, invigilator="ann@x.invalid", confirmedGroups=["G"]),
            exam("D", f"{MON} 12:00-14:00 R2", demand=15, invigilator="cem@x.invalid", confirmedGroups=["G"], preferredClassroomType="Laboratory"),
            exam("C", f"{TUE} 09:00-11:00 R1", demand=15, invigilator="ann@x.invalid", confirmedGroups=["G"], gradingLoad=40),
            exam("E", f"{THU} 09:00-11:00 R3", demand=30, invigilator="ann@x.invalid", confirmedGroups=["H"], gradingLoad=20),
            exam("F"),
            modelInputs={"exam": {"tables": {"shared_students": [{"exam_a": a, "exam_b": b, "shared_students": n} for a, b, n in shared]}}})

    def test_without_enrolment(self):
        r = evaluate_exams(self.s)
        self.assertIn("shared_students", r["basis"])
        self.assertEqual((r["exams"], r["placed"], r["unplaced"]), (6, 5, 1))
        # overlap: B-D 10. One day: A-B 100 + A-D 20 + B-D 10 = 130. Break < 60: A-B, 30 minutes: 100
        # (A-D is 11:00-12:00, exactly 60, so no). Next day: B-C 50. C-E is two days apart.
        self.assertEqual(r["pairs"], {"overlapping": 10, "same_day": 130, "same_day_same_type": 130, "back_to_back": 100, "consecutive_days": 50})
        self.assertEqual(r["exam_pairs"]["same_day"], 3)
        # group G: A, B, D on Monday, C on Tuesday; H has one exam
        self.assertEqual(r["units"], {"kind": "group", "count": 2, "overlapping_pairs": 1, "days_with_2_exams": 0,
                                      "days_with_3_or_more_exams": 1, "back_to_back_pairs": 1, "consecutive_day_pairs": 1})
        # G's gaps in days: 0, 0, 1
        self.assertEqual(r["spacing_days"]["min"], 0)
        self.assertAlmostEqual(r["spacing_days"]["mean"], 1 / 3)
        self.assertEqual(r["daily_load"], {"exams": {MON: 3, TUE: 1, THU: 1}, "seated": {MON: 90, TUE: 15, THU: 30}, "max_exams": 3, "mean_exams": 5 / 3})

    def test_rooms(self):
        r = evaluate_exams(self.s)["rooms"]
        # seats 60 + 30 + 30 + 30 + 30 = 180, people 45 + 30 + 15 + 15 + 30 = 135, so 45 empty and 75 % full
        self.assertEqual((r["used"], r["distinct"], r["seats"], r["empty_seats"], r["fit_percent"]), (6, 3, 180, 45, 75))
        # mean of 75, 100, 50, 50, 100
        self.assertEqual(r["mean_fit_percent"], 75)

    def test_proctors(self):
        r = evaluate_exams(self.s)["proctors"]
        # Ann 4 (A, B, C, E), Bob 1, Cem 1: 4 - 1 = 3; Jain 6^2 / (3 x (16 + 1 + 1)) = 36 / 54
        self.assertEqual((r["duties"], r["max_minus_min"]), ({"Ann A": 4, "Bob B": 1, "Cem C": 1}, 3))
        self.assertAlmostEqual(r["jain"], 2 / 3)
        self.assertEqual(r["back_to_back"], 1)  # Ann: A ends 11:00, B starts 11:30
        r = evaluate_exams(self.s, proctor_pool=["dan@x.invalid", "ann@x.invalid"])["proctors"]
        self.assertEqual((r["max_minus_min"], r["jain"]), (4, 0.5))  # with idle Dan: 36 / (4 x 18)

    def test_with_enrolment(self):
        r = evaluate_exams(self.s, {"s1": ["A", "B"], "s2": ["A", "B", "D"], "s3": ["C", "E", "F"], "s4": ["B", "C"], "s5": []})
        self.assertEqual(r["basis"], "enrolment")
        # s1: two on Monday. s2: three on Monday, B-D overlap. s3: two days apart, F unplaced. s4: Mon, Tue
        self.assertEqual(r["units"], {"kind": "student", "count": 5, "overlapping_pairs": 1, "days_with_2_exams": 1,
                                      "days_with_3_or_more_exams": 1, "back_to_back_pairs": 2, "consecutive_day_pairs": 1})
        # pairs: A-B 2, A-D 1, B-D 1
        self.assertEqual(r["pairs"], {"overlapping": 1, "same_day": 4, "same_day_same_type": 4, "back_to_back": 2, "consecutive_days": 1})
        # gaps: s1 0; s2 0, 0; s3 2; s4 1 -> 3 / 5; tightest: 0, 0, 2, 1 -> 3 / 4
        self.assertEqual(r["spacing_days"], {"min": 0, "mean": 0.6, "mean_of_tightest": 0.75})

    def test_short_break_is_a_parameter(self):
        self.assertEqual(evaluate_exams(self.s, rules={"short_break_minutes": 61})["pairs"]["back_to_back"], 120)  # A-D too
        self.assertEqual(evaluate_exams(self.s, rules={"short_break_minutes": 30})["pairs"]["back_to_back"], 0)

    def test_objective(self):
        got = exam_objective(self.s)
        # unplaced 1 x 1000; same day 130/100 x 5 = 6.5; next day 50/100 x 1 = 0.5; back to back 100/100 x 3 = 3;
        # grading (40 x 1 day + 20 x 3 days) / 40 x 0.25 = 0.625; rooms 6; empty seats 45 x 0.01 = 0.45;
        # crowding B-D: 1 x 1 / 100 = 0.01; D is not in a laboratory: 1
        wanted = {"unplaced": 1000, "same_day": 6.5, "next_day": 0.5, "back_to_back": 3, "grading": 0.625, "room": 6,
                  "empty_seats": 0.45, "crowding": 0.01, "wrong_type": 1}
        for name, cost in wanted.items():
            self.assertAlmostEqual(got["costs"][name], cost, msg=name)
        self.assertAlmostEqual(got["total"], 1018.085)
        # same_day is never less than 2 x next_day: 1.3 x 20 = 26
        self.assertAlmostEqual(exam_objective(self.s, {"next_day": 10})["costs"]["same_day"], 26)

    def test_the_weight_of_a_wrong_room_type(self):
        # D alone is in a room of another type: default, workbook, settings
        self.assertEqual(exam_objective(self.s)["costs"]["wrong_type"], 1)
        self.s["modelInputs"]["exam"]["tables"]["weights"] = [{"name": "wrong_type", "weight": 7}]
        self.assertEqual(exam_objective(self.s)["costs"]["wrong_type"], 7)
        self.assertAlmostEqual(exam_objective(self.s)["total"], 1018.085 + 6)
        self.assertEqual(exam_objective(self.s, {"wrong_type": 0})["costs"]["wrong_type"], 0)

    def test_types(self):
        self.s["exams"][1]["type"] = "Midterm"  # B: only A-D (20) are now two exams of one kind on one day
        self.assertAlmostEqual(exam_objective(self.s)["terms"]["same_day"], 0.2)
        self.assertAlmostEqual(exam_objective(self.s, same_type_only=False)["terms"]["same_day"], 1.3)


class Midterms(unittest.TestCase):
    def shared(self, *rows, **university):
        return {"exam": {"tables": {"shared_students": [{"exam_a": a, "exam_b": b, "shared_students": n} for a, b, n in rows]}}, "university": university}

    def test_weeks(self):
        # Sunday 3 January: S. Monday 4: A and B. Saturday 9: C. Sunday 10: D. F, a final, is no midterm.
        held = [midterm(n, f"2027-01-{d} {h} R1", of=n) for n, d, h in (("S", "03", "09:00-11:00"), ("A", "04", "09:00-11:00"), ("B", "04", "15:00-17:00"),
                                                                       ("C", "09", "09:00-11:00"), ("D", "10", "09:00-11:00"))]
        pairs = [("S", "A", 7), ("A", "B", 20), ("A", "C", 30), ("C", "D", 50), ("A", "D", 100), ("A", "F", 1000)]
        s = term(*held, modelInputs=self.shared(*pairs))
        s["exams"].append(exam("F", "2027-01-06 09:00-11:00 R1"))
        r = evaluate_exams(s)["midterms"]
        # from Monday: S | A B C D | -> D is the Sunday that ends the week
        self.assertEqual((r["placed"], r["per_week"], r["pairs_in_one_week"]), (5, {"2026-12-28": 1, "2027-01-04": 4}, 7))  # 6 pairs, A-B on one date twice
        self.assertEqual(r["same_week"], 20 + 30 + 50 + 100)  # A-B also, though on one day
        got = exam_objective(s)
        self.assertAlmostEqual(got["costs"]["same_week"], 1)  # 200 / 100 x 0.5
        self.assertAlmostEqual(got["costs"]["week_load"], 0.14)  # 7 / 100 x 2
        self.assertAlmostEqual(got["terms"]["same_day"], 0.2)
        # from Sunday: S A B C | D
        s["modelInputs"]["university"]["days"] = SUN_TO_THU
        r = evaluate_exams(s)["midterms"]
        self.assertEqual((r["per_week"], r["pairs_in_one_week"], r["same_week"]), ({"2027-01-03": 4, "2027-01-10": 1}, 7, 7 + 20 + 30))
        # known students: s1 has A, B and C (3 pairs), s2 A and D, s3 A and F
        r = evaluate_exams(s, {"s1": ["A", "B", "C"], "s2": ["A", "D"], "s3": ["A", "F"]})["midterms"]
        self.assertEqual(r["same_week"], 3)

    def test_week_load_tells_one_date_from_two(self):
        # three midterms in one week: 3 pairs on three dates; two of them on one date: 1 + 1 + 2; all on one date: 3 x 2
        for days, load in (((4, 5, 6), 3), ((4, 4, 6), 4), ((4, 4, 4), 6), ((4, 4, 11), 2), ((4, 11, 18), 0)):
            s = term(*(midterm(f"M{i}", f"2027-01-{d:02d} {9 + 3 * i:02d}:00-{11 + 3 * i}:00 R1", of=f"M{i}") for i, d in enumerate(days)))
            self.assertEqual(evaluate_exams(s)["midterms"]["pairs_in_one_week"], load, days)
            self.assertAlmostEqual(exam_objective(s)["costs"]["week_load"], load / 50, msg=str(days))

    def test_grading_is_for_finals(self):
        s = term(midterm("M", "2027-01-20 09:00-11:00 R1", gradingLoad=400))
        s["exams"].append(exam("F", "2027-01-20 12:00-14:00 R1", gradingLoad=80))
        s["examWindows"].append({"type": "Final", "date": "2027-01-18", "start": "08:00", "end": "20:00"})
        self.assertAlmostEqual(exam_objective(s)["costs"]["grading"], 1)  # 80 x 2 days / 40 x 0.25; nothing for M
        self.assertEqual(evaluate_exams(s)["finals"], {"placed": 1, "proposed_days": 10, "days": 1})
        s["modelInputs"] = {"university": {"rules": {"finals_days": 12}}}
        self.assertEqual(evaluate_exams(s)["finals"]["proposed_days"], 12)

    def missed(self, *courses, when=f"{MON} 09:00-11:00 R1", rows=(("M", "P 1", 40),), others=()):
        s = term(midterm("M", when, of="C"), *others, courses=courses, modelInputs=self.shared(*rows))
        s["exams"] += [exam("P 1")]
        return evaluate_exams(s)["objective_terms"]["missed_class"] * 100

    def test_missed_class(self):
        one = cls("P 1-1", "Mon 08:40-09:30 R2")
        self.assertAlmostEqual(self.missed(course("P 1", one)), 40)
        s = term(midterm("M", f"{MON} 09:00-11:00 R1"), courses=[course("P 1", one)], modelInputs=self.shared(("M", "P 1", 40)))
        s["exams"].append(exam("P 1"))
        self.assertAlmostEqual(exam_objective(s)["costs"]["missed_class"], 4)  # 40 / 100 x 10
        # touching, another day, a practice class only, the exam's own course, nobody shared
        self.assertEqual(self.missed(course("P 1", one), when=f"{MON} 09:30-11:30 R1"), 0)
        self.assertEqual(self.missed(course("P 1", one), when=f"{TUE} 09:00-11:00 R1"), 0)
        self.assertEqual(self.missed(course("P 1", labs=[one])), 0)
        self.assertEqual(self.missed(course("C", cls("C-1", "Mon 08:40-09:30 R2")), rows=[("M", "C final", 9)], others=[midterm("C final")]), 0)
        self.assertEqual(self.missed(course("P 1", one), rows=[]), 0)
        # two lectures: the students can be in the other one; but one without a place is none
        self.assertEqual(self.missed(course("P 1", one, cls("P 1-2", "Tue 08:40-09:30 R2"))), 0)
        self.assertAlmostEqual(self.missed(course("P 1", one, cls("P 1-2", ""))), 40)

    def test_missed_class_dates_and_weeks(self):
        for fields, wanted in ((dict(scheduleType="Biweekly", weekAnchor="2026-12-21"), 40), (dict(scheduleType="Biweekly", weekAnchor="2026-12-28"), 0),
                               (dict(toDate="2027-01-03"), 0), (dict(toDate=MON), 40), (dict(fromDate=TUE), 0)):
            self.assertAlmostEqual(self.missed(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R2", **fields))), wanted, msg=str(fields))

    def test_missed_class_counts_a_course_once(self):
        # two meetings of one lecture during the exam; the most that an exam of P shares: 40, 25 -> 40. Q adds 5
        p, q = course("P 1", cls("P 1-1", "Mon 08:40-09:30 R2", "Ann A", "Mon 10:40-11:30 R2")), course("Q", cls("Q-1", "Mon 09:40-10:30 R3"))
        rows = [("M", "P 1", 40), ("P 1 mid", "M", 25), ("M", "Q", 5)]
        others = [midterm("P 1 mid", of="P 1"), midterm("Q", of="Q")]
        self.assertAlmostEqual(self.missed(p, q, rows=rows, others=others), 45)
        # a final during a class costs nothing here
        s = plan(exam("M", f"{MON} 09:00-11:00 R1"), exam("P 1"), courses=[p], modelInputs=self.shared(*rows))
        self.assertEqual(evaluate_exams(s)["midterms"], {"placed": 0, "per_week": {}, "pairs_in_one_week": 0, "same_week": 0, "missed_class": 0})
        # known students: two of the three that take P 1 also have M
        s = term(midterm("M", f"{MON} 09:00-11:00 R1"), midterm("P 1", of="P 1"), courses=[p])
        self.assertEqual(evaluate_exams(s, {"s1": ["M", "P 1"], "s2": ["P 1", "M"], "s3": ["P 1"]})["midterms"]["missed_class"], 2)

    def test_weights(self):
        s = term(midterm("A", f"{MON} 09:00-11:00 R1", of="A"), midterm("B", f"{TUE} 09:00-11:00 R1", of="B"), modelInputs=self.shared(("A", "B", 100)))
        got = exam_objective(s, {"same_week": 4, "week_load": 100})
        self.assertAlmostEqual(got["costs"]["same_week"], 4)
        self.assertAlmostEqual(got["costs"]["week_load"], 1)
        # next day 1 + same week 0.5 + week load 0.02 + 2 rooms + 40 empty seats 0.4
        self.assertAlmostEqual(exam_objective(s)["total"], 3.92)


class Courses(unittest.TestCase):
    def test_moves_rooms_and_seats(self):
        before = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1", "Ann A", "Wed 08:40-09:30 R1", demand=20)),
                          course("Q 1", cls("Q 1-1", "Tue 08:40-09:30 R2", "Bob B")), course("R 1", cls("R 1-1", "", "Bob B")))
        after = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R2", "Ann A", "Thu 08:40-09:30 R1", demand=20)),
                         course("Q 1", cls("Q 1-1", "", "Bob B")), course("R 1", cls("R 1-1", "Fri 08:40-09:30 R2", "Bob B")))
        r = evaluate_courses(before, after)
        # P moved Wed -> Thu and changed one room; Q lost its place and R is new: neither is a move
        self.assertEqual((r["placed"], r["unplaced"], r["moved_meetings"], r["room_changes"]), (2, 1, 1, 1))
        # empty: P 10 x 2 slots + 10 x 1, R 20 x 1 = 50. Offered 30 x 4 = 120, used 20 x 3 + 10 = 70
        self.assertEqual(r["empty_seat_slots"], 50)
        self.assertAlmostEqual(r["room_fit_percent"], 100 * 70 / 120)
        self.assertEqual(evaluate_courses(before, after, {"capacityMargin": 50})["empty_seat_slots"], 15)  # P 30 - 30 = 0, R 30 - 15
        # Ann teaches 110 on Monday and 50 on Thursday, Bob 50 on Friday: mean 70
        self.assertEqual(r["instructor_daily_minutes"], {"by_person": {"Ann A": {"Monday": 110, "Thursday": 50}, "Bob B": {"Friday": 50}}, "max": 110, "mean": 70})
        # 1 x 10 + 1 x 5 + 50 x 0.01 = 15.5
        self.assertAlmostEqual(course_objective((before, after))["total"], 15.5)
        # weights: settings before workbook before default; both spellings: 1 + 2 + 0.5
        after["modelInputs"] = {"course": {"tables": {"weights": [{"name": "moved", "weight": 7}, {"name": "room_change", "weight": 2}]}}}
        self.assertAlmostEqual(course_objective((before, after), {"moved": 1})["total"], 3.5)

    def test_preferences_and_faculty_hour(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1", "Ann A", learningAssistant="bob@x.invalid"), department="CS"),
                     course("Q 1", labs=[cls("Q 1-L", "Mon 13:40-14:30 R1", "Ann A"), cls("Q 1-M", "Mon 12:40-13:30 R1", "Bob B"), cls("Q 1-N", "Tue 11:40-12:30 R1", "Bob B")]),
                     departments=[{"name": "CS", "faculty": "FENS"}],
                     modelInputs={"course": {"tables": {
                         "instructor_preferences": [{"instructor": "Ann", "day": "Mon", "slot": 0, "penalty": 3}, {"instructor": "ann@x.invalid", "day": "Mon", "slot": 1, "penalty": 1},
                                                    {"instructor": "Bob B", "day": "Mon", "slot": 1, "penalty": 2}, {"instructor": "Ann", "day": "Mon", "slot": 5, "penalty": 5}],
                         "faculty_hours": [{"faculty": "FENS", "day": "Mon", "slot": 1}, {"faculty": "FENS", "day": "Mon", "slot": 5}]}}})
        s["instructors"][0]["availability"] = {"0-8": "Preferred"}
        r = evaluate_courses(None, s)
        self.assertEqual(r["preference_points"], 6)  # lecture: Ann 3 + 1, Bob 2
        self.assertEqual(r["preference_points_lead_all_classes"], 9)  # Ann 3 + 1, and 5 in the lab
        self.assertEqual((r["meetings_outside_preferred"], r["hours_outside_preferred"]), (2, 2))  # 09:40 of the lecture, the lab
        self.assertEqual(r["faculty_hour_slots"], 1)  # slot 5 holds a class without that faculty
        self.assertEqual(r["morning_practice"], 1)  # 11:40; 12:40 itself is not before 12:40
        self.assertEqual(evaluate_courses(None, s, rules={"morning_until": "12:41"})["morning_practice"], 2)
        # 6 x 0.1 + 1 x 3 + 1 x 2 + empty 20 seats x (2 + 1 + 1 + 1) slots x 0.01 = 1 -> 6.6
        self.assertAlmostEqual(course_objective(r)["total"], 6.6)
        # time_grid renames slot 1 to 08:40: Ann 3 + 1, Bob 2 on the same slot; the faculty hour moves along
        s["modelInputs"]["course"]["tables"]["time_grid"] = [{"day": "Mon", "slot": 1, "label": "08:40-09:30"}]
        self.assertEqual((evaluate_courses(None, s)["preference_points"], evaluate_courses(None, s)["faculty_hour_slots"]), (6, 1))

    def test_order_code_and_spread(self):
        s = semester(course("CS 1", cls("CS 1-1", "Tue 08:40-10:30 R1"), cls("CS 1-2", "Tue 09:40-10:30 R2", "Bob B"),
                            labs=[cls("CS 1-A", "Mon 13:40-14:30 R1", activityType="Recitation"), cls("CS 1-B", "Mon 13:40-14:30 R2", activityType="Recitation"),
                                  cls("CS 1-C", "Mon 13:40-14:30 R3", activityType="Discussion"), cls("CS 1-D", "Tue 10:40-11:30 R3", activityType="Lab")]),
                     course("CS 2", cls("CS 2-1", "Tue 08:40-10:30 R3", "Cem C")), course("CS 3", cls("CS 3-1", "Tue 08:40-09:30 R3", "Dan D")),
                     modelInputs={"course": {"tables": {"prerequisites": [{"course": "CS 3", "prerequisite": "CS 2"}, {"course": "CS 2", "prerequisite": "CS 0"}]}}})
        r = evaluate_courses(None, s)
        self.assertEqual(r["order_pairs"], 4)  # A and B before both lectures; the discussion is free; D starts when they end
        # 08:40: 1-1 with 2-1 and 3-1 (2-1 with 3-1 is a prerequisite): 2. 09:40: 1-1 and 1-2 with 2-1: 2
        self.assertEqual(r["samecode_slots"], 4)
        s["modelInputs"]["course"]["tables"]["prerequisites"].append({"course": "CS 0", "prerequisite": "CS 1"})
        self.assertEqual(evaluate_courses(None, s)["samecode_slots"], 0)  # 3 needs 2 needs 0 needs 1
        self.assertEqual((r["spread_lecture"], r["spread_other"]), (1, 1))  # 09:40 on Tuesday; two recitations, one discussion
        # order 4 + samecode 4 + 0.5 + 0.2 = 8.7; empty 20 x (2 + 1 + 1 + 1 + 1 + 1 + 2 + 1) x 0.01 = 2; morning: D, 2
        self.assertAlmostEqual(course_objective(r)["total"], 12.7)
        s["modelInputs"]["course"]["tables"]["order_exceptions"] = [{"course": "CS 1"}]
        self.assertEqual(evaluate_courses(None, s)["order_pairs"], 0)

    def test_biweekly_is_not_parallel(self):
        s = semester(course("P 1", *(cls(f"P 1-{i}", "Mon 08:40-09:30 R1", scheduleType="Biweekly", weekAnchor=a) for i, a in enumerate(("2026-09-28", "2026-10-05")))))
        self.assertEqual(evaluate_courses(None, s)["spread_lecture"], 0)

    def test_spread_counts_the_date_with_the_most(self):
        # Mondays: 1 and 2 in the first half, 3 and 4 in the second, 5 always -> at most three on one date: 2 beyond the first
        halves = [dict(fromDate="2026-09-28", toDate="2026-11-15")] * 2 + [dict(fromDate="2026-11-16", toDate="2027-01-08")] * 2 + [{}]
        s = semester(course("P 1", *(cls(f"P 1-{i}", "Mon 08:40-09:30 R1", **h) for i, h in enumerate(halves))))
        self.assertEqual(evaluate_courses(None, s)["spread_lecture"], 2)

    def test_soft_group_without_a_weight(self):
        info = blocks(("G", "P 1"), ("G", "Q 1"), policies={"G": "Soft (Weighted)"})
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1")), course("Q 1", cls("Q 1-1", "Mon 08:40-10:30 R2", "Bob B")), modelInputs=info)
        for weights, cost in ((None, 1), ({}, 1), ({"H": 80}, 1), ({"G": ""}, 1), ({"G": 0}, 0), ({"G": 100}, 2)):  # two slots x 50 / 100
            info["course"]["blockWeights"] = weights
            self.assertAlmostEqual(evaluate_courses(None, s)["objective_terms"]["soft_block"], cost, msg=str(weights))

    def test_all_groups_are_soft_with_the_setting(self):
        soft = {"relaxations": {"academicBlocks": "soft"}}
        labs = [cls("X 2-R", "Wed 08:40-09:30 R1", activityType="Recitation"), cls("X 2-L", "Wed 08:40-09:30 R2", "Bob B", activityType="Lab")]
        info = blocks(("G", "Q 1"), ("G", "X 2"))
        s = semester(course("Q 1"), course("X 2", labs=labs), modelInputs=info)
        cost = lambda settings=None: evaluate_courses(None, s, settings)["objective_terms"]["soft_block"]
        # the only recitation and the only lab of one course at one slot: 1 x 50 / 100
        self.assertEqual((cost(), cost(soft)), (0, 0.5))
        self.assertAlmostEqual(course_objective((None, s), {"soft_block": 4}, soft)["costs"]["soft_block"], 2)
        for policy, wanted in (("Multi-Section Choice", (0, 0.5)), ("All-Pairs", (0, 0.5)), ("Lectures Only", (0, 0.5)), ("Off", (0, 0)), ("Soft (Weighted)", (0.5, 0.5))):
            info["course"]["blockPolicies"] = {"G": policy}
            self.assertEqual((cost(), cost(soft)), wanted, policy)
        info["course"].update(blockPolicies={}, blockWeights={"G": 80})
        self.assertEqual(cost(soft), 0.8)
        # a row of standardRules never makes a soft group
        s.update(modelInputs={}, standardRules=[{"name": "N", "type": "Different Time", "elements": "Q 1,X 2", "blockPolicy": "Multi-Section Choice"}])
        self.assertEqual((cost(), cost(soft)), (0, 0))

    def test_soft_groups_and_gaps(self):
        info = blocks(("G", "P 1"), ("G", "Q 1"), ("G", "R 1"), policies={"G": "Soft (Weighted)"})
        info["course"].update(blockWeights={"G": 50}, clashWeights=[{"courseA": "P 1", "courseB": "Q 1", "weight": 20}, {"courseA": "P 1", "courseB": "S 1", "weight": 100}])
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1")), course("Q 1", cls("Q 1-1", "Mon 08:40-10:30 R2", "Bob B")),
                     course("R 1", cls("R 1-1", "Mon 12:40-13:30 R3", "Cem C"), labs=[cls("R 1-L", "Mon 13:40-14:30 R3", "Cem C")]), modelInputs=info)
        r = evaluate_courses(None, s)
        # P and Q share two slots: in G and in the clash weight. 2 x 0.5 + 2 x 0.2 = 1.4
        self.assertEqual(r["soft_group_slots"], 4)
        self.assertAlmostEqual(r["objective_terms"]["soft_block"], 1.4)
        # idle: 10:30 to 12:40 = 130; the 10 minutes before the lab are a normal break
        self.assertEqual(r["group_idle_minutes"], {"G": 130})


if __name__ == "__main__":
    unittest.main()
