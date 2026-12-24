"""One exam is planned around fixed ones, and every other place it could have had is tried.

The planner must have found the cheapest one. The rules come from the independent checker and the costs from the
independent evaluator, so a wrong condition or a forgotten cost in the search shows here.
"""

import os
import random
import sys
import time
import unittest
from copy import deepcopy
from itertools import combinations

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

from independent.checker import check_exams  # noqa: E402
from independent.evaluator import exam_objective  # noqa: E402
from run_job import process  # noqa: E402
from same_exams import clock, semester  # noqa: E402

NOWHERE = dict(date="", start="", end="", classroom="", extraRooms=[], roomDetails=[])
at = lambda text: int(text[:2]) * 60 + int(text[3:])


def one_left(seed):
    """(semester in which only one exam waits for a place, that exam's number, settings), or None."""
    state, settings = semester(seed)
    r = random.Random(seed)
    del state["classrooms"][3:]
    state["examWindows"] = r.sample(state["examWindows"], min(len(state["examWindows"]), 12))
    for e in state["exams"]:
        e.update(NOWHERE)
        e["demand"] = min(e["demand"], max(x["capacity"] for x in state["classrooms"]))
    settings = dict(settings, seconds=20, reschedule=False, examType=None, weights={k: r.choice((0, 0.5, 3, 40)) for k in r.sample(COSTS, 3)})
    for c in state["courses"]:
        for s in c["sections"]:
            if s["classroom"] and s["classroom"] not in {x["code"] for x in state["classrooms"]}:
                s.update(day="", start="", end="", classroom="")
    begun = time.monotonic()
    state = process(dict(kind="exams", state=state, settings=settings))["candidate"]
    # The search stops when moves no longer help (usually within a second). A cost that is counted in one place
    # and not in another lets it "improve" for ever.
    if time.monotonic() - begun > settings["seconds"] * 0.8:
        raise AssertionError(f"seed {seed}: the search used up its time")
    state["exams"] = [e for e in state["exams"] if e["date"]]
    if not state["exams"] or check_exams(state, state, settings):
        return None
    i = r.randrange(len(state["exams"]))
    state["exams"][i].update(NOWHERE)
    return state, i, settings


COSTS = ("same_day", "next_day", "back_to_back", "grading", "same_week", "week_load", "missed_class", "room", "empty_seats", "crowding", "wrong_type")


def places(state, e):
    """Every date, hour and set of rooms the planner may look at."""
    rooms = [x["code"] for x in state["classrooms"]]
    for w in state["examWindows"]:
        if w["type"] != e["type"]:
            continue
        starts = range(at(w["start"]), at(w["end"]) - e["duration"] + 1, 60 if e["type"] == "Midterm" else 15)
        for start in starts[:1] if w.get("workbookPeriod") else starts:
            for n in range(1, len(rooms) + 1):
                for some in combinations(rooms, n):
                    yield dict(date=w["date"], start=clock(start), end=clock(start + e["duration"]), classroom=some[0], extraRooms=list(some[1:]), roomDetails=[])


class OneExam(unittest.TestCase):
    def test_no_other_place_is_cheaper(self):
        looked = 0
        first, last = map(int, os.environ.get("ONE_EXAM_SEEDS", "0-25").split("-"))
        for seed in (*range(first, last), 27, 33, 45, 109, 191):  # 109: a room of the wrong type was cheaper, but the search did not look at the weight; the others: planted faults that the first 25 do not show
            built = one_left(seed)
            if not built:
                continue
            state, i, settings = built
            after = process(dict(kind="exams", state=deepcopy(state), settings=settings))["candidate"]
            with self.subTest(seed=seed, exam=state["exams"][i]["sourceExam"]):
                self.assertEqual(check_exams(state, after, settings, unplaced=[] if after["exams"][i]["date"] else [state["exams"][i]["sourceExam"]]), [])
                best = exam_objective(after, settings["weights"])["total"]
                now = deepcopy(state)
                for place in places(state, state["exams"][i]):
                    now["exams"][i].update(place)
                    cost = exam_objective(now, settings["weights"])["total"]
                    if cost < best - 1e-6:
                        self.assertNotEqual(check_exams(state, now, settings), [], f"{place} costs {cost:.3f}, the planner's {after['exams'][i]} costs {best:.3f}")
                looked += 1
        self.assertGreater(looked, 0)


if __name__ == "__main__":
    unittest.main()
