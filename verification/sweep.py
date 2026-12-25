"""Weight sweep: what each weight buys and what it costs, on terms as large as Fall 2026.

    .venv/Scripts/python verification/sweep.py exams --jobs 6            # a few minutes
    .venv/Scripts/python verification/sweep.py courses --jobs 2          # about 2 GB per job
    .venv/Scripts/python verification/sweep.py universities --jobs 4 --threads 1 --seconds 30
    .venv/Scripts/python verification/sweep.py university-exams --jobs 4 --seconds 60

Every plan is made by the real planner, checked for broken rules, and measured by quality.py, which
shares no code with the planner. Results go to verification/results/sweep-exams.json and
sweep-courses.json. With --semester FILE a prepared semester (local, not in the repository) is planned too.
"""

import argparse
import contextlib
import io
import json
import os
import re
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from copy import deepcopy
from itertools import combinations, product

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

from quality import _close, _hm, _overlap, _rooms_of, course_quality, exam_quality  # noqa: E402
from scale import fall_courses, fall_exams  # noqa: E402

# The weights before the sweep, which its results are compared with. The planner's own are in
# prototype/semester.py now.
USUAL = dict(same_day=5, next_day=1, back_to_back=0, grading=0.5, room=1, empty_seats=0, crowding=0)
GRID = dict(back_to_back=(0, 3, 10), grading=(0.1, 0.25, 0.5, 1), empty_seats=(0, 0.01, 0.05), crowding=(0, 1, 5))
ALONE = dict(GRID, same_day=(2, 5, 20), next_day=(0.3, 1, 3), grading=(0.1, 0.25, 0.5, 1, 3), empty_seats=(0, 0.01, 0.05, 0.2), room=(1, 5))  # one weight at a time
# What the planner of a term cares about; every number is better when it is smaller.
AIMS = ("unplaced", "tightStudents", "heavyDays", "knownNextDay", "gradingDelay", "emptySeats", "proctorsNeeded", "proctorsAtOnce")
COURSE_USUAL = dict(moved=10, room_change=5, faculty_hour=3, morning_rec=2, instructor_pref=0.1, empty_seats=0.01, order=1, samecode=1, spread_lec=0.5, spread_other=0.2)


def front(rows, aims):
    """The rows that no other row beats: at least as good in every aim and better in one."""
    keys = [tuple(r[a] for a in aims) for r in rows]
    beaten = lambda k: any(o != k and all(x <= y for x, y in zip(o, k)) for o in keys)
    return [r for r, k in zip(rows, keys) if not beaten(k)]


def name_proctors(state, close=0.0, pool=None):
    """Names a proctor for every room the way the Exams page suggests them: the free person with the
    fewest duties, then the fewest hours. `close` is the price of a duty next to another one, in duties."""
    state = deepcopy(state)
    people = sorted(p["email"] for p in state["instructors"])[:pool]
    duties, minutes = defaultdict(list), Counter()
    for e in sorted((e for e in state["exams"] if e.get("date") and e.get("classroom")), key=lambda e: (e["date"], e["start"], e["course"])):
        named = []
        for _ in _rooms_of(e):
            free = [p for p in people if p not in named and not any(_overlap(o, e) for o in duties[p])]
            best = min(free, key=lambda p: (len(duties[p]) + close * sum(_close(o, e) for o in duties[p]), minutes[p], p), default=None)
            if best:
                named.append(best)
                duties[best].append(e)
                minutes[best] += _hm(e["end"]) - _hm(e["start"])
            else:
                named.append("")
        e["invigilator"] = named[0]
        e["roomDetails"] = [dict(room=c, staff=p) for c, p in zip(_rooms_of(e)[1:], named[1:]) if p]
    state["instructors"] = [p for p in state["instructors"] if p["email"] in set(people)]
    return state


def exam_term_of(source, told):
    """(semester, who takes what or None). told: 'plans' (as in the workbook) or 'all' (every shared student)."""
    if not str(source).isdigit():
        with open(source, encoding="utf-8") as f:
            return json.load(f), None
    state, students = fall_exams(int(source))
    if told == "all":
        together = Counter()
        for mine in students.values():
            together.update(combinations(sorted(mine), 2))
        state["modelInputs"]["exam"]["tables"]["shared_students"] = [dict(exam_a=a, exam_b=b, shared_students=n) for (a, b), n in sorted(together.items())]
    return state, students


def one_exam_plan(job):
    from exam_checker import check_exams
    from run_job import process

    source, told, weights = job
    state, students = exam_term_of(source, told)
    settings = dict(seconds=60, avoidTeaching=False, reschedule=True, weights=weights)
    t = time.monotonic()
    with contextlib.redirect_stdout(io.StringIO()):
        out = process(dict(kind="exams", state=deepcopy(state), settings=settings))
    seconds = round(time.monotonic() - t, 1)
    plan, wrong = out["candidate"], len(check_exams(state, out["candidate"], settings))
    if told == "all":  # judge both on the same knowledge: the course plans
        plan["modelInputs"]["exam"]["tables"]["shared_students"] = exam_term_of(source, "plans")[0]["modelInputs"]["exam"]["tables"]["shared_students"]
    q = exam_quality(plan, students)
    # Real students where they are known (synthetic terms), else the course plans.
    who = q["students"] if students else q["cohorts"]
    return dict(source=os.path.basename(str(source)), told=told, weights=weights, seconds=seconds, violations=wrong,
                unplaced=q["unplaced"], tightStudents=who["backToBack"], heavyDays=who["threeOrMore"], twoExamDays=who["twoOrMore"], mostExams=who["most"], clashes=who["overlapPairs"],
                knownSameDay=q["sameDay"], knownBackToBack=q["backToBack"], knownNextDay=q["nextDay"], gradingDelay=q["gradingDelay"],
                emptySeats=q["rooms"]["emptySeats"], avoidableSeats=q["rooms"]["avoidableSeats"], seatUse=q["rooms"]["seatUse"], proctorsNeeded=q["rooms"]["bookings"], proctorsAtOnce=q["rooms"]["atOnce"],
                cost=out["metrics"]["weightedCost"])


def one_proctor_plan(job):
    from run_job import process

    source, weights, cases = job
    state, _ = exam_term_of(source, "plans")
    with contextlib.redirect_stdout(io.StringIO()):
        plan = process(dict(kind="exams", state=state, settings=dict(seconds=60, avoidTeaching=False, reschedule=True, weights=weights)))["candidate"]
    out = []
    for pool, close in cases:
        q = exam_quality(name_proctors(plan, close, pool))["proctors"]
        out.append(dict(source=os.path.basename(str(source)), pool=pool, close=close, **q))
    return out


def one_course_plan(job):
    from feasibility_checker import check_workspace
    from run_job import process
    from synthetic import SITE
    import comet_sighted as M

    source, name, weights, seconds, threads = job
    if str(source).isdigit():
        state = fall_courses(int(source))
    else:
        with open(source, encoding="utf-8") as f:
            state = json.load(f)
    settings = dict(SITE, engine="team", seconds=seconds, leaveOut=True, weights=dict(COURSE_USUAL, **weights))
    t = time.monotonic()
    with contextlib.redirect_stdout(io.StringIO()):
        M.THREADS = threads
        out = process(dict(kind="courses", state=deepcopy(state), settings=settings))
    q = course_quality(out["candidate"], state, assistants_teach=True)
    team = out["teamModel"]
    return dict(source=os.path.basename(str(source)), name=name, weights=weights, budget=seconds, seconds=round(time.monotonic() - t, 1),
                violations=len(check_workspace(state, out["candidate"], site_settings=True)), gap=team["gap"], objective=team["objective"], keptFromBuiltin=len(team["keptFromBuiltin"]),
                unplaced=q["unplaced"], moved=q["moved"], roomChanged=q["roomChanged"], preferencePoints=q["preferences"]["points"], unhappyPeople=q["preferences"]["people"], worstPerson=q["preferences"]["worst"],
                morning=q["morning"], facultyHours=q["facultyHours"], beforeLecture=q["beforeLecture"], sameCode=q["sameCode"], spreadLecture=q["spreadLecture"], spreadOther=q["spreadOther"],
                emptySeatHours=q["rooms"]["emptySeatHours"], avoidableSeatHours=q["rooms"]["avoidableSeatHours"], seatUse=q["rooms"]["seatUse"], solverCounts=team["soft"])


def one_university_plan(job):
    """As one_course_plan for "alnoor:1:1:tight" (an invented university, seed, scale, kind of term), judged and counted by independent/."""
    import comet_sighted as M
    from independent import checker, evaluator
    from run_job import process
    from universities import term

    source, name, weights, seconds, threads = job
    who, seed, scale, kind = source.split(":")
    state = term(who, int(seed), float(scale), kind)[0]
    settings = dict(engine="team", seconds=seconds, leaveOut=True, weights=dict(COURSE_USUAL, **weights))
    t = time.monotonic()
    with contextlib.redirect_stdout(io.StringIO()):
        M.THREADS = threads
        out = process(dict(kind="courses", state=deepcopy(state), settings=settings))
    q, team = evaluator.evaluate_courses(state, out["candidate"], settings), out["teamModel"]
    return dict(source=source, name=name, weights=weights, budget=seconds, seconds=round(time.monotonic() - t, 1), gap=team["gap"], objective=team["objective"],
                violations=len(checker.check_courses(state, out["candidate"], settings, engine="team")), unplaced=q["unplaced"], terms=q["objective_terms"], seatUse=q["room_fit_percent"])


def one_university_exam_plan(job):
    """The finals and midterms of one invented university, judged and counted by independent/."""
    from independent import checker, evaluator
    from run_job import process
    from universities import term

    source, name, weights, seconds, _ = job
    who, seed, scale, kind = source.split(":")
    state, settings = term(who, int(seed), float(scale), kind)[0], dict(seconds=seconds, weights=weights)
    t = time.monotonic()
    with contextlib.redirect_stdout(io.StringIO()):
        after = process(dict(kind="exams", state=deepcopy(state), settings=settings))["candidate"]
    q = evaluator.evaluate_exams(after)
    return dict(source=source, name=name, weights=weights, seconds=round(time.monotonic() - t, 1), violations=len(checker.check_exams(state, after, settings)),
                unplaced=sum(not e.get("date") for e in after["exams"]), terms={k: round(v, 3) for k, v in q["objective_terms"].items() if v is not None})


def exam_cases():
    """The planner's own weights, then each alone at a fifth and at five times."""
    from semester import EXAM_WEIGHTS

    yield "usual", {}
    for name, value in EXAM_WEIGHTS.items():
        if name != "unplaced":
            yield f"{name} low", {name: value / 5}
            yield f"{name} high", {name: value * 5}


def course_cases():
    """The usual weights, then each weight alone at a fifth and at five times (the Low and High of the Rules page)."""
    yield "usual", {}
    for name, value in COURSE_USUAL.items():
        if name != "faculty_hour":  # no term has these hours, so the weight has nothing to count
            for factor, label in ((0.2, "low"), (5, "high")):
                yield f"{name} {label}", {name: round(value * factor, 6)}
    for price in (0, 1, 2):
        yield f"moving a class costs {price}", dict(moved=price, room_change=price / 2)
    for price in (1, 3, 10):  # per point; the requests of Fall 2026 have 3 points an hour
        yield f"instructor_pref {price}", dict(instructor_pref=price)


def run(work, jobs, count, out, head):
    from provenance import about

    rows, head = [], dict(about(), **head)
    with ProcessPoolExecutor(jobs) as pool:
        waiting = [pool.submit(f, job) for f, job in work]
        for done in as_completed(waiting):
            r = done.result()
            rows += r if isinstance(r, list) else [r]
            with open(out, "w", encoding="utf-8") as f:
                json.dump(dict(head, rows=rows), f, ensure_ascii=False, indent=1)
            print(f"{len(rows)}/{count}", json.dumps({k: v for k, v in (r[0] if isinstance(r, list) else r).items() if k != "solverCounts"}, ensure_ascii=False)[:400], flush=True)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=("exams", "courses", "universities", "university-exams"))
    ap.add_argument("--jobs", type=int, default=2)
    ap.add_argument("--threads", type=int, default=8)
    ap.add_argument("--seconds", type=int, default=240)
    ap.add_argument("--seeds", default="1,2,3")
    ap.add_argument("--terms", default="anadolu:1:1:tight,lakeside:1:1:tight,alnoor:1:1:tight,nordhavn:1:1:tight,delsol:1:1:tight", help="universities: name:seed:scale:kind")
    ap.add_argument("--semester", help="a prepared semester as well")
    ap.add_argument("--only", help="only the course cases whose name matches this pattern")
    ap.add_argument("--out")
    a = ap.parse_args()
    out = os.path.abspath(a.out or os.path.join(HERE, "results", f"sweep-{a.what}.json"))
    if a.what == "universities":
        work = [(one_university_plan, (s, n, w, a.seconds, a.threads)) for n, w in course_cases() if not n.startswith("moving") and not n.split()[0] in ("moved", "room_change")
                and (not a.only or re.search(a.only, n)) for s in a.terms.split(",")]
        return run(work, a.jobs, len(work), out, dict(usual=COURSE_USUAL, seconds=a.seconds))
    if a.what == "university-exams":
        work = [(one_university_exam_plan, (s, n, w, a.seconds, 1)) for n, w in exam_cases() if not a.only or re.search(a.only, n) for s in a.terms.split(",")]
        return run(work, a.jobs, len(work), out, dict(seconds=a.seconds))
    sources = [*filter(None, a.seeds.split(",")), *([os.path.abspath(a.semester)] if a.semester else [])]
    if a.what == "exams":
        grid = [dict(USUAL, **dict(zip(GRID, v))) for v in product(*GRID.values())]
        single = [USUAL, *(dict(USUAL, **{k: v}) for k, values in ALONE.items() for v in values if v != USUAL[k])]
        # Weights compete where the planner knows who takes what; the workbook's course plans hold few conflicts.
        work = [(one_exam_plan, (s, "all", w)) for s in [s for s in sources if s.isdigit()][:2] for w in grid + [w for w in single if w not in grid]]
        work += [(one_exam_plan, (s, "plans", w)) for s in sources for w in (single if s.isdigit() else grid)]
        cases = [(pool, close) for pool in (None, 80, 60, 40) for close in (0, 1)]
        proctors = run([(one_proctor_plan, (s, USUAL, cases)) for s in sources], a.jobs, len(sources) * len(cases), out, {})
        run(work, a.jobs, len(work), out, dict(usual=USUAL, proctors=proctors))
    else:
        work = [(one_course_plan, (s, n, w, a.seconds, a.threads)) for n, w in course_cases() if not a.only or re.search(a.only, n) for s in sources]
        run(work, a.jobs, len(work), out, dict(usual=COURSE_USUAL, seconds=a.seconds))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
