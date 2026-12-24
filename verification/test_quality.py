"""Tests of the independent quality evaluator, with numbers worked out by hand.

    .venv/Scripts/python -m unittest discover -s verification
"""

import os
import sys
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model")]

from exact_oracle import best_objective  # noqa: E402
from feasibility_checker import objective  # noqa: E402
from quality import course_quality, exam_quality, exam_score, fairness  # noqa: E402
from run_job import process  # noqa: E402
from run_synthetic import run_model_alone  # noqa: E402
from scale import fall_courses, fall_exams, fall_term  # noqa: E402
from exam_checker import all_exams_fit, check_exams, plan_problems  # noqa: E402
from feasibility_checker import check_workspace  # noqa: E402
from sweep import exam_term_of, front, name_proctors  # noqa: E402
from synthetic import book, MON, TUE, WED, exam, exam_term, period, room, sec, web, workspace  # noqa: E402

PERIODS = [period(d, s, e, workbookPeriod=True) for d in (MON, TUE, WED)
           for s, e in (("09:00", "11:00"), ("11:20", "13:20"), ("14:00", "16:00"))]


def sit(course, date, start, *rooms, seats=20, watch=(), **more):
    """An exam of two hours with its place, and one proctor per room."""
    watch = [*watch, *[""] * len(rooms)][: len(rooms)]
    end = f"{int(start[:2]) + 2:02d}{start[2:]}"
    return exam(course, seats, date=date, start=start, end=end, classroom=rooms[0], extraRooms=list(rooms[1:]),
                invigilator=watch[0], roomDetails=[dict(room=r, staff=p) for r, p in zip(rooms[1:], watch[1:]) if p], **more)


ROOMS = [room("R1", 50), room("R2", 30), room("R3", 100)]


def plan(*exams, rooms=ROOMS, **more):
    return exam_term(rooms, list(exams), PERIODS, **more)


class Students(unittest.TestCase):
    def test_exams_with_a_short_break_are_back_to_back(self):
        shared = [("A 1", "B 1", 30), ("A 1", "C 1", 7), ("B 1", "C 1", 5)]
        q = exam_quality(plan(sit("A 1", MON, "09:00", "R1"), sit("B 1", MON, "11:20", "R1"), sit("C 1", MON, "14:00", "R1"), shared=shared))
        # 20 minutes between A and B, 40 between B and C, three hours between A and C
        self.assertEqual((q["backToBack"], q["sameDay"], q["nextDay"], q["overlap"]), (35, 42, 0, 0))

    def test_the_order_of_the_exams_does_not_matter(self):
        q = exam_quality(plan(sit("B 1", MON, "11:20", "R1"), sit("A 1", MON, "09:00", "R1"), shared=[("A 1", "B 1", 30)]))
        self.assertEqual(q["backToBack"], 30)

    def test_the_evening_and_the_next_morning_are_consecutive_days(self):
        q = exam_quality(plan(sit("A 1", MON, "14:00", "R1"), sit("B 1", TUE, "09:00", "R1"), sit("C 1", WED, "09:00", "R1"),
                              shared=[("A 1", "B 1", 30), ("A 1", "C 1", 9)]))
        self.assertEqual((q["backToBack"], q["sameDay"], q["nextDay"]), (0, 0, 30))

    def test_overlapping_exams_are_not_counted_as_back_to_back(self):
        q = exam_quality(plan(sit("A 1", MON, "09:00", "R1"), sit("B 1", MON, "09:00", "R2"), shared=[("A 1", "B 1", 30)]))
        self.assertEqual((q["overlap"], q["backToBack"], q["sameDay"]), (30, 0, 0))

    def test_daily_load_of_known_students(self):
        state = plan(sit("A 1", MON, "09:00", "R1"), sit("B 1", MON, "11:20", "R1"), sit("C 1", MON, "14:00", "R1"), sit("D 1", TUE, "09:00", "R1"))
        q = exam_quality(state, {"s1": ["A 1", "B 1", "C 1", "D 1"], "s2": ["A 1", "B 1"], "s3": ["D 1"], "s4": []})
        # s1 has a day of 3 and a day of 1, s2 a day of 2, s3 a day of 1
        self.assertEqual(q["students"], dict(count=3, days={1: 2, 2: 1, 3: 1}, most=3, twoOrMore=2, threeOrMore=1, backToBack=2, backToBackPairs=3, overlapPairs=0))

    def test_course_plans_stand_in_for_students(self):
        state = plan(sit("A 1", MON, "09:00", "R1"), sit("B 1", MON, "11:20", "R1"), sit("C 1", MON, "14:00", "R1"))
        rows = state["modelInputs"]["exam"]["tables"]["shared_students"] = [
            dict(exam_a=a, exam_b=b, shared_students=10, block="P1") for a, b in (("A 1", "B 1"), ("B 1", "C 1"), ("A 1", "C 1"))]
        rows.append(dict(exam_a="A 1", exam_b="B 1", shared_students=10, block="P2"))
        self.assertEqual(exam_quality(state)["cohorts"], dict(count=2, days={2: 1, 3: 1}, most=3, twoOrMore=2, threeOrMore=1, backToBack=2, backToBackPairs=3, overlapPairs=0))

    def test_a_midterm_does_not_count_against_the_final_of_another_course(self):
        # both sittings carry the course's name; only the one that is held on that day counts
        state = plan(sit("A 1", MON, "09:00", "R1"), dict(sit("A 1", WED, "09:00", "R1"), type="Midterm"), sit("B 1", MON, "11:20", "R1"), shared=[("A 1", "B 1", 30)])
        self.assertEqual(exam_quality(state)["sameDay"], 30)


class RoomsAndGrading(unittest.TestCase):
    def test_empty_seats_and_the_part_a_smaller_room_would_have_saved(self):
        q = exam_quality(plan(sit("A 1", MON, "09:00", "R3", seats=25), sit("B 1", MON, "09:00", "R1", "R2", seats=70)))["rooms"]
        # A: 75 empty in R3, 5 in R2. B: 10 empty in two rooms, 30 in R3 alone: nothing to save.
        self.assertEqual((q["bookings"], q["emptySeats"], q["avoidableSeats"], q["extraRooms"]), (3, 85, 70, 1))
        self.assertAlmostEqual(q["seatUse"], 95 / 180, places=4)

    def test_the_most_rooms_at_once_decide_how_many_proctors_are_needed(self):
        q = exam_quality(plan(sit("A 1", MON, "09:00", "R1", "R2"), sit("B 1", MON, "10:00", "R3"), sit("C 1", MON, "11:20", "R1"), sit("D 1", TUE, "09:00", "R1")))["rooms"]
        self.assertEqual((q["atOnce"], q["roomPairs"], q["bookings"]), (3, 3, 5))  # two of A with one of B, one of B with one of C

    def test_exam_seats_replace_the_ordinary_ones(self):
        rooms = [dict(room("R1", 50), web=dict(examCapacity=30))]
        self.assertEqual(exam_quality(plan(sit("A 1", MON, "09:00", "R1"), rooms=rooms))["rooms"]["emptySeats"], 10)

    def test_grading_waits_from_the_first_day_of_the_same_kind_of_exam(self):
        state = plan(sit("A 1", WED, "09:00", "R1", gradingLoad=80))
        state["examWindows"].append(period("2026-11-04", kind="Midterm"))
        self.assertEqual(exam_quality(state)["gradingDelay"], 4)  # 80 / 40 for two days

    def test_an_exam_without_a_place_counts_with_its_students(self):
        q = exam_quality(plan(exam("A 1", 33), sit("B 1", MON, "09:00", "R1")))
        self.assertEqual((q["exams"], q["placed"], q["unplaced"], q["unplacedStudents"]), (2, 1, 1, 33))


def mid(name, date, start="09:00", *rooms, of=None, **more):
    return dict(sit(name, date, start, *(rooms or ("R1",)), **more), type="Midterm", course=of or name)


JANUARY = [period(f"2027-01-{d:02d}", "08:40", "21:00", kind="Midterm") for d in range(1, 32)]


def term(*exams, university=None, **more):
    state = exam_term(ROOMS, list(exams), JANUARY + PERIODS, **more)
    state["modelInputs"]["university"] = university or {}
    return state


def lecture(name, course, day="MONDAY", start="08:40", end="09:30", place="R2", staff="T1", **more):
    return web(sec(name, course, staff=staff), day=day, start=start, end=end, classroom=place, **more)


class Midterms(unittest.TestCase):
    def test_the_weeks_of_the_term_and_students_with_two_midterms_in_one(self):
        # 4 January 2027 is a Monday, the 10th a Sunday. A and B are on one date: that pair counts twice in weekPairs
        exams = [mid("A 1", MON), mid("B 1", MON, "14:00"), mid("C 1", "2027-01-10"), mid("D 1", "2027-01-11"), sit("F 1", TUE, "09:00", "R1")]
        shared = [("A 1", "B 1", 5), ("A 1", "C 1", 7), ("C 1", "D 1", 11), ("A 1", "F 1", 100)]
        known = dict(s1=["A 1", "B 1", "C 1"], s2=["C 1", "D 1"], s3=["A 1", "F 1"], s4=["A 1", "C 1"])
        q = exam_quality(term(*exams, shared=shared), known)["midterms"]
        self.assertEqual(q, dict(placed=4, weeks={MON: 3, "2027-01-11": 1}, most=3, weekPairs=4, sameWeek=12, missedClass=0, studentsWithTwoInAWeek=2))
        q = exam_quality(term(*exams, shared=shared, university=dict(days=["Sunday", "Monday"])), known)["midterms"]
        self.assertEqual(q, dict(placed=4, weeks={"2027-01-03": 2, "2027-01-10": 2}, most=2, weekPairs=3, sameWeek=16, missedClass=0, studentsWithTwoInAWeek=2))

    def test_a_pair_on_one_date_counts_twice(self):
        for dates, load in (((MON, TUE, WED), 3), ((MON, MON, WED), 4), ((MON, MON, MON), 6), ((MON, MON, "2027-01-11"), 2)):
            q = exam_quality(term(*(mid(f"{c} 1", d, start) for c, d, start in zip("ABC", dates, ("09:00", "12:00", "15:00")))))
            self.assertEqual(q["midterms"]["weekPairs"], load, dates)
            self.assertAlmostEqual(exam_score(q) - exam_score(q, dict(week_load=0)), load / 50)

    def missed(self, *sections, start="09:00", rows=(("M 1", "P 1", 40),)):
        return exam_quality(term(mid("M 1", MON, start), exam("P 1"), sections=sections, shared=rows))["midterms"]["missedClass"]

    def test_students_miss_the_only_lecture_of_another_course(self):
        self.assertEqual(self.missed(lecture("P-1", "P 1")), 40)
        self.assertEqual(self.missed(lecture("P-1", "P 1"), start="09:30"), 0)
        self.assertEqual(self.missed(lecture("P-1", "P 1", day="TUESDAY")), 0)
        self.assertEqual(self.missed(lecture("P-1", "P 1"), lecture("P-2", "P 1", day="TUESDAY")), 0)
        self.assertEqual(self.missed(lecture("P-1", "P 1"), sec("P-2", "P 1")), 40)  # the second has no place
        self.assertEqual(self.missed(web(sec("P-L", "P 1", "lab"), day="MONDAY", start="08:40", end="09:30", classroom="R2")), 0)
        self.assertEqual(self.missed(lecture("P-1", "P 1"), rows=()), 0)

    def test_a_class_is_only_missed_in_a_week_in_which_it_meets(self):
        for more, students in ((dict(scheduleType="Biweekly", weekAnchor="2026-12-21"), 40), (dict(scheduleType="Biweekly", weekAnchor="2026-12-28"), 0),
                               (dict(fromDate="2026-09-28", toDate="2027-01-03"), 0), (dict(fromDate="2026-09-28", toDate=MON), 40)):
            self.assertEqual(self.missed(lecture("P-1", "P 1", **more)), students, more)

    def test_grading_waits_only_for_finals(self):
        state = term(mid("M 1", "2027-01-25", gradingLoad=400), sit("F 1", WED, "09:00", "R1", gradingLoad=80))
        self.assertEqual(exam_quality(state)["gradingDelay"], 4)  # 80 / 40 for two days

    def test_the_score_counts_the_costs_of_midterms(self):
        state = term(mid("M 1", MON), mid("N 1", WED), exam("P 1"), sections=[lecture("P-1", "P 1")], shared=[("M 1", "P 1", 40), ("M 1", "N 1", 100)])
        # 100 in one week 0.5, one pair 0.02, 40 miss a class 4, one unplaced 1000, two rooms 2, 60 empty seats 0.6
        self.assertAlmostEqual(exam_score(exam_quality(state)), 1007.12)


class MidtermRules(unittest.TestCase):
    """exam_checker.py: E9, E14 and E15 of docs/MODEL_SPEC.md."""

    def codes(self, after, before=None, **settings):
        """What check_exams finds in a run, or without `before` what is wrong with the plan itself."""
        return sorted([v.code for v in check_exams(before, after, settings)] if before else [c for c, _ in plan_problems(after, settings)])

    def test_a_midterm_keeps_clear_of_classes_whatever_the_setting(self):
        for avoid in (True, False):
            clash = lambda e, *s: self.codes(term(e, sections=s, people=dict(T1={})), avoidTeaching=avoid)
            own, other = lecture("M-1", "M 1"), lecture("P-1", "P 1")
            self.assertEqual(clash(mid("M 1", MON), own), ["exam-teaching"])
            self.assertEqual(clash(mid("M 1", MON, "09:30"), own), [])
            self.assertEqual(clash(mid("M 1", MON), other), [])  # students of another course: a cost
            self.assertEqual(clash(mid("M 1", MON, "09:00", "R2"), other), ["exam-teaching"])
            self.assertEqual(clash(mid("M 1", MON, watch=["t1@x.invalid"]), other), ["exam-teaching"])
            self.assertEqual(clash(mid("M 1", MON, watch=["t1@x.invalid"]), lecture("P-1", "P 1", staffPolicy="Coordinator Only")), ["exam-teaching"])
            self.assertEqual(clash(mid("M 1", MON), lecture("M-1", "M 1", scheduleType="Biweekly", weekAnchor="2026-12-28")), [])
            self.assertEqual(clash(sit("M 1", MON, "09:00", "R1"), own), ["exam-teaching"] if avoid else [])

    def test_two_midterms_of_one_course_are_three_weeks_apart(self):
        pair = lambda date, of="C 1", **more: term(mid("X", MON, of="C 1"), mid("Y", date, of=of), **more)
        self.assertEqual(self.codes(pair("2027-01-24")), ["exam-midterm-gap"])  # 20 days
        self.assertEqual(self.codes(pair("2027-01-25")), [])  # 21 days
        self.assertEqual(self.codes(pair(TUE, of="D 1")), [])
        self.assertEqual(self.codes(pair("2027-01-24"), relaxations=dict(examSoftConflicts=True)), ["exam-midterm-gap"])  # no longer a setting
        for gap, wrong in ((8, ["exam-midterm-gap"]), (7, [])):
            self.assertEqual(self.codes(pair("2027-01-11", university=dict(rules=dict(midterm_gap_days=gap)))), wrong)
        self.assertEqual(self.codes(term(mid("X", MON, of="C 1"), dict(sit("Y", WED, "09:00", "R1"), course="C 1"))), [])  # a midterm and a final
        # they may overlap as well: that is said too
        self.assertEqual(self.codes(term(mid("X", MON, of="C 1"), mid("Y", MON, "09:00", "R2", of="C 1"))), ["exam-midterm-gap", "exam-students"])
        # exams that a run must leave where they are may keep the problem
        old = pair("2027-01-24")
        self.assertEqual(self.codes(old, old), [])
        self.assertEqual(self.codes(old, old, reschedule=True), ["exam-midterm-gap"])
        self.assertEqual(self.codes(old, old, reschedule=True, examType="Final"), [])

    def test_relaxations_that_no_longer_exist_change_nothing(self):
        day = [sit(f"{c} 1", MON, start, "R1") for c, start in zip("ABC", ("09:00", "11:20", "14:00"))]
        wrong = {"exam-seats": plan(sit("A 1", MON, "09:00", "R1", seats=51)),
                 "exam-students": plan(sit("A 1", MON, "09:00", "R1"), sit("B 1", MON, "09:00", "R2"), shared=[("A 1", "B 1", 1)]),
                 "exam-daily": plan(*day, groups={e["course"]: ["G"] for e in day}),
                 "exam-grading": plan(sit("A 1", TUE, "09:00", "R1"), inputs=dict(gradingDeadline=MON)),
                 "exam-midterm-gap": term(mid("X", MON, of="C 1"), mid("Y", "2027-01-24", of="C 1"))}
        for old in ("unlockFixedTimes", "hardRulesToSoft", "examSoftConflicts", "softStudentLimits", "examAllowOverflow"):
            for settings in (dict(relaxations={old: True}), {old: True}):
                for code, state in wrong.items():
                    self.assertEqual(self.codes(state, **settings), [code], settings)

    def test_a_run_for_one_type_leaves_the_other_alone(self):
        blank = dict(exam("M 1"), type="Midterm", invigilator="")
        final, moved = sit("F 1", MON, "11:20", "R1"), sit("F 1", TUE, "11:20", "R1")
        free = dict(reschedule=True, examType="Final")
        self.assertEqual(self.codes(term(moved, mid("M 1", MON)), term(final, mid("M 1", MON)), **free), [])
        for now in (mid("M 1", TUE), mid("M 1", MON, "14:00"), mid("M 1", MON, "09:00", "R2"), mid("M 1", MON, "09:00", "R1", "R2"), blank):
            self.assertEqual(self.codes(term(final, now), term(final, mid("M 1", MON)), **free), ["exam-other-type"])
            self.assertEqual(self.codes(term(final, now), term(final, mid("M 1", MON)), reschedule=True), [])
        self.assertEqual(self.codes(term(final, mid("M 1", MON)), term(final, blank), **free), ["exam-other-type"])
        self.assertEqual(self.codes(term(moved, blank), term(final, blank), reschedule=True, examType="Midterm"), ["exam-other-type"])

    def test_exams_of_the_other_type_need_not_be_reported(self):
        state = term(exam("F 1"), dict(exam("M 1"), type="Midterm"))
        wrong = lambda n, **settings: [v.code for v in check_exams(state, state, settings, dict(unplaced=n))]
        self.assertEqual([wrong(n, examType="Final") for n in (0, 1, 2)], [["metrics"], [], []])
        self.assertEqual([wrong(n) for n in (1, 2)], [["metrics"], []])

    def test_the_exact_search_knows_the_rules_of_midterms(self):
        two = term(dict(exam("X"), type="Midterm", course="C 1"), dict(exam("Y"), type="Midterm", course="C 1"))
        for last, fits in (("2027-01-24", False), ("2027-01-25", True)):
            two["examWindows"] = [period(d, kind="Midterm") for d in (MON, last)]
            self.assertEqual(all_exams_fit(two), fits)
        # no window for the final: a run for midterms does not mind
        state = term(exam("F 1"), dict(exam("M 1"), type="Midterm"))
        state["examWindows"] = [period(MON, kind="Midterm")]
        self.assertFalse(all_exams_fit(state))
        self.assertTrue(all_exams_fit(state, dict(examType="Midterm")))


class Proctors(unittest.TestCase):
    PEOPLE = {p: {} for p in ("Ann", "Bob", "Cem", "Dee")}
    MAIL = [f"{p.lower()}@x.invalid" for p in PEOPLE]

    def test_duties_are_compared_over_everybody_who_could_have_had_one(self):
        a, b, c, _ = self.MAIL
        state = plan(sit("A 1", MON, "09:00", "R1", "R2", watch=(a, b)), sit("B 1", MON, "11:20", "R1", watch=(a,)),
                     sit("C 1", TUE, "09:00", "R1", watch=(a,)), sit("D 1", TUE, "11:20", "R1"), people=self.PEOPLE)
        q = exam_quality(state)["proctors"]
        self.assertEqual((q["needed"], q["unassigned"], q["people"], q["most"], q["least"], q["spread"]), (5, 1, 4, 3, 0, 3))
        self.assertEqual(q["backToBack"], 1)
        self.assertAlmostEqual(q["jain"], 16 / (4 * 10), places=4)  # duties 3, 1, 0, 0

    def test_no_named_proctor_is_not_called_fair(self):
        q = exam_quality(plan(sit("A 1", MON, "09:00", "R1"), people=self.PEOPLE))["proctors"]
        self.assertEqual((q["unassigned"], q["jain"], q["gini"]), (1, None, None))

    def test_fairness_indices(self):
        self.assertEqual(fairness([2, 2, 2, 2]), dict(jain=1.0, gini=0.0))
        self.assertEqual(fairness([4, 0, 0, 0]), dict(jain=0.25, gini=0.75))
        self.assertEqual(fairness([]), dict(jain=None, gini=None))


class Sweep(unittest.TestCase):
    def test_the_front_keeps_what_nothing_else_beats(self):
        rows = [dict(a=1, b=5), dict(a=2, b=2), dict(a=2, b=3), dict(a=5, b=1), dict(a=5, b=5), dict(a=1, b=5)]
        self.assertEqual([rows.index(r) for r in front(rows, ("a", "b"))], [0, 1, 3, 0])

    def test_proctors_are_named_as_the_exams_page_suggests_them(self):
        state = plan(sit("A 1", MON, "09:00", "R1", "R2"), sit("B 1", MON, "11:20", "R1"), sit("C 1", MON, "11:20", "R2"), people={p: {} for p in ("Ann", "Bob", "Cem")})
        q = exam_quality(name_proctors(state))["proctors"]
        self.assertEqual((q["unassigned"], q["overlap"], q["most"], q["least"], q["backToBack"]), (0, 0, 2, 1, 1))
        # three rooms at once cannot be watched by two people
        state["exams"].append(sit("D 1", MON, "09:00", "R3"))
        self.assertEqual(exam_quality(name_proctors(state, pool=2))["proctors"]["unassigned"], 1)


class Score(unittest.TestCase):
    def test_the_score_uses_the_units_of_the_workbook(self):
        state = plan(sit("A 1", MON, "09:00", "R1", gradingLoad=40), sit("B 1", MON, "11:20", "R1", gradingLoad=40), sit("C 1", TUE, "09:00", "R1", gradingLoad=40),
                     exam("D 1"), shared=[("A 1", "B 1", 200), ("A 1", "C 1", 100)])
        w = dict(unplaced=1000, same_day=5, next_day=1, back_to_back=3, grading=0.5, room=1, empty_seats=0.1)
        # one unplaced, 200 the same day and back to back, 100 the next day, one day of grading, 3 rooms, 90 empty seats
        self.assertAlmostEqual(exam_score(exam_quality(state), w), 1000 + 10 + 1 + 6 + 0.5 + 3 + 9)


    def test_a_room_of_another_type_has_a_weight(self):
        q = exam_quality(plan(sit("A 1", MON, "09:00", "R1", "R2", seats=80, preferredClassroomType="Laboratory")))
        # two rooms, no empty seat, both of another type
        self.assertAlmostEqual(exam_score(q), 2 + 2)
        self.assertAlmostEqual(exam_score(q, dict(wrong_type=5)), 2 + 10)
        self.assertAlmostEqual(exam_score(q, dict(wrong_type=0)), 2)


class Courses(unittest.TestCase):
    def term(self, *rows, rooms=ROOMS, prefs=(), slots=8):
        state = workspace(slots, rooms, list(rows))
        state["modelInputs"] = dict(course=dict(tables=dict(instructor_preferences=[dict(instructor=i, day=d, slot=h, penalty=n) for i, d, h, n in prefs])))
        return state

    @staticmethod
    def at(row, start, code, day="MONDAY", hours=1):
        return web(row, day=day, start=f"{start:02d}:40", end=f"{start + hours:02d}:30", classroom=code)

    def test_preferences_of_lectures_and_of_other_classes_are_kept_apart(self):
        state = self.term(self.at(sec("A-1", "CS 1", staff="T1", dist="2"), 8, "R1", hours=2), self.at(sec("A-R", "CS 1", "recitation", staff="T1"), 8, "R1", "TUESDAY"),
                          self.at(sec("B-1", "CS 2", staff="T2"), 8, "R2"), prefs=[("T1", "Mon", 0, 3), ("T1", "Mon", 1, 2), ("T1", "Tue", 0, 3), ("T2", "Fri", 0, 3)])
        q = course_quality(state)["preferences"]
        self.assertEqual((q["points"], q["otherPoints"], q["meetings"], q["people"], q["askedPeople"], q["worst"]), (5, 3, 1, 1, 2, 5))

    def test_empty_seat_hours_and_the_part_a_smaller_room_would_have_saved(self):
        state = self.term(self.at(sec("A-1", "CS 1", size=25, dist="2"), 9, "R3", hours=2), self.at(sec("B-1", "MATH 1", staff="T2", size=30), 9, "R2"))
        q = course_quality(state)["rooms"]
        self.assertEqual((q["emptySeatHours"], q["avoidableSeatHours"], q["meetings"]), (150, 140, 2))
        self.assertAlmostEqual(q["seatUse"], 80 / 230, places=4)

    def test_a_smaller_room_without_the_equipment_saves_nothing(self):
        rooms = [room("L1", 100, "lab"), room("R2", 30)]
        state = self.term(self.at(sec("A-L", "CS 1", "lab", size=20, need="lab"), 13, "L1"), rooms=rooms)
        self.assertEqual(course_quality(state)["rooms"]["avoidableSeatHours"], 0)

    def test_the_other_soft_rules(self):
        state = self.term(self.at(sec("A-1", "CS 1"), 10, "R1"), self.at(sec("A-R1", "CS 1", "recitation", staff="T2"), 9, "R2"),
                          self.at(sec("A-R2", "CS 1", "recitation", staff="T3"), 9, "R1"), self.at(sec("B-1", "CS 2", staff="T4"), 10, "R2"))
        q = course_quality(state)
        # two recitations in the morning, both before the lecture, at one hour; two CS lectures at one hour
        self.assertEqual((q["morning"], q["beforeLecture"], q["sameCode"], q["spreadLecture"], q["spreadOther"], q["placed"], q["unplaced"]), (2, 2, 1, 0, 1, 4, 0))

    def test_moves_are_measured_from_the_first_timetable(self):
        a, b = sec("A-1", "CS 1"), sec("B-1", "MATH 1", staff="T2")
        before = self.term(self.at(a, 10, "R1"), self.at(b, 10, "R2"))
        after = self.term(self.at(a, 11, "R1"), self.at(b, 10, "R3"))
        q = course_quality(after, before)
        self.assertEqual((q["moved"], q["roomChanged"]), (1, 1))


class FallSize(unittest.TestCase):
    """The instances of the weight sweep are as large as Fall 2026 (786 sections, 302 courses, 82 rooms, 296 exams, 20,874 exam seats)."""

    def test_the_exam_term_has_the_size_and_the_known_students_of_fall_2026(self):
        state, students = fall_exams(1)
        self.assertEqual((len(state["exams"]), len(state["examWindows"]), len(state["classrooms"]), len(state["instructors"])), (296, 40, 82, 238))
        self.assertTrue(18_000 < sum(e["demand"] for e in state["exams"]) < 24_000)
        taken = {}
        for names in students.values():
            self.assertEqual(len(set(names)), len(names))
            for n in names:
                taken[n] = taken.get(n, 0) + 1
        self.assertEqual(taken, {e["course"]: e["demand"] for e in state["exams"]})
        # the pairs that the planner is told about are the true numbers, but only for the course plans
        known = state["modelInputs"]["exam"]["tables"]["shared_students"]
        self.assertTrue(70 <= len(known) <= 160, len(known))
        r = known[0]
        self.assertEqual(r["shared_students"], sum({r["exam_a"], r["exam_b"]} <= set(v) for v in students.values()))

    def test_the_course_term_has_the_size_of_fall_2026_and_a_timetable_without_faults(self):
        state = fall_courses(1)
        q = course_quality(state)
        self.assertTrue(740 <= q["sections"] <= 830, q["sections"])
        self.assertEqual((q["unplaced"], len(state["classrooms"])), (0, 82))
        self.assertGreater(q["preferences"]["askedPeople"], 40)
        self.assertEqual(check_workspace(state, state), [])

    def test_a_seed_always_gives_the_same_term(self):
        self.assertEqual(fall_exams(3), fall_exams(3))
        self.assertEqual(fall_courses(3), fall_courses(3))
        self.assertNotEqual(fall_exams(3), fall_exams(4))


def place_exams(state, **weights):
    out = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=10, reschedule=True, weights=weights)))
    assert check_exams(state, out["candidate"], dict(reschedule=True)) == []
    return out


class ExamPlanner(unittest.TestCase):
    """What the weight sweep found wrong in the exam planner's score."""

    def test_only_the_ratio_of_the_weights_matters(self):
        state = plan(exam("A 1"), exam("B 1"), shared=[("A 1", "B 1", 100)])
        state["examWindows"] = PERIODS[:2]
        usual = dict(same_day=5, next_day=1, grading=0.5, room=1)
        self.assertEqual(place_exams(state, **usual)["metrics"]["placed"], 2)
        self.assertEqual(place_exams(state, **{k: 1000 * v for k, v in usual.items()})["metrics"]["placed"], 2)

    def test_the_midterm_periods_do_not_make_the_finals_expensive(self):
        state = plan(exam("A 1", gradingLoad=1500))
        state["examWindows"] = [period("2026-10-26", kind="Midterm"), *PERIODS]
        out = place_exams(state, empty_seats=0, crowding=0)
        self.assertEqual((out["metrics"]["placed"], out["metrics"]["gradingDelayUnits"], out["metrics"]["weightedCost"]), (1, 0, 1))

    def test_avoiding_consecutive_days_does_not_put_the_exams_on_one_day(self):
        state = plan(exam("A 1"), exam("B 1"), shared=[("A 1", "B 1", 100)])
        state["examWindows"] = [p for p in PERIODS if p["date"] != WED]
        self.assertEqual(exam_quality(place_exams(state, next_day=50)["candidate"])["sameDay"], 0)

    def test_two_exams_on_one_day_get_a_long_break(self):
        state = plan(exam("A 1"), exam("B 1"), shared=[("A 1", "B 1", 100)])
        state["examWindows"] = PERIODS[:3]
        out = place_exams(state, back_to_back=3)
        self.assertEqual(exam_quality(out["candidate"])["backToBack"], 0)
        self.assertEqual(out["metrics"]["backToBackShared"], 0)

    def test_the_usual_weights_do_not_put_most_exams_on_the_first_day(self):
        """Early grading alone filled one day: 271 of 320 exams on the first, seen on the site itself.
        The site warns of more than half of the exams on one day."""
        state = fall_term(1)
        for i, exam in enumerate(state["exams"]):
            exam["taCount"], exam["minGradingDays"] = i % 5, 2
        state["modelInputs"]["exam"]["gradingDeadline"] = "2027-01-20"
        placed = place_exams(state)["candidate"]["exams"]
        days = Counter(exam["date"] for exam in placed if exam["type"] == "Final")
        self.assertEqual(sum(days.values()), sum(exam["type"] == "Final" for exam in placed))
        self.assertLess(max(days.values()), sum(days.values()) / 2)

    def test_a_later_exam_can_still_move_an_earlier_one(self):
        # A comes first (two neighbours) and takes the first day. B and C can only be held on that day.
        state = plan(exam("A 1"), exam("B 1", kind="Midterm"), exam("C 1", kind="Midterm"), shared=[("A 1", "B 1", 100), ("A 1", "C 1", 100)])
        state["examWindows"] = [PERIODS[0], PERIODS[8], period(MON, "11:20", "13:20", "Midterm", workbookPeriod=True), period(MON, "14:00", "16:00", "Midterm", workbookPeriod=True)]
        self.assertEqual(exam_quality(place_exams(state)["candidate"])["sameDay"], 0)

    def test_empty_seats_can_count(self):
        # both exams prefer the first morning, where only the large room is left for the second one
        state = plan(exam("A 1", 45, gradingLoad=8), exam("B 1", 45, gradingLoad=4), rooms=[room("R1", 50), room("R3", 300)])
        self.assertEqual(exam_quality(place_exams(state, empty_seats=0, crowding=0)["candidate"])["rooms"]["emptySeats"], 260)
        self.assertEqual(exam_quality(place_exams(state, empty_seats=0.1, crowding=0)["candidate"])["rooms"]["emptySeats"], 10)

    def test_crowded_hours_can_count(self):
        # four exams and two free mornings: without the weight all are held in the first one
        rooms = [room(f"R{i}", 30) for i in range(4)]
        state = plan(*[exam(f"{c} 1", 20, gradingLoad=4) for c in "ABCD"], rooms=rooms)
        self.assertEqual(exam_quality(place_exams(state, crowding=0)["candidate"])["rooms"]["atOnce"], 4)
        q = exam_quality(place_exams(state, crowding=10)["candidate"])
        self.assertLessEqual(q["rooms"]["atOnce"], 2)

    def test_an_exam_that_fits_is_not_left_out(self):
        # found by the weight sweep: a course of this term meets so many others that every period was taken
        state, _ = exam_term_of("2", "all")
        self.assertEqual(place_exams(state, grading=0.1, empty_seats=0.01)["metrics"]["placed"], 296)

    def test_a_higher_price_of_late_grading_does_not_make_it_later(self):
        # found by the weight sweep: 0.5 graded earlier than 3 did
        state, _ = exam_term_of("1", "all")
        with ThreadPoolExecutor(2) as pool:
            usual, dear = pool.map(lambda g: exam_quality(place_exams(state, grading=g)["candidate"])["gradingDelay"], (0.5, 3))
        self.assertLess(dear, usual)

    def test_the_reported_cost_is_the_independent_one(self):
        state, _ = fall_exams(5)
        state["exams"] = state["exams"][:60]
        w = dict(unplaced=1000, same_day=5, next_day=1, back_to_back=3, grading=0.5, room=1, empty_seats=0.01, crowding=2)
        out = place_exams(state, **w)
        self.assertAlmostEqual(out["metrics"]["weightedCost"], exam_score(exam_quality(out["candidate"]), w), places=2)


class TeamModel(unittest.TestCase):
    def test_a_published_room_is_kept_when_leaving_it_costs_more_than_its_empty_seats(self):
        t = book(3, [room("R1", 60), room("R2", 30)], [sec("A-1", "CS 1", size=20)], published_meetings=[dict(section="A-1", meeting=1, day="Tue", slot=1, room="R1")])
        _, rows, _ = run_model_alone(t)
        self.assertAlmostEqual(objective(t, rows), best_objective(t))


if __name__ == "__main__":
    unittest.main()
