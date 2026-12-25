"""One exam, and a limit that it meets exactly: each case has one right answer that can be read off the case."""

import unittest
from copy import deepcopy

from test_midterms import ROOMS, day, held, midterm, run, term

from synthetic import exam, exam_term, period, room, sec, web

NONE = dict.fromkeys(("same_day", "next_day", "back_to_back", "grading", "same_week", "week_load", "missed_class", "room", "empty_seats", "crowding", "wrong_type"), 0)


def first(state, alone=False, **settings):
    """alone: the search for sittings without the room model after it, which would mend its choice of rooms."""
    from semester import exam_run

    e = (exam_run(deepcopy(state), settings, float("inf"))["candidate"]["exams"] if alone else run(state, **settings)[1])[0]
    return (e["date"], e["start"], [e["classroom"], *e["extraRooms"]]) if e["date"] else None


def finals(exams, *windows, rooms=ROOMS, **more):
    return exam_term(rooms, exams, [period(*w) for w in windows], **more)


fixed = lambda course, d, start, end, room_="R1", **more: exam(course, date=d, start=start, end=end, classroom=room_, extraRooms=[], roomDetails=[], **more)


class Hours(unittest.TestCase):
    def test_an_hour_between_two_exams_is_enough(self):
        state = finals([exam("B 1", minutes=60), fixed("A 1", day(0), "09:00", "10:00")], (day(0), "10:15", "14:00"), (day(0), "09:00", "10:00"), shared=[("A 1", "B 1", 100)])
        self.assertEqual(first(state, weights=dict(NONE, back_to_back=3))[1], "11:00")

    def test_a_final_may_start_every_quarter_and_a_midterm_every_hour(self):
        """The first starts as soon as the exam that shares its students is over."""
        for kind, start in (("Final", "10:15"), ("Midterm", "11:00")):
            state = finals([exam("B 1", minutes=60, kind=kind), fixed("A 1", day(0), "09:00", "10:15", kind=kind)], shared=[("A 1", "B 1", 100)])
            state["examWindows"] = [period(day(0), "09:00", "14:00", kind)]
            self.assertEqual(first(state, weights=NONE)[1], start, kind)

    def test_a_class_that_ends_or_begins_with_the_midterm_is_not_missed(self):
        for start, end in (("08:00", "09:00"), ("10:00", "11:00")):
            other = [web(sec("X 1-0", "X 1", dist="1"), day="MONDAY", start=start, end=end, classroom="R2")]
            state = term([midterm("B 1", minutes=60), midterm("X 1", date="", start="", end="")], weeks=1, classes=other, shared=[("X 1", "B 1", 100)])
            state["examWindows"] = [period(day(0), "09:00", "10:00", "Midterm"), period(day(1), "09:00", "10:00", "Midterm")]
            self.assertEqual(first(state, weights=dict(NONE, missed_class=10))[0], day(0))

    def test_its_own_class_may_end_or_begin_with_the_midterm(self):
        for start, end in (("08:00", "09:00"), ("10:00", "11:00")):
            own = [web(sec("B 1-0", "B 1", dist="1"), day="MONDAY", start=start, end=end, classroom="R2")]
            state = term([midterm("B 1", minutes=60)], weeks=1, classes=own)
            state["examWindows"] = [period(day(0), "09:00", "10:00", "Midterm")]
            self.assertIsNotNone(first(state))

    def test_two_midterms_of_a_course_may_be_exactly_the_gap_apart(self):
        state = term([midterm("A 1", 2), held("A 1", day(0), "09:00", "11:00")])
        for n, found in ((20, None), (21, day(21))):
            state["examWindows"] = [period(day(n), "08:00", "18:00", "Midterm"), period(day(0), "08:00", "18:00", "Midterm")]
            self.assertEqual((first(state) or (None,))[0], found)


class Rooms(unittest.TestCase):
    PERIOD = (day(0), "09:00", "11:00")

    def test_a_room_with_exactly_the_seats_is_enough(self):
        state = finals([exam("A 1", 40)], self.PERIOD, rooms=[room("R1", 40), room("R2", 100)])
        self.assertEqual(first(state, True, weights=dict(NONE, empty_seats=1))[2], ["R1"])

    def test_the_wished_kind_of_room_is_worth_its_price(self):
        state = finals([exam("A 1", 20, preferredClassroomType="Laboratory")], self.PERIOD, rooms=[room("R1", 30), room("R2", 40, "lab")])
        self.assertEqual(first(state, True, weights=dict(NONE, empty_seats=0.1, wrong_type=9))[2], ["R2"])
        self.assertEqual(first(state, True, weights=dict(NONE, empty_seats=0.1, wrong_type=0.5))[2], ["R1"])

    def test_a_listed_room_without_exam_seats_is_not_booked(self):
        state = finals([exam("A 1", 70, preferredClassroomType="Laboratory")], self.PERIOD, rooms=[room("R1", 40), room("R2", 40), room("R3", 40, "lab")], exam_rooms=True)
        for r in state["classrooms"]:
            r["examCapacity"] = 0 if r["code"] == "R3" else 40
        self.assertEqual(sorted(first(state)[2]), ["R1", "R2"])

    def test_the_proctor_of_a_second_room_must_be_free_and_others_need_not(self):
        rooms = [room("R1", 50), room("R2", 30), room("R3", 30, "lab")]
        for named, date_ in (("R2", day(1)), ("R9", day(0))):
            detail = dict(room=named, staff="s0@x.edu", students=20)
            state = finals([exam("A 1", 80, roomDetails=[detail]), dict(fixed("B 1", *self.PERIOD, "R3"), invigilator="s0@x.edu")], self.PERIOD, (day(1), "09:00", "11:00"), rooms=rooms)
            self.assertEqual(first(state, weights=dict(NONE, grading=1))[:1], (date_,), named)


class Findings(unittest.TestCase):
    def test_nothing_is_planned_when_an_exam_without_a_place_costs_nothing(self):
        self.assertIsNone(first(finals([exam("A 1"), exam("B 1")], Rooms.PERIOD), weights=dict(unplaced=0)))

    def test_no_time_and_no_place_are_told_apart(self):
        from semester import exam_run

        for deadline, why in ((0, "search time limit"), (float("inf"), "no eligible sitting")):
            state = finals([exam("A 1", 900)], Rooms.PERIOD)
            self.assertIn(why, exam_run(deepcopy(state), {}, deadline)["findings"][0])


if __name__ == "__main__":
    unittest.main()
