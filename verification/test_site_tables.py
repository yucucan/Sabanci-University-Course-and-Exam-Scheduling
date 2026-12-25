"""What the course model is told about a semester of the website, table by table."""

import unittest

import test_backend_paths  # noqa: F401  (sets the import path)
from synthetic import room, sec, web, workspace
from team_model import build_tables

R = [room("R1", 40), room("R2", 40, building="B2"), room("L1", 40, "lab")]
A, B, C = (sec(f"{c} 1-0", f"{c} 1", staff=f"T{c}") for c in "ABC")
HOUR = dict(day="MONDAY", start="08:40", end="09:30", classroom="R1")


def told(sections=(A, B), slots=3, rooms=R, course=None, settings=None, **extra):
    """(sheets, what the planner reads about them)"""
    state = workspace(slots, rooms, list(sections), modelInputs=dict(course=course or {}), **extra)
    sheets, _, findings, *_ = build_tables(state, dict(settings or {}, engine="team"))
    return sheets, findings


def blocks(sheets):
    return sorted((r["block"], r["course"]) for r in sheets["academic_blocks"].to_dict("records"))


class Hours(unittest.TestCase):
    def test_hours_without_a_break_between_them(self):
        hours = [dict(day="Monday", start=f"{h:02d}:00", end=f"{h + 1:02d}:00") for h in (8, 9, 10)]
        self.assertEqual(told(timeStructure=hours)[0]["site_rules"]["breaks"], set())
        with self.assertRaisesRegex(ValueError, "do not overlap"):
            told(timeStructure=[*hours, dict(day="Monday", start="10:59", end="11:59")])

    def test_the_way_between_two_buildings(self):
        """Hours are ten minutes apart, and seventy when one is between them."""
        for minutes, near in ((10, None), (11, [(0, 1), (1, 2)]), (70, [(0, 1), (1, 2)]), (71, [(0, 1), (0, 2), (1, 2)])):
            rules = told(buildingTravel=[{"from": "B1", "to": "B2", "minutes": minutes}])[0]["site_rules"]
            self.assertEqual([sorted(x) for x in rules.get("near", {}).values()], [near] if near else [], minutes)

    def test_the_first_hour_of_the_afternoon_is_not_a_morning_hour(self):
        self.assertEqual(told(slots=6)[0]["site_rules"]["morning"], 4)  # 08:40 to 11:40; the next begins at 12:40

    def test_only_a_limit_below_a_full_day_is_a_rule(self):
        """Three hours in a row take 170 minutes."""
        limits = lambda hours: told(people=dict(TA=dict(max=hours)))[0]["site_rules"]["daily_max"]
        self.assertEqual((limits(2), limits(3)), ({"ta@x.invalid": 120}, {}))
        hours = [dict(day="Monday", start=f"{h:02d}:00", end=f"{h + 1:02d}:00") for h in (8, 9, 10)]
        self.assertEqual(told(timeStructure=hours, people=dict(TA=dict(max=3)))[0]["site_rules"]["daily_max"], {})


class Sections(unittest.TestCase):
    def test_what_a_class_needs_of_its_room(self):
        need = lambda row, rooms=R: told([row], rooms=rooms)[0]["sections"]["room_req"][0]
        lab, plain = sec("A 1-0", "A 1", need="lab"), R[:2]
        self.assertEqual(need(A), "none")
        self.assertNotEqual(need(lab), "none")
        self.assertEqual(need(lab, [R[2]]), "none")  # every room has it
        self.assertNotEqual(need(A, plain), need(lab))

    def test_the_text_about_a_room_names_only_kinds_that_exist(self):
        text = lambda wish: told([A], courses=None or [dict(c, classRequirements=wish) for c in workspace(3, R, [A])["courses"]])[0]["site_rules"]["need"]["A 1-0"]
        self.assertEqual((text("Laboratory"), text("Gym")), ("Laboratory", ""))

    def test_a_lab_is_linked_to_its_lecture(self):
        rows = [web(A, linkedSection="A 1-9"), web(sec("A 1-L", "A 1", "lab", staff="TL"), linkedSection="A 1-0"), sec("A 1-M", "A 1", "lab", staff="TM")]
        self.assertEqual(told(rows)[0]["site_rules"]["linked"], {"A 1-L": "A 1-0"})

    def test_a_run_that_keeps_the_rooms(self):
        rows = [web(A, **HOUR), web(B, **dict(HOUR, classroom="GONE")), C]
        self.assertEqual(told(rows, settings=dict(_stay="rooms"))[0]["site_rules"]["hold"], {("A 1-0", 0): "R1"})
        self.assertEqual(told(rows, settings=dict(_stay="times"))[0]["site_rules"]["hold"], {})


class Groups(unittest.TestCase):
    """Courses A 1, B 1 and C 1 in the group G; each has one lecture."""

    TABLES = dict(academic_blocks=[dict(block="G", course=c) for c in ("A 1", "B 1", "C 1")], block_enrollment=[dict(block="G", section="A 1-0", students=5), dict(block="H", section="A 1-0", students=5)])

    def group(self, policy, settings=None, rows=(A, B, C)):
        sheets, _ = told(rows, course=dict(tables=self.TABLES, blockPolicies=dict(G=policy)), settings=settings)
        return blocks(sheets), sorted(sheets["site_rules"]["relations"]), sorted(sheets["block_enrollment"]["block"])

    def test_policies(self):
        members = [("G", "A 1"), ("G", "B 1"), ("G", "C 1")]
        apart = [("apart", "A 1-0", "B 1-0"), ("apart", "A 1-0", "C 1-0"), ("apart", "B 1-0", "C 1-0")]
        self.assertEqual(self.group("Multi-Section Choice"), (members, [], ["G", "H"]))  # the model's own rule keeps them apart
        self.assertEqual(self.group("Off"), ([], [], ["H"]))
        for policy in ("All-Pairs", "Lectures Only"):
            self.assertEqual(self.group(policy), ([], apart, ["H"]))
            self.assertEqual(self.group(policy, dict(relaxations=dict(academicBlocks="soft"))), (members, [], ["G", "H"]))

    def test_a_table_without_blocks_stays_whole(self):
        order = [dict(course="A 1"), dict(course="B 1")]
        sheets, _ = told(course=dict(tables=dict(self.TABLES, order_required=order), blockPolicies=dict(G="Off")))
        self.assertEqual(sheets["order_required"].to_dict("records"), order)

    def test_a_course_without_a_lecture_is_kept_apart_by_name(self):
        """The model's own rule is about lectures, so the only recitation of a course needs the named rule."""
        only = sec("B 1-R", "B 1", "recitation", staff="TB")
        self.assertEqual(self.group("Multi-Section Choice", rows=(A, only, C))[1], [("apart", "A 1-0", "B 1-R"), ("apart", "B 1-R", "C 1-0")])


class ClashWeights(unittest.TestCase):
    def test_a_pair_becomes_a_soft_group_of_two(self):
        pair = lambda a, b, w: dict(courseA=a, courseB=b, weight=w)
        sheets, findings = told(course=dict(clashWeights=[pair("A 1", "B 1", 30), pair("B 1", "A 1", 40)]))
        self.assertEqual((sheets["soft_blocks"].to_dict("records"), findings), ([dict(block="CLASH B 1 A 1", weight=40)], []))
        for useless in (pair("A 1", "B 1", 0), pair("A 1", "A 1", 9), pair("A 1", "X 1", 9), "A 1"):
            self.assertEqual(len(told(course=dict(clashWeights=[useless]))[0]["soft_blocks"]), 0, useless)

    def test_pairs_that_cannot_count_are_named(self):
        """A course with several lectures: students can choose, so the weight has no effect."""
        for n, dots in ((12, False), (13, True)):
            rows = [A, dict(A, section="A 1-1"), *(sec(f"X {i}-0", f"X {i}", staff=f"T{i}") for i in range(n))]
            _, findings = told(rows, course=dict(clashWeights=[dict(courseA="A 1", courseB=f"X {i}", weight=9) for i in range(n)]))
            self.assertEqual([f.endswith(" ...") for f in findings], [dots])
        self.assertEqual(told([A, dict(A, section="A 1-1"), B], course=dict(clashWeights=[dict(courseA="A 1", courseB="B 1", weight=0)]))[1], [])


if __name__ == "__main__":
    unittest.main()
