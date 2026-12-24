"""Property tests: random semesters through both checkers, both engines and the exam search.

    .venv/Scripts/python -m unittest discover -s verification        the same examples every time
    FUZZ_EXAMPLES=2000 .venv/Scripts/python -m unittest test_fuzz     a search for new failures

Hypothesis shrinks each failure to a minimal semester and prints it. Such a semester becomes a
named regression test (FuzzFindings in test_verification.py); this file only searches.
"""

import os
import unittest
from copy import deepcopy
from itertools import combinations
from unittest import mock

from hypothesis import HealthCheck, assume, given, note, settings, strategies as st

from test_verification import SITE, check_kept, check_workspace, process, verify_courses, workbook, workspace  # noqa: F401  (sets the import path)
import comet_sighted as M
from exam_checker import check_exams, plan_problems
from fuzzing import WEEK, books, exam_books, exam_semesters, refusal, semesters
from semester_check import verify_exams

PLACE = ("date", "day", "start", "end", "classroom")
MORE = int(os.environ.get("FUZZ_EXAMPLES", 0))


def examples(usual, share=1.0):
    """`usual` fixed examples in a normal test run; FUZZ_EXAMPLES random ones (times `share`) in a search."""
    return settings(max_examples=max(1, int(MORE * share)) if MORE else usual, derandomize=not MORE, database=None, deadline=None,
                    suppress_health_check=list(HealthCheck))


def alone(state, rows, most):
    """The semester as it is, then with only one, two, ... `most` of these classes or exams placed: in a
    semester with several faults, a rule that only one of the checkers knows would not show."""
    yield state
    spots = [({k: r[k] for k in PLACE if k in r}, r.get("additionalMeetings"), r.get("extraRooms"), r.get("roomDetails")) for r in rows]
    for size in range(1, most + 1):
        for chosen in combinations(range(len(rows)), size):
            for i, r in enumerate(rows):
                if i not in chosen:
                    r.update({k: "" for k in PLACE if k in r})
                    r.update({k: [] for k in ("additionalMeetings", "extraRooms", "roomDetails") if k in r})
            yield state
            for r, (place, meetings, rooms, details) in zip(rows, spots):
                r.update(place)
                r.update({k: v for k, v in (("additionalMeetings", meetings), ("extraRooms", rooms), ("roomDetails", details)) if v is not None})


class Fuzz(unittest.TestCase):
    maxDiff = None

    def run_and_judge(self, state, kind="courses", **chosen):
        result = process(dict(kind=kind, state=deepcopy(state), settings=chosen))
        after, claimed = result["candidate"], result["metrics"]
        note(f"placed {claimed['placed']}, findings {result['findings'][:3]}")
        self.assertEqual(refusal(after), "", "the website cannot store the result")
        broken = check_exams(state, after, chosen, claimed) if kind == "exams" else \
            check_workspace(state, after, claimed=claimed, site_settings="relaxations" in chosen,
                            team=chosen["engine"] == "team" and "keep" not in chosen)
        if "keep" in chosen:  # a class that waits for a person keeps the place it had, with the faults it had
            waiting = tuple(r["name"] + " " for c in state["courses"] for r in c["sections"] + c["labs"]
                            if not (r["instructor"] or r["teachingAssistant"] or r["learningAssistant"]))
            known = check_workspace(state, state)
            broken = [b for b in broken if b not in known or not b.split("] ", 1)[1].startswith(waiting)]
        self.assertEqual((broken, result["violations"]), ([], []))
        return result

    @examples(600)
    @given(semesters(placed=True), st.booleans())
    def test_both_checkers_agree_on_any_timetable(self, state, site):
        placed = [r for c in state["courses"] for r in c["sections"] + c["labs"]]
        for part in alone(state, placed, 2):
            ours = check_workspace(part, part, site_settings=site)
            theirs = verify_courses(part, SITE if site else {}, part)
            self.assertEqual(bool(ours), bool(theirs), (ours, theirs))

    @examples(600)
    @given(exam_semesters(placed=True))
    def test_both_checkers_agree_on_any_exam_plan(self, state):
        for part in alone(state, state["exams"], 3):
            ours, theirs = plan_problems(part, {}), verify_exams(part, {})
            self.assertEqual(bool(ours), bool(theirs), (ours, theirs))

    @examples(150, 0.2)
    @given(semesters(), st.sampled_from(({}, SITE)))
    def test_the_team_model_gives_a_valid_timetable(self, state, chosen):
        self.run_and_judge(state, engine="team", leaveOut=True, seconds=10, **chosen)

    @examples(300, 0.2)
    @given(semesters(), st.sampled_from(({}, SITE)))
    def test_the_starting_plan_alone_is_valid(self, state, chosen):
        """The solver finds nothing in its time. Then the plan it was to start from is the result, and no solver mends it."""
        stage1, solve = M.solve_stage1, M.solve

        def without_solver(D):
            M.solve = lambda *a, **k: M.Solution("highs", M.GRB.TIME_LIMIT)
            try:
                return stage1(D)
            finally:
                M.solve = solve

        with mock.patch.object(M, "solve_stage1", without_solver):
            self.run_and_judge(state, engine="team", leaveOut=True, seconds=10, **chosen)

    @examples(100, 0.1)
    @given(semesters(), st.sampled_from(({}, SITE)))
    def test_the_built_in_search_gives_a_valid_timetable(self, state, chosen):
        self.run_and_judge(state, engine="builtin", seconds=1, **chosen)

    @examples(100, 0.1)
    @given(semesters(days=WEEK[:5]), st.sampled_from(({}, SITE)))
    def test_the_team_model_places_at_least_what_the_built_in_search_places(self, state, chosen):
        quick = self.run_and_judge(state, engine="builtin", seconds=1, **chosen)
        team = self.run_and_judge(state, engine="team", leaveOut=True, seconds=10, **chosen)
        self.assertGreaterEqual(team["metrics"]["placed"], quick["metrics"]["placed"])

    @examples(100, 0.2)
    @given(semesters(), st.sampled_from(("fill", "fix")))
    def test_a_run_that_keeps_the_timetable_keeps_it(self, state, keep):
        result = self.run_and_judge(state, engine="team", leaveOut=True, seconds=20, keep=keep, **SITE)
        if keep == "fill" and not check_workspace(state, state, site_settings=True):
            self.assertEqual(check_kept(state, result["candidate"]), [])

    @examples(150, 0.2)
    @given(exam_semesters(), st.booleans(), st.booleans())
    def test_exam_runs_give_a_valid_plan(self, state, reschedule, classes):
        self.run_and_judge(state, "exams", seconds=1, reschedule=reschedule, avoidTeaching=classes)

    @examples(400)
    @given(books())
    def test_any_workbook_is_read_or_refused_with_a_reason(self, tables):
        self.read_or_refuse(tables)

    @examples(400, 0.5)
    @given(exam_books())
    def test_any_exam_workbook_is_read_or_refused_with_a_reason(self, tables):
        self.read_or_refuse(tables)

    def read_or_refuse(self, tables):
        assume(tables)
        job = dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables))
        try:
            after = process(job)["candidate"]
        except ValueError as e:
            message = str(e)
            self.assertRegex(message, r"^[^\n]{8,400}$")
            self.assertNotRegex(message, r"NoneType|invalid literal|could not convert|not in list|isoformat|not enough values|too many values|out of range|object|Traceback", "a message for programmers")
            return
        self.assertEqual(refusal(after), "", "the website cannot store what was read")
        twice = process(dict(job, state=deepcopy(after)))
        self.assertEqual(twice["metrics"]["changed"], 0, "the same file again changes nothing")


if __name__ == "__main__":
    unittest.main()
