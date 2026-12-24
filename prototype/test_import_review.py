"""What a course or exam workbook may hold that no one intended. Each case was a fault that the second review of the backend found."""

import unittest
from copy import deepcopy

from test_keep_places import COURSE, load
from test_team import imported, team_sheets


def changed(sheet, row, column, value, sheets=COURSE):
    """The workbook with one cell changed; row 2 is the first under the titles, as in Excel."""
    sheets = deepcopy(sheets)
    cells = sheets[sheet][row - 1]
    at = sheets[sheet][0].index(column)
    cells[at:at + 1] = [value]
    return sheets


def rows(result):
    return {s["name"]: s for c in result["candidate"]["courses"] for s in c["sections"] + c["labs"]}


class ImportReview(unittest.TestCase):
    def refused(self, sheets, message):
        with self.assertRaisesRegex(Exception, message):
            load(sheets)

    def test_a_file_without_times_leaves_the_timetable_alone(self):
        first = load(COURSE)
        newer = {**changed("sections", 2, "expected_enrollment", 45), "published_meetings": COURSE["published_meetings"][:1]}
        again = load(newer, first["candidate"])
        old, now = rows(first), rows(again)
        place = lambda s: (s["day"], s["start"], s["end"], s["classroom"])
        self.assertEqual((now["A-0"]["demand"], place(now["A-0"]), place(now["B-0"])), (45, place(old["A-0"]), place(old["B-0"])))
        self.assertTrue(place(now["A-0"])[0])
        self.assertIn("2 section(s) have no published time in the file. They keep the time and room they have here.", again["findings"])

    def test_a_place_that_no_longer_fits_the_file_is_given_up(self):
        state = load(COURSE)["candidate"]
        bare = {**COURSE, "published_meetings": COURSE["published_meetings"][:1]}
        self.assertEqual(rows(load(changed("sections", 3, "dist_of_hours", "3", bare), deepcopy(state)))["B-0"]["day"], "")
        later = [bare["time_grid"][0], *([d, i, h] for d in ("Mon", "Tue") for i, h in enumerate(["13:00-13:50", "14:00-14:50"]))]
        self.assertEqual(rows(load({**bare, "time_grid": later}, deepcopy(state)))["B-0"]["day"], "")

    def test_a_type_is_read_in_any_case_and_an_unknown_one_is_refused(self):
        for written, group, kind in (("Lecture", "sections", None), (" LAB ", "labs", "Lab"), ("Recitation", "labs", "Recitation")):
            state = load(changed("sections", 2, "type", written))["candidate"]
            row = next(c for c in state["courses"] if c["code"] == "A 101")[group][0]
            self.assertEqual((row["sourceType"], row.get("activityType")), (written.strip().lower(), kind))
        self.refused(changed("sections", 3, "type", "seminar"), "sections row 3: type 'seminar' should be lecture")

    def test_a_failed_formula_is_not_a_person_or_a_room(self):
        self.refused(changed("sections", 3, "instructor", "#N/A"), "sections row 3: instructor holds the Excel error #N/A")
        self.refused(changed("published_meetings", 2, "room", "#REF!"), "published_meetings row 2: room holds")
        with self.assertRaisesRegex(Exception, "sections row 2: instructor holds"):
            imported(changed("sections", 2, "instructor", "#N/A", team_sheets()))

    def test_a_person_added_on_the_website_is_found_by_name(self):
        state = load(COURSE)["candidate"]
        ada = next(p for p in state["instructors"] if p["name"] == "Ada")
        ada.pop("code")
        ada["email"] = "ada@university.edu"
        self.assertEqual(len(load(changed("sections", 2, "expected_enrollment", 41), state)["candidate"]["instructors"]), 2)

    def test_dates_and_staff_policy_come_back(self):
        sheets = deepcopy(COURSE)
        sheets["sections"][0] += ["from_date", "to_date", "staff_policy"]
        for r in sheets["sections"][1:]:
            r += ["2026-09-28", "2026-11-13", "Coordinator Only"]
        state = load(sheets)["candidate"]
        keys = ("fromDate", "toDate", "staffPolicy")
        self.assertEqual([rows(dict(candidate=state))["A-0"].get(k) for k in keys], ["2026-09-28", "2026-11-13", "Coordinator Only"])
        self.assertEqual(rows(load(COURSE, deepcopy(state)))["A-0"]["fromDate"], "2026-09-28", "a file without the columns changes nothing")
        sheets["sections"][1][-3:] = [None] * 3
        self.assertEqual([rows(load(sheets, state))["A-0"][k] for k in keys], ["", "", ""])

    def test_titles_that_are_no_text(self):
        for title in (None, 2026):
            sheets = deepcopy(COURSE)
            sheets["rooms"] = [[*r[:1], "x", *r[1:]] for r in sheets["rooms"]]
            sheets["rooms"][0][1] = title
            self.assertEqual({r["code"] for r in load(sheets)["candidate"]["classrooms"]}, {"R1", "R2"})

    def test_a_message_names_the_row_that_excel_shows(self):
        sheets = changed("sections", 4, "expected_enrollment", "many")
        sheets["sections"][2:2] = [[None], [None]]
        self.refused(sheets, "sections row 6: expected_enrollment")

    def test_names_that_match_nothing_are_told(self):
        found = load({**COURSE, "instructor_unavailability": [COURSE["instructor_unavailability"][0], ["ADA KAYA", "Mon", 3]], "academic_blocks": [COURSE["academic_blocks"][0], ["CS-1", "Z 9", None]]})["findings"]
        self.assertTrue(any("ADA KAYA" in f for f in found) and any("Z 9" in f for f in found), found)
        self.assertIn("1 section(s) have no instructor: C-0", found)
        twice = [COURSE["fixed_times"][0], ["A-0", 0, "Mon", 0], ["A-0", 0, "Tue", 0]]
        self.refused({**COURSE, "fixed_times": twice}, "fixed_times row 3: A-0 part 0 has another time")

    def test_an_hour_may_have_one_digit(self):
        grid = [[d, i, h if isinstance(h, str) and not h.startswith("08") else "8:40-9:30"] for d, i, h in COURSE["time_grid"][1:]]
        self.assertEqual(rows(load({**COURSE, "time_grid": [COURSE["time_grid"][0], *grid]}))["A-0"]["start"], "08:40")


if __name__ == "__main__":
    unittest.main()
