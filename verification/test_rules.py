"""Every rule and every cost of the course model alone, on cases small enough to work out by hand.

Each rule: the smallest case that breaks it has no timetable, and the same case with one hour, room or week more
has one. Each cost: the whole objective is that cost, times its weight."""

import contextlib
import io
import os
import sys
import time
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "model")]

import comet_sighted as M  # noqa: E402
import pandas as pd  # noqa: E402
from synthetic import book, room, sec  # noqa: E402

FREE = dict.fromkeys(M.DEFAULT_WEIGHTS, 0)
SETTINGS = dict(VERBOSE=False, EXPLAIN=False, TIME_LIMIT=30, MIP_GAP=0.0, THREADS=1, WARM_START=None, DEADLINE=None, LEAVE_OUT=False, MAY_LEAVE_OUT=False,
                START_PROVEN=False, MAX_ROOM_CLASSES=None, KEEP_PUBLISHED=False, DIFF_DAYS=True, MORNING_LIMIT=4)


@contextlib.contextmanager
def model(days, weights, **settings):
    now = dict(SETTINGS, DAYS=list(days), WEIGHT_OVERRIDES=dict(FREE, **weights), **settings)
    old = {k: getattr(M, k) for k in now}
    try:
        for k, v in now.items():
            setattr(M, k, v)
        with contextlib.redirect_stdout(io.StringIO()) as said:
            yield said
    finally:
        for k, v in old.items():
            setattr(M, k, v)


def data(tables, site=None):
    D = {k: pd.DataFrame(v) for k, v in tables.items() if v}
    return M.prepare_data(dict(D, site_rules=site) if site else D)


def solve(slots, rooms, sections, days=("Mon",), site=None, settings=None, weights=None, **sheets):
    """(objective, {section: [(day, slot, room)]}), or None when the rules allow no timetable."""
    with model(days, weights or {}, **settings or {}):
        try:
            out = M.run_model(data(book(slots, rooms, sections, **sheets), site))
        except M.InfeasibleProgram:
            return None
    where = {}
    for r in out["timetable"].itertuples():
        where.setdefault(r.section, []).append((r.day, r.start_slot, r.room))
    # Stage 1 is proven; what Stage 2 adds for rooms that change inside a class is part of the gap.
    assert out["gap"] is not None and out["gap"] * out["objective"] <= out["stage2"] + 1e-6, out["gap"]
    return round(out["objective"], 6), {s: sorted(v) for s, v in where.items()}


R1, R2, R3 = (room(f"R{i}", 20) for i in (1, 2, 3))
A, B, C = (sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}") for c in "ABC")
two = lambda c, **k: [sec(f"{c} 1-{i}", f"{c} 1", staff=f"T{c}{i}", **k) for i in range(2)]
pair = lambda a, b: frozenset((a["section"], b["section"]))
blocks = lambda *courses: [dict(block="G", course=c) for c in courses]


CLOCK = [(60 * h, 60 * h + 50) for h in range(12)]  # hours of 50 minutes with breaks of 10


def halves(first, second):
    """The site data of classes of the first and of the second half of the term."""
    first, second = (x if isinstance(x, list) else [x] for x in (first, second))
    names = [frozenset(x["section"] for x in half) for half in (first, second)]
    return dict(never={pair(a, b) for a in first for b in second}, dated=names[0] | names[1], dates={d: names for d in ("Mon", "Tue", "Wed", "Thu", "Fri")})


class Rules(unittest.TestCase):
    def rule(self, name, slots, rooms, sections, more, **same):
        """No timetable as it is; one when `more` changes something."""
        with self.subTest(name):
            self.assertIsNone(solve(slots, rooms, sections, **same))
            changed = dict(dict(slots=slots, rooms=rooms, sections=sections, **same), **more)
            self.assertIsNotNone(solve(**changed))

    def test_time_and_rooms(self):
        self.rule("two classes in one room", 1, [R1], [A, B], dict(rooms=[R1, R2]))
        self.rule("two longer classes overlap by one hour", 3, [R1], [dict(A, distribution="2"), dict(B, distribution="2")], dict(slots=4))
        self.rule("meetings on different days", 3, [R1], [dict(A, distribution="1+1")], dict(days=("Mon", "Tue")))
        self.rule("the same, unless the setting is off", 3, [R1], [dict(A, distribution="1+1")], dict(settings=dict(DIFF_DAYS=False)))
        self.rule("two meetings of one class never at once", 1, [R1, R2], [dict(A, distribution="1+1")], dict(slots=2, ), settings=dict(DIFF_DAYS=False))
        self.rule("seats", 1, [room("R1", 19)], [A], dict(rooms=[R1]))
        self.rule("equipment", 1, [R1], [dict(A, room_req="lab")], dict(rooms=[room("R1", 20, "lab")]))
        self.rule("common hour", 1, [R1], [A], dict(slots=2), common_hours=[dict(day="Mon", slot=0)])
        self.rule("fixed time in a taken hour", 2, [R1], [A, B], dict(rooms=[R1, R2]), fixed_times=[dict(section=s["section"], meeting=1, day="Mon", slot=0) for s in (A, B)])

    def test_people(self):
        same = dict(B, instructor="TA")
        self.rule("one person, one class at a time", 1, [R1, R2], [A, same], dict(slots=2))
        self.rule("a second teacher counts too", 1, [R1, R2], [A, dict(B, instructor="TB;TA")], dict(slots=2))
        self.rule("an hour off", 1, [R1], [A], dict(slots=2), instructor_unavailability=[dict(instructor="TA", day="Mon", slot=0)])
        # never in the same week, or a pool of assistants
        for free, site in (("never", halves(A, same)), ("pooled", dict(pooled={pair(A, same)}))):
            self.rule(free, 1, [R1, R2], [A, same], dict(site=site))
        self.rule("a pair that never meets does not free a third class", 1, [R1, R2, R3], [A, same, dict(C, instructor="TA")], dict(slots=2),
                  site=halves(A, same))
        day = lambda most: dict(daily_max=dict(TA=most), clock=CLOCK)
        self.rule("hours of a day", 4, [R1], [A, dict(same, distribution="2")], dict(site=day(160)), site=day(159))
        self.rule("hours of a day, one class alone", 4, [R1], [dict(A, distribution="2")], dict(site=day(110)), site=day(109))
        self.rule("hours of a day, half terms", 4, [R1], [A, same], dict(site=dict(day(50), **halves(A, same))), site=day(50))
        # Beside a class of the whole term only one half counts at a time.
        self.rule("hours of a day, half and whole terms", 4, [R1], [A, same, dict(C, instructor="TA")], dict(site=dict(day(100), **halves(A, same))),
                  site=dict(day(99), **halves(A, same)))
        pool = dict(pooled={pair(A, same)})
        self.rule("hours of a day, given together", 1, [R1, R2], [A, same], dict(site=dict(day(50), **pool)), site=dict(day(49), **pool))
        self.rule("the break inside a long class", 2, [R1, R2], [dict(A, distribution="2"), dict(same, distribution="2")], dict(site=dict(day(110), **pool)), site=dict(day(109), **pool))
        lectures = [sec(f"A 1-{i}", "A 1", staff="TA") for i in range(3)]
        self.rule("lectures given together", 1, [R1, R2, R3], lectures, dict(site=dict(at_once={("A 1", "TA"): 3}, pooled={pair(a, b) for a in lectures for b in lectures if a is not b})),
                  site=dict(at_once={("A 1", "TA"): 2}, pooled={pair(a, b) for a in lectures for b in lectures if a is not b}))

        # Two that never meet do not count together, also not beside a third of the whole term.
        half = dict(at_once={("A 1", "TA"): 1}, pooled={pair(a, b) for a in lectures for b in lectures if a is not b}, **halves(*lectures[:2]))
        self.rule("lectures given together, half terms", 1, [R1, R2, R3], lectures, dict(site=dict(half, at_once={("A 1", "TA"): 2})), site=half)
        self.assertIsNotNone(solve(1, [R1, R2], lectures[:2], site=half))

    def test_travel(self):
        far = [dict(R1), dict(R2)]
        sites, same = dict(R1=0, R2=1), dict(B, instructor="TA")
        fixed = [dict(section="A 1-0", meeting=1, day="Mon", slot=0)]
        need = dict(sections=[dict(A, enrollment=10), dict(same, enrollment=20)], rooms=[room("R1", 10), room("R2", 20)])
        self.rule("no time between two buildings", 2, need["rooms"], need["sections"], dict(slots=3), fixed_times=fixed,
                  site=dict(sites=sites, near={(0, 1): {(0, 1), (1, 2)}}), settings=dict(MAX_ROOM_CLASSES=1))
        self.assertIsNotNone(solve(2, far, [A, same], fixed_times=fixed, site=dict(sites=dict(R1=0, R2=0), near={(0, 1): {(0, 1)}})))
        self.rule("the same with a class of the other half", 2, need["rooms"], need["sections"] + [dict(C, instructor="TA")], dict(slots=3), fixed_times=fixed,
                  site=dict(sites=sites, near={(0, 1): {(0, 1), (1, 2)}}, **halves([A, same], C)), settings=dict(MAX_ROOM_CLASSES=1))

        self.assertIsNotNone(solve(2, need["rooms"], need["sections"], fixed_times=fixed + [dict(fixed[0], section="B 1-0", slot=1)],
                                   settings=dict(MAX_ROOM_CLASSES=1), site=dict(sites=sites, near={(0, 1): {(0, 1)}}, **halves(A, same))))

    def test_rooms_of_the_site(self):
        self.rule("closed hour", 1, [R1], [A], dict(slots=2), site=dict(room_closed=dict(R1={("Mon", 0)})))
        self.rule("time between two classes", 2, [R1], [A, B], dict(slots=3), site=dict(turnover=dict(R1=(1, 1, 0))))
        self.rule("no class across a break", 2, [R1], [dict(A, distribution="2")], dict(slots=3), site=dict(breaks={1}))
        self.rule("a class with dates", 1, [R1], [A], dict(days=("Mon", "Tue")), site=dict(not_held={("A 1-0", "Mon")}))
        self.rule("a room that is kept", 1, [R1, R2], [A, B], dict(slots=2), site=dict(hold={("A 1-0", 0): "R1", ("B 1-0", 0): "R1"}))

    def test_named_rules(self):
        for kind, slots, days, more in (("apart", 1, ("Mon",), dict(slots=2)), ("different day", 3, ("Mon",), dict(days=("Mon", "Tue"))), ("order", 1, ("Mon",), dict(slots=2))):
            self.rule(kind, slots, [R1, R2], [A, B], more, days=days, site=dict(relations=[(kind, "A 1-0", "B 1-0")]))
        off = [dict(instructor="TA", day="Mon", slot=h) for h in (0, 1)]
        self.rule("same day", 2, [R1, R2], [A, B], dict(instructor_unavailability=off), days=("Mon", "Tue"), site=dict(relations=[("same day", "A 1-0", "B 1-0")]),
                  instructor_unavailability=off + [dict(instructor="TB", day="Tue", slot=h) for h in (0, 1)])
        self.rule("same time", 2, [R1], [A, B], dict(rooms=[R1, R2]), site=dict(relations=[("same time", "A 1-0", "B 1-0")]))
        got = solve(2, [R1], [A, B], site=dict(relations=[("order", "B 1-0", "A 1-0")]))[1]
        self.assertEqual((got["B 1-0"][0][1], got["A 1-0"][0][1]), (0, 1))

    def test_courses_and_groups(self):
        lab, lab2 = (sec(f"A 1-L{i}", "A 1", "lab", staff=f"L{i}") for i in (1, 2))
        self.rule("a lab beside its lecture", 1, [R1, R2], [A, lab], dict(slots=2))
        many = [*two("A"), *(sec(f"A 1-L{i}", "A 1", "lab", staff=f"L{i}") for i in range(3))]
        self.rule("labs beside lectures, several of each", 1, [room(f"R{i}", 20) for i in range(5)], many, dict(slots=2))
        self.assertIsNone(solve(1, [R1, R2], many, site=halves(many[0], many[2:])))
        self.rule("a lab of the other half may", 1, [R1, R2], [A, lab], dict(site=halves(A, lab)))
        self.rule("lecture first", 2, [R1], [A, lab], dict(order_required=[]), order_required=[dict(course="A 1")], fixed_times=[dict(section="A 1-L1", meeting=1, day="Mon", slot=0)])
        self.rule("lectures of a group", 1, [R1, R2], [A, B], dict(slots=2), academic_blocks=blocks("A 1", "B 1"))
        self.rule("the only lab of a course in a group", 2, [R1, R2], [A, lab, B], dict(slots=3), academic_blocks=blocks("A 1", "B 1"))
        self.rule("two labs leave a choice", 2, [R1, R2, R3], [A, lab, B], dict(sections=[A, lab, lab2, B]), academic_blocks=blocks("A 1", "B 1"))
        self.rule("seats beside a course with two lectures", 1, [R1, R2, R3], [A, *two("B")], dict(slots=2), academic_blocks=blocks("A 1", "B 1"))
        seats = lambda n: [dict(block="G", section=s, students=k) for s, k in (("A 1-0", 20), ("B 1-0", n), ("B 1-1", 20 - n))]
        at = [dict(section=s, meeting=1, day="Mon", slot=h) for s, h in (("A 1-0", 0), ("B 1-0", 0), ("B 1-1", 1))]
        self.rule("enough seats, counted", 2, [R1, R2], [A, *two("B")], dict(block_enrollment=seats(0)), academic_blocks=blocks("A 1", "B 1"), block_enrollment=seats(1), fixed_times=at)
        self.rule("one free combination", 1, [R1, R2, R3], [A, *two("B")], dict(slots=2), site=dict(choices=[("G", ["A 1", "B 1"])]))
        labs = [dict(lab, course="B 1", section="B 1-L1"), dict(lab2, course="B 1", section="B 1-L2")]
        times = [dict(section=s, meeting=1, day="Mon", slot=h) for s, h in (("A 1-0", 0), ("B 1-0", 0), ("B 1-1", 1), ("B 1-L1", 2), ("B 1-L2", 0))]
        times[4]["slot"] = 3
        self.rule("a lab goes with its own lecture", 4, [R1, R2, R3], [A, *two("B"), *labs], dict(site=dict(choices=[("G", ["A 1", "B 1"])], linked={"B 1-L1": "B 1-1", "B 1-L2": "B 1-0"})),
                  fixed_times=times, site=dict(choices=[("G", ["A 1", "B 1"])], linked={"B 1-L1": "B 1-0", "B 1-L2": "B 1-0"}))


class LeavingOut(unittest.TestCase):
    """The run that may leave classes out: how few, and that the others keep every rule that is left."""

    def left(self, slots, rooms, sections, days=("Mon",), site=None, **sheets):
        with model(days, {}, LEAVE_OUT=True):
            try:
                M.solve_stage1(data(book(slots, rooms, sections, **sheets), site))
            except M.LeftOut as best:
                self.assertTrue(best.proven)
                return best.sections, {k[0]: v[:2] for k, v in best.where.items()}
        self.fail("Stage 1 returned instead of saying what is left out")

    def at(self, **hours):
        return [dict(section=s.replace("_", " 1-"), meeting=1, day="Mon", slot=h) for s, h in hours.items()]

    def test_as_few_as_possible(self):
        self.assertEqual(self.left(2, [R1], [A, B])[0], [])
        self.assertEqual(len(self.left(1, [R1], [A, B])[0]), 1)
        self.assertEqual(self.left(1, [R1], [A, B], fixed_times=self.at(B_0=0))[0], ["A 1-0"])  # a locked class is worth more
        self.assertEqual(self.left(1, [R1], [A, B], site=dict(stay={"A 1-0"}))[0], ["B 1-0"])
        self.assertEqual(self.left(2, [R1], [dict(A, distribution="1+1"), B])[0], ["A 1-0"])  # never half a class

    def test_a_class_that_is_out_asks_nothing_of_the_others(self):
        big = dict(A, enrollment=99)
        lab = sec("A 1-L", "A 1", "lab", staff="L")
        alone = [("the lecture first", [big, lab], dict(order_required=[dict(course="A 1")])),
                 ("same time", [big, B], dict(site=dict(relations=[("same time", "B 1-0", "A 1-0")]))),
                 ("same day", [big, B], dict(site=dict(relations=[("same day", "B 1-0", "A 1-0")]))),
                 ("a choice", [big, B], dict(site=dict(choices=[("G", ["A 1", "B 1"])]))),
                 ("seats", [big, *two("B")], dict(academic_blocks=blocks("A 1", "B 1")))]
        for why, sections, more in alone:
            with self.subTest(why):
                self.assertEqual(self.left(1, [R1, R2], sections, **more)[0], ["A 1-0"])

    def test_a_class_that_is_out_cannot_be_the_one_students_choose(self):
        b0, b1 = two("B")
        # B 1-1 is free for A but does not fit anywhere; B 1-0 is at A's hour. One more class has to go.
        case = dict(slots=2, rooms=[R1, R2], sections=[A, b0, dict(b1, enrollment=99)], fixed_times=self.at(A_0=0, B_0=0))
        self.assertEqual(self.left(**case)[0], ["B 1-1"])
        self.assertEqual(len(self.left(**case, site=dict(choices=[("G", ["A 1", "B 1"])]))[0]), 2)
        seats = [dict(block="G", section=s, students=n) for s, n in (("A 1-0", 20), ("B 1-0", 0), ("B 1-1", 20))]
        self.assertEqual(len(self.left(**case, academic_blocks=blocks("A 1", "B 1"), block_enrollment=seats)[0]), 2)

    def test_a_choice_goes_on_with_the_lectures_that_are_left(self):
        case = dict(slots=2, rooms=[R1, R2], sections=[A, *two("B")], site=dict(choices=[("G", ["A 1", "B 1"])]))
        self.assertEqual(self.left(**case)[0], [])
        out, where = self.left(**dict(case, sections=[A, dict(two("B")[0], enrollment=99), two("B")[1]]))
        self.assertEqual(out, ["B 1-0"])
        self.assertNotEqual(where["A 1-0"], where["B 1-1"])


class Costs(unittest.TestCase):
    def costs(self, name, want, slots, rooms, sections, weights, **more):
        with self.subTest(name):
            self.assertEqual(solve(slots, rooms, sections, weights=weights, **more)[0], want)

    def test_of_one_class(self):
        lab, wish = dict(A, type="lab"), [dict(instructor="TA", day="Mon", slot=h, penalty=p) for h, p in ((0, 2), (1, 3))]
        self.costs("wishes, each hour", 50, 2, [R1], [dict(A, distribution="2")], dict(pref=10), instructor_preferences=wish)
        self.costs("wishes, the cheaper hour", 20, 2, [R1], [A], dict(pref=10), instructor_preferences=wish)
        self.costs("wishes are for lectures", 0, 2, [R1], [lab], dict(pref=10), instructor_preferences=wish)
        self.costs("early lab", 7, 4, [R1], [lab], dict(morning=7))
        self.costs("later lab", 0, 5, [R1], [lab], dict(morning=7))
        self.costs("early lecture", 0, 4, [R1], [A], dict(morning=7))
        self.costs("faculty hours", 6, 2, [R1], [dict(A, distribution="2")], dict(fac=3), faculty_hours=[dict(faculty="F1", day="Mon", slot=h) for h in (0, 1)])
        self.costs("faculty hours of another faculty", 0, 2, [R1], [dict(A, distribution="2")], dict(fac=3), faculty_hours=[dict(faculty="F2", day="Mon", slot=0)])
        self.costs("empty seats x hours", 15, 2, [room("R1", 35), room("R2", 50)], [dict(A, distribution="2")], dict(empty=0.5))

    def test_of_classes_at_one_hour(self):
        x, y, z = (sec(f"CS {i}-0", f"CS {i}", staff=f"T{i}") for i in (1, 2, 3))
        rooms = [R1, R2, R3]
        self.costs("one department", 4, 1, rooms, [x, y], dict(samecode=4))
        self.costs("three pairs", 12, 1, rooms, [x, y, z], dict(samecode=4))
        self.costs("room for one elsewhere", 4, 2, rooms, [x, y, z], dict(samecode=4))
        self.costs("another department", 0, 1, rooms, [A, x], dict(samecode=4))
        self.costs("a course and its prerequisite", 8, 1, rooms, [x, y, z], dict(samecode=4), prerequisites=[dict(course="CS 2", prerequisite="CS 1")])
        chain = [dict(course="CS 2", prerequisite="CS 1"), dict(course="CS 3", prerequisite="CS 2")]
        self.costs("the whole chain", 0, 1, rooms, [x, y, z], dict(samecode=4), prerequisites=chain)
        lectures, labs = ([sec(f"A 1-{k}{i}", "A 1", k, staff=f"{k}{i}") for i in range(3)] for k in ("lecture", "lab"))
        self.costs("lectures of a course", 10, 1, rooms, lectures, dict(spread_lec=5, spread_other=100))
        self.costs("labs of a course", 10, 1, rooms, labs, dict(spread_lec=100, spread_other=5))
        self.costs("spread over two hours", 5, 2, rooms, lectures, dict(spread_lec=5))

    def test_of_a_soft_group(self):
        soft = lambda weight: dict(academic_blocks=blocks("A 1", "B 1", "C 1"), soft_blocks=[dict(block="G", weight=weight)])
        self.costs("every further class", 5, 1, [R1, R2, R3], [A, B, C], dict(soft_block=5), **soft(50))
        self.costs("no weight, no cost", 0, 1, [R1, R2, R3], [A, B, C], dict(soft_block=5), **soft(0))
        wish = [dict(instructor=t, day="Mon", slot=1, penalty=1) for t in ("TA", "TB")]
        self.costs("moves a class when that is cheaper", 1, 2, [R1, R2], [A, B], dict(soft_block=2, pref=1), instructor_preferences=wish, **soft(100))
        self.costs("and not when it is dearer", 0.5, 2, [R1, R2], [A, B], dict(soft_block=1, pref=1), instructor_preferences=wish, **soft(50))

    def test_of_a_lab_before_its_lecture(self):
        lab = sec("A 1-L", "A 1", "lab", staff="L")
        early = [dict(section="A 1-L", meeting=1, day="Mon", slot=0)]
        self.costs("one lecture", 3, 2, [R1], [A, lab], dict(order=3), fixed_times=early)
        self.costs("two lectures", 6, 2, [R1, R2], [*two("A"), lab], dict(order=3), fixed_times=early)
        self.costs("the first meeting is enough", 0, 2, [R1], [dict(A, distribution="1+1"), lab], dict(order=3), days=("Mon", "Tue"), fixed_times=[dict(early[0], slot=1)])
        self.costs("a course without an order", 0, 2, [R1], [A, lab], dict(order=3), fixed_times=early, order_exceptions=[dict(course="A 1")])
        self.costs("a discussion", 0, 2, [R1], [A, dict(lab, type="discussion")], dict(order=3), fixed_times=early)

    def test_of_leaving_the_published_place(self):
        was = [dict(section="A 1-0", meeting=1, day="Mon", slot=0, room="R1")]
        keep = dict(settings=dict(KEEP_PUBLISHED=True), published_meetings=was)
        closed = dict(common_hours=[dict(day="Mon", slot=0)])
        self.costs("nothing changes", 0, 2, [R1, R2], [A], dict(moved=10, room=5), **keep)
        self.costs("another hour", 10, 2, [R1, R2], [A], dict(moved=10, room=5), **keep, **closed)
        taken = [dict(section="B 1-0", meeting=1, day="Mon", slot=0)]
        self.costs("a room of the same kind", 5, 1, [R1, R2], [A, dict(B)], dict(moved=10, room=5), settings=dict(KEEP_PUBLISHED=True), fixed_times=taken,
                   published_meetings=was + [dict(was[0], section="B 1-0")])
        self.costs("a room of another kind", 5, 1, [room("R1", 10), R2], [A], dict(moved=10, room=5), **keep)
        self.costs("a new term does not count them", 0, 1, [R2], [A], dict(moved=10, room=5), published_meetings=was)


class Published(unittest.TestCase):
    def test_a_class_stays_in_its_room_among_equal_ones(self):
        rows = [room(f"R{i}", 20) for i in range(4)]
        for r in rows:
            was = [dict(section="A 1-0", meeting=1, day="Mon", slot=0, room=r["room"])]
            got = solve(1, rows, [A], weights=dict(moved=10, room=5), published_meetings=was, settings=dict(KEEP_PUBLISHED=True))
            self.assertEqual(got, (0, {"A 1-0": [("Mon", 0, r["room"])]}))

    def test_its_room_is_a_choice_even_when_few_kinds_are(self):
        """MAX_ROOM_CLASSES keeps the smallest kinds; the published room has exactly the seats."""
        lab = dict(room("L", 20), equipment="lab")
        for rows in ([R1, lab], [dict(lab, equipment="gym"), R1]):
            was = [dict(section="A 1-0", meeting=1, day="Mon", slot=0, room=rows[1]["room"])]
            got = solve(1, rows, [A], weights=dict(moved=10, room=5), published_meetings=was, settings=dict(KEEP_PUBLISHED=True, MAX_ROOM_CLASSES=1))
            self.assertEqual(got[0], 0)


    def test_a_published_class_stays_when_one_must_go(self):
        for a, b in ((A, B), (B, A)):
            was = [dict(section=a["section"], meeting=1, day="Mon", slot=0, room="R1")]
            with self.subTest(a["section"]), model(("Mon",), dict(moved=10, room=5), LEAVE_OUT=True, KEEP_PUBLISHED=True), self.assertRaises(M.LeftOut) as caught:
                M.run_model(data(book(1, [R1], [A, B], published_meetings=was)))
            self.assertEqual(list(caught.exception.sections), [b["section"]])


class Start(unittest.TestCase):
    """The start that a run is given: what breaks a rule is dropped from it, everything else is used."""

    LAB = sec("A 1-L", "A 1", "lab", staff="L")

    def used(self, start, sections, slots=3, rooms=(R1, R2), site=None, **sheets):
        with model(("Mon", "Tue"), {}, WARM_START=start) as said:
            M.run_model(data(book(slots, list(rooms), sections, **sheets), site))
        line = next(x for x in said.getvalue().splitlines() if x.startswith("Başlangıç önerisi"))
        return line

    def test_what_is_dropped_and_why(self):
        a, b, lab = ("A 1-0", 0), ("B 1-0", 0), ("A 1-L", 0)
        same = dict(B, instructor="TA")
        cases = [
            ("2 toplantıdan 2", {a: ("Mon", 0, "R1"), b: ("Mon", 0, "R2")}, [A, B], {}),
            ("2 toplantıdan 1 kullanıldı (kuralı bozdukları için atılanlar: hoca 1)", {a: ("Mon", 0, "R1"), b: ("Mon", 0, "R2")}, [A, same], {}),
            ("blok 1", {a: ("Mon", 0, "R1"), b: ("Mon", 0, "R2")}, [A, B], dict(academic_blocks=blocks("A 1", "B 1"))),
            ("lecture-lab 1", {a: ("Mon", 0, "R1"), lab: ("Mon", 0, "R2")}, [A, self.LAB], {}),
            ("aynı şube 1", {a: ("Mon", 0, "R1"), ("A 1-0", 1): ("Mon", 1, "R1")}, [dict(A, distribution="1+1")], {}),
            ("günlük süre 1", {a: ("Mon", 0, "R1"), b: ("Mon", 1, "R1")}, [A, same], dict(site=dict(daily_max=dict(TA=60), clock=CLOCK))),
            ("site kuralı 1", {a: ("Mon", 0, "R1"), b: ("Mon", 1, "R1")}, [A, B], dict(site=dict(relations=[("different day", "A 1-0", "B 1-0")]))),
            ("2 toplantıdan 2", {a: ("Mon", 0, "R1"), b: ("Mon", 1, "R1")}, [A, B], dict(site=dict(relations=[("order", "A 1-0", "B 1-0")]))),
            ("site kuralı 1", {a: ("Mon", 1, "R1"), b: ("Mon", 0, "R1")}, [A, B], dict(site=dict(relations=[("order", "A 1-0", "B 1-0")]))),
            ("2 toplantıdan 2", {a: ("Mon", 0, "R1"), b: ("Mon", 1, "R1")}, [A, same], dict(site=dict(daily_max=dict(TA=100), clock=CLOCK))),
            ("2 toplantıdan 1", {a: ("Mon", 0, "R1"), b: ("Mon", 0, "R1")}, [A, B], dict(rooms=(R1,))),
            ("2 toplantıdan 2", {a: ("Mon", 0, "R1"), b: ("Mon", 0, "R2")}, [A, same], dict(site=halves(A, same))),
        ]
        for want, start, sections, more in cases:
            with self.subTest(want):
                self.assertIn(want, self.used(start, sections, **more))

    def test_a_start_is_kept_exactly_when_the_model_allows_it(self):
        """Every place of a one-hour and a two-hour class; a start may become the result, so both must agree."""
        long, days = dict(B, distribution="2"), ("Mon", "Tue")
        same, rooms = dict(long, instructor="TA"), [R1, room("R2", 20)]
        held = dict(hold={("A 1-0", 0): "R1", ("B 1-0", 0): "R2"})
        cases = [(f"{kind}, {a}", long, dict(site=dict(held, relations=[(kind, a, b)])))
                 for kind in ("apart", "different day", "same day", "same time", "order") for a, b in (("A 1-0", "B 1-0"), ("B 1-0", "A 1-0"))]
        cases += [("one person", same, dict(site=held)),
                  ("a way", same, dict(site=dict(held, sites=dict(R1=0, R2=1), near={(0, 1): {(0, 1), (1, 2), (2, 3)}}))),
                  ("hours of a day", same, dict(site=dict(held, daily_max=dict(TA=159), clock=CLOCK))),
                  ("a group", long, dict(site=held, academic_blocks=blocks("A 1", "B 1"))),
                  ("a lab", dict(long, course="A 1", type="lab"), dict(site=held))]
        for name, other, more in cases:
            kept = set()
            for da, ta, db, tb in ((da, ta, db, tb) for da in days for ta in range(4) for db in days for tb in range(3)):
                start = {("A 1-0", 0): (da, ta, "R1"), ("B 1-0", 0): (db, tb, "R2")}
                fixed = [dict(section=s, meeting=1, day=d, slot=h) for (s, _), (d, h, _) in start.items()]
                allowed = solve(4, rooms, [A, other], days=days, fixed_times=fixed, **more) is not None
                kept.add(allowed)
                with self.subTest(name, start=start):
                    self.assertIn("2 toplantıdan 2" if allowed else "2 toplantıdan 1", self.used(start, [A, other], slots=4, rooms=rooms, **more))
            self.assertEqual(kept, {True, False}, name)

    def test_starts_that_do_not_fit_the_term(self):
        a, b = ("A 1-0", 0), ("B 1-0", 0)
        gone = {a: ("Mon", 0, "R1"), ("A 1-0", 1): ("Tue", 0, "R1"), ("X 1-0", 0): ("Mon", 1, "R1")}
        self.assertIn("3 toplantıdan 1", self.used(gone, [A, B]))  # a meeting and a class that no longer exist
        self.assertIn("2 toplantıdan 2", self.used({a: ("Mon", 0), b: ("Mon", 0)}, [A, B]))  # hours without rooms
        lectures = [sec(f"A 1-{i}", "A 1", staff="TA") for i in range(3)]
        together = dict(pooled={pair(x, y) for x in lectures for y in lectures if x is not y})
        start = {(x["section"], 0): ("Mon", 0, f"R{i + 1}") for i, x in enumerate(lectures)}
        for most in (1, 2, 3):
            self.assertIn(f"3 toplantıdan {most}", self.used(start, lectures, rooms=(R1, R2, R3), site=dict(together, at_once={("A 1", "TA"): most})))

    def test_a_lab_before_its_lecture(self):
        start = lambda lecture, lab: {("A 1-0", 0): ("Mon", lecture, "R1"), ("A 1-L", 0): ("Mon", lab, "R1"), ("B 1-0", 0): ("Tue", 0, "R1")}
        required = dict(order_required=[dict(course="A 1")])
        self.assertIn("3 toplantıdan 3", self.used(start(0, 1), [A, self.LAB, B], **required))
        self.assertIn("2 toplantıdan 2", self.used(start(1, 0), [A, self.LAB, B], **required))
        self.assertIn("3 toplantıdan 3", self.used(start(1, 0), [A, self.LAB, B]))

    def test_travel_between_buildings(self):
        same, far = dict(B, instructor="TA"), dict(sites=dict(R1=0, R2=1), near={(0, 1): {(0, 1), (1, 2)}})
        start = {("A 1-0", 0): ("Mon", 0, "R1"), ("B 1-0", 0): ("Mon", 1, "R2")}
        held = dict(far, hold={("A 1-0", 0): "R1", ("B 1-0", 0): "R2"})
        self.assertIn("2 toplantıdan 1", self.used(start, [A, same], site=held))
        self.assertIn("2 toplantıdan 2", self.used({**start, ("B 1-0", 0): ("Mon", 2, "R2")}, [A, same], site=held))


class OutOfTime(unittest.TestCase):
    """What Stage 1 does when HiGHS ends without a timetable."""

    def stage1(self, first, **settings):
        """first: answers of solve() before the real one; returns (start, how often it was asked)."""
        real, asked = M.solve, []

        def solve(m, *args, **kwargs):
            asked.append(kwargs)
            return first.pop(0) if first else real(m, *args, **kwargs)

        with model(("Mon",), {}, **settings), mock.patch.object(M, "solve", solve):
            return M.solve_stage1(data(book(2, [R1], [A, B])))[0], len(asked)

    def test_a_start_is_looked_for_and_used(self):
        late = lambda: M.Solution("highs", M.GRB.TIME_LIMIT)
        start, asked = self.stage1([late()])
        self.assertEqual((sorted(start.values()), asked), ([("Mon", 0), ("Mon", 1)], 3))  # out of time, a start, the model again
        with self.assertRaises(M.UnstartedSections):
            self.stage1([late()], MAY_LEAVE_OUT=True)
        with self.assertRaisesRegex(RuntimeError, "TIME_LIMIT"):
            self.stage1([late(), late(), late()])

    def test_the_start_of_a_proven_run_is_the_answer(self):
        ready = {("A 1-0", 0): ("Mon", 1, "R1"), ("B 1-0", 0): ("Mon", 0, "R1")}
        start, asked = self.stage1([M.Solution("highs", M.GRB.TIME_LIMIT)], WARM_START=ready, START_PROVEN=True)
        self.assertEqual((start, asked), ({k: v[:2] for k, v in ready.items()}, 1))

    def left_out(self, answer, start, sections=(A, B, C), slots=1, rooms=(R1, R2), **sheets):
        """(classes left out, places of the others) when the search for the fewest left out gets this answer from the solver."""
        with model(("Mon",), {}, LEAVE_OUT=True, WARM_START=start), mock.patch.object(M, "solve", answer), self.assertRaises(M.LeftOut) as caught:
            M.solve_stage1(data(book(slots, list(rooms), list(sections), **sheets)))
        return sorted(caught.exception.sections), dict(caught.exception.where)

    def test_the_start_is_the_answer_when_the_solver_leaves_out_more(self):
        a, b = {("A 1-0", 0): ("Mon", 0, "R1")}, {("B 1-0", 0): ("Mon", 0, "R2")}
        nothing = lambda *_, **__: M.Solution("highs", M.GRB.TIME_LIMIT)
        self.assertEqual(self.left_out(nothing, {**a, **b})[0], ["C 1-0"])
        out, where = self.left_out(nothing, {**a, **b})
        self.assertEqual({k: v[:2] for k, v in where.items()}, {("A 1-0", 0): ("Mon", 0), ("B 1-0", 0): ("Mon", 0)})

        def only(*wanted):
            """A solver that stops with these classes placed and the others out."""
            def solve(m, *_, **__):
                chosen, seen = set(), set()
                for i, name in enumerate(m._names):
                    if name[:1] == ("out",) and name[1] not in wanted:
                        chosen.add(i)
                    elif name[:1] == ("x",) and name[1][0] in wanted and name[1][0] not in seen:
                        seen.add(name[1][0])
                        chosen.add(i)
                return M.Solution("highs", M.GRB.TIME_LIMIT, values=lambda v: float(v.index in chosen), obj=1.0)
            return solve

        # One class with a fixed hour counts more than one without.
        fixed = dict(fixed_times=[dict(section="A 1-0", meeting=1, day="Mon", slot=0)])
        self.assertEqual(self.left_out(only("B 1-0", "C 1-0"), {**a, **b}, **fixed)[0], ["C 1-0"])
        self.assertEqual(self.left_out(only("A 1-0", "C 1-0"), {**a, **b}, **fixed)[0], ["B 1-0"])  # as good as the start: the solver's stays
        # And one that had a published hour counts half more.
        was = dict(published_meetings=[dict(section="C 1-0", meeting=1, day="Mon", slot=0, room="R1")])
        self.assertEqual(self.left_out(only("A 1-0", "C 1-0"), {**a, **b}, **was)[0], ["B 1-0"])
        self.assertEqual(self.left_out(only("C 1-0"), {**a, **b}, **was)[0], ["C 1-0"])

    def test_the_start_keeps_the_kind_of_room_it_was_given(self):
        ready = {("A 1-0", 0): ("Mon", 0, "R9")}
        with model(("Mon",), {}, WARM_START=ready, START_PROVEN=True), mock.patch.object(M, "solve", lambda *_, **__: M.Solution("highs", M.GRB.TIME_LIMIT)):
            D = data(book(1, [R1, room("R9", 90)], [A]))
            self.assertEqual(M.solve_stage1(D)[1], {("A 1-0", 0): D["class_of"]["R9"]})

    def test_no_timetable_at_all(self):
        with model(("Mon",), {}), self.assertRaises(M.InfeasibleProgram):
            M.find_start(data(book(1, [R1], [A, B])))
        with model(("Mon",), {}, DEADLINE=time.monotonic() - 1), self.assertRaises((RuntimeError, ValueError)):
            M.solve_stage1(data(book(1, [R1], [A, B])))


if __name__ == "__main__":
    unittest.main()
