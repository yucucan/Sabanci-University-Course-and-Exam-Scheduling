"""Hand-made cases: every rule once broken (and only that rule), and once nearly broken but allowed."""
import ast
import copy
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from independent import checker
from independent.checker import check_courses, check_exams, check_export

HERE = Path(__file__).resolve().parent
SUN_TO_THU = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]
SLOTS = [(f"{h:02d}:40", f"{h + 1:02d}:30") for h in range(8, 18)]


def place(when):
    """'Mon 08:40-10:30 R1' -> meeting fields; '' -> no place."""
    if not when:
        return {"day": "", "start": "", "end": "", "classroom": ""}
    day, hours, *room = when.split(" ")
    start, end = hours.split("-")
    full = {"Mon": "MONDAY", "Tue": "TUESDAY", "Wed": "WEDNESDAY", "Thu": "THURSDAY", "Fri": "FRIDAY", "Sat": "SATURDAY", "Sun": "SUNDAY"}[day]
    return {"day": full, "start": start, "end": end, "classroom": room[0] if room else ""}


def cls(name, when, lead="Ann A", *more, **fields):
    return {"name": name, "demand": 10, "instructor": lead, **place(when), "additionalMeetings": [place(w) for w in more], **fields}


def course(code, *sections, labs=(), **fields):
    return {"code": code, "sections": list(sections), "labs": list(labs), "scheduleStatus": "On", **fields}


def semester(*courses, **tables):
    data = {
        "timeStructure": [{"day": d, "start": a, "end": b} for d in ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday") for a, b in SLOTS],
        "classroomTypes": [{"name": "Classroom"}, {"name": "Laboratory"}],
        "classrooms": [{"code": c, "capacity": 30, "type": "Classroom", "building": "B1", "campus": "Main", "equipment": "projector", "gap": 0} for c in ("R1", "R2", "R3")],
        "instructors": [{"name": n, "surname": n[0], "email": f"{n.lower()}@x.invalid", "max": 24} for n in ("Ann", "Bob", "Cem", "Dan")],
        "courses": list(courses), "exams": []}
    data.update(tables)
    return data


def blocks(*pairs, policies=None, **tables):
    """modelInputs with academic blocks given as ('G', 'C1')."""
    return {"course": {"tables": {"academic_blocks": [{"block": b, "course": c} for b, c in pairs], **tables}, "blockPolicies": policies or {}}}


class Case(unittest.TestCase):
    def one(self, found, rule, entities=None, day=None, start=None, end=None, rooms=None):
        """Exactly one violation, of this rule and with these details."""
        self.assertEqual([v.rule for v in found], [rule], "\n".join(map(str, found)))
        v = found[0]
        for name, wanted in (("entities", entities), ("day", day), ("start", start), ("end", end), ("rooms", rooms)):
            if wanted is not None:
                self.assertEqual(getattr(v, name), wanted, name)
        hash(v), str(v)
        return v

    def none(self, found):
        self.assertEqual(found, [], "\n".join(map(str, found)))


class CourseRules(Case):
    def test_C1_complete_place(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Ann A", "Wed 08:40-09:30")))
        self.one(check_courses(None, s), "C1", ("P 1-1",), "Wednesday", "08:40", "09:30", ())
        s["courses"][0]["sections"][0]["additionalMeetings"][0]["classroom"] = "R9"
        self.one(check_courses(None, s), "C1", ("P 1-1",), "Wednesday", "08:40", "09:30", ("R9",))
        half = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Ann A", "")))
        self.one(check_courses(None, half), "C1", ("P 1-1",))

    def test_C1_allowed(self):
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "", "Ann A", "")))))  # wholly unplaced
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R9"), scheduleStatus="Off"))))

    def test_C2_teaching_interval(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:50-09:40 R1")))
        self.one(check_courses(None, s), "C2", ("P 1-1",), "Monday", "08:50", "09:40", ("R1",))
        # `blocks` counts for a meeting that had no time in the input
        before, after = (semester(course("P 1", cls("P 1-1", t, blocks=3))) for t in ("", "Mon 08:40-10:30 R1"))
        self.one(check_courses(before, after), "C2", ("P 1-1",), "Monday", "08:40", "10:30")
        # the length comes from the input when `blocks` is missing: 1 block cannot become 2
        before = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")))
        self.one(check_courses(before, semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1")))), "C2")

    def test_C2_uneven_grid(self):
        """Slots of 90 minutes and blocks of 60: 90 minutes are one slot, though 100 / 60 is rounded to 2."""
        grid = [{"day": d, "start": a, "end": b} for d in ("Monday", "Tuesday") for a, b in (("09:00", "10:30"), ("10:40", "12:10"), ("13:00", "14:00"))]
        make = lambda when, **more: semester(course("P 1", cls("P 1-1", when, **more)), timeStructure=grid)
        self.none(check_courses(None, make("Mon 09:00-10:30 R1")))
        self.none(check_courses(None, make("Mon 09:00-10:30 R1", blocks=2)))  # the slots are there: `blocks` is not looked at
        self.none(check_courses(make("Mon 09:00-10:30 R1", blocks=2), make("Tue 10:40-12:10 R1", blocks=2)))
        self.none(check_courses(make("Mon 09:00-10:30 R1"), make("Mon 13:00-14:00 R1")))  # still one slot
        self.one(check_courses(make("Mon 09:00-10:30 R1"), make("Mon 09:00-12:10 R1")), "C2", ("P 1-1",), "Monday", "09:00", "12:10")
        self.one(check_courses(make("", blocks=2), make("Mon 09:00-10:30 R1", blocks=2)), "C2")

    def test_C2_allowed(self):
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1", blocks=2)))))
        # a break of exactly 10 minutes joins two slots, 11 minutes does not, unless configured
        for start, rules, good in (("09:40", None, True), ("09:41", None, False), ("09:41", {"max_break_minutes": 11}, True)):
            s = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1", blocks=2)),
                         timeStructure=[{"day": "Monday", "start": "08:40", "end": "09:30"}, {"day": "Monday", "start": start, "end": "10:30"}])
            self.assertEqual(check_courses(None, s, rules=rules) == [], good, (start, rules))
            s["modelInputs"] = {"university": {"rules": rules or {}}}
            self.assertEqual(check_courses(None, s) == [], good, (start, rules))

    def test_C3_one_day(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Ann A", "Mon 10:40-11:30 R1")))
        self.one(check_courses(None, s), "C3", ("P 1-1",), "Monday", rooms=("R1",))
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1", "Ann A", "Mon 09:40-10:30 R2")))
        self.one(check_courses(None, s, {"relaxations": {"sameDayParts": True}}), "C3", ("P 1-1",), "Monday", "09:40", "10:30", ("R1", "R2"))

    def test_C3_allowed(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Ann A", "Mon 09:40-10:30 R1")))
        self.none(check_courses(None, s, {"relaxations": {"sameDayParts": True}}))

    def test_C4_capacity(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", demand=31)))
        self.one(check_courses(None, s), "C4", ("P 1-1",), "Monday", "08:40", "09:30", ("R1",))
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", demand=28)))
        self.one(check_courses(None, s, {"capacityMargin": 10}), "C4")  # 28 x 1.1 = 30.8 > 30

    def test_C4_allowed(self):
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", demand=30)))))
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", demand=25)))
        self.none(check_courses(None, s, {"capacityMargin": 20}))  # 25 x 1.2 = 30 exactly
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", demand=99)))
        self.none(check_courses(None, s, {"relaxations": {"allowOverflow": True}}))

    def test_C5_equipment(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", equipment="projector;lab")))
        v = self.one(check_courses(None, s), "C5", ("P 1-1",), "Monday", "08:40", "09:30", ("R1",))
        self.assertIn("lacks lab", v.message)

    def test_C5_allowed(self):
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", equipment="Projector")))))

    def test_C6_room_type(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), classRequirements="Laboratory"))
        self.one(check_courses(None, s), "C6", ("P 1-1",), "Monday", "08:40", "09:30", ("R1",))

    def test_C6_allowed(self):
        # not a type that exists; practice classes are free
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), classRequirements="quiet"))))
        self.none(check_courses(None, semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1")], classRequirements="Laboratory"))))

    def test_C7_one_room(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1")), course("Q 1", cls("Q 1-1", "Mon 09:40-11:30 R1", "Bob B")))
        self.one(check_courses(None, s), "C7", ("P 1-1", "Q 1-1"), "Monday", "09:40", "10:30", ("R1",))

    def test_C7_allowed(self):
        touching = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", cls("Q 1-1", "Mon 09:30-10:20 R1", "Bob B")),
                            timeStructure=[{"day": "Monday", "start": "08:40", "end": "09:30"}, {"day": "Monday", "start": "09:30", "end": "10:20"}])
        self.none(check_courses(None, touching))

        def pair(a, b):
            return semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", **a)), course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R1", "Bob B", **b)))
        odd, even = {"scheduleType": "Biweekly", "weekAnchor": "2026-09-28"}, {"scheduleType": "Biweekly", "weekAnchor": "2026-10-07"}
        self.none(check_courses(None, pair(odd, even)))  # weeks of 28 Sep and 5 Oct
        self.one(check_courses(None, pair(odd, {**odd, "weekAnchor": "2026-10-14"})), "C7")  # two weeks after 28 Sep
        # halves of a term: Monday 16 Nov 2026 belongs to the first half; the second may start on the 17th, not the 16th
        self.none(check_courses(None, pair({"toDate": "2026-11-16"}, {"fromDate": "2026-11-17"})))
        self.one(check_courses(None, pair({"toDate": "2026-11-16"}, {"fromDate": "2026-11-16"})), "C7")

    def gap(self, minutes_empty):
        rooms = [{"code": "R1", "capacity": 30, "gap": minutes_empty}]
        return semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", cls("Q 1-1", "Mon 09:40-10:30 R1", "Bob B")), classrooms=rooms)

    def test_C8_gap(self):
        self.one(check_courses(None, self.gap(11)), "C8", ("P 1-1", "Q 1-1"), "Monday", "09:30", "09:40", ("R1",))

    def test_C8_allowed(self):
        self.none(check_courses(None, self.gap(10)))
        self.one(check_courses(None, self.gap(11), {"relaxations": {"hardRulesToSoft": True}}), "C8")  # no longer a setting

    def test_C9_lead(self):
        self.one(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Eve E")))), "C9", ("P 1-1", "Eve E"))
        self.one(check_courses(None, semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "")))), "C9", ("P 1-1",))

    def test_C9_allowed(self):
        self.none(check_courses(None, semester(course("P 1", cls("P 1-1", "", "Eve E")))))

    def parallel(self, **fields):
        return semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", **fields), cls("P 1-2", "Mon 08:40-09:30 R2", **fields)))

    def test_C10_one_person(self):
        self.one(check_courses(None, self.parallel()), "C10", ("Ann A", "P 1-1", "P 1-2"), "Monday", "08:40", "09:30", ("R1", "R2"))
        assistant = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")),
                             course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B", learningAssistant="ann@x.invalid")))
        self.one(check_courses(None, assistant), "C10", ("Ann A", "P 1-1", "Q 1-1"))

    def test_C10_allowed(self):
        self.none(check_courses(None, self.parallel(staffPolicy="Team-Taught Pool")))
        self.none(check_courses(None, self.parallel(staffPolicy="Coordinator Only")))
        # the lead of a practice class does not count with nonLectureStaff
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", labs=[cls("Q 1-L", "Mon 08:40-09:30 R2")]))
        self.none(check_courses(None, s, {"relaxations": {"nonLectureStaff": True}}))
        self.one(check_courses(None, s), "C10")

    def test_C11_team_cap(self):
        before = semester(course("P 1", *(cls(f"P 1-{i}", w) for i, w in enumerate(("Mon 08:40-09:30 R1", "Mon 08:40-09:30 R2", "Tue 08:40-09:30 R3")))))
        after = copy.deepcopy(before)
        after["courses"][0]["sections"][2].update(place("Mon 08:40-09:30 R3"))
        team = {"relaxations": {"teamLectures": True}}
        self.one(check_courses(before, after, team), "C11", ("Ann A", "P 1", "P 1-0", "P 1-1", "P 1-2"), "Monday", "08:40", "09:30", ("R1", "R2", "R3"))
        self.none(check_courses(before, before, team))  # two at once, as before

    def test_C11_allowed(self):
        before, after = self.parallel(), self.parallel()
        before["courses"][0]["sections"][1].update(place("Tue 08:40-09:30 R2"))
        team = {"relaxations": {"teamLectures": True}}
        self.one(check_courses(before, after, team), "C11")  # one at a time before, so the cap is 1
        for s in (before, after):  # different weeks are not at the same time
            for i, x in enumerate(s["courses"][0]["sections"]):
                x.update(scheduleType="Biweekly", weekAnchor=("2026-09-28", "2026-10-05")[i])
        self.none(check_courses(before, after, team))

    def test_C11_published_halves_of_a_term(self):
        """Rows of published_meetings are at one time only when their classes meet on one date."""
        halves = (dict(fromDate="2026-09-28", toDate="2026-11-15"), dict(fromDate="2026-11-16", toDate="2027-01-08"), {})
        make = lambda *times: semester(course("P 1", *(cls(f"P 1-{i}", t, **h) for i, (t, h) in enumerate(zip(times, halves)))))
        before, after = (make("Mon 08:40-09:30 R1", "Mon 08:40-09:30 R2", t) for t in ("Tue 08:40-09:30 R3", "Mon 08:40-09:30 R3"))
        for sections, good in ((("P 1-0", "P 1-1"), False), (("P 1-0", "P 1-2"), True), (("P 1-0", "gone"), True)):
            published = [{"section": x, "course": "P 1", "instructor": "Ann", "day": "Mon", "slot": 0} for x in sections]
            before["modelInputs"] = after["modelInputs"] = {"course": {"tables": {"published_meetings": published}}}
            found = check_courses(before, after, {"relaxations": {"teamLectures": True}})
            self.none(found) if good else self.one(found, "C11")

    def test_C12_unavailable(self):
        # with slots at :40, cell 0-8 is Monday 08:40-09:30
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")))
        s["instructors"][0]["availability"] = {"0-8": "Unavailable"}
        self.one(check_courses(None, s), "C12", ("P 1-1", "Ann A"), "Monday", "08:40", "09:30", ("R1",))
        self.none(check_courses(None, s, {"relaxations": {"ignoreUnavailability": True}}))
        s["instructors"][0]["availability"] = {}
        s["classrooms"][0]["availability"] = {"0-8": "Unavailable"}
        self.one(check_courses(None, s), "C12", ("P 1-1", "R1"), "Monday", "08:40", "09:30", ("R1",))

    def test_C12_allowed(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")))
        s["instructors"][0]["availability"] = {"0-7": "Unavailable", "0-9": "Unavailable", "1-8": "Unavailable", "0-8": "Preferred"}
        self.none(check_courses(None, s))
        # without :40 slots cell 0-9 is 09:00-10:00 and touches 08:00-09:00
        s = semester(course("P 1", cls("P 1-1", "Mon 08:00-09:00 R1")), timeStructure=[{"day": "Monday", "start": "08:00", "end": "09:00"}])
        s["instructors"][0]["availability"] = {"0-9": "Unavailable"}
        self.none(check_courses(None, s))

    def day_of(self, limit, *times, **fields):
        s = semester(*(course(f"P {i}", cls(f"P {i}-1", f"Mon {t} R{i + 1}", **(fields if i else {}))) for i, t in enumerate(times)))
        s["instructors"][0]["max"] = limit
        return s

    def test_C13_daily_hours(self):
        s = self.day_of(1, "08:40-09:30", "10:40-11:30")  # 50 + 50 = 100 > 60
        self.one(check_courses(None, s), "C13", ("Ann A", "P 0-1", "P 1-1"), "Monday", "08:40", "11:30", ("R1", "R2"))

    def test_C13_allowed(self):
        self.none(check_courses(None, self.day_of(2, "08:40-09:30", "10:40-11:30")))  # 100 <= 120
        self.none(check_courses(None, self.day_of(1, "08:40-09:30")))
        s = self.day_of(1, "08:40-09:30", "10:40-11:30")
        self.one(check_courses(None, s, {"relaxations": {"hardRulesToSoft": True}}), "C13")
        self.none(check_courses(None, s, {"relaxations": {"ignoreUnavailability": True}}))
        # opposite weeks: never more than 50 minutes on one real Monday
        for c, anchor in zip(s["courses"], ("2026-09-28", "2026-10-05")):
            c["sections"][0].update(scheduleType="Biweekly", weekAnchor=anchor)
        self.none(check_courses(None, s))
        # parallel classes count once: 50 minutes
        s = self.parallel(staffPolicy="Team-Taught Pool")
        s["instructors"][0]["max"] = 1
        self.none(check_courses(None, s))

    def trip(self, **tables):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", cls("Q 1-1", "Mon 09:40-10:30 R2")), **tables)
        s["classrooms"][1].update(building="B2", campus="North")
        return s

    def test_C14_travel(self):
        far = [{"from": "B2", "to": "B1", "minutes": 11}]  # the other direction counts too
        self.one(check_courses(None, self.trip(buildingTravel=far)), "C14", ("Ann A", "P 1-1", "Q 1-1"), "Monday", "09:30", "09:40", ("R1", "R2"))
        self.one(check_courses(None, self.trip(campusTravel=[{"from": "Main", "to": "North", "minutes": 11}])), "C14")
        self.one(check_courses(None, self.trip(campusBuildingTravel=[{"from": "Main", "to": "B2", "minutes": 11}])), "C14")

    def test_C14_allowed(self):
        far = [{"from": "B1", "to": "B2", "minutes": 10}]
        self.none(check_courses(None, self.trip(buildingTravel=far)))
        far[0]["minutes"] = 11
        self.one(check_courses(None, self.trip(buildingTravel=far), {"relaxations": {"hardRulesToSoft": True}}), "C14")
        s = self.trip(campusTravel=[{"from": "Main", "to": "North", "minutes": 11}])
        s["classrooms"][1]["campus"] = "Main"  # campus time only between campuses
        self.none(check_courses(None, s))

    def practice(self, when, **fields):
        return semester(course("P 1", cls("P 1-1", "Mon 08:40-10:30 R1"), cls("P 1-2", "Tue 08:40-10:30 R1"), labs=[cls("P 1-L", when, "Bob B", **fields)]))

    def test_C15_practice(self):
        self.one(check_courses(None, self.practice("Mon 09:40-10:30 R2")), "C15", ("P 1-L", "P 1-1"), "Monday", "09:40", "10:30", ("R1", "R2"))
        s = semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1", linkedSection="Q 1-1")]), course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B")))
        self.one(check_courses(None, s), "C15", ("P 1-L", "Q 1-1"))

    def test_C15_linked_practice(self):
        """linkedSection may name another practice class, of this or of another course."""
        pair = lambda code, when: semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1", linkedSection="X-R")] + ([cls("X-R", when, "Bob B", activityType="Recitation")] if code == "P 1" else [])),
                                           *([course(code, labs=[cls("X-R", when, "Bob B")])] if code != "P 1" else []))
        for code in ("P 1", "Q 1"):
            self.one(check_courses(None, pair(code, "Mon 08:40-09:30 R2")), "C15", ("P 1-L", "X-R"))
            self.none(check_courses(None, pair(code, "Mon 09:40-10:30 R2")))

    def test_C15_allowed(self):
        self.none(check_courses(None, self.practice("Mon 10:40-11:30 R2")))
        self.one(check_courses(None, self.practice("Mon 09:40-10:30 R2"), {"relaxations": {"hardRulesToSoft": True}}), "C15")

    def group(self, q2=None, policies=None, **q):
        """P and Q of group G at one time; Q may have a second lecture."""
        sections = [cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B")] + ([cls("Q 1-2", q2, "Cem C")] if q2 is not None else [])
        return semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", *sections, **q),
                        modelInputs=blocks(("G", "P 1"), ("G", "Q 1"), policies=policies))

    def test_C16_groups(self):
        self.one(check_courses(None, self.group()), "C16", ("P 1-1", "Q 1-1", "G"), "Monday", "08:40", "09:30", ("R1", "R2"))
        self.one(check_courses(None, self.group("Tue 08:40-09:30 R2", {"G": "All-Pairs"})), "C16", ("P 1-1", "Q 1-1", "G"))
        self.one(check_courses(None, self.group("Tue 08:40-09:30 R2", {"G": "Lectures Only"})), "C16")
        self.one(check_courses(None, self.group("Tue 08:40-09:30 R2"), {"relaxations": {"academicBlocks": "strict"}}), "C16")
        # cross-listing: Q 1-1 is also X 9, which is in the group
        s = self.group()
        s["modelInputs"] = blocks(("G", "P 1"), ("G", "X 9"))
        self.none(check_courses(None, s))
        s["courses"][1]["sections"][0]["codes"] = "Q 1 / X 9"
        self.one(check_courses(None, s), "C16", ("P 1-1", "Q 1-1", "G"))
        # two single practice classes, of different types within Q
        s = semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1", activityType="Lab")]),
                     course("Q 1", labs=[cls("Q 1-R", "Mon 08:40-09:30 R2", "Bob B", activityType="Recitation"), cls("Q 1-L", "Tue 08:40-09:30 R2", "Bob B")]),
                     modelInputs=blocks(("G", "P 1"), ("G", "Q 1")))
        self.one(check_courses(None, s), "C16", ("P 1-L", "Q 1-R", "G"))

    def test_C16_single_classes_of_one_course(self):
        """The only lab and the only recitation of P: all its students attend both."""
        def plan_of(policy="", second=(), **settings):
            s = semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1"), cls("P 1-R", "Mon 08:40-09:30 R2", "Bob B", activityType="Recitation"), *second]),
                         modelInputs=blocks(("G", "P 1"), ("G", "Q 1"), policies={"G": policy}))
            return check_courses(None, s, {"relaxations": settings})
        for policy in ("", "Multi-Section Choice"):
            self.one(plan_of(policy), "C16", ("P 1-L", "P 1-R", "G"), "Monday", "08:40", "09:30", ("R1", "R2"))
        self.one(plan_of("Multi-Section Choice", academicBlocks="strict"), "C16")
        for policy in ("All-Pairs", "Lectures Only", "Off", "Soft (Weighted)"):
            self.none(plan_of(policy))
        self.none(plan_of(academicBlocks="strict"))
        self.none(plan_of(academicBlocks="soft"))
        self.none(plan_of(second=[cls("P 1-M", "Tue 08:40-09:30 R1")]))  # two labs: the students have a choice
        s = semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1"), cls("P 1-R", "Mon 08:40-09:30 R2", "Bob B", activityType="Recitation")]))
        self.none(check_courses(None, s))  # no group

    def test_C16_allowed(self):
        self.none(check_courses(None, self.group("Tue 08:40-09:30 R2")))  # Q has another lecture
        for policy in ("Off", "Soft (Weighted)"):
            self.none(check_courses(None, self.group(policies={"G": policy})))
        self.none(check_courses(None, self.group(), {"relaxations": {"academicBlocks": "soft"}}))
        s = semester(course("P 1", labs=[cls("P 1-L", "Mon 08:40-09:30 R1")]), course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B")),
                     modelInputs=blocks(("G", "P 1"), ("G", "Q 1"), policies={"G": "Lectures Only"}))
        self.none(check_courses(None, s))

    def test_C17_some_lecture(self):
        self.one(check_courses(None, self.group("Mon 08:40-09:30 R3")), "C17", ("P 1-1", "Q 1", "G"), "Monday", "08:40", "09:30", ("R1", "R2"))

    def test_C17_allowed(self):
        self.none(check_courses(None, self.group("Mon 09:40-10:30 R3")))
        self.none(check_courses(None, self.group("Mon 08:40-09:30 R3", {"G": "Off"})))
        self.none(check_courses(None, self.group("Mon 08:40-09:30 R3"), {"relaxations": {"academicBlocks": "soft"}}))

    def seats(self, enrolled, second="Tue 08:40-09:30 R2"):
        s = self.group(second)
        s["modelInputs"]["course"]["tables"]["block_enrollment"] = [{"block": "G", "section": n, "students": k} for n, k in enrolled.items()]
        return s

    def test_C18_seats(self):
        # P 1-1 and Q 1-1 overlap; P 1-2 (Wed) and Q 1-2 (Tue) are free. 6 students of P 1-1 find 5 in Q 1-2;
        # the 4 of Q 1-1 find exactly 4 in P 1-2
        s = self.two_by_two({"P 1-1": 6, "P 1-2": 4, "Q 1-1": 4, "Q 1-2": 5})
        self.one(check_courses(None, s, engine="team"), "C18", ("G", "P 1-1", "Q 1"), "Monday", "08:40", "09:30", ("R1", "R2"))
        self.none(check_courses(None, s))  # not promised by the built-in search
        # estimate: size min(10, 10 + 10) = 10, so P 1-1 has 10 and Q 5 + 5. P 1-1: 5 < 10. Q 1-1: 0 < 5
        found = check_courses(None, self.group("Tue 08:40-09:30 R2"), engine="team")
        self.assertEqual([(v.rule, v.entities) for v in found], [("C18", ("G", "P 1-1", "Q 1")), ("C18", ("G", "Q 1-1", "P 1"))])

    def two_by_two(self, enrolled):
        s = self.seats(enrolled)
        s["courses"][0]["sections"].append(cls("P 1-2", "Wed 08:40-09:30 R1"))
        return s

    def test_C18_allowed(self):
        self.none(check_courses(None, self.two_by_two({"P 1-1": 6, "P 1-2": 4, "Q 1-1": 4, "Q 1-2": 6}), engine="team"))  # exactly enough
        # 4 + 5 rows for Q can never seat 10, so the estimate decides: size min(4, 20) = 4, Q gets 2 + 2 = 4
        s = self.seats({"P 1-1": 10, "Q 1-1": 4, "Q 1-2": 5})
        s["courses"][0]["sections"][0].update(demand=4, **place("Wed 08:40-09:30 R1"))
        self.none(check_courses(None, s, engine="team"))
        self.none(check_courses(None, self.group("Tue 08:40-09:30 R2", {"G": "Off"}), engine="team"))

    def test_C18_only_with_lectures_single(self):
        s = self.two_by_two({"P 1-1": 6, "P 1-2": 4, "Q 1-1": 4, "Q 1-2": 5})
        for setting, wanted in (("lectures_single", ["C18"]), ("strict", ["C16"]), ("soft", [])):
            self.assertEqual([v.rule for v in check_courses(None, s, {"relaxations": {"academicBlocks": setting}}, engine="team")], wanted, setting)

    def test_C18_left_out_lectures(self):
        s = self.two_by_two({"P 1-1": 6, "P 1-2": 4, "Q 1-1": 4, "Q 1-2": 6})
        p, q = s["courses"][0]["sections"], s["courses"][1]["sections"]
        q[0].update(place(""))  # Q 1-2 keeps its 6 students and all find each other: 6 >= 6, but P 10 >= 6
        self.none(check_courses(None, s, engine="team"))
        # with 5 rows for Q 1-2 the 6 of P 1-1 can never fit: size min(20, 10) = 10, all 10 now in Q 1-2, P 5 + 5
        s["modelInputs"]["course"]["tables"]["block_enrollment"][3]["students"] = 5
        self.none(check_courses(None, s, engine="team"))
        # Q 1-2 beside P 1-1: P 1-1 has 5 and finds 0, Q 1-2 has 10 and finds the 5 of P 1-2
        q[1].update(place("Mon 08:40-09:30 R3"))
        found = [(v.entities, v.message.split(":")[1].split(" of ")[0]) for v in check_courses(None, s, engine="team") if v.rule == "C18"]
        self.assertEqual(found, [(("G", "P 1-1", "Q 1"), " 5 students"), (("G", "Q 1-2", "P 1"), " 10 students")])
        # P has one placed lecture of two and Q one of two: still not "both with one lecture"
        p[1].update(place(""))
        self.assertEqual([v.rule for v in check_courses(None, s, engine="team")], ["C18"] * 2)
        # a course without a placed lecture leaves the group
        q[1].update(place(""))
        self.none(check_courses(None, s, engine="team"))

    def rule(self, kind, a, b, policy="", hard="Hard", elements="P 1, Q 1-1", settings=None, **fields):
        s = semester(course("P 1", cls("P 1-1", a)), course("Q 1", cls("Q 1-1", b, "Bob B", **fields)),
                     standardRules=[{"name": "N", "type": kind, "elements": elements, "enforcement": hard, "blockPolicy": policy}])
        return check_courses(None, s, settings)

    def test_C19_standard_rules(self):
        mon, tue = "Mon 08:40-09:30 R1", "Tue 08:40-09:30 R2"
        self.one(self.rule("Same Day", mon, tue), "C19", ("N", "P 1-1", "Q 1-1"), "Monday", "08:40", "09:30", ("R1", "R2"))
        self.one(self.rule("Same Time", mon, "Mon 09:40-10:30 R2"), "C19", ("N", "P 1-1", "Q 1-1"), "Monday")
        self.one(self.rule("Different Day", mon, "Mon 10:40-11:30 R2"), "C19", ("N", "P 1-1", "Q 1-1"), "Monday")
        self.one(self.rule("Different Time", mon, "Mon 08:40-09:30 R2"), "C19", ("N", "P 1-1", "Q 1-1"), "Monday", "08:40", "09:30", ("R1", "R2"))
        self.one(self.rule("Different Time", mon, "Mon 08:40-09:30 R2", "Lectures Only"), "C19")

    def test_C19_allowed(self):
        mon, same = "Mon 08:40-09:30 R1", "Mon 08:40-09:30 R2"
        self.none(self.rule("Same Day", mon, "Mon 10:40-11:30 R2"))
        self.none(self.rule("Same Time", mon, same))
        self.none(self.rule("Different Day", mon, "Tue 08:40-09:30 R1"))
        self.none(self.rule("Different Time", mon, "Mon 09:40-10:30 R1"))
        self.none(self.rule("Different Time", mon, same, hard="Soft"))
        self.none(self.rule("Different Time", mon, same, "Off"))
        self.one(self.rule("Different Time", mon, same, settings={"relaxations": {"hardRulesToSoft": True}}), "C19")
        self.none(self.rule("Different Time", mon, same, settings={"relaxations": {"academicBlocks": "soft"}}))
        self.none(self.rule("Different Time", mon, same, elements="P 1, P 1-1"))  # Q is not named
        # one name matches both lectures: together they match one name only
        s = semester(course("P 1", cls("P 1-1", mon), cls("P 1-2", same, "Bob B")),
                     standardRules=[{"type": "Different Time", "elements": "P 1, Z 9", "enforcement": "Hard"}])
        self.none(check_courses(None, s))

    def test_C19_only_with_a_common_week(self):
        def pair(kind, one, other):
            s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", **one)), course("Q 1", cls("Q 1-1", "Tue 09:40-10:30 R2", "Bob B", **other)),
                         standardRules=[{"name": "N", "type": kind, "elements": "P 1,Q 1", "enforcement": "Hard"}])
            return check_courses(None, s)
        dated = lambda a, b: dict(fromDate=a, toDate=b)
        weeks = lambda anchor: dict(scheduleType="Biweekly", weekAnchor=anchor)
        first = dated("2026-09-28", "2026-11-15")  # to a Sunday
        for kind in ("Same Day", "Same Time"):
            self.none(pair(kind, first, dated("2026-11-16", "2027-01-08")))
            self.none(pair(kind, weeks("2026-09-28"), weeks("2026-10-05")))
            self.one(pair(kind, first, dated("2026-11-15", "2027-01-08")), "C19", ("N", "P 1-1", "Q 1-1"))  # the week of 9 November
            self.one(pair(kind, weeks("2026-09-28"), weeks("2026-10-12")), "C19")
            self.one(pair(kind, first, {}), "C19")
            # one week in common, but it is not a week of the biweekly class
            self.none(pair(kind, dated("2026-09-28", "2026-10-04"), weeks("2026-10-05")))

    def test_C19_C20_C21_without_enforcement(self):
        """Missing or blank is Hard."""
        self.none(self.rule("Different Time", "Mon 08:40-09:30 R1", "Mon 08:40-09:30 R2", hard="Soft"))
        choice = {"name": "N", "type": "Different Time", "elements": "P 1,Q 1", "blockPolicy": "Multi-Section Choice"}
        pair = lambda *q: semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", *(cls(f"Q 1-{i}", "Mon 08:40-09:30 R2", "Bob B") for i in q)))
        for blank in ({}, {"enforcement": ""}, {"enforcement": None}, {"enforcement": " "}):
            s = pair(1)
            s["standardRules"] = [{"name": "N", "type": "Different Time", "elements": "P 1,Q 1", **blank}]
            self.one(check_courses(None, s), "C19", ("N", "P 1-1", "Q 1-1"))
            s["standardRules"] = [{**choice, **blank}]  # C20, and a group for C16
            self.assertEqual([v.rule for v in check_courses(None, s)], ["C16", "C20"])
            s = self.order("Tue 08:40-09:30 R1", "Mon 08:40-09:30 R2")
            s["orderRules"] = [{"name": "O", "before": "P 1", "after": "Q 1", **blank}]
            self.one(check_courses(None, s), "C21", ("O", "P 1-1", "Q 1-1"))

    def choice(self, r_time, elements="P 1,Q 1,R 1", **settings):
        """P and Q each on Mon and Tue morning, R somewhere: P and Q need both mornings."""
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), cls("P 1-2", "Tue 08:40-09:30 R1")),
                     course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B"), cls("Q 1-2", "Tue 08:40-09:30 R2", "Bob B")),
                     course("R 1", cls("R 1-1", "Mon 08:40-09:30 R3", "Cem C"), cls("R 1-2", r_time, "Cem C")),
                     standardRules=[{"name": "N", "type": "Different Time", "elements": elements, "enforcement": "Hard", "blockPolicy": "Multi-Section Choice"}])
        return check_courses(None, s, {"relaxations": settings})

    def test_C20_choice(self):
        # any two courses fit, all three do not: three courses, two times
        self.one(self.choice("Tue 08:40-09:30 R3"), "C20", ("N", "P 1", "Q 1", "R 1"), "Monday", "08:40", "09:30")
        # the practice class is linked to the lecture that overlaps the other course
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), cls("P 1-2", "Tue 08:40-09:30 R1"),
                            labs=[cls("P 1-L", "Wed 08:40-09:30 R1", linkedSection="P 1-1")]),
                     course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B"), cls("Q 1-2", "Wed 08:40-09:30 R2", "Bob B")),
                     standardRules=[{"name": "N", "type": "Different Time", "elements": "P 1,Q 1", "enforcement": "Hard", "blockPolicy": "Multi-Section Choice"}])
        self.one(check_courses(None, s), "C20", ("N", "P 1", "Q 1"), "Monday")
        s["courses"][0]["labs"][0]["linkedSection"] = ""  # now P 1-2 with it, and Q 1-1
        self.none(check_courses(None, s))
        s["courses"][0]["labs"][0]["linkedSection"] = "P 1-2"
        s["courses"][0]["labs"][0].update(place("Thu 08:40-09:30 R1"))
        self.none(check_courses(None, s))

    def test_C20_allowed(self):
        self.none(self.choice("Wed 08:40-09:30 R3"))
        self.none(self.choice("Tue 08:40-09:30 R3", academicBlocks="soft"))
        self.one(self.choice("Tue 08:40-09:30 R3", hardRulesToSoft=True), "C20")
        self.none(self.choice("Tue 08:40-09:30 R3", elements="P 1,Q 1,Z 1"))  # Z has nothing placed

    def test_C20_fewer_than_two_left(self):
        """P has no lecture that goes with its only practice class; alone it asks for nothing."""
        def held(q, elements="P 1,Q 1"):
            s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), cls("P 1-2", ""), labs=[cls("P 1-L", "Tue 08:40-09:30 R1", linkedSection="P 1-2")]),
                         course("Q 1", cls("Q 1-1", q, "Bob B")),
                         standardRules=[{"name": "N", "type": "Different Time", "elements": elements, "enforcement": "Hard", "blockPolicy": "Multi-Section Choice"}])
            return check_courses(None, s)
        self.none(held(""))
        self.none(held("Wed 08:40-09:30 R2", "P 1,Z 9"))
        self.one(held("Wed 08:40-09:30 R2"), "C20", ("N", "P 1"))

    def order(self, a, b, hard="Hard", **fields):
        return semester(course("P 1", cls("P 1-1", a, **fields)), course("Q 1", cls("Q 1-1", b, "Bob B")),
                        orderRules=[{"name": "O", "before": "P 1", "after": "Q 1-1", "enforcement": hard}])

    def test_C21_order(self):
        self.one(check_courses(None, self.order("Tue 08:40-09:30 R1", "Mon 08:40-09:30 R2")), "C21", ("O", "P 1-1", "Q 1-1"), "Monday", "08:40", "09:30", ("R1", "R2"))
        self.one(check_courses(None, self.order("Mon 08:40-10:30 R1", "Mon 09:40-10:30 R2")), "C21")

    def test_C21_allowed(self):
        self.none(check_courses(None, self.order("Mon 08:40-09:30 R1", "Mon 09:40-10:30 R2")))
        late = self.order("Tue 08:40-09:30 R1", "Mon 08:40-09:30 R2")
        self.one(check_courses(None, late, {"relaxations": {"hardRulesToSoft": True}}), "C21")
        self.none(check_courses(None, self.order("Tue 08:40-09:30 R1", "Mon 08:40-09:30 R2", "Soft")))
        # never in one week
        late["courses"][0]["sections"][0].update(scheduleType="Biweekly", weekAnchor="2026-09-28")
        late["courses"][1]["sections"][0].update(scheduleType="Biweekly", weekAnchor="2026-10-05")
        self.none(check_courses(None, late))

    def test_C21_halves_of_a_term(self):
        """P, which must come first, is held in the second half, Q in the first; they change in the week of Mon 16 November 2026."""
        def halves(q_ends, p_begins):
            s = self.order("Fri 08:40-09:30 R1", "Mon 08:40-09:30 R2")
            s["courses"][0]["sections"][0].update(fromDate=p_begins, toDate="2027-01-08")
            s["courses"][1]["sections"][0].update(fromDate="2026-09-28", toDate=q_ends)
            return check_courses(None, s)
        self.none(halves("2026-11-18", "2026-11-19"))  # Wednesday and Thursday: no day in common
        self.one(halves("2026-11-19", "2026-11-19"), "C21", ("O", "P 1-1", "Q 1-1"))  # Thursday, though neither meets on it
        self.none(halves("2026-11-13", "2026-11-16"))  # they change at a weekend
        self.one(halves("", "2026-11-19"), "C21")  # Q has no end

    def lecture_first(self, when, kind="Recitation", **tables):
        """Two lectures end their first meetings on Mon 09:30 and Tue 09:30."""
        return semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Ann A", "Thu 08:40-09:30 R1"), cls("P 1-2", "Tue 08:40-09:30 R1"),
                               labs=[cls("P 1-R", when, "Bob B", activityType=kind)]),
                        modelInputs=blocks(order_required=[{"course": "P 1"}], **tables))

    def test_C22_practice_after_lecture(self):
        s = self.lecture_first("Mon 10:40-11:30 R2")
        self.one(check_courses(None, s, engine="team"), "C22", ("P 1-R", "P 1-2"), "Monday", "10:40", "11:30", ("R2", "R1"))
        self.none(check_courses(None, s))

    def test_C22_allowed(self):
        self.none(check_courses(None, self.lecture_first("Tue 09:40-10:30 R2"), engine="team"))
        self.none(check_courses(None, self.lecture_first("Mon 10:40-11:30 R2", "Discussion"), engine="team"))
        self.none(check_courses(None, self.lecture_first("Mon 10:40-11:30 R2", order_exceptions=[{"course": "P 1"}]), engine="team"))

    def test_C22_own_kinds_of_practice(self):
        """Every kind but a discussion, also in the evaluator's `order`."""
        from independent.evaluator import evaluate_courses
        for kind in ("Studio", "Seminar", "Recitation", "LAB", ""):
            s = self.lecture_first("Mon 10:40-11:30 R2", kind)
            self.one(check_courses(None, s, engine="team"), "C22", ("P 1-R", "P 1-2"))
            self.assertEqual(evaluate_courses(None, s)["order_pairs"], 1, kind)
        for fields in ({"activityType": "discussion"}, {"activityType": "Studio", "sourceType": "Discussion"}):
            s["courses"][0]["labs"][0].update(fields)
            self.none(check_courses(None, s, engine="team"))
            self.assertEqual(evaluate_courses(None, s)["order_pairs"], 0)

    def test_C22_classes_that_cannot_meet(self):
        s = self.lecture_first("Mon 10:40-11:30 R2")
        lab, late = s["courses"][0]["labs"][0], s["courses"][0]["sections"][1]
        lab.update(fromDate="2026-09-28", toDate="2026-11-13")  # Friday
        late.update(fromDate="2026-11-16", toDate="2027-01-08")  # the Monday after it
        self.none(check_courses(None, s, engine="team"))
        lab.update(toDate="2026-11-20")  # one common week
        self.one(check_courses(None, s, engine="team"), "C22", ("P 1-R", "P 1-2"))
        for c, anchor in ((lab, "2026-09-28"), (late, "2026-10-05")):
            c.update(fromDate="", toDate="", scheduleType="Biweekly", weekAnchor=anchor)
        self.none(check_courses(None, s, engine="team"))

    def week_from(self, days, s):
        """The semester with teaching slots on all seven days and the university's `days` (None: not given)."""
        s["timeStructure"] = [{"day": d, "start": a, "end": b} for d in ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday") for a, b in SLOTS]
        if days is not None:
            s.setdefault("modelInputs", {})["university"] = {"days": days}
        return s

    def test_C21_week_begins_on_sunday(self):
        sunday_first, monday_first = ("Sun 08:40-09:30 R1", "Mon 08:40-09:30 R2"), ("Mon 08:40-09:30 R1", "Sun 08:40-09:30 R2")
        self.none(check_courses(None, self.week_from(SUN_TO_THU, self.order(*sunday_first))))
        self.one(check_courses(None, self.week_from(SUN_TO_THU, self.order(*monday_first))), "C21", ("O", "P 1-1", "Q 1-1"), "Sunday", "08:40", "09:30", ("R1", "R2"))
        # within Sunday the time decides
        self.one(check_courses(None, self.week_from(SUN_TO_THU, self.order("Sun 09:40-10:30 R1", "Sun 08:40-09:30 R2"))), "C21")
        # a day that is not in `days` keeps its place in that week
        self.none(check_courses(None, self.week_from(SUN_TO_THU, self.order("Thu 08:40-09:30 R1", "Sat 08:40-09:30 R2"))))

    def test_C21_C22_week_begins_on_monday_without_days(self):
        for days in (None, [], ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]):
            self.one(check_courses(None, self.week_from(days, self.order("Sun 08:40-09:30 R1", "Mon 08:40-09:30 R2"))), "C21")
            self.none(check_courses(None, self.week_from(days, self.order("Mon 08:40-09:30 R1", "Sun 08:40-09:30 R2"))))
            self.none(check_courses(None, self.week_from(days, self.sunday_practice("Mon", "Sun")), engine="team"))

    def sunday_practice(self, lecture, practice):
        return semester(course("P 1", cls("P 1-1", f"{lecture} 08:40-09:30 R1"), labs=[cls("P 1-R", f"{practice} 08:40-09:30 R2", "Bob B", activityType="Recitation")]),
                        modelInputs=blocks(order_required=[{"course": "P 1"}]))

    def test_C22_week_begins_on_sunday(self):
        from independent.evaluator import evaluate_courses
        good, bad = (self.week_from(SUN_TO_THU, self.sunday_practice(*days)) for days in (("Sun", "Mon"), ("Mon", "Sun")))
        self.none(check_courses(None, good, engine="team"))
        self.one(check_courses(None, bad, engine="team"), "C22", ("P 1-R", "P 1-1"), "Sunday", "08:40", "09:30", ("R2", "R1"))
        self.assertEqual([evaluate_courses(None, s)["order_pairs"] for s in (good, bad)], [0, 1])  # the soft rule counts the same way
        # the lecture's first meeting is the one on Sunday, not the one on Monday
        good["courses"][0]["sections"][0].update(place("Mon 10:40-11:30 R1"), additionalMeetings=[place("Sun 08:40-09:30 R1")])
        self.none(check_courses(None, good, engine="team"))

    def test_malformed_days(self):
        from independent.evaluator import evaluate_courses
        for days in ("Sunday", 6, True, {"a": 1}, {}, [None], ["?"], [[]], [{}], [6, 2.5]):  # nothing readable: from Monday
            s = self.week_from(days, self.order("Sun 08:40-09:30 R1", "Mon 08:40-09:30 R2"))
            self.one(check_courses(None, s, engine="team"), "C21")
            evaluate_courses(None, s)
        for days in ([None, "Sunday"], ["?", " sunday "], ["SUN"]):  # the first readable day counts
            self.none(check_courses(None, self.week_from(days, self.order("Sun 08:40-09:30 R1", "Mon 08:40-09:30 R2"))))
        for university in (None, [], "x", 3):
            s = self.week_from(None, self.order("Sun 08:40-09:30 R1", "Mon 08:40-09:30 R2"))
            s["modelInputs"] = {"university": university}
            self.one(check_courses(None, s), "C21")

    def moved(self, fixed, settings=None, to="Mon 09:40-10:30 R2"):
        before = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", fixedTime=fixed)))
        return check_courses(before, semester(course("P 1", cls("P 1-1", to, fixedTime=fixed))), settings)

    def test_C23_fixed_times(self):
        self.one(self.moved(True), "C23", ("P 1-1",), "Monday", "09:40", "10:30", ("R2",))
        self.one(self.moved(False, {"freezeTimes": True}), "C23", ("P 1-1",))

    def test_C23_allowed(self):
        self.none(self.moved(False))
        self.none(self.moved(True, to="Mon 08:40-09:30 R2"))  # another room
        self.none(self.moved(True, to=""))  # left out
        self.one(self.moved(True, {"relaxations": {"unlockFixedTimes": True}}), "C23")

    def test_C24_dates(self):
        # Tue 1 Sep to Sun 6 Sep 2026 holds no Monday
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), fromDate="2026-09-01", toDate="2026-09-06"))
        self.one(check_courses(None, s), "C24", ("P 1-1",), "Monday", "08:40", "09:30", ("R1",))
        # a Monday, but in the week without a class
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", scheduleType="Biweekly", weekAnchor="2026-09-14"), fromDate="2026-09-01", toDate="2026-09-13"))
        self.one(check_courses(None, s), "C24")

    def test_C24_allowed(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), fromDate="2026-09-01", toDate="2026-09-07"))
        self.none(check_courses(None, s))
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", toDate="2026-09-30"), fromDate="2026-09-01", toDate="2026-09-06"))
        self.none(check_courses(None, s))  # the dates of the class win

    def test_C25_untouched(self):
        before = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), cls("P 1-2", "", "Bob B")))

        def after(change):
            s = copy.deepcopy(before)
            change(s, s["courses"][0]["sections"])
            return check_courses(before, s)
        self.one(after(lambda s, c: c[0].update(demand=9)), "C25", ("P 1", "P 1-1", "demand"))
        self.one(after(lambda s, c: c[0].update(instructor="Cem C")), "C25", ("P 1", "P 1-1", "instructor"))
        self.one(after(lambda s, c: c.pop()), "C25", ("P 1", "sections", "P 1-2"))
        self.one(after(lambda s, c: s["classrooms"][0].update(capacity=99)), "C25", ("R1", "capacity"))
        self.one(after(lambda s, c: s["instructors"].pop()), "C25", ("instructors", "dan@x.invalid"))
        self.one(after(lambda s, c: s["courses"].append(course("Z 1"))), "C25", ("courses", "Z 1"))
        self.one(after(lambda s, c: c[0]["additionalMeetings"].append(place("Tue 08:40-09:30 R1"))), "C25", ("P 1", "P 1-1"))
        self.one(after(lambda s, c: c[0].update(staffPolicy="Coordinator Only")), "C25", ("P 1", "P 1-1", "staffPolicy"))

    def test_C25_blank_length(self):
        """A blank `blocks` may get the length that C2 derives from the input, and no other."""
        def filled(when, old, new, more=False, to=None, check=check_courses):
            """One meeting (the second one with more=True) at `when` in the input and at `to` in the result."""
            def make(at, n):
                row = {**place(at), "blocks": n}
                return semester(course("P 1", {**cls("P 1-1", "Fri 08:40-09:30 R1"), **({"additionalMeetings": [row]} if more else row)}))
            return check(make(when, old), make(to or when, new))
        two = "Mon 08:40-10:30 R1"
        for more in (False, True):
            where = ("P 1", "P 1-1") + (("meeting 2",) if more else ()) + ("blocks",)
            for blank in ("", None):
                self.none(filled(two, blank, 2, more))
                self.none(filled(two, blank, blank, more))
                self.none(filled(two, blank, 2, more, to="Tue 09:40-11:30 R2"))  # it also moved
                for wrong in (1, 3, 0, "x"):
                    self.one(filled(two, blank, wrong, more), "C25", where)
            self.one(filled(two, 2, 3, more), "C25", where)  # another length than the one that was given
            self.one(filled(two, 3, 2, more), "C25", where)  # also when the new one is what C2 finds
            self.one(filled(two, 2, "", more), "C25", where)
        # off the grid the length in hours counts: 08:00-09:50 is 110 minutes, 120 / 60 = 2
        off = "Mon 08:00-09:50 R1"
        self.none(filled(off, "", 2, to=two))
        self.one(filled(off, "", 1, to=two), "C25")
        # neither times nor a length nor a pattern: 1
        one = "Mon 08:40-09:30 R1"
        self.none(filled("", "", 1, to=one))
        self.none(filled("", "", "", to=one))
        self.one(filled("", "", 2, to=one), "C25")
        self.one(filled("", "", "", to=two), "C2")
        # a run for exams adds no lengths
        self.one(filled(two, "", 2, check=check_exams), "E13")

    def test_C25_length_from_pattern(self):
        """Without times the number at the meeting's place in the pattern counts; times go first."""
        def filled(new, when="", to="", old="", **fields):
            def make(at, n):
                return semester(course("P 1", {**cls("P 1-1", "Fri 08:40-09:30 R1"), "pattern": "1+2+1", **fields,
                                               "additionalMeetings": [{**place(at), "blocks": n}]}))
            return check_courses(make(when, old), make(to, new))
        where = ("P 1", "P 1-1", "meeting 2", "blocks")
        self.none(filled(2, to="Mon 08:40-10:30 R1"))
        self.one(filled(1, to="Mon 08:40-10:30 R1"), "C25", where)
        self.one(filled(2, to="Mon 08:40-09:30 R1"), "C2", ("P 1-1",))
        self.one(filled("", to="Mon 08:40-09:30 R1"), "C2", ("P 1-1",))
        self.none(filled(1, when="Mon 08:40-09:30 R1", to="Mon 08:40-09:30 R1"))
        self.one(filled(2, when="Mon 08:40-09:30 R1", to="Mon 08:40-09:30 R1"), "C25", where)
        self.one(filled(2, old=1, to="Mon 08:40-09:30 R1"), "C25", where)  # a given length stays
        self.none(filled(1, to="Mon 08:40-09:30 R1", pattern="1"))  # the pattern has no second place: 1
        self.one(filled(2, to="Mon 08:40-09:30 R1", pattern="1"), "C25", where)

    def test_C25_pattern_alone(self):
        """A class described by its pattern alone may get its meetings written out, and exactly those."""
        def written(first, *more, before={}, check=check_courses, patterns="", **fields):
            """first, more: (place, blocks) of the meetings in the result."""
            def make(row):
                return semester(course("P 1", {**cls("P 1-1", ""), **fields, **row}, patterns=patterns))
            (a, n), rest = first, [{**place(w), "blocks": k} for w, k in more]
            return check(make({"blocks": "", **before}), make({**before, **place(a), "blocks": n, "additionalMeetings": rest}))
        two, one, late = "Mon 08:40-10:30 R1", "Tue 08:40-09:30 R1", "Wed 08:40-10:30 R1"
        for source in ({"pattern": "2+1"}, {"patterns": "2+1, 1+1+1"}, {"pattern": "2+1", "patterns": "3"}, {"pattern": " 2 + x + 0 + 1 "}):
            self.none(written((two, 2), (one, 1), **source))
            self.none(written(("", 2), ("", 1), **source))  # written out but not placed
            self.none(written(("", ""), **source))  # left as it was
            self.one(written((two, 2), (one, 2), **source), "C25", ("P 1", "P 1-1", "meeting 2", "blocks"))
            self.one(written(("", 1), ("", 1), **source), "C25", ("P 1", "P 1-1", "blocks"))
            self.one(written(("", 2), **source), "C25", ("P 1", "P 1-1"))
            self.one(written((two, 2), (one, 1), ("Wed 08:40-09:30 R1", 1), **source), "C25", ("P 1", "P 1-1"))
            self.one(written((two, 2), (late, 1), **source), "C2", ("P 1-1",))
            self.one(written((two, ""), **source), "C1", ("P 1-1",))  # placed without its second meeting
        self.none(written((one, 1)))  # no pattern at all: one meeting of 1
        self.one(written(("", 1), ("", 1)), "C25", ("P 1", "P 1-1"))
        # not by the pattern alone: a length or a day was given
        self.one(written(("", 2), ("", 1), pattern="2+1", before={"blocks": 2}), "C25", ("P 1", "P 1-1"))
        self.one(written((two, 2), (one, 1), pattern="2+1", before=place(two)), "C25", ("P 1", "P 1-1"))
        # an added meeting brings nothing else with it, and a run for exams writes nothing out
        before = semester(course("P 1", cls("P 1-1", "", pattern="2+1")))
        after = copy.deepcopy(before)
        after["courses"][0]["sections"][0].update(blocks=2, additionalMeetings=[{**place(""), "blocks": 1, "fixedTime": True}])
        self.one(check_courses(before, after), "C25", ("P 1", "P 1-1", "meeting 2", "fixedTime"))
        self.assertEqual({v.rule for v in written(("", 2), ("", 1), pattern="2+1", check=check_exams)}, {"E13"})

    def test_C26_written_out(self):
        """C23 and C26 look at days and names, so a class written out from its pattern changes nothing there."""
        before = semester(course("P 1", cls("P 1-1", "", pattern="2+1", fixedTime=True)))
        after = copy.deepcopy(before)
        after["courses"][0]["sections"][0].update(blocks=2, additionalMeetings=[{**place(""), "blocks": 1}])
        self.none(check_courses(before, after, unplaced=["P 1-1"]))
        self.one(check_courses(before, after, unplaced=[]), "C26", ("P 1-1",))
        after["courses"][0]["sections"][0].update(place("Mon 08:40-10:30 R1"))
        after["courses"][0]["sections"][0]["additionalMeetings"][0].update(place("Tue 08:40-09:30 R1"))
        self.none(check_courses(before, after, {"relaxations": {"freezeTimes": True}}, unplaced=[]))

    def test_C25_allowed(self):
        before = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")))
        after = copy.deepcopy(before)
        after["courses"][0]["sections"][0].update(place("Tue 10:40-11:30 R3"), note="moved", equipment="", fixedTime=False)
        after["report"] = {"seconds": 1}
        self.none(check_courses(before, after))

    def test_C26_reported(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), cls("P 1-2", "")))
        self.one(check_courses(None, s, unplaced=[]), "C26", ("P 1-2",))
        self.one(check_courses(None, s, unplaced=["P 1-2", "P 1-1"]), "C26", ("P 1-1",))
        self.one(check_courses(None, s, unplaced=["P 1-2", "P 1-2"]), "C26", ("P 1-2",))
        self.one(check_courses(None, s, unplaced=["P 1-2", "X"]), "C26", ("X",))
        self.one(check_courses(None, s, unplaced={"P 1-2": ""}), "C26", ("P 1-2",))

    def test_C26_allowed(self):
        s = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1"), cls("P 1-2", "")))
        self.none(check_courses(None, s, unplaced=["P 1-2"]))
        self.none(check_courses(None, s, unplaced={"P 1-2": "no room is large enough"}))

    def test_every_pair_is_reported(self):
        s = semester(*(course(f"P {i}", cls(f"P {i}-1", "Mon 08:40-09:30 R1", lead)) for i, lead in enumerate(("Ann A", "Bob B", "Cem C"))))
        self.assertEqual([v.rule for v in check_courses(None, s)], ["C7"] * 3)


# ---- exams: Monday 4 January 2027 is the first exam day --------------------------------------------
MON, TUE = "2027-01-04", "2027-01-05"


def exam(name, when="", **fields):
    """'2027-01-04 09:00-11:00 R1 R2'"""
    e = {"course": name, "type": "Final", "duration": 120, "demand": 10, **fields}
    if when:
        day, hours, *rooms = when.split(" ")
        e.update(date=day, start=hours[:5], end=hours[6:], classroom=rooms[0] if rooms else "", extraRooms=rooms[1:])
        e.update(fields)
    return e


def plan(*exams, courses=(), **tables):
    windows = [{"type": "Final", "date": f"2027-01-0{d}", "start": "08:00", "end": "20:00"} for d in range(4, 9)]
    return semester(*courses, exams=list(exams), **{"examWindows": windows, **tables})


def term(*exams, courses=(), **tables):
    """Midterms may be held on every day of January 2027, 08:40 to 21:00."""
    windows = [{"type": "Midterm", "date": f"2027-01-{d:02d}", "start": "08:40", "end": "21:00"} for d in range(1, 32)]
    return plan(*({**e, "type": "Midterm"} for e in exams), courses=courses, **{"examWindows": windows, **tables})


def midterm(name, when="", of="C", **fields):
    return exam(of, when, sourceExam=name, type="Midterm", **fields)


class ExamRules(Case):
    def test_E1_rooms(self):
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00"))), "E1", ("X",), MON, "09:00", "11:00", ())
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1 R9"))), "E1", ("X", "R9"), MON, "09:00", "11:00", ("R9",))
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1 R1"))), "E1", ("X", "R1"))
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1 R2", demand=61))), "E1", ("X",), rooms=("R1", "R2"))
        s = plan(exam("X", f"{MON} 09:00-11:00 R1", demand=16))
        s["classrooms"][0]["examCapacity"] = 15
        self.one(check_exams(None, s), "E1", ("X",))

    def test_E1_allowed(self):
        self.none(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1 R2", demand=60))))
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1", demand=99)), {"relaxations": {"examAllowOverflow": True}}), "E1")
        self.none(check_exams(None, plan(exam("X"))))
        s = plan(exam("X", f"{MON} 09:00-11:00 R1", demand=30))
        s["classrooms"][0]["examCapacity"] = ""  # blank: the normal capacity counts
        self.none(check_exams(None, s))

    def test_E2_time(self):
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-10:50 R1"))), "E2", ("X",), MON, "09:00", "10:50", ("R1",))
        self.one(check_exams(None, plan(exam("X", f"{MON} 18:01-20:01 R1"))), "E2", ("X",))
        self.one(check_exams(None, plan(exam("X", "2027-01-11 09:00-11:00 R1"))), "E2")
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1", type="Midterm"))), "E2")
        period = [{"type": "Final", "date": MON, "start": "08:30", "end": "20:00", "officialPeriod": True}]
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1"), examWindows=period)), "E2")

    def test_E2_allowed(self):
        self.none(check_exams(None, plan(exam("X", f"{MON} 18:00-20:00 R1"))))
        period = [{"type": "Final", "date": MON, "start": "09:00", "end": "11:30", "workbookPeriod": True}]
        self.none(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1"), examWindows=period)))

    def pair(self, a=None, b=None, second="10:00-12:00 R2", **tables):
        return plan(exam("X", f"{MON} 09:00-11:00 R1", **(a or {})), exam("Y", f"{MON} {second}", **(b or {})), **tables)

    def test_E3_room(self):
        self.one(check_exams(None, self.pair(second="10:00-12:00 R2 R1")), "E3", ("X", "Y"), MON, "10:00", "11:00", ("R1",))

    def test_E3_allowed(self):
        self.none(check_exams(None, self.pair(second="11:00-13:00 R1")))

    def test_E4_proctor(self):
        s = self.pair({"invigilator": "ann@x.invalid"}, {"extraRooms": ["R3"], "roomDetails": [{"room": "R3", "staff": "ann@x.invalid"}]})
        self.one(check_exams(None, s), "E4", ("Ann A", "X", "Y"), MON, "10:00", "11:00", ("R1", "R2", "R3"))

    def test_E4_allowed(self):
        self.none(check_exams(None, self.pair({"invigilator": "ann@x.invalid"}, {"invigilator": "ann@x.invalid"}, "11:00-13:00 R2")))

    def test_E5_one_course(self):
        self.one(check_exams(None, self.pair({"course": "C", "sourceExam": "X"}, {"course": "C", "sourceExam": "Y"})), "E5", ("X", "Y"), MON, "10:00", "11:00", ("R1", "R2"))

    def test_E5_allowed(self):
        self.none(check_exams(None, self.pair({"course": "C", "sourceExam": "X"}, {"course": "C", "sourceExam": "Y"}, "11:00-13:00 R2")))

    def test_E6_students(self):
        shared = {"exam": {"tables": {"shared_students": [{"exam_a": "Y", "exam_b": "X", "shared_students": 1}]}}}
        s = self.pair(modelInputs=shared)
        self.one(check_exams(None, s), "E6", ("X", "Y"), MON, "10:00", "11:00", ("R1", "R2"))
        self.one(check_exams(None, s, {"relaxations": {"examSoftConflicts": True}}), "E6")
        s = self.pair({"confirmedGroups": ["G"]}, modelInputs={"confirmedExamGroups": {"Y": ["G"]}})
        self.one(check_exams(None, s), "E6", ("X", "Y", "G"))

    def test_E6_allowed(self):
        shared = {"exam": {"tables": {"shared_students": [{"exam_a": "Y", "exam_b": "X", "shared_students": 0}]}}}
        self.none(check_exams(None, self.pair(modelInputs=shared)))
        shared["exam"]["tables"]["shared_students"][0]["shared_students"] = 5
        self.none(check_exams(None, self.pair(second="11:00-13:00 R2", modelInputs=shared)))

    def many(self, *times):
        return plan(*(exam(f"X{i}", t, confirmedGroups=["G"]) for i, t in enumerate(times)))

    def test_E7_two_a_day(self):
        s = self.many(f"{MON} 08:00-10:00 R1", f"{MON} 10:00-12:00 R1", f"{MON} 12:00-14:00 R1")
        self.one(check_exams(None, s), "E7", ("G", "X0", "X1", "X2"), MON, "08:00", "14:00", ("R1",))
        self.one(check_exams(None, self.many(f"{MON} 08:00-10:00 R1", f"{MON} 10:00-12:00 R1"), rules={"exams_per_group_per_day": 1}), "E7")

    def test_E7_allowed(self):
        self.none(check_exams(None, self.many(f"{MON} 08:00-10:00 R1", f"{MON} 10:00-12:00 R1", f"{TUE} 12:00-14:00 R1")))
        three = self.many(f"{MON} 08:00-10:00 R1", f"{MON} 10:00-12:00 R1", f"{MON} 12:00-14:00 R1")
        self.one(check_exams(None, three, {"relaxations": {"examSoftConflicts": True}}), "E7")
        three["modelInputs"] = {"university": {"rules": {"exams_per_group_per_day": 3}}}
        self.none(check_exams(None, three))

    def test_E8_availability(self):
        # cell 0-10 is Monday 10:40-11:30
        s = plan(exam("X", f"{MON} 09:00-11:00 R1", invigilator="ann@x.invalid"))
        s["instructors"][0]["availability"] = {"0-10": "Unavailable"}
        self.one(check_exams(None, s), "E8", ("X", "Ann A"), MON, "09:00", "11:00", ("R1",))
        self.none(check_exams(None, s, {"relaxations": {"ignoreUnavailability": True}}))
        s = plan(exam("X", f"{MON} 09:00-11:00 R1 R2"))
        s["classrooms"][1]["availability"] = {"0-10": "Unavailable"}
        self.one(check_exams(None, s), "E8", ("X", "R2"), MON, rooms=("R2",))
        self.one(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1", invigilator="eve@x.invalid"))), "E8", ("X", "eve@x.invalid"))

    def test_E8_allowed(self):
        s = plan(exam("X", f"{MON} 09:00-10:40 R1", invigilator="ann@x.invalid", duration=100))
        s["instructors"][0]["availability"] = {"0-10": "Unavailable", "1-9": "Unavailable"}
        self.none(check_exams(None, s))

    def teaching(self, code="C", room="R2", lead="Ann A", proctor="", **fields):
        return plan(exam("X", f"{MON} 09:00-11:00 R1", invigilator=proctor), courses=[course(code, cls(f"{code}-1", f"Mon 08:40-09:30 {room}", lead, **fields))])

    def test_E9_teaching(self):
        self.one(check_exams(None, self.teaching(code="X")), "E9", ("X", "X-1"), MON, "09:00", "09:30", ("R1", "R2"))
        self.one(check_exams(None, self.teaching(room="R1")), "E9", ("X", "C-1"), MON, "09:00", "09:30", ("R1",))
        self.one(check_exams(None, self.teaching(proctor="ann@x.invalid")), "E9", ("X", "C-1", "Ann A"), MON)
        self.one(check_exams(None, self.teaching(proctor="ann@x.invalid", staffPolicy="Coordinator Only")), "E9")  # listed, not only active staff

    def test_E9_allowed(self):
        self.none(check_exams(None, self.teaching(room="R1"), {"avoidTeaching": False}))
        self.none(check_exams(None, self.teaching(room="R1", toDate="2027-01-03")))  # teaching ended the day before
        self.one(check_exams(None, self.teaching(room="R1", toDate="2027-01-04")), "E9")
        self.none(check_exams(None, self.teaching(room="R1", scheduleType="Biweekly", weekAnchor="2026-12-28")))
        self.none(check_exams(None, self.teaching(proctor="bob@x.invalid")))

    def test_E9_midterm(self):
        """The setting is about finals only."""
        def held(when="09:00-11:00", settings=None, room="R2", code="D", proctor="", type="Midterm", **fields):
            one = midterm("X", f"{MON} {when} R1", invigilator=proctor)
            windows = [{"type": type, "date": MON, "start": "08:00", "end": "21:00"}]
            s = plan({**one, "type": type}, courses=[course(code, cls(f"{code}-1", f"Mon 08:40-09:30 {room}", **fields))], examWindows=windows)
            return check_exams(None, s, {"avoidTeaching": False} if settings is None else settings)
        for settings in ({"avoidTeaching": False}, {"avoidTeaching": True}, {}):
            self.one(held(settings=settings, code="C"), "E9", ("X", "C-1"), MON, "09:00", "09:30")
        self.one(held(room="R1"), "E9", ("X", "D-1"), rooms=("R1",))
        self.one(held(proctor="ann@x.invalid"), "E9", ("X", "D-1", "Ann A"))
        self.none(held(code="C", type="Final"))
        self.none(held())  # a class of another course, elsewhere: a cost, no rule
        self.none(held("09:30-11:30", code="C"))  # touching
        self.none(held(code="C", scheduleType="Biweekly", weekAnchor="2026-12-28"))  # not in this week
        self.one(held(code="C", scheduleType="Biweekly", weekAnchor="2026-12-21"), "E9")

    def test_E9_both_kinds_on_one_date(self):
        windows = [{"type": t, "date": MON, "start": "08:00", "end": "21:00"} for t in ("Final", "Midterm")]
        s = plan(exam("P", f"{MON} 09:00-11:00 R1"), midterm("X", f"{MON} 09:00-11:00 R2"), examWindows=windows,
                 courses=[course(c, cls(f"{c}-1", "Mon 08:40-09:30 R3")) for c in ("P", "C")])
        self.one(check_exams(None, s, {"avoidTeaching": False}), "E9", ("X", "C-1"))
        self.assertEqual([v.entities for v in check_exams(None, s)], [("P", "P-1"), ("X", "C-1")])

    def test_E10_room_details(self):
        def details(*rows, **fields):
            return check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1 R2", roomDetails=[{"room": r, "staff": s} for r, s in rows], **fields)))
        self.one(details(("R3", "")), "E10", ("X", "R3"), MON, "09:00", "11:00", ("R3",))
        self.one(details(("R2", ""), ("R2", "")), "E10", ("X", "R2"))
        self.one(details(("R1", "bob@x.invalid")), "E10", ("X", "Bob B"), rooms=("R1",))
        self.one(details(("R2", "ann@x.invalid"), invigilator="ann@x.invalid"), "E10", ("X", "Ann A"))

    def test_E10_allowed(self):
        rows = [{"room": "R1", "staff": ""}, {"room": "R2", "staff": "bob@x.invalid"}]
        self.none(check_exams(None, plan(exam("X", f"{MON} 09:00-11:00 R1 R2", invigilator="ann@x.invalid", roomDetails=rows))))

    def test_E11_grading(self):
        def graded(settings, **fields):
            return check_exams(None, plan(exam("X", f"{TUE} 09:00-11:00 R1", **fields)), settings)
        self.one(graded({"gradingDeadline": MON}), "E11", ("X",), TUE, "09:00", "11:00", ("R1",))
        self.one(graded({"gradingDeadline": "2027-01-07"}, minGradingDays=3), "E11")  # 2 days left
        # 21 papers / (2 x 2 days) = 5.25 > 5
        self.one(graded({"gradingDeadline": "2027-01-07", "maxGradingLoad": 5}, demand=21, taCount=2), "E11")
        # no deadline: 11 / (1 x 2) = 5.5 > 5
        self.one(graded({"maxGradingLoad": 5}, demand=11, assistantCount=1, minGradingDays=2), "E11")

    def test_E11_no_assistants(self):
        """taCount 0 means none; assistantCount counts only when taCount is missing or blank."""
        def graded(**fields):
            return check_exams(None, plan(exam("X", f"{TUE} 09:00-11:00 R1", demand=11, minGradingDays=2, assistantCount=1, **fields)), {"maxGradingLoad": 5})
        for none_given in ({}, {"taCount": ""}, {"taCount": None}):
            self.one(graded(**none_given), "E11")
        self.none(graded(taCount=0))
        self.none(graded(taCount="0"))
        self.none(graded(taCount=2))

    def test_E11_allowed(self):
        def graded(settings, **fields):
            return check_exams(None, plan(exam("X", f"{TUE} 09:00-11:00 R1", **fields)), settings)
        self.none(graded({"gradingDeadline": "2027-01-07"}, minGradingDays=2))
        self.none(graded({"gradingDeadline": TUE}))  # 0 days
        self.none(graded({"gradingDeadline": "2027-01-07", "maxGradingLoad": 5}, demand=20, taCount=2))  # 5 exactly
        self.none(graded({"maxGradingLoad": 5}, demand=30, taCount=1))  # neither deadline nor days
        self.one(graded({"gradingDeadline": MON, "relaxations": {"examSoftConflicts": True}}), "E11")
        windows = [{"type": "Midterm", "date": TUE, "start": "08:00", "end": "20:00"}]
        self.none(check_exams(None, plan(exam("X", f"{TUE} 09:00-11:00 R1", type="Midterm"), examWindows=windows), {"gradingDeadline": MON}))

    def test_E12_kept(self):
        before = plan(exam("X", f"{MON} 09:00-11:00 R1 R2 R3"))
        self.one(check_exams(before, plan(exam("X", f"{MON} 12:00-14:00 R1 R2 R3"))), "E12", ("X",), MON, "12:00", "14:00", ("R1", "R2", "R3"))
        self.one(check_exams(before, plan(exam("X", f"{MON} 09:00-11:00 R1 R2"))), "E12")
        self.one(check_exams(before, plan(exam("X"))), "E12")

    def test_E12_date_without_room(self):
        before = plan(exam("X", f"{MON} 09:00-11:00"))
        self.none(check_exams(before, plan(exam("X", f"{TUE} 12:00-14:00 R1"))))
        self.none(check_exams(before, plan(exam("X"))))

    def test_E12_allowed(self):
        before = plan(exam("X", f"{MON} 09:00-11:00 R1 R2 R3"), exam("Y"))
        after = plan(exam("X", f"{MON} 09:00-11:00 R1 R3 R2", invigilator="ann@x.invalid"), exam("Y", f"{TUE} 09:00-11:00 R1"))
        self.none(check_exams(before, after))
        self.none(check_exams(before, plan(exam("X", f"{TUE} 12:00-14:00 R1"), exam("Y")), {"reschedule": True}))

    def test_E13_untouched(self):
        before = plan(exam("X"), courses=[course("C", cls("C-1", "Mon 08:40-09:30 R1"))])
        after = copy.deepcopy(before)
        after["exams"][0]["demand"] = 11
        self.one(check_exams(before, after), "E13", ("X Final", "demand"))
        after = copy.deepcopy(before)
        after["courses"][0]["sections"][0]["day"] = "TUESDAY"
        self.one(check_exams(before, after), "E13", ("C", "C-1", "day"))
        after = copy.deepcopy(before)
        after["exams"] = []
        self.one(check_exams(before, after), "E13", ("exams", "X Final"))
        self.one(check_exams(before, before, unplaced=[]), "E13", ("X",))

    def test_E13_allowed(self):
        before = plan(exam("X"), exam("Y"))
        self.none(check_exams(before, plan(exam("X", f"{MON} 09:00-11:00 R1", invigilator="ann@x.invalid"), exam("Y")), unplaced=["Y"]))

    def test_E13_number(self):
        before, after = term(midterm("X", number=1)), term(midterm("X", number=2))
        self.one(check_exams(before, after), "E13", ("X Midterm", "number"))

    def test_E14_gap(self):
        # 4 to 24 January: 20 days, one less than 21
        s = term(midterm("C 2nd", "2027-01-24 09:00-11:00 R1"), midterm("C 1st", f"{MON} 09:00-11:00 R1"))
        self.one(check_exams(None, s), "E14", ("C 1st", "C 2nd"), "2027-01-24", "09:00", "11:00", ("R1",))
        s = term(*(midterm(f"C{i}", f"2027-01-{d:02d} 09:00-11:00 R1") for i, d in enumerate((1, 11, 21))))
        self.assertEqual([v.rule for v in check_exams(None, s)], ["E14"] * 3)  # every pair: 10, 10 and 20 days
        # on one day, also without different names
        s = term(exam("C", f"{MON} 09:00-11:00 R1"), exam("C", f"{MON} 12:00-14:00 R1"))
        self.one(check_exams(None, s), "E14", ("C", "C"), MON)
        # configured: 8 days wanted, 7 are there
        s = term(midterm("A", f"{MON} 09:00-11:00 R1"), midterm("B", "2027-01-11 09:00-11:00 R1"))
        self.one(check_exams(None, s, rules={"midterm_gap_days": 8}), "E14")
        s["modelInputs"] = {"university": {"rules": {"midterm_gap_days": 8}}}
        self.one(check_exams(None, s), "E14")

    def test_E14_allowed(self):
        self.none(check_exams(None, term(midterm("A", f"{MON} 09:00-11:00 R1"), midterm("B", "2027-01-25 09:00-11:00 R1"))))  # 21 days
        close = term(midterm("A", f"{MON} 09:00-11:00 R1"), midterm("B", "2027-01-11 09:00-11:00 R1"))
        self.one(check_exams(None, close), "E14")
        self.one(check_exams(None, close, {"relaxations": {"examSoftConflicts": True}}), "E14")
        close["modelInputs"] = {"university": {"rules": {"midterm_gap_days": 7}}}
        self.none(check_exams(None, close))
        self.none(check_exams(None, term(midterm("A", f"{MON} 09:00-11:00 R1"), midterm("B", f"{TUE} 09:00-11:00 R1", of="D"))))  # two courses
        both = [{"type": t, "date": d, "start": "08:00", "end": "20:00"} for t in ("Final", "Midterm") for d in (MON, TUE)]
        self.none(check_exams(None, plan(midterm("A", f"{MON} 09:00-11:00 R1"), exam("C", f"{TUE} 09:00-11:00 R1"), examWindows=both)))  # a midterm and a final
        self.none(check_exams(None, term(midterm("A", f"{MON} 09:00-11:00 R1"), midterm("B"))))  # one has no place

    def kinds(self, final="", mid=""):
        windows = [{"type": t, "date": d, "start": "08:00", "end": "20:00"} for t in ("Final", "Midterm") for d in (MON, TUE)]
        return plan(exam("F", final), midterm("M", mid), examWindows=windows)

    def test_E15_other_type(self):
        free = {"examType": "Final", "reschedule": True}
        old = self.kinds(mid=f"{MON} 09:00-11:00 R1 R2")
        for now in ("", f"{TUE} 09:00-11:00 R1 R2", f"{MON} 10:00-12:00 R1 R2", f"{MON} 09:00-11:00 R1 R3", f"{MON} 09:00-11:00 R1"):
            self.one(check_exams(old, self.kinds(mid=now), free), "E15", ("M",))
        self.one(check_exams(self.kinds(), self.kinds(mid=f"{MON} 09:00-11:00 R1"), free), "E15", ("M",), MON, "09:00", "11:00", ("R1",))
        self.one(check_exams(self.kinds(), self.kinds(final=f"{MON} 09:00-11:00 R1"), {"examType": "Midterm"}), "E15", ("F",))
        # without `reschedule` the exam had to stay for two reasons
        self.assertEqual([v.rule for v in check_exams(old, self.kinds(), {"examType": "Final"})], ["E12", "E15"])
        # the end alone: the exam is also too short now
        now = self.kinds(mid=f"{MON} 09:00-10:00 R1 R2")
        self.assertEqual([v.rule for v in check_exams(old, now, free)], ["E2", "E15"])

    def test_E15_allowed(self):
        old, free = self.kinds(f"{MON} 09:00-11:00 R3", f"{MON} 09:00-11:00 R1 R2"), {"reschedule": True}
        self.none(check_exams(old, self.kinds(f"{TUE} 09:00-11:00 R3", f"{MON} 09:00-11:00 R1 R2"), {**free, "examType": "Final"}))
        for kind in ({}, {"examType": ""}, {"examType": None}):  # both kinds
            self.none(check_exams(old, self.kinds(f"{TUE} 09:00-11:00 R3", f"{TUE} 09:00-11:00 R1"), {**free, **kind}))

    def test_E15_report(self):
        """An exam of the other type without a place may be reported or not."""
        s = self.kinds()
        for reported in (["F"], ["F", "M"]):
            self.none(check_exams(s, s, {"examType": "Final"}, unplaced=reported))
        self.one(check_exams(s, s, {"examType": "Final"}, unplaced=["M"]), "E13", ("F",))
        self.one(check_exams(s, s, {"examType": "Final"}, unplaced=["F", "M", "M"]), "E13", ("M",))
        self.one(check_exams(s, s, unplaced=["F"]), "E13", ("M",))
        placed = self.kinds(mid=f"{MON} 09:00-11:00 R1")
        self.one(check_exams(placed, placed, {"examType": "Final"}, unplaced=["F", "M"]), "E13", ("M",))


class OldSwitches(Case):
    """Five relaxations no longer exist: each rule holds with every one of them, however it is written."""
    OLD = ("unlockFixedTimes", "hardRulesToSoft", "examSoftConflicts", "softStudentLimits", "examAllowOverflow")

    def test_every_rule_still_holds(self):
        c, e = CourseRules(), ExamRules()
        far = [{"from": "B1", "to": "B2", "minutes": 11}]
        shared = {"exam": {"tables": {"shared_students": [{"exam_a": "X", "exam_b": "Y", "shared_students": 1}]}}}
        fixed = [semester(course("P 1", cls("P 1-1", t, fixedTime=True))) for t in ("Mon 08:40-09:30 R1", "Mon 09:40-10:30 R1")]
        apart = {"name": "N", "type": "Different Time", "elements": "P 1,Q 1", "enforcement": "Hard"}
        plans = {
            "C8": c.gap(11), "C13": c.day_of(1, "08:40-09:30", "10:40-11:30"), "C14": c.trip(buildingTravel=far), "C15": c.practice("Mon 09:40-10:30 R2"),
            "C19": semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")), course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B")), standardRules=[apart]),
            "C21": c.order("Tue 08:40-09:30 R1", "Mon 08:40-09:30 R2"), "C23": fixed[1],
            "E1": plan(exam("X", f"{MON} 09:00-11:00 R1", demand=31)), "E6": e.pair(modelInputs=shared),
            "E7": e.many(f"{MON} 08:00-10:00 R1", f"{MON} 10:00-12:00 R1", f"{MON} 12:00-14:00 R1"), "E11": plan(exam("X", f"{TUE} 09:00-11:00 R1")),
            "E14": term(midterm("A", f"{MON} 09:00-11:00 R1"), midterm("B", "2027-01-24 09:00-11:00 R1"))}
        for old in self.OLD:
            for settings in ({"relaxations": {old: True}}, {"relaxations": [old]}, {old: True}):
                for rule, s in plans.items():
                    with self.subTest(rule=rule, settings=settings):
                        if rule[0] == "C":
                            self.one(check_courses(fixed[0] if rule == "C23" else None, s, settings), rule)
                        else:
                            self.one(check_exams(None, s, {**settings, "gradingDeadline": MON} if rule == "E11" else settings), rule)


class Export(Case):
    """Two small workbooks that agree with their semester; each test spoils one thing."""

    def setUp(self):
        self.s = semester(
            course("MAT 1", cls("MAT 1-Ş", "Mon 08:40-10:30 R1", "Çağrı Öz", "Wed 08:40-09:30 R2", demand=30, learningAssistant="bob@x.invalid", fixedTime=True)),
            course("BİO 2", cls("BİO 2-1", "Mon 08:40-09:30 Ğ1", "Ann A"), cls("BİO 2-2", "", "Ann A", demand=12), labs=[cls("BİO 2-L", "Fri 08:40-09:30 R1", "")]),
            course("OFF 1", cls("OFF 1-1", "Mon 08:40-09:30 R1"), scheduleStatus="Off"),
            exams=[exam("MAT 1", f"{MON} 09:00-11:00 R1 Ğ1", demand=45), exam("BİO 2", f"{MON} 10:00-11:30 R2", duration=90), exam("BİO 2", f"{TUE} 09:00-11:00 R2"),
                   exam("LAW 3"), exam("MAT 1", f"{MON} 13:00-15:00 R1 Ğ1", type="Midterm", number=1, demand=40),
                   exam("BİO 2", f"{TUE} 13:00-14:30 R2", type="Midterm", number=1, duration=90), exam("MAT 1", type="Midterm", number=2, demand=40)],
            examWindows=[{"type": "Midterm", "date": d, "start": "08:40", "end": "21:00"} for d in (MON, TUE, "2027-01-25")])
        self.s["classrooms"].append({"code": "Ğ1", "capacity": 20, "examCapacity": 15})
        self.s["instructors"].append({"name": "Çağrı", "surname": "Öz", "email": "c@x.invalid"})
        self.c = {
            "time_grid": [("day", "slot", "label")] + [(d, i, f"{a}-{b}") for d in ("Mon", "Tue", "Wed", "Thu", "Fri") for i, (a, b) in enumerate(SLOTS)],
            "sections": [("section", "course", "codes", "type", "instructor", "dist_of_hours", "expected_enrollment", "class_req"),
                         ("MAT 1-Ş", "MAT 1", "MAT 1", "lecture", "Çağrı Öz;Bob B", "2+1", 30, None), ("BİO 2-1", "BİO 2", None, "lecture", "Ann A", "1", 10, None),
                         ("BİO 2-2", "BİO 2", None, "lecture", "Ann A", "1", 12, None), ("BİO 2-L", "BİO 2", None, "lab", None, "1", 10, None)],
            "published_meetings": [("section", "part", "day", "start_slot", "length", "room"), ("MAT 1-Ş", 0, "Mon", 0, 2, "R1"), ("MAT 1-Ş", 1, "Wed", 0, 1, "R2"),
                                   ("BİO 2-1", 0, "Mon", 0, 1, "Ğ1"), ("BİO 2-L", 0, "Fri", 0, 1, "R1")],
            "fixed_times": [("section", "part", "day", "start_slot"), ("MAT 1-Ş", 0, "Mon", 0)],
            "rooms": [("room", "capacity", "equipment"), ("R1", 30, "projector"), ("R2", 30, None), ("R3", 30, None), ("Ğ1", 20, None)],
            "common_hours": [("day", "slot"), ("Fri", 4)],
            "instructor_unavailability": [("instructor", "day", "slot"), ("Çağrı Öz", "Mon", 2)]}
        self.e = {
            "exams": [("exam", "students", "hours", "teaching_assistants"), ("MAT 1", 45, 2, 0), ("BİO 2", 10, 1.5, 0), ("BİO 2 / 2", 10, 2, 0), ("LAW 3", 10, 2, 0)],
            "exam_slots": [("date", "weekday", "start"), (MON, "Mon", "09:00"), (MON, "Mon", "10:00"), (TUE, "Tue", "09:00")],
            "exam_rooms": [("room", "capacity"), ("R1", 30), ("R2", 30), ("R3", 30), ("Ğ1", 15)],
            "model_schedule": [("exam", "date", "start", "rooms", "students"), ("MAT 1", MON, "09:00", "Ğ1, R1", 45), ("BİO 2", MON, "10:00", "R2", 10), ("BİO 2 / 2", TUE, "09:00", "R2", 10)],
            "midterms": [("exam", "number", "students", "hours", "teaching_assistants"), ("MAT 1", 1, 40, 2, 0), ("BİO 2", 1, 10, 1.5, 0), ("MAT 1", 2, 40, 2, 0)],
            "midterm_slots": [("date", "start", "end")] + [(d, "08:40", "21:00") for d in (MON, TUE, "2027-01-25")],
            "midterm_schedule": [("exam", "number", "date", "start", "rooms", "students"), ("MAT 1", 1, MON, "13:00", "R1, Ğ1", 40), ("BİO 2", 1, TUE, "13:00", "R2", 10)]}

    def book(self, sheets):
        from openpyxl import Workbook
        book, data = Workbook(), io.BytesIO()
        book.remove(book.active)
        for name, lines in sheets.items():
            sheet = book.create_sheet(name)
            for line in lines:
                sheet.append(line)
        book.save(data)
        return data.getvalue()

    def check(self, *relaxations, **settings):
        return check_export(self.s, self.book(self.c), self.book(self.e), {**settings, "relaxations": {r: True for r in relaxations}})

    def put(self, sheets, sheet, row, **values):
        """Change cells of the n-th row below the header."""
        head = sheets[sheet][0]
        sheets[sheet][row] = tuple(values.get(h, old) for h, old in zip(head, sheets[sheet][row]))

    def test_clean(self):
        self.none(self.check())
        self.none(check_export(self.s))
        with tempfile.TemporaryDirectory() as folder:  # a path, another column order and one more column
            path = Path(folder, "çizelge.xlsx")
            path.write_bytes(self.book({k: [tuple(reversed(line)) + ("x",) for line in v] for k, v in self.c.items()}))
            self.none(check_export(self.s, str(path)))
        from datetime import datetime, time as clock_time  # Excel's own dates and times
        self.put(self.e, "model_schedule", 1, date=datetime(2027, 1, 4), start=clock_time(9))
        self.none(self.check())

    def test_X1_unreadable(self):
        self.one(check_export(self.s, b"no workbook"), "X1")
        self.one(check_export(self.s, None, "/nowhere.xlsx"), "X1")
        del self.c["common_hours"]
        self.one(self.check(), "X1", ("common_hours",))
        self.c["common_hours"] = [("day",)]
        self.one(self.check(), "X1", ("common_hours", "slot"))

    def test_X2_classes(self):
        extra = self.c["sections"].pop(3)
        self.one(self.check(), "X2", ("BİO 2-2",))
        self.c["sections"] += [extra, extra]
        self.one(self.check(), "X2", ("BİO 2-2",))
        self.c["sections"][-1] = ("NEW",) + extra[1:]
        self.one(self.check(), "X2", ("NEW",))

    def test_X3_class_data(self):
        good = self.c["sections"][1]
        for what, change in (("students", {"expected_enrollment": 29}), ("course", {"course": "MAT 9"}), ("lead", {"instructor": "Çağrı Özz;Bob B"}),
                             ("assistants", {"instructor": "Çağrı Öz"}), ("codes", {"codes": "MAT 1/IE 1"})):
            self.put(self.c, "sections", 1, **change)
            self.one(self.check(), "X3", ("MAT 1-Ş", what))
            self.c["sections"][1] = good

    def test_X4_meetings(self):
        lost = self.c["published_meetings"].pop(2)
        self.one(self.check(), "X4", ("MAT 1-Ş", "1"))
        self.c["published_meetings"] += [lost, lost]
        self.one(self.check(), "X4", ("MAT 1-Ş", "1"))
        self.c["published_meetings"][-1] = ("BİO 2-2", 0, "Thu", 0, 1, "R3")
        self.one(self.check(), "X4", ("BİO 2-2", "0"))

    def test_X5_place(self):
        good = self.c["published_meetings"][4]
        for change in ({"day": "Thu"}, {"start_slot": 1}, {"room": "R2"}, {"room": None}):
            self.put(self.c, "published_meetings", 4, **change)
            self.one(self.check(), "X5", ("BİO 2-L",))
            self.c["published_meetings"][4] = good

    def test_X6_locked(self):
        self.put(self.c, "fixed_times", 1, start_slot=1)
        self.one(self.check(), "X6", ("MAT 1-Ş",), "Monday", "09:40")
        self.c["fixed_times"].pop()
        self.one(self.check(), "X6", ("MAT 1-Ş", "0"))

    def test_X7_rooms(self):
        self.put(self.c, "rooms", 3, capacity=31)
        self.one(self.check(), "X7", ("R3",), rooms=("R3",))
        self.c["rooms"].pop(3)
        self.one(self.check(), "X7", ("R3",))

    def test_X8_grid(self):
        self.c["time_grid"] = [x for x in self.c["time_grid"] if x[:2] != ("Fri", 0)]
        self.one(self.check(), "X8", ("BİO 2-L",), "Friday")
        self.setUp()
        self.put(self.c, "time_grid", 2, label="09:50-10:30")  # a hole of more than ten minutes inside a meeting
        self.one(self.check(), "X8", ("MAT 1-Ş",), "Monday")

    def test_X9_common_hours(self):
        self.c["common_hours"].append(("Mon", 1))
        self.one(self.check(), "X9", ("MAT 1-Ş",), "Monday", "08:40", "10:30", ("R1",))

    def test_X10_room_twice(self):
        self.s["courses"][1]["sections"][0].update(place("Mon 09:40-10:30 R1"))
        self.put(self.c, "published_meetings", 3, start_slot=1, room="R1")
        self.one(self.check(), "X10", ("MAT 1-Ş", "BİO 2-1"), "Monday", "09:40", "10:30", ("R1",))
        self.s["courses"][0]["sections"][0]["toDate"] = "2026-11-15"  # halves of the term
        self.s["courses"][1]["sections"][0]["fromDate"] = "2026-11-16"
        self.none(self.check())

    def test_X11_lead_twice(self):
        self.s["courses"][1]["sections"][0]["instructor"] = "Çağrı Öz"
        self.put(self.c, "sections", 2, instructor="Çağrı Öz")
        self.one(self.check(), "X11", ("Çağrı Öz", "MAT 1-Ş", "BİO 2-1"), "Monday", "08:40", "09:30", ("R1", "Ğ1"))
        self.one(self.check("teamLectures"), "X11")  # not one course
        self.s["courses"][1]["sections"][0]["staffPolicy"] = "Coordinator Only"
        self.none(self.check())

    def test_X11_teams(self):
        self.s["courses"][1]["sections"][1].update(place("Mon 08:40-09:30 R3"))
        self.c["published_meetings"].append(("BİO 2-2", 0, "Mon", 0, 1, "R3"))
        self.one(self.check(), "X11", ("Ann A", "BİO 2-1", "BİO 2-2"))
        self.none(self.check("teamLectures"))
        for x in self.s["courses"][1]["sections"]:
            x["staffPolicy"] = "Team-Taught Pool"
        self.none(self.check())

    def test_X12_room_size(self):
        self.s["courses"][0]["sections"][0]["demand"] = 31
        self.put(self.c, "sections", 1, expected_enrollment=31)
        self.assertEqual([(v.rule, v.entities, v.rooms) for v in self.check()], [("X12", ("MAT 1-Ş",), ("R1",)), ("X12", ("MAT 1-Ş",), ("R2",))])
        self.none(self.check("allowOverflow"))
        self.setUp()
        self.assertEqual([v.rule for v in self.check(capacityMargin=1)], ["X12"] * 2)  # 30.3 > 30

    def test_X13_one_class(self):
        self.s["courses"][0]["sections"][0]["additionalMeetings"][0].update(place("Mon 10:40-11:30 R2"))
        self.put(self.c, "published_meetings", 2, day="Mon", start_slot=2)
        self.c["instructor_unavailability"].pop()
        self.one(self.check(), "X13", ("MAT 1-Ş",), "Monday")
        self.none(self.check("sameDayParts"))
        self.s["courses"][0]["sections"][0]["additionalMeetings"][0].update(place("Mon 09:40-10:30 R2"))
        self.put(self.c, "published_meetings", 2, start_slot=1)
        self.one(self.check("sameDayParts"), "X13", ("MAT 1-Ş",), "Monday", "09:40", "10:30")

    def test_X14_lead_away(self):
        self.c["instructor_unavailability"].append(("Çağrı Öz", "Mon", 1))
        self.one(self.check(), "X14", ("MAT 1-Ş", "Çağrı Öz"), "Monday", "08:40", "10:30", ("R1",))
        self.none(self.check("ignoreUnavailability"))

    def test_X15_hours(self):
        for hours in ("2+2", "2"):
            self.put(self.c, "sections", 1, dist_of_hours=hours)
            self.one(self.check(), "X15", ("MAT 1-Ş",), "Wednesday")

    def test_X16_exams(self):
        self.e["exams"].pop()
        self.one(self.check(), "X16", ("LAW 3",))

    def test_X17_exam_data(self):
        self.put(self.e, "exams", 4, students=11)
        self.one(self.check(), "X17", ("LAW 3", "students"))
        self.put(self.e, "exams", 4, students=10, hours=2.5)
        self.one(self.check(), "X17", ("LAW 3", "hours"))

    def test_X18_schedule(self):
        lost = self.e["model_schedule"].pop()
        self.one(self.check(), "X18", ("BİO 2 / 2",))
        self.e["model_schedule"] += [lost, lost]
        self.one(self.check(), "X18", ("BİO 2 / 2",))
        for e in self.s["exams"]:  # no exam has a time: the imported rows stay
            e["date"] = ""
        del self.e["midterm_schedule"][1:]  # this sheet has no old rows
        self.none(self.check())

    def test_X19_exam_place(self):
        good = self.e["model_schedule"][3]
        self.e["exam_slots"].append((TUE, "Tue", "10:00"))
        for change in ({"start": "10:00"}, {"rooms": "R3"}, {"rooms": "R2, R3"}, {"students": 9}):
            self.put(self.e, "model_schedule", 3, **change)
            self.assertEqual(self.one(self.check(), "X19", day=TUE).entities[0], "BİO 2 / 2")
            self.e["model_schedule"][3] = good

    def test_X20_exam_rooms(self):
        self.put(self.e, "exam_rooms", 4, capacity=20)  # the teaching capacity
        self.one(self.check(), "X20", ("Ğ1",))

    def test_X21_period(self):
        self.e["exam_slots"].pop()
        self.one(self.check(), "X21", ("BİO 2 / 2",), TUE, "09:00", "11:00", ("R2",))

    def test_X22_exam_room_twice(self):
        self.s["exams"][1]["classroom"] = "R1"
        self.put(self.e, "model_schedule", 2, rooms="R1")
        self.one(self.check(), "X22", ("MAT 1", "BİO 2"), MON, "10:00", "11:00", ("R1",))
        self.s["exams"][1].update(start="11:00", end="12:30")  # touching
        self.put(self.e, "model_schedule", 2, start="11:00")
        self.e["exam_slots"].append((MON, "Mon", "11:00"))
        self.none(self.check())

    def test_X23_seats(self):
        self.s["exams"][0]["demand"] = 46  # 30 + 15
        self.put(self.e, "exams", 1, students=46)
        self.put(self.e, "model_schedule", 1, students=46)
        self.one(self.check(), "X23", ("MAT 1",), MON, "09:00", "11:00", ("Ğ1", "R1"))
        self.one(self.check("examAllowOverflow"), "X23")

    def midterm_at(self, n, date, start, *rooms):
        """Give the n-th midterm (1: MAT 1, 2: BİO 2, 3: MAT 1 again) a place in the semester and in the file."""
        e, minutes = self.s["exams"][3 + n], {1: 120, 2: 90, 3: 120}[n]
        end = int(start[:2]) * 60 + int(start[3:]) + minutes
        e.update(date=date, start=start, end=f"{end // 60:02d}:{end % 60:02d}", classroom=rooms[0], extraRooms=list(rooms[1:]))
        line = (e["course"], e["number"], date, start, ", ".join(rooms), e["demand"])
        self.e["midterm_schedule"][n:n + 1] = [line]

    def test_X24_midterm_sheets(self):
        for name in ("midterms", "midterm_slots", "midterm_schedule"):
            lost = self.e.pop(name)
            self.one(self.check(), "X24", (name,))
            self.e[name] = lost
        exams, windows = self.s["exams"], self.s["examWindows"]
        self.s["exams"], self.s["examWindows"] = exams[:4], []
        self.assertEqual([(v.rule, v.entities) for v in self.check()], [("X24", (n,)) for n in checker.MIDTERM_SHEETS])
        for name in ("midterms", "midterm_schedule"):
            del self.e[name][1:]
        for name in checker.MIDTERM_SHEETS:  # also a sheet with nothing but its first row
            alone = {k: v for k, v in self.e.items() if k not in checker.MIDTERM_SHEETS or k == name}
            self.one(check_export(self.s, None, self.book(alone)), "X24", (name,))
        self.none(check_export(self.s, None, self.book({k: v for k, v in self.e.items() if k not in checker.MIDTERM_SHEETS})))
        self.s["examWindows"] = windows  # days for midterms, and none yet
        self.none(self.check())
        self.s["exams"], self.s["examWindows"] = exams[:4] + exams[6:], []  # one midterm, and no days yet
        self.e["midterms"].append(("MAT 1", 2, 40, 2, 0))
        del self.e["midterm_slots"][1:]
        self.none(self.check())

    def test_X1_midterm_column(self):
        self.e["midterm_slots"] = [line[:2] for line in self.e["midterm_slots"]]
        self.assertIn(("X1", ("midterm_slots", "end")), [(v.rule, v.entities) for v in self.check()])

    def test_X25_midterms(self):
        lost = self.e["midterms"].pop()
        self.one(self.check(), "X25", ("MAT 1 midterm 2",))
        self.e["midterms"] += [lost, lost]
        self.one(self.check(), "X25", ("MAT 1 midterm 2 / 2",))
        self.e["midterms"].pop()
        self.put(self.e, "midterms", 3, number=3)
        self.assertEqual([(v.rule, v.entities) for v in self.check()], [("X25", ("MAT 1 midterm 2",)), ("X25", ("MAT 1 midterm 3",))])

    def test_X25_without_numbers(self):
        for e in self.s["exams"][4:]:
            del e["number"]  # the first and the second of MAT 1
        self.none(self.check())

    def test_X25_source_exam(self):
        self.s["exams"][6]["sourceExam"] = "MAT 1 B"
        self.put(self.e, "midterms", 3, exam="MAT 1 B")
        self.none(self.check())

    def test_X26_midterm_data(self):
        self.put(self.e, "midterms", 3, students=41)
        self.one(self.check(), "X26", ("MAT 1 midterm 2", "students"))
        self.put(self.e, "midterms", 3, students=40, hours=1.5)
        self.one(self.check(), "X26", ("MAT 1 midterm 2", "hours"))

    def test_X27_midterm_days(self):
        lost = self.e["midterm_slots"].pop()
        self.one(self.check(), "X27", ("2027-01-25",))
        self.e["midterm_slots"] += [lost, lost]
        self.one(self.check(), "X27", ("2027-01-25",))
        self.e["midterm_slots"][-1] = ("2027-01-26", "08:40", "21:00")
        self.one(self.check(), "X27", ("2027-01-26",))
        self.e["midterm_slots"].pop()
        self.put(self.e, "midterm_slots", 3, end="20:00")
        self.one(self.check(), "X27", ("2027-01-25",), "2027-01-25", "08:40", "20:00")

    def two_periods(self):
        """25 January: 08:40-12:00 and 14:00-20:00."""
        self.s["examWindows"][2]["end"] = "12:00"
        self.s["examWindows"].append({"type": "Midterm", "date": "2027-01-25", "start": "14:00", "end": "20:00"})
        self.e["midterm_slots"][3:] = [("2027-01-25", "14:00", "20:00"), ("2027-01-25", "08:40", "12:00")]  # in any order

    def test_X27_two_periods_on_one_date(self):
        self.two_periods()
        self.none(self.check())
        self.put(self.e, "midterm_slots", 3, start="13:00")
        self.one(self.check(), "X27", ("2027-01-25",), "2027-01-25", "13:00", "20:00")
        self.e["midterm_slots"].pop(3)
        self.one(self.check(), "X27", ("2027-01-25",), "2027-01-25", "14:00", "20:00")
        self.e["midterm_slots"][3] = ("2027-01-25", "08:40", "20:00")  # one row from the first start to the last end
        self.assertEqual([v.rule for v in self.check()], ["X27", "X27"])

    def test_X30_two_periods_on_one_date(self):
        self.two_periods()
        for start in ("10:00", "14:00", "18:00"):
            self.midterm_at(3, "2027-01-25", start, "R1", "R2")
            self.none(self.check())
        for start in ("11:00", "12:00", "13:00"):  # between the periods or partly in one
            self.midterm_at(3, "2027-01-25", start, "R1", "R2")
            self.one(self.check(), "X30", ("MAT 1 midterm 2",), "2027-01-25", start)

    def test_X28_midterm_schedule(self):
        lost = self.e["midterm_schedule"].pop()
        self.one(self.check(), "X28", ("BİO 2 midterm 1",))
        self.e["midterm_schedule"] += [lost, ("MAT 1", 2, "2027-01-25", "09:00", "R1, R2", 40)]  # it has no place in the semester
        self.one(self.check(), "X28", ("MAT 1 midterm 2",))

    def test_X29_midterm_place(self):
        good = self.e["midterm_schedule"][2]
        for change in ({"date": MON}, {"start": "14:00"}, {"rooms": "R3"}, {"rooms": "R2, R3"}, {"students": 9}):
            self.put(self.e, "midterm_schedule", 2, **change)
            self.assertEqual(self.one(self.check(), "X29").entities[0], "BİO 2 midterm 1")
            self.e["midterm_schedule"][2] = good
        self.put(self.e, "midterm_schedule", 1, rooms="Ğ1, R1")  # the order of the rooms is free
        self.none(self.check())

    def test_X30_midterm_hours(self):
        self.midterm_at(2, TUE, "19:30", "R2")  # to 21:00 exactly
        self.none(self.check())
        self.midterm_at(2, TUE, "19:31", "R2")
        self.one(self.check(), "X30", ("BİO 2 midterm 1",), TUE, "19:31", "21:01", ("R2",))
        self.midterm_at(2, TUE, "08:39", "R3")  # R2 has a final
        self.one(self.check(), "X30", ("BİO 2 midterm 1",))
        self.midterm_at(2, "2027-01-06", "13:00", "R2")  # no day for midterms
        self.one(self.check(), "X30", ("BİO 2 midterm 1",), "2027-01-06")

    def test_X31_midterm_room_twice(self):
        self.midterm_at(2, MON, "14:00", "R1")
        self.one(self.check(), "X31", ("MAT 1 midterm 1", "BİO 2 midterm 1"), MON, "14:00", "15:00", ("R1",))
        self.midterm_at(2, MON, "15:00", "R1")  # touching
        self.none(self.check())
        self.midterm_at(2, TUE, "10:00", "R2")  # with a final
        self.one(self.check(), "X31", ("BİO 2 / 2", "BİO 2 midterm 1"), TUE, "10:00", "11:00", ("R2",))

    def test_X32_midterm_seats(self):
        self.midterm_at(1, MON, "13:00", "R1")  # 40 students, 30 seats
        self.one(self.check(), "X32", ("MAT 1 midterm 1",), MON, "13:00", "15:00", ("R1",))
        self.midterm_at(1, MON, "13:00", "R1", "R3", "R9")
        self.one(self.check(), "X32", ("MAT 1 midterm 1", "R9"), rooms=("R9",))

    def test_X33_midterm_gap(self):
        self.midterm_at(3, "2027-01-25", "09:00", "R1", "R2")  # 21 days after the first
        self.none(self.check())
        self.s["modelInputs"] = {"university": {"rules": {"midterm_gap_days": 22}}}
        self.one(self.check(), "X33", ("MAT 1 midterm 1", "MAT 1 midterm 2"), "2027-01-25", "09:00", "11:00", ("R1", "R2"))
        self.s["modelInputs"] = {}
        self.midterm_at(3, "2027-01-24", "09:00", "R1", "R2")  # 20 days
        for table in (self.s["examWindows"], self.e["midterm_slots"]):
            table[-1] = {**table[-1], "date": "2027-01-24"} if isinstance(table[-1], dict) else ("2027-01-24",) + table[-1][1:]
        self.one(self.check(), "X33", ("MAT 1 midterm 1", "MAT 1 midterm 2"))
        # another exam name of the same course: the semester says so
        self.s["exams"][6]["sourceExam"] = "MAT 1 B"
        self.put(self.e, "midterms", 3, exam="MAT 1 B"), self.put(self.e, "midterm_schedule", 3, exam="MAT 1 B")
        self.one(self.check(), "X33", ("MAT 1 midterm 1", "MAT 1 B midterm 2"))

    def test_every_export_rule_has_a_test(self):
        for i in range(1, 34):
            self.assertTrue(any(n.startswith(f"test_X{i}_") for n in dir(self)), i)

    def test_odd_cells_never_crash(self):
        for book in (self.c, self.e):
            for lines in book.values():
                good = lines[1]
                for i in range(len(good)):
                    for odd in (None, "?", -1, 2.5, 10 ** 9):
                        lines[1] = good[:i] + (odd,) + good[i + 1:]
                        data = self.book(book)
                        check_export(self.s, data if book is self.c else None, data if book is self.e else None)
                lines[1] = good


class Robustness(Case):
    def test_every_rule_has_both_cases(self):
        names = [n for n in dir(CourseRules) + dir(ExamRules) if n.startswith("test_")]
        for rule in [f"C{i}" for i in range(1, 27)] + [f"E{i}" for i in range(1, 16)]:
            mine = [n for n in names if n.split("_")[1] == rule]
            self.assertGreaterEqual(len(mine), 2, rule)
            self.assertIn(f"test_{rule}_allowed", mine)

    def test_odd_data_never_crashes(self):
        """Put odd values in every field of a semester, one after the other."""
        base = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", "Ann A", "Tue 08:40-09:30 R1", fromDate="2026-09-01", scheduleType="Biweekly", weekAnchor="2026-09-01"),
                               labs=[cls("P 1-L", "Wed 08:40-09:30 R1", teachingAssistant="bob@x.invalid")]),
                        course("Q 1", cls("Q 1-1", "Mon 08:40-09:30 R2", "Bob B"), cls("Q 1-2", "Mon 08:40-09:30 R3", "Cem C")),
                        exams=[exam("X", f"{MON} 09:00-11:00 R1 R2", confirmedGroups=["G"], roomDetails=[{"room": "R2", "staff": "ann@x.invalid"}]), exam("Y", f"{MON} 09:00-11:00 R3")],
                        examWindows=[{"type": "Final", "date": MON, "start": "08:00", "end": "20:00"}],
                        standardRules=[{"name": "N", "type": "Different Time", "elements": "P 1,Q 1", "enforcement": "Hard", "blockPolicy": "Multi-Section Choice"}],
                        orderRules=[{"before": "P 1", "after": "Q 1", "enforcement": "Hard"}], buildingTravel=[{"from": "B1", "to": "B2", "minutes": 5}],
                        modelInputs=blocks(("G", "P 1"), ("G", "Q 1"), block_enrollment=[{"block": "G", "section": "P 1-1", "students": 5}], order_required=[{"course": "P 1"}]))
        base["classrooms"][0]["availability"] = {"0-8": "Unavailable"}
        from independent.evaluator import course_objective, exam_objective
        count = 0

        def spots(x):
            for k in list(x) if isinstance(x, dict) else range(len(x)):
                yield x, k
                if isinstance(x[k], (dict, list)):
                    yield from spots(x[k])
        for i in range(len(list(spots(base)))):
            for odd in (None, "?", -1, 2.5, [], {}, [None], {"a": 1}, True):
                s = copy.deepcopy(base)
                holder, k = list(spots(s))[i]
                if k in ("timeStructure",) or holder is s.get("timeStructure") or isinstance(holder, dict) and holder in s["timeStructure"][3:]:
                    continue  # fifty equal slots: the first three are enough
                holder[k] = odd
                for v in check_courses(base, s, engine="team", unplaced=[]) + check_exams(base, s, unplaced=[]):
                    hash(v), str(v)
                course_objective((base, s)), exam_objective(s)
                count += 1
        self.assertGreater(count, 500)
        for junk in (None, [], {}, "x", {"courses": 3, "exams": {"a": 1}}):
            check_courses(junk, junk), check_exams(junk, junk), check_courses(None, junk), check_exams(None, junk)

    def test_command_line(self):
        good = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1")))
        bad = semester(course("P 1", cls("P 1-1", "Mon 08:40-09:30 R1", demand=10), cls("P 1-2", "Mon 08:40-09:30 R1", "Bob B")))
        with tempfile.TemporaryDirectory() as folder:
            a, b = Path(folder, "a.json"), Path(folder, "b.json")
            a.write_text(json.dumps(good)), b.write_text(json.dumps(bad))
            out = io.StringIO()
            with redirect_stdout(out), redirect_stderr(io.StringIO()):
                self.assertEqual(checker.main([str(a), str(a)]), 0)
                self.assertEqual(checker.main([str(b), str(b)]), 1)
            self.assertIn("[C7]", out.getvalue())
            done = subprocess.run([sys.executable, "-m", "independent.checker", str(b), str(b), "--json"], cwd=HERE.parent, capture_output=True, text=True)
            self.assertEqual((done.returncode, json.loads(done.stdout)[0]["rule"]), (1, "C7"))


class Independence(unittest.TestCase):
    def test_imports(self):
        """Only the standard library, this package, and openpyxl (inside check_export)."""
        for path in HERE.glob("**/*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8"))
            inside = {id(n) for f in tree.body if getattr(f, "name", "") == "check_export" for n in ast.walk(f)}
            for node in ast.walk(tree):
                names = [a.name for a in node.names] if isinstance(node, ast.Import) else \
                    [node.module or ""] if isinstance(node, ast.ImportFrom) and node.level == 0 else []
                if isinstance(node, ast.ImportFrom):
                    self.assertLessEqual(node.level, 1, path)
                for name in names:
                    top = name.split(".")[0]
                    self.assertTrue(top in sys.stdlib_module_names or top == "independent" or top == "openpyxl" and
                                    (path.name == "test_checker.py" or id(node) in inside), f"{path.name}: {name}")
                if isinstance(node, ast.Call):  # no imports by other means
                    called = getattr(node.func, "id", getattr(node.func, "attr", ""))
                    self.assertNotIn(called, ("__import__", "import_module", "exec", "eval"), path)

    def test_no_reference_to_the_solver(self):
        words = "|".join(("proto" + "type", "mod" + "el/", "verifi" + "cation", "ser" + "ver"))
        for path in HERE.glob("**/*.py"):
            self.assertIsNone(re.search(words, path.read_text(encoding="utf-8")), path.name)


if __name__ == "__main__":
    unittest.main()
