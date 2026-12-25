"""The configuration file and what the model does with numbers other than Sabancı's."""

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
import unittest.mock
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

import university as U  # noqa: E402
from independent.checker import check_courses  # noqa: E402
from run_job import process  # noqa: E402
from run_synthetic import workbook  # noqa: E402
from synthetic import room, sec, web, workspace  # noqa: E402


def term(days, starts, rooms, rows, length=50, **more):
    state = workspace(1, rooms, rows, days=())
    clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    state["timeStructure"] = [dict(day=d, start=clock(s), end=clock(s + length)) for d in days for s in starts]
    state.update(more)
    return state


def solve(state, seconds=5):
    with contextlib.redirect_stdout(io.StringIO()):
        return process(dict(kind="courses", state=deepcopy(state), settings=dict(seconds=seconds, engine="team", leaveOut=True)))


class ConfigurationFile(unittest.TestCase):
    def test_the_installed_file_has_no_errors(self):
        self.assertEqual(U.problems(json.loads(U.FILE.read_text(encoding="utf-8"))), [])

    def test_every_kind_of_mistake_is_named(self):
        good = json.loads(U.FILE.read_text(encoding="utf-8"))
        wrong = [
            ([], "must be an object"),
            (dict(good, nme="x"), "nme: unknown setting"),
            (dict(good, name=" "), "name must be a text"),
            (dict(good, campus=3), "campus must be a text"),
            (dict(good, days=[]), "days must list"),
            (dict(good, days=["Pazartesi"]), "days must list"),
            (dict(good, days=["Monday", "Monday"]), "names a day twice"),
            (dict(good, days=["Tuesday", "Monday", "Friday"]), "order of the week"),
            (dict(good, rules=[]), "rules must be an object"),
            (dict(good, rules=dict(block=3)), "rules.block: unknown rule"),
            (dict(good, rules=dict(block_minutes=True)), "rules.block_minutes must be a whole number"),
            (dict(good, rules=dict(exams_per_group_per_day=0)), "rules.exams_per_group_per_day must be"),
            (dict(good, rules=dict(morning_until="25:00")), "rules.morning_until is not a time"),
            (dict(good, rules=dict(block_minutes=30, max_break_minutes=30)), "must be less than block_minutes"),
            (dict(good, slots=dict(first="08:40")), "slots needs first"),
            (dict(good, slots=dict(first="8.40", count=1, minutes=50)), "slots.first is not a time"),
            (dict(good, slots=dict(first="08:40", count=0, minutes=50)), "slots.count must be"),
            (dict(good, slots=dict(first="08:40", count=2, minutes=70)), "must not be more than rules.block_minutes"),
            (dict(good, slots=dict(first="20:40", count=5, minutes=50)), "past midnight"),
            (dict(good, protected=[dict(day="Friday")]), "protected[0] needs day"),
            (dict(good, protected=[dict(day="Friday", start="14:00", end="13:00")]), "ends before it starts"),
            (dict(good, weights=dict(rooms={})), "weights may have"),
            (dict(good, weights=dict(courses=dict(split=-1))), "weights.courses.split must be"),
            (dict(good, weights=dict(courses=dict(split=float("nan")))), "weights.courses.split must be"),
            (dict(good, faculties=dict(A="CS")), "faculties must list"),
            (dict(good, faculties=dict(A=["CS"], B=["CS"])), "CS is in A and in B"),
        ]
        for config, text in wrong:
            with self.subTest(text=text):
                self.assertIn(text, "; ".join(U.problems(config)))

    def test_another_file_takes_effect_and_a_bad_one_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "other.json")
            old = os.environ.get("UNIVERSITY_CONFIG")
            os.environ["UNIVERSITY_CONFIG"] = path
            try:
                with self.assertRaisesRegex(ValueError, "cannot be read"):
                    U.config()
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(dict(name="Другой", days=["Sunday", "Monday"], rules=dict(block_minutes=90)), f)
                u = U.university()
                self.assertEqual((u.name, u.campus, u.days, u.block, u.pause), ("Другой", "Другой", ("SUNDAY", "MONDAY"), 90, 10))
                self.assertLess(u.order("SUNDAY"), u.order("MONDAY"))
            finally:
                os.environ.pop("UNIVERSITY_CONFIG")
                if old is not None:
                    os.environ["UNIVERSITY_CONFIG"] = old

    def test_a_semester_keeps_its_own_rules(self):
        state = dict(modelInputs=dict(university=dict(name="Own", rules=dict(block_minutes=45))))
        self.assertEqual((U.university(state).name, U.university(state).block, U.university(state).pause), ("Own", 45, 10))
        U.stamp(state)
        self.assertEqual(state["modelInputs"]["university"]["name"], "Own")
        with self.assertRaisesRegex(ValueError, "rules of this semester"):
            U.university(dict(modelInputs=dict(university=dict(days=["x"]))))


class OtherUniversities(unittest.TestCase):
    def test_the_team_model_plans_the_way_between_two_campuses(self):
        # One day of four slots 10 minutes apart, campuses 30 minutes apart, one room on each. Ann has two classes
        # at Q and one at P, Bob one at Q. All fit only if Ann has a free slot on her way. Without the travel rule
        # in the model its timetable had none, and one class was then taken out again.
        rooms = [dict(room("P 1", 40), web=dict(campus="P", type="A")), dict(room("Q 1", 40), web=dict(campus="Q", type="B"))]
        rows = [web(sec(f"X {i}.1", f"X {i}", "lecture", who, 10, "none", "1"), preferredClassroomType=kind)
                for i, (who, kind) in enumerate((("Ann", "B"), ("Ann", "A"), ("Bob", "B"), ("Ann", "B")))]
        state = term(("Monday",), (520, 580, 640, 700), rooms, rows, campuses=[dict(name="P"), dict(name="Q")],
                     classroomTypes=[dict(name="A"), dict(name="B")], campusTravel=[{"from": "P", "to": "Q", "minutes": 30}])
        out = solve(state)
        self.assertEqual(out["metrics"]["placed"], 4, out["findings"])
        self.assertFalse([f for f in out["findings"] if "broke a website rule" in f], out["findings"])
        self.assertEqual(check_courses(state, out["candidate"], engine="team"), [])

    def test_a_workbook_is_imported_and_planned_with_the_numbers_of_the_file(self):
        # Two 75-minute hours a day, 90 minutes apart, in a week of Sunday and Monday, one room.
        config = dict(name="Elsewhere", campus="North", days=["Sunday", "Monday"], slots=dict(first="08:00", count=2, minutes=75),
                      rules=dict(block_minutes=90, max_break_minutes=15), faculties=dict(Letters=["ENGL"]))
        tables = dict(time_grid=[dict(slot=0, start="08:00"), dict(slot=1, start="09:30")], rooms=[room("R1", 40)],
                      sections=[sec("ENGL 1-1", "ENGL 1", dist="2", faculty=""), sec("ENGL 2-1", "ENGL 2", dist="1", faculty="")])
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "elsewhere.json")
            with open(path, "w", encoding="utf-8") as f:
                json.dump(config, f)
            with unittest.mock.patch.dict(os.environ, UNIVERSITY_CONFIG=path):
                state = process(dict(kind="import", state=workspace(0, [], []), upload=workbook(tables), settings={}))["candidate"]
        # From here on the semester carries its own rules, whatever the installation's file says.
        self.assertEqual(state["modelInputs"]["university"], {k: config[k] for k in ("name", "campus", "days", "rules")})
        self.assertEqual({(s["day"], s["start"], s["end"]) for s in state["timeStructure"]},
                         {(d, a, b) for d in ("Sunday", "Monday") for a, b in (("08:00", "09:15"), ("09:30", "10:45"))})
        self.assertEqual([d["faculty"] for d in state["departments"]], ["Letters"])
        self.assertEqual({r["campus"] for r in state["classrooms"]}, {"North"})
        out = solve(state)
        rows = [r for c in out["candidate"]["courses"] for r in c["sections"]]
        self.assertEqual((rows[0]["start"], rows[0]["end"]), ("08:00", "10:45"), out["findings"])
        self.assertEqual(out["metrics"]["unplaced"], 0, out["findings"])
        self.assertNotEqual(rows[0]["day"], rows[1]["day"])
        self.assertEqual(check_courses(state, out["candidate"], engine="team"), [])

    def test_a_discussion_may_come_before_the_lecture(self):
        # Rule C22 orders labs and recitations only. An import stores a discussion as a recitation whose
        # sourceType is "discussion", and that one was held to the rule.
        from team_model import order_broken

        at = lambda day: dict(day=day, start="08:40", end="09:30", classroom="R1")
        for kind, late in (("discussion", set()), ("recitation", {"X 1.R starts before a lecture of its course"})):
            state = term(("Monday", "Tuesday"), (520,), [room("R1", 40)], [web(sec("X 1.1", "X 1"), **at("TUESDAY")), web(sec("X 1.R", "X 1", kind), **at("MONDAY"))],
                         modelInputs=dict(course=dict(tables=dict(order_required=[dict(course="X 1")]))))
            self.assertEqual(order_broken(state), late)


if __name__ == "__main__":
    unittest.main()
