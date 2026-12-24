"""The rooms of small timetables and exam plans: every choice of rooms is tried, and the room model must find the cheapest."""

import os
import random
import sys
import time
import unittest
from copy import deepcopy
from itertools import combinations, product

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

from independent.checker import check_courses, check_exams  # noqa: E402
from independent.evaluator import exam_objective  # noqa: E402
from room_stage import refine  # noqa: E402
from synthetic import exam, exam_term, period, room, sec, web, workspace  # noqa: E402

DAYS = ("MONDAY", "TUESDAY")
clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"


def some_rooms(r, n):
    return [dict(room(f"R{i}", r.choice((20, 20, 40, 60)), r.choice(("none", "none", "lab")), r.choice(("B1", "B1", "B2"))),
                 web=dict(gap=r.choice((0, 0, 0, 10, 15)), availability={f"{r.randint(0, 1)}-{r.randint(8, 10)}": "Unavailable"} if r.random() < 0.2 else {})) for i in range(n)]


def classes(seed):
    """(earlier timetable, timetable, settings): up to five one-hour classes at fixed times in four rooms, or None if it breaks a rule."""
    r = random.Random(seed)
    rows = []
    for i in range(r.randint(2, 5)):
        dates = r.choice(({}, {}, dict(fromDate="2026-09-14", toDate="2026-10-30"), dict(fromDate="2026-11-02", toDate="2026-12-18"), dict(scheduleType="Biweekly", weekAnchor=r.choice(("2026-09-14", "2026-09-21")))))
        a = 520 + 60 * r.randint(0, 1)
        rows.append(web(sec(f"C {i}-0", f"C {i}", staff=f"T{i}", size=r.choice((10, 20, 30, 55)), need=r.choice(("none", "none", "lab"))),
                        day=r.choice(DAYS), start=clock(a), end=clock(a + 50), classroom=f"R{r.randrange(4)}", **dates))
    state = workspace(3, some_rooms(r, 4), rows)
    names = [x["code"] for x in state["classrooms"]]
    for c in state["courses"]:
        c["roomRequest"] = r.choice(("", "", *names))
        c["classRequirements"] = r.choice(("", "", "", "Classroom", "Laboratory", "Gym"))
    for p in state["instructors"]:
        p["accessRoomType"] = r.choice(("", "", "Classroom", "Laboratory"))
    if r.random() < 0.3:
        state["buildingTravel"] = [{"from": "B1", "to": "B2", "minutes": 10}]
    before = deepcopy(state)
    for c in before["courses"]:
        c["sections"][0]["classroom"] = r.choice(("", *names))
    settings = dict(capacityMargin=r.choice((0, 0, 10, 50)))
    weights = dict(empty_seats=r.choice((0, 0.01, 1)), room_change=r.choice((0, 5)), room_request=r.choice((0, 5)), accessibility=r.choice((0, 50)))
    return None if check_courses(state, state, settings) else (before, state, settings, weights)


def cost_of_classes(before, state, weights):
    """The costs of section 4 of the specification that depend on the room."""
    rooms, people, total = {x["code"]: x for x in state["classrooms"]}, {f"{p['name']} {p['surname']}": p for p in state["instructors"]}, 0
    for c, was in zip(state["courses"], before["courses"]):
        s, old = c["sections"][0], was["sections"][0]["classroom"]
        here, wants = rooms[s["classroom"]], people[s["instructor"]]["accessRoomType"]
        total += weights["empty_seats"] * (here["capacity"] - s["demand"])
        total += weights["room_change"] * (old not in ("", s["classroom"]))
        total += weights["room_request"] * (c["roomRequest"] not in ("", s["classroom"]))
        total += weights["accessibility"] * (wants not in ("", here["type"]))
    return total


class Classes(unittest.TestCase):
    def test_no_other_rooms_are_cheaper(self):
        looked = better = 0
        for seed in range(2500):
            built = classes(seed)
            if not built:
                continue
            before, state, settings, weights = built
            after = deepcopy(state)
            report = refine("courses", after, before, settings, weights, time.monotonic() + 20)
            travel = bool(state["buildingTravel"])  # then a class stays in its building, so that nobody's way gets longer
            building = {x["code"]: x["building"] for x in state["classrooms"]}
            with self.subTest(seed=seed):
                self.assertEqual(report["status"], "Optimal")
                self.assertEqual(check_courses(state, after, settings), [])
                best, start = cost_of_classes(before, after, weights), cost_of_classes(before, state, weights)
                self.assertAlmostEqual(report["proposedRoomCost"], best, 3)
                self.assertAlmostEqual(report["inputRoomCost"], start, 3)
                now, mine = deepcopy(state), [c["sections"][0] for c in state["courses"]]
                for rooms in product(building, repeat=len(mine)):
                    if travel and any(building[x] != building[s["classroom"]] for x, s in zip(rooms, mine)):
                        continue
                    for c, x in zip(now["courses"], rooms):
                        c["sections"][0]["classroom"] = x
                    if cost_of_classes(before, now, weights) < best - 1e-6:
                        self.assertNotEqual(check_courses(state, now, settings), [], rooms)
                looked, better = looked + 1, better + (best < start - 1e-6)
        self.assertGreater(looked, 40)
        self.assertGreater(better, 20)


class NewMeeting(unittest.TestCase):
    def test_a_meeting_that_the_earlier_timetable_did_not_have(self):
        """Its room is not a change of a room."""
        rows = [web(sec("C 1-0", "C 1", staff="T1", size=10), day="MONDAY", start="08:40", end="09:30", classroom="R1")]
        before = workspace(3, [room("R0", 20), room("R1", 60)], rows)
        after = deepcopy(before)
        s = after["courses"][0]["sections"][0]
        s["additionalMeetings"] = [dict(day="TUESDAY", start="08:40", end="09:30", classroom="R1", blocks=1)]
        report = refine("courses", after, before, {}, dict(empty_seats=0.01, room_change=5, room_request=0, accessibility=0), time.monotonic() + 20)
        self.assertEqual(report["status"], "Optimal")
        self.assertEqual((s["classroom"], s["additionalMeetings"][0]["classroom"]), ("R1", "R0"))


class NoStudents(unittest.TestCase):
    def test_an_exam_without_students_keeps_a_room(self):
        e = exam("A 1", 0, date="2027-01-04", start="09:00", end="11:00", classroom="R1", extraRooms=[], roomDetails=[])
        state = exam_term([room("R1", 60), room("R2", 20)], [e], [period("2027-01-04")])
        after = deepcopy(state)
        refine("exams", after, state, dict(reschedule=True), dict(room=1, empty_seats=0.01, wrong_type=0), time.monotonic() + 20)
        self.assertEqual((after["exams"][0]["classroom"], after["exams"][0]["extraRooms"]), ("R2", []))


def sittings(seed):
    r = random.Random(seed)
    rows = [web(sec("Z 1-0", "Z 1", staff="T1"), day="MONDAY", **r.choice((dict(start="09:40", end="10:30"), dict(start="10:00", end="11:00"), dict(start="12:00", end="13:00"))), classroom="R0")]
    exams = []
    for i in range(r.randint(1, 3)):
        kind = r.choice(("Final", "Midterm"))
        a = 540 + 60 * r.randint(0, 2)
        exams.append(exam(f"C {i}", r.choice((15, 30, 60, 75, 21, 41, 61)), kind, date=r.choice(("2027-01-04", "2027-01-05")), start=clock(a), end=clock(a + 120), preferredClassroomType=r.choice(("", "Classroom", "Laboratory")),
                          classroom=f"R{r.randrange(4)}", extraRooms=[], roomDetails=[]))
        more = [x for x in ("R0", "R1", "R2", "R3") if x != exams[-1]["classroom"]]
        exams[-1]["extraRooms"] = r.sample(more, r.randint(0, 2))
        if r.random() < 0.1:
            exams[-1]["roomDetails"] = [dict(room=x, staff="", students=0) for x in exams[-1]["extraRooms"]]
    windows = [period(d, "09:00", "18:00", k) for d in ("2027-01-04", "2027-01-05") for k in ("Final", "Midterm")]
    state = exam_term(some_rooms(r, 4), exams, windows, sections=rows, exam_rooms=r.random() < 0.3)
    for x in state["classrooms"]:
        if r.random() < 0.7:
            x["examCapacity"] = r.choice((0, x["capacity"] // 2, x["capacity"]))
    settings = dict(avoidTeaching=r.random() < 0.5, reschedule=r.random() < 0.7, weights=dict(room=r.choice((0, 1)), empty_seats=r.choice((0.01, 1)), wrong_type=r.choice((0, 1, 9)), crowding=0))
    if r.random() < 0.2:
        settings["examType"] = r.choice(("Final", "Midterm"))
    return None if check_exams(state, state, settings) else (state, settings)


class Sittings(unittest.TestCase):
    def test_no_other_rooms_are_cheaper(self):
        looked = better = 0
        for seed in range(2500):
            built = sittings(seed)
            if not built:
                continue
            state, settings = built
            price = lambda s: exam_objective(s, settings["weights"])["total"]
            before = deepcopy(state)
            fixed = [not settings["reschedule"] or settings.get("examType") not in (None, e["type"]) or bool(e["roomDetails"]) for e in state["exams"]]
            after = deepcopy(state)
            report = refine("exams", after, before, settings, settings["weights"], time.monotonic() + 20)
            with self.subTest(seed=seed):
                listed = bool(state["modelInputs"]["exam"]["tables"].get("exam_rooms"))
                seats = {x["code"]: x.get("examCapacity", 0 if listed else x["capacity"]) for x in state["classrooms"]}
                if any(not seats[x] for e in state["exams"] for x in [e["classroom"], *e["extraRooms"]]):
                    # A room without exam seats is in use already: the planner would not choose it, so it changes nothing.
                    self.assertEqual((report["status"], after), ("Input room assignment needs review", state))
                    continue
                self.assertEqual(report["status"], "Optimal")
                self.assertEqual(check_exams(before, after, settings), [])
                best, start = price(after), price(state)
                self.assertAlmostEqual(report["inputRoomCost"] - report["proposedRoomCost"], start - best, 3)
                self.assertAlmostEqual(report["roomCostLowerBound"], report["proposedRoomCost"], 3)
                self.assertEqual(report.get("improved", False), best < start - 1e-6)
                if not report.get("improved"):
                    self.assertEqual(after, state)  # as cheap as before: nothing moves
                for e, was in zip(after["exams"], state["exams"]):
                    if was["classroom"] in e["extraRooms"]:
                        self.fail("The first room, where the first proctor is, is still used but no longer the first.")
                now = deepcopy(state)
                sets = [s for n in range(1, 5) for s in combinations([c for c, n_ in seats.items() if n_], n)]
                for rooms in product(*([None] if f else sets for f in fixed)):
                    for e, x in zip(now["exams"], rooms):
                        if x:
                            e.update(classroom=x[0], extraRooms=list(x[1:]))
                    if price(now) < best - 1e-6:
                        self.assertNotEqual(check_exams(before, now, settings), [], rooms)
                looked, better = looked + 1, better + (best < start - 1e-6)
        self.assertGreater(looked, 40)
        self.assertGreater(better, 15)


if __name__ == "__main__":
    unittest.main()
