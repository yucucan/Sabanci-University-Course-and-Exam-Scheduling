"""Regression checks for placement reporting and the independent CSV validator."""
import csv
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import model
import validate


class TimetableTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.results = self.folder / "results"
        self.files = {
            "sections": [["course", "section", "instructor", "dist_of_hours", "expected_enrollment", "class_req"],
                         ["C1", "A", "T1", "1", 20, "lab"], ["C2", "B", "T2", "1", 300, ""]],
            "rooms": [["room", "capacity", "equipment"], ["L1", 30, "lab"]],
            "time_grid": [["day", "slot", "label"], ["Fri", 0, "12:40-13:30"], ["Fri", 2, "14:40-15:30"]],
            "instructor_preferences": [["instructor", "day", "slot", "penalty"], ["T1", "Fri", 2, 2000]],
            "common_hours": [["day", "slot"], ["Fri", 0]],
            "fixed_times": [["course", "section", "session", "day", "start_slot"], ["C1", "A", 0, "Fri", 2]],
            "academic_blocks": [["block", "course"]],
            "instructor_unavailability": [["instructor", "day", "slot"]]
        }
        for name, rows in self.files.items():
            self.write(self.folder / (name + ".csv"), rows)
        for name, value in [("DATA", self.folder), ("RESULTS", self.results)]:
            setting = patch.object(model, name, value)
            setting.start()
            self.addCleanup(setting.stop)

    @staticmethod
    def write(path, rows):
        with path.open("w", newline="", encoding="utf-8") as stream:
            csv.writer(stream).writerows(rows)

    def test_partial_schedule_and_corrupted_exports(self):
        with redirect_stdout(StringIO()):
            rows, missing, _ = model.report(*model.solve(), "unplaced")
        self.assertEqual(missing, ["C2-B"])
        self.assertEqual(rows[0][5:7], ["14:40", "15:30"])
        self.assertEqual(validate.check(self.folder, self.results), [])
        timetable = self.results / "timetable.csv"
        with timetable.open(encoding="utf-8", newline="") as stream:
            header, row = list(csv.reader(stream))
        corruptions = [
            [], [row, row], [row[:3] + ["another teacher"] + row[4:]],
            [row[:5] + ["14:00"] + row[6:]], [row[:6] + ["15:29"] + row[7:]],
            [row[:10] + ["1", "29"]]
        ]
        for data in corruptions:
            with self.subTest(data=data):
                self.write(timetable, [header, *data])
                self.assertTrue(validate.check(self.folder, self.results))

    def test_no_solution_stops_before_reporting(self):
        with self.assertRaisesRegex(SystemExit, "No feasible timetable"):
            # Stub a solver timeout without depending on machine speed.
            with patch.object(model.pulp.LpProblem, "solve", return_value=NoIncumbent()):
                model.solve()
        self.assertFalse(self.results.exists())

    def test_missing_grid_slot_and_size_limit(self):
        data = model.load()
        data["fixed"].clear()
        data["common"].clear()
        options = model.build_allowed(data, False)
        self.assertEqual(options["C1-A", 0], [("Fri", 0, "L1"), ("Fri", 2, "L1")])
        with self.assertRaisesRegex(SystemExit, "placement variables"):
            model.build_allowed(data, False, limit=1)


class NoIncumbent:
    has_solution = False


if __name__ == "__main__":
    unittest.main()
