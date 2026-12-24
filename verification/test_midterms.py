"""Finals have a period of their own; midterms are held through the term, beside the classes."""

import os
import sys
import unittest
from collections import Counter
from copy import deepcopy
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model")]

from run_job import process  # noqa: E402
from scenario_report import exam_metrics  # noqa: E402
from semester_check import verify_exams  # noqa: E402
from synthetic import exam, exam_term, period, room, sec, web  # noqa: E402

FIRST = date(2026, 10, 19)  # a Monday
ROOMS = [room("R1", 50), room("R2", 50)]


def day(n):
    return (FIRST + timedelta(n)).isoformat()


def term(exams, weeks=4, shared=(), classes=(), finals=(), hours=("08:00", "18:00"), rules=None):
    """Teaching days from Monday to Friday, open for midterms in these hours."""
    windows = [period(day(n), *hours, "Midterm") for n in range(7 * weeks) if n % 7 < 5] + list(finals)
    state = exam_term(ROOMS, exams, windows, sections=classes, shared=list(shared))
    if rules:
        state["modelInputs"]["university"] = dict(rules=rules)
    return state


def midterm(course, number=1, students=20, **more):
    return exam(course, students, "Midterm", number=number, **more)


def run(state, **settings):
    result = process(dict(kind="exams", state=deepcopy(state), settings=dict(dict(seconds=5, avoidTeaching=False), **settings)))
    return result, [e for e in result["candidate"]["exams"]]


def held(course, date_, start, end, room_="R1", number=1, **more):
    return midterm(course, number, date=date_, start=start, end=end, classroom=room_, extraRooms=[], roomDetails=[], **more)


class Spread(unittest.TestCase):
    def test_midterms_are_spread_over_the_weeks(self):
        """Before, the cost of late grading pulled every midterm to the first days."""
        _, exams = run(term([midterm(f"C {i}", gradingLoad=100) for i in range(12)]))
        weeks = Counter((date.fromisoformat(e["date"]) - FIRST).days // 7 for e in exams)
        self.assertEqual(weeks, {0: 3, 1: 3, 2: 3, 3: 3})

    def test_the_days_of_a_week_are_filled_evenly(self):
        """Counting weeks alone put every midterm of a term of Fall 2026 size on a Monday."""
        _, exams = run(term([midterm(f"C {i}") for i in range(20)]))
        self.assertEqual(max(Counter(e["date"] for e in exams).values()), 1)

    def test_students_do_not_get_two_in_one_week_when_another_week_is_free(self):
        names = [f"C {i}" for i in range(4)]
        shared = [(a, b, 100) for i, a in enumerate(names) for b in names[i + 1:]]
        _, exams = run(term([midterm(n) for n in names], shared=shared))
        self.assertEqual(len({(date.fromisoformat(e["date"]) - FIRST).days // 7 for e in exams}), 4)

    def test_finals_are_still_drawn_to_the_first_days(self):
        finals = [period(day(100 + n), "09:00", "11:30", workbookPeriod=True) for n in range(5)]
        _, exams = run(term([exam("A 1", gradingLoad=400)], finals=finals))
        self.assertEqual(exams[0]["date"], day(100))


class GapBetweenTwo(unittest.TestCase):
    def dates(self, **more):
        result, exams = run(term([midterm("A 1", 1), midterm("A 1", 2)], **more))
        return result, sorted(date.fromisoformat(e["date"]) for e in exams if e["date"])

    def test_two_midterms_of_a_course_are_three_weeks_apart(self):
        _, (a, b) = self.dates()
        self.assertGreaterEqual((b - a).days, 21)

    def test_the_gap_is_a_number_of_the_university(self):
        _, (a, b) = self.dates(weeks=2, rules=dict(midterm_gap_days=7))
        self.assertGreaterEqual((b - a).days, 7)

    def test_the_second_waits_when_the_term_is_too_short(self):
        result, found = self.dates(weeks=3)
        self.assertEqual((len(found), result["metrics"]["unplaced"]), (1, 1))

    def test_the_checker_reports_a_smaller_gap_only(self):
        for days, wrong in ((20, True), (21, False)):
            state = term([held("A 1", day(0), "09:00", "11:00"), held("A 1", day(days), "09:00", "11:00", number=2)])
            state["examWindows"] += [period(day(n), "08:00", "18:00", "Midterm") for n in (20, 21) if n % 7 > 4]
            got = [e for e in verify_exams(state, {}) if "two midterms" in e]
            self.assertEqual(bool(got), wrong, got)


class BesideTheClasses(unittest.TestCase):
    CLASS = [web(sec("A 1-0", "A 1", dist="2"), day="MONDAY", start="08:40", end="10:30", classroom="R1")]

    def test_a_midterm_keeps_clear_of_its_own_class_whatever_the_setting_says(self):
        state = term([midterm("A 1")], weeks=1, classes=self.CLASS, hours=("08:40", "10:40"))
        state["examWindows"] = state["examWindows"][:1]
        result, _ = run(state, avoidTeaching=False)
        self.assertEqual(result["metrics"]["unplaced"], 1)
        state["exams"] = [held("A 1", day(0), "08:40", "10:40", "R2")]
        self.assertTrue(verify_exams(state, {"avoidTeaching": False}))
        state["exams"][0]["type"] = "Final"
        state["examWindows"][0]["type"] = "Final"
        self.assertEqual(verify_exams(state, {"avoidTeaching": False}), [])

    def test_the_room_of_a_class_is_not_free(self):
        state = term([midterm("B 1")], weeks=1, classes=self.CLASS, hours=("08:40", "10:40"))
        state["examWindows"] = state["examWindows"][:1]
        _, exams = run(state)
        self.assertEqual(exams[0]["classroom"], "R2")

    def test_students_miss_no_class_of_another_course_when_an_hour_is_free(self):
        state = term([midterm("B 1", students=50)], weeks=1, classes=self.CLASS, hours=("08:40", "15:00"), shared=[("A 1", "B 1", 100)])
        state["examWindows"] = state["examWindows"][:1]
        state["exams"].append(midterm("A 1", date="", start="", end=""))
        result, exams = run(state)
        self.assertGreaterEqual(exams[0]["start"], "10:30")
        self.assertEqual(result["metrics"]["missedClassShared"], 0)
        state["exams"][0].update(date=day(0), start="08:40", end="10:40", classroom="R2", extraRooms=[], roomDetails=[])
        self.assertEqual(exam_metrics(state)["shared students, midterm during a class"], 100)


class OneKindAtATime(unittest.TestCase):
    def test_a_run_for_one_kind_leaves_the_other_alone(self):
        finals = [period(day(100), "09:00", "11:30", workbookPeriod=True), period(day(101), "09:00", "11:30", workbookPeriod=True)]
        there = exam("F 2", date=day(101), start="09:00", end="11:00", classroom="R1", extraRooms=[], roomDetails=[])
        state = term([exam("F 1"), there, midterm("A 1"), midterm("A 1", 2)], finals=finals)
        result, exams = run(state, examType="Midterm", reschedule=True)
        self.assertEqual((result["metrics"]["exams"], result["metrics"]["placed"], result["metrics"]["unplaced"]), (2, 2, 0))
        self.assertEqual([bool(e.get("date")) for e in exams], [False, True, True, True])
        self.assertEqual((exams[1]["date"], exams[1]["classroom"]), (day(101), "R1"))
        self.assertFalse(any("F 1" in f for f in result["findings"]))
        result, exams = run(result["candidate"], examType="Final")
        self.assertEqual(result["metrics"]["unplaced"], 0)
        self.assertTrue(all(e.get("date") for e in exams))


if __name__ == "__main__":
    unittest.main()
