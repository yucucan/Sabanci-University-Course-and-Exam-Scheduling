"""Tests for the team model (model/comet_sighted.py) inside the website: the team workbook
import, the university room list import and the team model course engine."""

import base64
import contextlib
import io
import os
import sys
import tempfile
import unittest

import pandas as pd
from openpyxl import Workbook

from run_job import process
from semester_check import verify_courses

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "model"))
import comet_sighted as M  # noqa: E402
from real_rooms import real_rooms  # noqa: E402

KEYS = (
    "campuses buildings faculties departments buildingScores classroomTypes courseTypes timeStructure "
    "campusTravel buildingTravel campusBuildingTravel instructors classrooms courses standardRules orderRules "
    "exams examWindows hardConstraints softConstraints"
).split()


def book(sheets):
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for row in rows:
            ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return base64.b64encode(out.getvalue()).decode()


def team_sheets():
    return {
        "time_grid": [["slot", "start"], [0, "08:40"], [1, "09:40"], [2, "10:40"], [3, "11:40"]],
        "rooms": [["room", "capacity", "equipment", "building"], ["R1", 50, "none", "FENS"], ["L1", 30, "lab", "FENS"]],
        "sections": [
            ["section", "course", "type", "instructor", "distribution", "enrollment", "room_req", "faculty"],
            ["C1-0", "C1", "lecture", "ins1", "2+1", 40, "none", "FENS"],
            ["C1-L1", "C1", "lab", "ins2", "2", 25, "lab", "FENS"],
            ["C2-0", "C2", "lecture", "ins1", "2", 45, "none", "FENS"],
        ],
        "academic_blocks": [["block", "course"], ["B1", "C1"], ["B1", "C2"]],
        "block_enrollment": [["block", "section", "students"], ["B1", "C1-0", 30], ["B1", "C2-0", 30]],
        "fixed_times": [["section", "meeting", "day", "slot"], ["C2-0", 1, "Wed", 1]],
    }


def imported(sheets):
    result = process(dict(kind="import", state={k: [] for k in KEYS}, settings={}, upload=book(sheets)))
    return result["candidate"]


def meetings(state):
    out = []
    for course in state["courses"]:
        for s in course["sections"] + course["labs"]:
            for m in [s] + s.get("additionalMeetings", []):
                if m.get("day"):
                    out.append((s["name"], m["day"], m["start"], m["end"], m["classroom"]))
    return out


class TeamModelTests(unittest.TestCase):
    def test_team_workbook_import(self):
        state = imported(team_sheets())
        by_code = {c["code"]: c for c in state["courses"]}
        self.assertEqual(sorted(by_code), ["C1", "C2"])
        c1 = by_code["C1"]
        self.assertEqual([s["name"] for s in c1["sections"]], ["C1-0"])
        self.assertEqual([s["name"] for s in c1["labs"]], ["C1-L1"])
        self.assertEqual(c1["labs"][0]["equipment"], "lab")
        self.assertEqual(c1["sections"][0]["pattern"], "2+1")
        tables = state["modelInputs"]["course"]["tables"]
        self.assertEqual(len(tables["block_enrollment"]), 2)
        self.assertEqual(tables["fixed_times"], [dict(section="C2-0", part=0, day="Wed", start_slot=1)])
        self.assertEqual(len(tables["time_grid"]), 20)  # 4 slots x Mon..Fri
        self.assertEqual(tables["time_grid"][0]["label"], "08:40-09:30")

    def test_team_workbook_rejects_bad_sheets(self):
        bad = team_sheets()
        bad["block_enrollment"] = [["section_a", "section_b", "students"], ["C1-0", "C2-0", 30]]
        with self.assertRaisesRegex(ValueError, "block_enrollment row 1: missing columns"):
            imported(bad)
        bad = team_sheets()
        bad["sections"][1][2] = "seminar"
        with self.assertRaisesRegex(ValueError, "type 'seminar'"):
            imported(bad)
        bad = team_sheets()
        bad["time_grid"] = [["slot", "start"], [0, "08:40"], [2, "09:40"]]
        with self.assertRaisesRegex(ValueError, "without gaps"):
            imported(bad)

    def test_university_room_list_import(self):
        state = imported(team_sheets())
        rooms = book(
            {
                "Sheet1": [
                    ["BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"],
                    ["FENS", "G032", "Classroom", 60],
                    ["FENS", "L045", "Laboratory", 30],
                ]
            }
        )
        result = process(dict(kind="import", state=state, settings={}, upload=rooms))
        self.assertEqual(result["metrics"]["added"], 2)
        self.assertIn("R1", " ".join(result["findings"]))  # rooms missing from the list are reported
        rooms_by_code = {r["code"]: r for r in result["candidate"]["classrooms"]}
        self.assertEqual(rooms_by_code["FENS G032"]["capacity"], 60)
        self.assertEqual(rooms_by_code["FENS L045"]["equipment"], "lab")
        again = process(dict(kind="import", state=result["candidate"], settings={}, upload=rooms))
        self.assertEqual(again["metrics"]["changed"], 0)

    def _require_gurobi_env(self):
        import gurobipy as gp

        try:
            M.gurobi_env()
        except gp.GurobiError as err:
            self.skipTest(f"Gurobi environment unavailable on host: {err}")

    def test_team_engine_places_everything_and_passes_the_website_checker(self):
        self._require_gurobi_env()
        state = imported(team_sheets())
        result = process(dict(kind="courses", state=state, settings={"engine": "team", "seconds": 60}))
        self.assertEqual(result["metrics"]["unplaced"], 0)
        self.assertEqual(result["metrics"]["hardViolations"], 0)
        team = result["teamModel"]
        self.assertEqual(team["modelErrors"], [])
        self.assertTrue(team["blocksFeasible"])
        self.assertEqual(team["leftOut"], [])
        self.assertEqual(team["keptFromBuiltin"], [])
        self.assertEqual(verify_courses(result["candidate"]), [])
        placed = meetings(result["candidate"])
        self.assertEqual(len(placed), 4)
        self.assertIn(("C2-0", "WEDNESDAY", "09:40", "11:30", "R1"), placed)  # fixed time kept
        lab = [m for m in placed if m[0] == "C1-L1"][0]
        self.assertEqual(lab[4], "L1")  # lab needs a lab room
        lectures = {(m[1], m[2]) for m in placed if m[0] != "C1-L1"}
        self.assertEqual(len(lectures), 3)  # ins1 never teaches two meetings at once

    def test_model_data_validation_collects_problems(self):
        sheets = {name: pd.DataFrame(rows[1:], columns=rows[0]) for name, rows in team_sheets().items()}
        D = M.prepare_data(sheets)
        self.assertEqual(sorted(D["S"]), ["C1-0", "C1-L1", "C2-0"])
        sheets["sections"].loc[0, "distribution"] = "2+x"
        sheets["sections"].loc[1, "instructor"] = None
        sheets["fixed_times"].loc[0, "section"] = "NOPE"
        with self.assertRaises(ValueError) as err, contextlib.redirect_stdout(io.StringIO()):
            M.prepare_data(sheets)
        text = str(err.exception)
        for part in ("C1-0", "C1-L1", "NOPE"):
            self.assertIn(part, text)

    def test_precheck_finds_too_few_room_hours(self):
        sheets = {name: pd.DataFrame(rows[1:], columns=rows[0]) for name, rows in team_sheets().items()}
        labs = pd.DataFrame(
            [(f"C1-L{i}", "C1", "lab", f"ta{i}", "2+2", 20, "lab", "FENS") for i in range(2, 7)],
            columns=sheets["sections"].columns,
        )
        sheets["sections"] = pd.concat([sheets["sections"], labs], ignore_index=True)
        M.MAX_ROOM_CLASSES = None
        D = M.prepare_data(sheets)
        # 6 lab sections x 4 hours = 24 hours, but the single lab room has 4 slots x 5 days = 20
        with self.assertRaisesRegex(ValueError, "Derslik saati yetmiyor: yalnızca L1"), contextlib.redirect_stdout(io.StringIO()):
            M.precheck(D, M.allowed_starts(D))

    def test_too_few_room_hours_leaves_out_only_what_does_not_fit(self):
        from team_model import drop_impossible

        sheets = {name: pd.DataFrame(rows[1:], columns=rows[0]) for name, rows in team_sheets().items()}
        labs = pd.DataFrame(
            [(f"C1-L{i}", "C1", "lab", f"ta{i}", "2+2", 20, "lab", "FENS") for i in range(2, 7)],
            columns=sheets["sections"].columns,
        )
        sheets["sections"] = pd.concat([sheets["sections"], labs], ignore_index=True)
        M.MAX_ROOM_CLASSES = None
        with contextlib.redirect_stdout(io.StringIO()):
            D = M.prepare_data(sheets)
        unplaced = {}
        drop_impossible(D, unplaced)
        # 6 lab sections need 2 + 5 x 4 = 22 hours; the lab has 20, so one 4-hour lab goes
        self.assertEqual(len(unplaced), 1)
        self.assertIn("Not enough room hours", next(iter(unplaced.values())))
        sheets["sections"] = sheets["sections"][~sheets["sections"]["section"].isin(unplaced)]
        with contextlib.redirect_stdout(io.StringIO()):
            D = M.prepare_data(sheets)
            M.precheck(D, M.allowed_starts(D))

    def test_overloaded_coordinator_keeps_only_what_fits_in_one_week(self):
        from team_model import drop_impossible

        sheets = {name: pd.DataFrame(rows[1:], columns=rows[0]) for name, rows in team_sheets().items()}
        extra = pd.DataFrame(
            [(f"C3-{i}", "C3", "lecture", "coord", "3", 30, "none", "FENS") for i in range(7)],
            columns=sheets["sections"].columns,
        )
        sheets["sections"] = pd.concat([sheets["sections"], extra], ignore_index=True)
        with contextlib.redirect_stdout(io.StringIO()):
            D = M.prepare_data(sheets)
        unplaced = {}
        drop_impossible(D, unplaced)
        # 7 x 3 hours = 21 > 20 free hours, and a 4-slot day holds one 3-hour meeting: 5 fit
        self.assertEqual(sorted(unplaced), ["C3-5", "C3-6"])
        self.assertIn("coord is listed on 21 teaching hours", unplaced["C3-5"])

    def test_team_engine_keeps_builtin_weekend_placement_it_cannot_plan(self):
        self._require_gurobi_env()
        # One person teaches six 3-hour sections; a 4-slot day holds one, so Monday to
        # Friday holds five. The built-in search may also use Saturday; the team model plans
        # weekdays only, and the sixth section keeps the built-in search's Saturday time.
        sheets = team_sheets()
        sheets["rooms"].append(["R2", 50, "none", "FENS"])
        sheets["sections"] += [[f"C3-{i}", "C3", "lecture", "coord", "3", 45, "none", "FENS"] for i in range(6)]
        state = imported(sheets)
        state["timeStructure"] += [dict(s, day="Saturday") for s in state["timeStructure"] if s["day"] == "Monday"]
        result = process(dict(kind="courses", state=state, settings={"engine": "team", "seconds": 60}))
        self.assertEqual(result["metrics"]["unplaced"], 0)
        self.assertEqual(result["metrics"]["hardViolations"], 0)
        self.assertEqual(verify_courses(result["candidate"]), [])
        weekend = [m for m in meetings(result["candidate"]) if m[1] == "SATURDAY"]
        self.assertEqual([m[0][:3] for m in weekend], ["C3-"])
        self.assertTrue(any("keep the built-in search's time and room" in f for f in result["findings"]))
        self.assertEqual(result["teamModel"]["keptFromBuiltin"], [m[0] for m in weekend])
        self.assertEqual(result["teamModel"]["leftOut"], [])

    def test_real_room_list_conversion(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "rooms.xlsx")
            pd.DataFrame(
                [("FENS", "G032", "Classroom", 60), ("FENS", "L045", "Laboratory", 30), ("FASS", "1099", "TEAL Classroom", 40)],
                columns=["BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"],
            ).to_excel(path, index=False)
            rooms = real_rooms(path)
            self.assertEqual(list(rooms["room"]), ["FENS G032", "FENS L045", "FASS 1099"])
            self.assertEqual(list(rooms["equipment"]), ["none", "lab", "teal"])
            pd.DataFrame(
                [("FENS", "G032", "Classroom", 60), ("FENS", "G032", "Classroom", 0)],
                columns=["BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"],
            ).to_excel(path, index=False)
            with self.assertRaisesRegex(ValueError, "kapasite"):
                real_rooms(path)

    def test_unusable_gurobi_licence_stops_with_a_clear_error(self):
        # Gurobi is the only solver: an expired or broken gurobi.lic stops the run and says so.
        with tempfile.TemporaryDirectory() as tmp:
            bad = os.path.join(tmp, "gurobi.lic")
            with open(bad, "w") as f:
                f.write("TYPE=EXPIRED\n")
            before_env, before_file = M._ENV, os.environ.get("GRB_LICENSE_FILE")
            os.environ["GRB_LICENSE_FILE"] = bad
            M._ENV = None
            try:
                with self.assertRaisesRegex(RuntimeError, "Gurobi lisansı kullanılamadı"):
                    M.gurobi_env()
            finally:
                M._ENV = before_env
                if before_file is None:
                    os.environ.pop("GRB_LICENSE_FILE", None)
                else:
                    os.environ["GRB_LICENSE_FILE"] = before_file

    def test_build_tables_leaves_out_off_blocks_and_sends_soft_blocks_with_weights(self):
        from team_model import build_tables

        state = imported(team_sheets())
        sheets_default = build_tables(state, {})[0]
        self.assertIn("B1", set(sheets_default["academic_blocks"]["block"]))
        self.assertIn("B1", set(sheets_default["block_enrollment"]["block"]))
        self.assertTrue(sheets_default["soft_blocks"].empty)

        state["modelInputs"]["course"]["blockPolicies"] = {"B1": "Off"}
        sheets_off = build_tables(state, {})[0]
        self.assertNotIn("B1", set(sheets_off["academic_blocks"]["block"]))
        self.assertNotIn("B1", set(sheets_off["block_enrollment"]["block"]))

        state["modelInputs"]["course"]["blockPolicies"] = {"B1": "Soft (Weighted)"}
        state["modelInputs"]["course"]["blockWeights"] = {"B1": 80}
        sheets_soft = build_tables(state, {})[0]
        self.assertIn("B1", set(sheets_soft["academic_blocks"]["block"]))
        self.assertEqual(sheets_soft["soft_blocks"].to_dict("records"), [dict(block="B1", weight=80)])

    def test_real_names_are_split_and_get_a_plain_address(self):
        sheets = team_sheets()
        sheets["sections"][1][3], sheets["sections"][2][3], sheets["sections"][3][3] = "Işıl Örnek", "Isil Ornek", "Işıl  Örnek"
        people = imported(sheets)["instructors"]
        self.assertEqual([(p["name"], p["surname"], p["email"]) for p in people], [
            ("Işıl", "Örnek", "isil.ornek@import.invalid"), ("Isil", "Ornek", "isil.ornek.2@import.invalid"),
        ])

    def test_clash_weights_become_weighted_pairs(self):
        from team_model import build_tables

        state = imported(team_sheets())
        state["modelInputs"]["course"]["clashWeights"] = [
            {"courseA": "C1", "courseB": "C2", "weight": 70},
            {"courseA": "C2", "courseB": "C1", "weight": 40},
            {"courseA": "C1", "courseB": "GONE", "weight": 90},
        ]
        sheets = build_tables(state, {})[0]
        self.assertEqual(sheets["soft_blocks"].to_dict("records"), [{"block": "CLASH C1 C2", "weight": 70}])
        pair = sheets["academic_blocks"].query("block == 'CLASH C1 C2'")
        self.assertEqual(sorted(pair["course"]), ["C1", "C2"])
        result = process(dict(kind="courses", state=state, settings={"engine": "team", "seconds": 20}))
        self.assertEqual(result["metrics"]["unplaced"], 0)

    def test_soft_block_allows_a_penalised_overlap(self):
        # C1 and C2 are single-section courses in block B1, fixed at the same time. As a hard
        # block (two lecture rooms) that cannot be placed; as a Soft (Weighted) block both are placed and the
        # overlap is counted.
        sheets = team_sheets()
        sheets["sections"][3][3] = "ins3"
        sheets["fixed_times"].append(["C1-0", 1, "Wed", 1])
        sheets["rooms"].append(["R2", 50, "none", "FENS"])
        state = imported(sheets)
        state["modelInputs"]["course"]["blockPolicies"] = {"B1": "Soft (Weighted)"}
        result = process(dict(kind="courses", state=state, settings={"engine": "team", "seconds": 60}))
        self.assertEqual(result["metrics"]["unplaced"], 0)
        self.assertGreaterEqual(result["teamModel"]["soft"]["soft_block_slots"], 1)
        self.assertEqual(verify_courses(result["candidate"], {}), [])

        # As a hard block the model must place every section, so it reports that no timetable
        # exists and names the conflicting rules (IIS) instead of leaving a section out.
        hard = imported(sheets)
        with self.assertRaisesRegex(ValueError, r"çözümsüz.*block\[B1"):
            process(dict(kind="courses", state=hard, settings={"engine": "team", "seconds": 60}))

if __name__ == "__main__":
    unittest.main()
