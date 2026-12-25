"""What the review of the solver found (phase 8): small semesters with a timetable known by hand.

The independent checker accepts the timetable that each case names, so the planner must find one too; before, it said
that there is none, or returned one that broke a rule, or took a class out that had a place."""

import contextlib
import io
import os
import sys
import unittest
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [HERE, os.path.join(ROOT, "prototype"), os.path.join(ROOT, "model"), ROOT]

from independent import checker, evaluator  # noqa: E402
from run_job import process  # noqa: E402
from semester_check import check_block_cohort_feasibility  # noqa: E402

FIRST, SECOND = dict(fromDate="2026-09-07", toDate="2026-10-25"), dict(fromDate="2026-10-26", toDate="2026-12-18")
WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
DAYS = {d[:3]: d.upper() for d in WEEK}


def hours(days, n=1, length=60):
    at = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    return [dict(day=d, start=at(540 + i * length), end=at(540 + (i + 1) * length)) for d in WEEK[:days] for i in range(n)]


def room(code, seats=50, **more):
    return dict(dict(code=code, capacity=seats, examCapacity="", type="Room", building="B", campus="Main", equipment="", gap=0, availability={}), **more)


def person(name, only=None, **more):
    """only: the weekdays (0 is Monday) on which this person teaches."""
    off = {} if only is None else {f"{d}-{h}": "Unavailable" for d in range(7) if d not in only for h in range(24)}
    return dict(dict(name=name, surname="X", email=name.lower() + "@x", max=24, availability=off, accessRoomType="", department="D", faculty="F"), **more)


def cls(name, who="A", students=10, blocks=1, **more):
    return dict(dict(name=name, demand=students, instructor=who + " X", teachingAssistant="", learningAssistant="", staffPolicy="Check Conflicts", equipment="",
                     pattern=str(blocks), blocks=blocks, codes="", day="", start="", end="", classroom="", fixedTime=False, additionalMeetings=[]), **more)


def lab(name, who, kind="Lab", **more):
    return cls(name, who, activityType=kind, **more)


def course(code, sections=(), labs=(), **more):
    return dict(dict(code=code, name=code, scheduleStatus="On", department="D", patterns="", classRequirements="", roomRequest="", distributions=[],
                     sections=list(sections), labs=list(labs)), **more)


def semester(days, n, rooms, people, courses, tables=None, slots=None, **more):
    return dict(dict(timeStructure=slots or hours(days, n), classroomTypes=[dict(name="Room")], classrooms=rooms, instructors=[person(p) if isinstance(p, str) else p for p in people],
                     courses=courses, campusTravel=[], buildingTravel=[], campusBuildingTravel=[], standardRules=[], orderRules=[], exams=[], examWindows=[],
                     departments=[dict(name="D", abbreviation="D", faculty="F")], faculties=[dict(name="F")],
                     modelInputs=dict(university=dict(name="U", campus="Main", days=WEEK[:max(days, 1)], rules=dict(max_break_minutes=0)),
                                      course=dict(tables=tables or {}), exam=dict(tables={}))), **more)


def group(*codes, **more):
    return dict(academic_blocks=[dict(block="G", course=c) for c in codes], **more)


def places(state):
    return {r["name"]: f"{r['day'][:3].title()} {r['start']} {r['classroom']}".strip() for c in state["courses"] for r in c["sections"] + c["labs"]}


R = [room(f"R{i}") for i in range(1, 7)]
X, Y = cls("X1", "A"), cls("Y1", "B")

# name -> (semester, a timetable for all its classes)
POSSIBLE = {
    "two halves of a term share a room": (semester(1, 1, R[:1], "AB", [course("X 1", [dict(X, **FIRST)]), course("Y 1", [dict(Y, **SECOND)])]), dict(X1="Mon 09 R1", Y1="Mon 09 R1")),
    "and its hours": (semester(2, 1, R[:1], [person("A", [0]), person("B", [0])], [course("X 1", [dict(X, **FIRST)]), course("Y 1", [dict(Y, **SECOND)])]), dict(X1="Mon 09 R1", Y1="Mon 09 R1")),
    "a day of a class of the term and one of each half": (
        semester(1, 5, R[:3], [person("A", max=3)], [course("X 1", [cls("X1")]), course("Y 1", [cls("Y1", blocks=2, **FIRST)]), course("Z 1", [cls("Z1", blocks=2, **SECOND)])]),
        dict(X1="Mon 09 R1", Y1="Mon 10-12 R1", Z1="Mon 10-12 R1")),
    "classes of a pool, given together, are one hour of the day": (
        semester(1, 1, R[:2], [person("A", max=1)], [course("X 1", [cls("X1", staffPolicy="Team-Taught Pool"), cls("X2", staffPolicy="Team-Taught Pool")])]), dict(X1="Mon 09 R1", X2="Mon 09 R2")),
    "a day is as long as its hours, not as the longest one": (
        semester(1, 1, R[:1], [person("A", max=2)], [course("X 1", [cls("X1")]), course("Y 1", [cls("Y1")])],
                 slots=[dict(day="Monday", start=a, end=b) for a, b in (("09:00", "10:00"), ("10:00", "11:00"), ("11:00", "13:00"))]), dict(X1="Mon 09 R1", Y1="Mon 10 R1")),
    "lecture first, but in the other half": (
        semester(1, 1, R[:2], "AB", [course("X 1", [dict(X, **SECOND)], [lab("X1L", "B", **FIRST)])], dict(order_required=[dict(course="X 1")])), dict(X1="Mon 09 R1", X1L="Mon 09 R2")),
    "a week of six days for one person": (
        semester(6, 1, [room("R1", 20), room("R2", 90, availability=person("A", [0])["availability"])], "A", [course(f"{c} 1", [cls(c, students=80 if c == "F" else 10)]) for c in "ABCDEF"]),
        dict(zip("ABCDEF", ["Tue 09 R1", "Wed 09 R1", "Thu 09 R1", "Fri 09 R1", "Sat 09 R1", "Mon 09 R2"]))),
    "one person changes classes in the middle of a week": (
        semester(1, 1, R[:2], "A", [course("X 1", [dict(X, fromDate="2026-09-07", toDate="2026-10-28")]), course("Y 1", [cls("Y1", "A", fromDate="2026-10-28", toDate="2026-12-18")])]),
        dict(X1="Mon 09 R1", Y1="Mon 09 R1")),
}


def put(state, where):
    state = deepcopy(state)
    for c in state["courses"]:
        for r in c["sections"] + c["labs"]:
            day, time, code = where[r["name"]].split()
            a, b = time.split("-") if "-" in time else (time, int(time) + 1)
            r.update(day=DAYS[day], start=f"{int(a):02d}:00", end=f"{int(b):02d}:00", classroom=code)
    return state


class SolverReview(unittest.TestCase):
    def plan(self, state, violations=(), leaveOut=False, **settings):
        """The planned semester; every timetable passes the independent checker."""
        settings = dict(dict(seconds=8, engine="team", leaveOut=leaveOut), **settings)
        with contextlib.redirect_stdout(io.StringIO()):
            out = process(dict(kind="courses", state=deepcopy(state), settings=deepcopy(settings)))
        self.assertEqual([str(v) for v in checker.check_courses(state, out["candidate"], settings, engine="team")], list(violations))
        self.assertEqual(out["violations"], [])
        self.assertFalse([f for f in out["findings"] if f.startswith("Team model check")])
        return out

    def test_a_timetable_that_exists_is_found(self):
        for name, (state, where) in POSSIBLE.items():
            with self.subTest(name):
                self.assertEqual(checker.check_courses(state, put(state, where), {}, engine="team"), [])
                self.assertEqual(self.plan(state)["metrics"]["unplaced"], 0)

    def test_rooms_too_small_when_the_rules_page_allows_it(self):
        state = semester(2, 1, [room("R1", 10)], ["A", person("B", [0])], [course("X 1", [X]), course("Y 1", [dict(Y, demand=20)])])
        self.assertEqual(places(self.plan(state, relaxations=dict(allowOverflow=True))["candidate"]), dict(X1="Tue 09:00 R1", Y1="Mon 09:00 R1"))
        # A large enough room comes first, although the small one leaves no seat empty.
        state["classrooms"].append(room("R2", 200))
        self.assertEqual(places(self.plan(state, relaxations=dict(allowOverflow=True))["candidate"])["Y1"], "Mon 09:00 R2")

    def test_a_lab_does_not_meet_its_linked_class(self):
        for name, courses in {
            "a lecture of another course": [course("X 1", [X]), course("Y 1", [], [lab("Y1L", "B", linkedSection="X1")])],
            "a recitation of its own": [course("X 1", [], [lab("X1", "A", "Recitation"), lab("Y1L", "B", linkedSection="X1")])],
        }.items():
            for engine in ("team", "builtin"):
                with self.subTest(name, engine=engine):
                    state = semester(2, 1, R[:2], [person("A", [0]), "B"], courses)
                    self.assertEqual({n: p[:3] for n, p in places(self.plan(state, engine=engine)["candidate"]).items()}, dict(X1="Mon", Y1L="Tue"))

    def test_a_course_belongs_to_a_group_through_the_codes_of_a_lecture(self):
        # Students of G take P 1 and Q 1, and Q 1 is given as Z 1: both lectures of Z 1 at the hour of P1 leave them none.
        away = dict(instructor_preferences=[dict(instructor=i, day="Tue", slot=0, penalty=9) for i in "CD"], time_grid=[dict(day=d, slot=0, label="09:00-10:00") for d in ("Mon", "Tue")])
        crossed = course("Z 1", [cls("Z1", "C", codes="Z 1/Q 1"), cls("Z2", "D", codes="Z 1/Q 1")])
        for own in ([cls("P1", "A")], [cls("P1", "A"), cls("P2", "B")]):
            with self.subTest(lectures=len(own)):
                state = semester(2, 1, R[:4], [person("A", [0]), person("B", [1]), "C", "D"], [course("P 1", own), crossed], group("P 1", "Q 1", **away))
                got = places(self.plan(state)["candidate"])
                self.assertIn("Tue", {got["Z1"][:3], got["Z2"][:3]})

    def test_every_student_attends_the_only_lab_and_the_only_recitation(self):
        courses = [course("X 1", [cls("X1", "C")], [lab("X1L", "A"), lab("X1R", "B", "Recitation")]), course("Y 1", [cls("Y1", "C")])]
        for engine in ("team", "builtin"):
            with self.subTest(engine):
                got = places(self.plan(semester(4, 1, R[:2], "ABC", courses, group("X 1", "Y 1")), engine=engine)["candidate"])
                self.assertEqual(len({p[:3] for p in got.values()}), 4)
        # Own kinds of practice are kinds of their own.
        own = [course("X 1", [], [lab("X1a", "A", "Seminar"), lab("X1b", "B", "Studio")]), course("Y 1", [cls("Y1", "C")])]
        self.assertEqual(len({p[:3] for p in places(self.plan(semester(3, 1, R[:3], "ABC", own, group("X 1", "Y 1")))["candidate"]).values()}), 3)

    def test_given_student_counts_are_used_when_they_can_be_met(self):
        # Q1 and S1, one lecture each, need no seat count of one another, whatever their numbers are.
        people = [person("A", [0]), person("B", [1]), person("C", [0]), person("D", [1]), person("Q", [2]), person("S", [3])]
        courses = [course("P 1", [cls("P1", "A"), cls("P2", "B")]), course("K 1", [cls("K1", "C"), cls("K2", "D")]), course("Q 1", [cls("Q1", "Q")]), course("S 1", [cls("S1", "S")])]
        counts = [dict(block="G", section=s, students=n) for s, n in dict(P1=20, P2=5, K1=20, K2=5, Q1=20, S1=25).items()]
        with self.assertRaisesRegex(ValueError, "seats"):
            self.plan(semester(4, 1, R, people, courses, group("P 1", "K 1", "Q 1", "S 1", block_enrollment=counts)))

    def test_strict_groups_are_planned(self):
        courses = [course("X 1", [cls("X1", "A"), cls("X2", "B")]), course("Y 1", [cls("Y1", "C"), cls("Y2", "C")])]
        got = places(self.plan(semester(2, 2, R[:3], "ABC", courses, group("X 1", "Y 1")), relaxations=dict(academicBlocks="strict"), weights=dict(spread_lec=9))["candidate"])
        self.assertFalse({got["X1"][:9], got["X2"][:9]} & {got["Y1"][:9], got["Y2"][:9]})

    def test_a_meeting_fills_the_hours_of_the_grid(self):
        # Two hours of 90 minutes: a class that fills one of them is not a class of two, though it is as long as 1.5 blocks.
        slots = [dict(day="Monday", start=a, end=b) for a, b in (("09:00", "10:30"), ("10:30", "12:00"))]
        for fixed in (True, False):
            at = cls("X1", day="MONDAY", start="10:30", end="12:00", classroom="R1", fixedTime=fixed)
            for engine in ("team", "builtin"):
                with self.subTest(fixed=fixed, engine=engine):
                    self.assertEqual(places(self.plan(semester(1, 1, R[:1], "A", [course("X 1", [at])], slots=slots), engine=engine)["candidate"]), dict(X1="Mon 10:30 R1"))

    def test_what_the_objective_says_is_what_the_timetable_costs(self):
        apart = [dict(X, **FIRST), dict(cls("X2", "B"), **SECOND)]
        for name, state, weights in (
            ("classes of one course in two halves", semester(1, 1, R[:2], "AB", [course("X 1", apart)]), dict(spread_lec=1)),
            ("lectures of one subject in two halves", semester(1, 1, R[:2], "AB", [course("X 1", apart[:1]), course("X 2", apart[1:])]), {}),
            ("a lab of the first half before a lecture of the second", semester(1, 1, R[:2], "AB", [course("X 1", [dict(X, **SECOND)], [lab("X1L", "B", **FIRST)])]), dict(morning_rec=0)),
            ("a class with a time and no room yet", semester(1, 1, R[:2], "A", [course("X 1", [cls("X1", day="MONDAY", start="09:00", end="10:00")])]), {}),
        ):
            with self.subTest(name):
                out = self.plan(state, weights=weights)
                self.assertAlmostEqual(out["teamModel"]["objective"], evaluator.course_objective((state, out["candidate"]), weights=weights)["total"], 6)

    def test_a_choice_of_single_classes(self):
        # "One combination stays free" for two classes by name: they may not overlap, whatever else their courses have.
        rule = dict(name="r", type="Different Time", elements="X1, Y1", importance=50, blockPolicy="Multi-Section Choice", enforcement="Hard")
        courses = [course("X 1", [cls("X1", "A"), cls("X2", "B")]), course("Y 1", [cls("Y1", "C"), cls("Y2", "D")])]
        self.assertEqual(self.plan(semester(1, 2, R[:2], "ABCD", courses, standardRules=[rule]))["metrics"]["placed"], 4)
        both = dict(day="MONDAY", start="09:00", end="10:00")
        courses = [course("X 1", [cls("X1", **both, classroom="R1"), cls("X2")]), course("Y 1", [cls("Y1", **both, classroom="R2"), cls("Y2")])]
        state = semester(1, 2, R[:2], "ABCD", courses, standardRules=[rule])
        self.assertFalse(check_block_cohort_feasibility(state, ["X1", "Y1"]))
        self.assertTrue(check_block_cohort_feasibility(state, ["X1", "X 1"]))

    def test_kinds_of_practice_classes_of_the_university(self):
        import small_semesters

        for seed in (683, 700):  # a studio and a recitation at one hour are not "parallel classes of one type"
            self.assertIsNone(small_semesters.one(seed)["wrong"])

    def test_dates_that_leave_no_common_room(self):
        # At most two classes are held at once on Monday, but no two rooms hold these four and the fifth for the whole term.
        quarter = [("2026-09-07", "2026-10-04"), ("2026-10-05", "2026-11-01"), ("2026-11-02", "2026-11-29"), ("2026-11-30", "2026-12-18")]
        when = [(2, 3, 0, 1), (0, 0, 2, 3), (3, 3, 1, 3), (0, 3, 3, 3), (0, 2, 0, 2)]
        courses = []
        for i, (a, b, x, y) in enumerate(when):
            name = "PQRSE"[i]
            courses.append(course(name + " 1", [cls(name + "1", "ABCDE"[i], blocks=b - a + 1, day="MONDAY", start=f"{9 + a:02d}:00", end=f"{10 + b:02d}:00", fixedTime=i < 4,
                                                    fromDate=quarter[x][0], toDate=quarter[y][1])]))
        state = semester(2, 4, R[:2], "ABCDE", courses)
        for leave in (False, True):
            self.assertEqual(self.plan(state, leaveOut=leave)["metrics"]["placed"], 5)
        for c in state["courses"]:  # nothing may move: then one class is left out
            c["sections"][0]["fixedTime"] = True
        self.assertEqual(self.plan(state, leaveOut=True)["metrics"]["placed"], 4)

    def test_as_few_as_possible_are_left_out_when_rooms_do_not_fit(self):
        # Four quarters of a term, two rooms, one day. That some classes find no rooms together is learnt after others were left out.
        import random

        r = random.Random(159)
        quarter = [("2026-09-07", "2026-10-04"), ("2026-10-05", "2026-11-01"), ("2026-11-02", "2026-11-29"), ("2026-11-30", "2026-12-18")]
        when = [(*sorted(r.choices(range(4), k=2)), *sorted(r.choices(range(4), k=2))) for _ in range(r.choice((5, 6, 7, 8)))]
        lock, days = [r.choice((True, True, False, None)) for _ in when], r.choice((1, 1, 2))
        courses = []
        for i, ((a, b, x, y), held) in enumerate(zip(when, lock)):
            at = {} if held is None else dict(day="MONDAY", start=f"{9 + a:02d}:00", end=f"{10 + b:02d}:00", fixedTime=held)
            courses.append(course(f"K{i} 1", [cls(f"S{i}", f"I{i}", blocks=b - a + 1, fromDate=quarter[x][0], toDate=quarter[y][1], **at)]))
        out = self.plan(semester(days, 4, R[:2], [f"I{i}" for i in range(len(when))], courses), leaveOut=True)
        gone = [i for i in range(len(when)) if any(f.startswith(f"S{i} ") for f in out["findings"])]
        self.assertEqual(sum(1 if lock[i] is None else 1.5 + lock[i] for i in gone), 6)  # found by trying every choice

    def test_halves_of_the_term_are_not_lectures_at_once(self):
        # Two half-term lectures at one hour do not allow a third one of the same person that lasts the whole term.
        at = dict(day="MONDAY", start="09:00", end="10:00", classroom="R1")
        state = semester(1, 1, R[:2], "A", [course("X 1", [cls("X1", **FIRST, **at), cls("X2", **SECOND, **at), cls("X3")])])
        for engine in ("team", "builtin"):
            out = self.plan(state, engine=engine, leaveOut=True, relaxations=dict(teamLectures=True))
            self.assertEqual(out["metrics"]["placed"], 2)

    def test_a_rule_does_not_compare_a_class_with_itself(self):
        twice = cls("X1", pattern="1+1", additionalMeetings=[dict(day="", start="", end="", classroom="", fixedTime=False, blocks=1)])
        rule = dict(name="o", before="X1", after="X 1", enforcement="Hard", importance=50)
        for engine in ("team", "builtin"):
            self.assertEqual(self.plan(semester(3, 2, R[:2], "AB", [course("X 1", [twice, cls("X2", "B")])], orderRules=[rule]), engine=engine)["metrics"]["placed"], 2)

    def test_soft_groups_and_clash_weights_of_courses_with_only_a_lab(self):
        courses = [course("X 1", labs=[lab("X1", "A", students=50)]), course("Y 1", labs=[lab("Y1", "B", students=50)])]
        for inputs in (dict(blockPolicies=dict(G="Soft (Weighted)")), dict(clashWeights=[dict(courseA="X 1", courseB="Y 1", weight=100)])):
            state = semester(1, 1, R[:2], "AB", courses, tables=group("X 1", "Y 1") if "blockPolicies" in inputs else {})
            state["modelInputs"]["course"].update(inputs)
            out = self.plan(state)
            self.assertAlmostEqual(out["teamModel"]["objective"], evaluator.course_objective((state, out["candidate"]))["total"], 6)
            state["timeStructure"] = hours(1, 2)
            self.assertNotEqual(*(r["labs"][0]["start"] for r in self.plan(state)["candidate"]["courses"]))

    def test_a_clash_weight_reaches_a_cross_listed_lecture(self):
        courses = [course("X 1", [cls("X1", "A")]), course("Y 1", [cls("Y1", "B", codes="Y 1/Z 1")]), course("Z 1", [cls("Z1", "C")])]
        state = semester(1, 1, R[:3], "ABC", courses)
        state["modelInputs"]["course"]["clashWeights"] = [dict(courseA="X 1", courseB="Z 1", weight=100)]
        out = self.plan(state)
        self.assertAlmostEqual(out["teamModel"]["objective"], evaluator.course_objective((state, out["candidate"]))["total"], 6)

    def test_the_only_practice_class_of_each_kind_is_kept_apart_in_a_group(self):
        # The model has one name for several kinds of the website; each only one of its kind still counts (four hours for four classes).
        for kinds in (("Recitation", "Seminar"), ("Studio", "Seminar"), ("Recitation", "Discussion")):
            courses = [course("X 1", [cls("X0", "D")], [lab("X1", "A", kinds[0]), lab("X2", "B", kinds[1])]), course("Y 1", [cls("Y1", "C")])]
            build = lambda n: semester(1, n, R[:4], "ABCD", courses, tables=group("X 1", "Y 1"))
            self.assertEqual(len({row["start"] for c in self.plan(build(4))["candidate"]["courses"] for row in c["sections"] + c["labs"]}), 4, kinds)
            with self.assertRaisesRegex(ValueError, "no solution|çözümsüz", msg=kinds):
                self.plan(build(3))

    def test_too_few_hours_in_the_only_fitting_room_are_named(self):
        lab_room = room("L1", equipment="projector")
        for extra in ({}, SECOND):  # classes of one half share the room with those of the other half only
            these = [course(f"{c} 1", [cls(f"{c}1", c, equipment="projector", **more)]) for c, more in zip("ABCDEF", [{}] * 5 + [extra])]
            out = self.plan(semester(5, 1, [lab_room, *R[:2]], "ABCDEF", these))
            self.assertEqual(len(out["findings"]), 1)
            self.assertIn("Not enough room hours in the week: the sections that fit only in L1 need more than 5 hours", out["findings"][0])

    def fits(self, courses, slots=1, **more):
        """Whether these classes fit into one day of so many hours, with a room for each."""
        settings = {k: more.pop(k) for k in ("relaxations", "leaveOut") if k in more}
        inputs = more.pop("inputs", {})
        state = semester(1, slots, R, "ABCD", courses, **more)
        state["modelInputs"]["course"].update(inputs)
        try:
            return self.plan(state, **settings)
        except ValueError:
            return None

    def test_strict_groups_hold_for_departments_and_terms_too(self):
        plan = [dict(department="D", term="1", percentage=80)]
        courses = [course("X 1", [X], distributions=plan), course("Y 1", [Y], distributions=plan)]
        self.assertTrue(self.fits(courses))
        self.assertFalse(self.fits(courses, relaxations=dict(academicBlocks="strict")))

    def test_the_only_lab_and_recitation_of_a_course_without_a_lecture(self):
        courses = [course("X 1", labs=[lab("X1", "A"), lab("X2", "B", "Recitation")])]
        self.assertFalse(self.fits(courses, tables=group("X 1")))
        self.assertTrue(self.fits(courses, tables=group("X 1"), inputs=dict(blockPolicies=dict(G="All-Pairs"))))

    def test_a_different_time_rule_keeps_apart_what_its_policy_says(self):
        rule = lambda policy: [dict(name="r", type="Different Time", elements="X 1, Y 1", importance=50, enforcement="Hard", blockPolicy=policy)]
        lecture_and_lab = [course("X 1", [X]), course("Y 1", labs=[lab("Y1", "B")])]
        self.assertTrue(self.fits(lecture_and_lab, standardRules=rule("Lectures Only")))
        self.assertFalse(self.fits(lecture_and_lab, standardRules=rule("")))
        self.assertFalse(self.fits([course("X 1", [X]), course("Y 1", [Y])], standardRules=rule("Lectures Only")))
        # One teacher gives both lectures of X 1, so in two hours Y1 meets one of them; the other stays free.
        two = [course("X 1", [X, cls("X2", "A")]), course("Y 1", [Y])]
        self.assertTrue(self.fits(two, 2, standardRules=rule("Multi-Section Choice")))
        self.assertFalse(self.fits(two, 2, standardRules=rule("")))

    def test_different_days_only_for_days_in_common(self):
        # Their dates share one Wednesday, so the only day of this semester, a Monday, is never a day of both.
        halves = [course("X 1", [dict(X, fromDate="2026-09-07", toDate="2026-10-28")]), course("Y 1", [dict(Y, fromDate="2026-10-28", toDate="2026-12-18")])]
        rule = [dict(name="r", type="Different Day", elements="X1, Y1", importance=50, enforcement="Hard")]
        self.assertTrue(self.fits(halves, standardRules=rule))
        self.assertFalse(self.fits([course("X 1", [X]), course("Y 1", [Y])], standardRules=rule))

    def test_a_lab_and_the_class_it_is_linked_to(self):
        self.assertFalse(self.fits([course("X 1", labs=[lab("X1", "A", linkedSection="Y1")]), course("Y 1", [Y])]))
        self.assertFalse(self.fits([course("X 1", labs=[lab("X1", "A", linkedSection="X2"), lab("X2", "B", "Recitation")])]))

    def test_other_classes_of_a_cross_listed_course_are_no_part_of_the_group(self):
        # Y1 is a class of Z 1 as well, the lab YL is not: in two hours it has to meet with X1.
        courses = [course("X 1", [X]), course("Y 1", [cls("Y1", "B", codes="Y 1/Z 1")], [lab("YL", "C")])]
        self.assertTrue(self.fits(courses, 2, tables=group("X 1", "Z 1")))
        courses.append(course("Z 1", labs=[lab("ZL", "D")]))
        out = self.fits(courses, 2, inputs=dict(clashWeights=[dict(courseA="X 1", courseB="Z 1", weight=100)]))
        self.assertEqual(out["teamModel"]["soft"]["soft_block_slots"], 1)
        self.assertAlmostEqual(out["teamModel"]["objective"], evaluator.course_objective((deepcopy(out["candidate"]), out["candidate"]))["total"], 6)

    def test_a_clash_weight_of_the_only_two_courses(self):
        out = self.fits([course("X 1", [dict(X, codes="X 1")]), course("Y 1", [dict(Y, codes="Y 1")])], inputs=dict(clashWeights=[dict(courseA="X 1", courseB="Y 1", weight=100)]))
        self.assertEqual(out["teamModel"]["soft"]["soft_block_slots"], 1)

    def test_a_strict_run_asks_for_no_seats_in_a_group_with_a_choice(self):
        # X1 has ten students of the group and Y2, the only class that does not meet with it, five seats; only the default mode counts them (C18).
        tables = group("X 1", "Y 1", block_enrollment=[dict(block="G", section=n, students=k) for n, k in (("X1", 10), ("Y1", 5), ("Y2", 5))])
        at = lambda r, h: dict(r, day="MONDAY", start=h, end=f"{int(h[:2]) + 1:02d}:00", fixedTime=True)
        three = [course("X 1", [at(X, "09:00")]), course("Y 1", [at(Y, "09:00"), at(cls("Y2", "B"), "10:00")])]
        for mode, fits in (("strict", True), ("lectures_single", False)):
            self.assertEqual(bool(self.fits(three, 2, tables=tables, inputs=dict(blockPolicies=dict(G="Multi-Section Choice")), relaxations=dict(academicBlocks=mode))), fits, mode)

    def test_the_only_lab_stays_apart_when_the_lecture_is_left_out(self):
        import varied_semesters

        self.assertEqual(varied_semesters.one(True, 31027)[1], "right")

    def test_random_semesters_that_were_wrong(self):
        import varied_semesters

        self.assertEqual(varied_semesters.one(True, 6270)[1], "right")  # a group of the Rules page asks for no seats (D30)
        for seed in (2008, 20071):  # it said "gap 0" beside a cheaper timetable in which nobody changes the room
            self.assertEqual(varied_semesters.one(seed == 20071, seed)[1], "right")

    def test_no_gap_for_a_timetable_that_was_changed_afterwards(self):
        # The team model plans the days of the university; the search beside it uses Saturday too.
        state = semester(1, 1, R[:1], "A", [course("X 1", [cls("X1")]), course("Y 1", [cls("Y1")])], slots=hours(1) + [dict(day="Saturday", start="09:00", end="10:00")])
        out = self.plan(state, leaveOut=True)
        self.assertEqual((out["metrics"]["placed"], out["teamModel"]["gap"]), (2, None))
        self.assertIn("added or taken out", out["roomStage"]["status"])


class Exams(unittest.TestCase):
    def plan(self, exams, windows, rooms=None, courses=()):
        exam = lambda e: dict(dict(sourceExam=e["course"], number="", demand=10, date="", start="", end="", classroom="", extraRooms=[], invigilator="", roomDetails=[],
                                   confirmedGroups="", taCount="", assistantCount="", minGradingDays="", gradingLoad=0, preferredClassroomType=""), **e)
        state = semester(5, 3, rooms or R[:1], ["B"], list(courses), exams=[exam(e) for e in exams], examWindows=windows)
        with contextlib.redirect_stdout(io.StringIO()):
            out = process(dict(kind="exams", state=deepcopy(state), settings=dict(seconds=4)))
        self.assertEqual([str(v) for v in checker.check_exams(state, out["candidate"], {})], [])
        return [(e["start"], e["classroom"]) for e in out["candidate"]["exams"]]

    def test_an_exam_without_students_yet_has_a_place(self):
        window = [dict(type="Final", date="2027-01-04", start="09:00", end="10:00")]
        self.assertEqual(self.plan([dict(course="X 1", type="Final", duration=60, demand=0)], window), [("09:00", "R1")])

    def test_a_midterm_directly_after_a_class_or_a_closed_hour(self):
        window = [dict(type="Midterm", date="2026-11-02", start="09:00", end="12:00")]
        busy = [course("Y 1", [cls("Y1", "B", day="MONDAY", start="09:00", end="10:30", classroom="R1")])]
        midterm = [dict(course="X 1", type="Midterm", duration=90)]
        self.assertEqual(self.plan(midterm, window, courses=busy), [("10:30", "R1")])
        early = [course("Y 1", [cls("Y1", "B", day="MONDAY", start="09:00", end="10:20", classroom="R1")])]
        self.assertEqual(self.plan(midterm, [dict(window[0], end="11:55")], courses=early), [("10:20", "R1")])
        shut = [room("R1", availability={"0-9": "Unavailable", "0-11": "Unavailable"})]
        self.assertEqual(self.plan([dict(midterm[0], duration=60)], [dict(window[0], start="09:30")], shut), [("10:00", "R1")])

    def test_exams_directly_after_one_another(self):
        for kind, minutes, end in (("Midterm", 90, "21:00"), ("Final", 50, "19:40")):
            window = [dict(type=kind, date="2026-11-02", start="18:00", end=end)]
            got = self.plan([dict(course=c, type=kind, duration=minutes) for c in ("X 1", "Y 1")], window)
            self.assertEqual(sorted(p[0] for p in got), ["18:00", "19:30" if minutes == 90 else "18:50"])


class EveryTimetable(unittest.TestCase):
    def test_the_planner_finds_the_cheapest_of_all_timetables(self):
        """Forty-odd semesters of `small_semesters.py` that take seconds; 286 and 351 were wrong at first."""
        import small_semesters

        for seed in sorted({*range(45), 286, 351, 386} - {4, 9, 16, 21, 27}):  # those five take 1 to 8 seconds each
            with self.subTest(seed=seed):
                self.assertIsNone(small_semesters.one(seed)["wrong"])


if __name__ == "__main__":
    unittest.main()
