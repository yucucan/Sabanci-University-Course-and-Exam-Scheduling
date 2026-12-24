"""The planners against a simple greedy plan and, for past terms, against the timetable that was really held.

    python verification/baselines.py [--terms 202601,202501] [--invented 1,2] [--universities anadolu:1:1:tight] [--exams 1,2] [--seconds 120] [--seeds 1,2,3] [--jobs 2]

Every planner gets the term without any times, so nothing is won by keeping what was there. The greedy one is what
a careful person could do by hand in one pass: the class with the fewest possible rooms first, each meeting at the
first free hour in the smallest room that fits; what still breaks a rule is taken out. The violations and the score come from
independent/, which shares no code with a planner. Writes verification/results/baselines.json.
"""

import argparse
import contextlib
import io
import json
import os
import resource
import subprocess
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.join(HERE, "..", "local-imports", "past-semesters", "defterdar")
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

from feasibility_checker import _active_sections, _hm, _input_lengths, _rows, _Section  # noqa: E402
from independent.checker import check_courses, check_exams  # noqa: E402
from independent.evaluator import course_objective, evaluate_courses, evaluate_exams, exam_objective  # noqa: E402
from synthetic import SITE  # noqa: E402

WEEK = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")
SHORT = {d[:3].title(): d for d in WEEK}
text = lambda m: f"{m // 60:02d}:{m % 60:02d}"


def term(name):
    """"202601" (past), "invented-1" (as large as Fall 2026), "exams-1" (its exams) or "alnoor:1:1:tight" (an invented university)."""
    if ":" in name:
        from universities import term as university

        who, seed, scale, kind = name.split(":")
        return university(who, int(seed), float(scale), kind)[0]
    if name.startswith(("invented-", "exams-")):
        from scale import fall_courses, fall_exams

        n = int(name.split("-")[1])
        return fall_exams(n)[0] if name.startswith("exams") else fall_courses(n)
    with open(os.path.join(ARCHIVE, f"semester-{name}.json"), encoding="utf-8") as f:
        return json.load(f)


def without_times(state):
    """The same term before anything was planned; each meeting keeps its length."""
    state = deepcopy(state)
    for course, _, row in _active_sections(state):
        for m, n in zip(_rows(row), _input_lengths(course, row) or []):
            m.update(day="", start="", end="", classroom="", blocks=n, fixedTime=False)
    tables = state.setdefault("modelInputs", {}).setdefault("course", {}).setdefault("tables", {})
    for name in ("published_meetings", "fixed_times"):
        tables.pop(name, None)
    return state


def away(who, day, start, end):
    """Whether a calendar hour that is marked touches this time (whole hours; :40 grids begin 40 minutes later)."""
    shift = 40 if start % 60 == 40 else 0
    d = WEEK.index(day)
    return any((who.get("availability") or {}).get(f"{d}-{h}") == "Unavailable" for h in range((start - shift) // 60, (end - shift + 59) // 60))


def greedy_courses(state):
    state = deepcopy(state)
    tables = state["modelInputs"]["course"]["tables"]
    pause = (state["modelInputs"].get("university") or {}).get("rules", {}).get("max_break_minutes", 10)
    hours = defaultdict(list)
    for s in state["timeStructure"]:
        hours[s["day"].upper()].append((_hm(s["start"]), _hm(s["end"])))
    hours = {d: sorted(hours[d]) for d in WEEK if d in hours}
    starts = sorted({a for day in hours.values() for a, _ in day})
    emails = {f"{p['name']} {p['surname']}": p["email"] for p in state["instructors"]}
    people = {p["email"]: p for p in state["instructors"]}
    codes = {str(k): p["email"] for p in state["instructors"] for k in (p.get("code"), p["email"].split("@")[0].upper(), f"{p['name']} {p['surname']}") if k}
    listed = {(codes.get(str(r["instructor"])), SHORT.get(r["day"]), starts[r["slot"]]) for r in tables.get("instructor_unavailability") or [] if r["slot"] < len(starts)}
    blocks = defaultdict(set)
    for r in tables.get("academic_blocks") or []:
        blocks[r["course"]].add(r["block"])
    types = {t["name"] for t in state["classroomTypes"]}
    classes = [(c, r, _Section(c, k, r, emails, blocks, True)) for c, k, r in _active_sections(state)]
    fits = {s.name: sorted((r for r in state["classrooms"] if r["capacity"] >= s.demand and (s.room_type not in types or r["type"] == s.room_type)
                            and s.equipment <= {e for e in str(r.get("equipment") or "").split(";") if e}), key=lambda r: r["capacity"]) for _, _, s in classes}
    busy = defaultdict(set)  # person, room, group or course -> (day, hour)
    for course, row, s in sorted(classes, key=lambda x: (len(fits[x[2].name]), -x[2].demand, x[2].name)):
        lengths, spots, taken = _input_lengths(course, row) or [], [], set()
        mine = [("person", p) for p in s.staff] + [("group", b) for b in s.blocks if s.required]
        for n in lengths:
            for day, i in ((d, i) for i in range(len(starts)) for d in hours):
                run = hours[day][i:i + n]
                if len(run) < n or any(b[0] - a[1] > pause for a, b in zip(run, run[1:])) or any(d == day for d, *_ in spots):
                    continue
                cells = {(day, a) for a, _ in run}
                if any(cells & busy[k] for k in [*mine, ("practice" if s.lecture else "lecture", s.course)]):
                    continue
                if any((p, d, a) in listed for p in s.staff for d, a in cells) or any(away(people[p], day, run[0][0], run[-1][1]) for p in s.staff if p in people):
                    continue
                code = next((r["code"] for r in fits[s.name] if not cells & busy["room", r["code"]] and not away(r, day, run[0][0], run[-1][1])), None)
                if code:
                    spots.append((day, text(run[0][0]), text(run[-1][1]), code, cells))
                    taken |= cells
                    break
        if len(spots) < len(lengths) or not lengths:
            continue
        for k in [*mine, ("lecture" if s.lecture else "practice", s.course)]:
            busy[k] |= taken
        for m, (day, a, b, code, cells) in zip(_rows(row), spots):
            busy["room", code] |= cells
            m.update(day=day, start=a, end=b, classroom=code)
    return state


def greedy_exams(state):
    state = deepcopy(state)
    rules = (state["modelInputs"].get("university") or {}).get("rules", {})
    limit, gap, step = rules.get("exams_per_group_per_day", 2), rules.get("midterm_gap_days", 21), rules.get("block_minutes", 60)
    tables = state["modelInputs"]["exam"]["tables"]
    name = lambda e: e.get("sourceExam") or e["course"]
    apart, groups = defaultdict(set), defaultdict(set)
    for r in tables.get("shared_students") or []:
        apart[r["exam_a"]].add(r["exam_b"])
        apart[r["exam_b"]].add(r["exam_a"])
    for e in state["exams"]:
        groups[name(e)] = {g for g in str(e.get("confirmedGroups") or "").split(",") if g}
    for g, members in (state["modelInputs"].get("confirmedExamGroups") or {}).items():
        for n in members:
            groups[n].add(g)
    seats = {r["code"]: r.get("examCapacity") or r["capacity"] for r in state["classrooms"]}
    teaching = [(m["day"], _hm(m["start"]), _hm(m["end"]), m["classroom"], c["code"]) for c, _, row in _active_sections(state) for m in _rows(row) if m.get("day")]
    placed = []
    for e in sorted(state["exams"], key=lambda e: (-e["demand"], name(e))):
        for w in sorted((w for w in state["examWindows"] if w["type"] == e["type"]), key=lambda w: (w["date"], w["start"])):
            on, last = date.fromisoformat(w["date"]), _hm(w["end"]) - e["duration"]
            if any(o["course"] == e["course"] and o["type"] == e["type"] == "Midterm" and abs((date.fromisoformat(o["date"]) - on).days) < gap for o, *_ in placed):
                continue
            if any(sum(g in groups[name(o)] for o, *_ in placed if o["date"] == w["date"]) >= limit for g in groups[name(e)]):
                continue
            for a in range(_hm(w["start"]), last + 1, step)[: 1 if w.get("workbookPeriod") else None]:
                b = a + e["duration"]
                now = [o for o, x, y in placed if o["date"] == w["date"] and x < b and a < y]
                lessons = [t for t in teaching if t[0] == WEEK[on.weekday()] and t[1] < b and a < t[2]] if e["type"] == "Midterm" else []
                if any(name(o) in apart[name(e)] or groups[name(o)] & groups[name(e)] or o["course"] == e["course"] for o in now) or any(t[4] == e["course"] for t in lessons):
                    continue
                full = {r for o in now for r in [o["classroom"], *o["extraRooms"]]} | {t[3] for t in lessons}
                free = sorted((r["code"] for r in state["classrooms"] if r["code"] not in full and not away(r, WEEK[on.weekday()], a, b)), key=lambda c: seats[c])
                chosen, need = [], e["demand"]
                while need > 0 and free:
                    room = next((c for c in free if seats[c] >= need), free[-1])
                    chosen.append(room)
                    free.remove(room)
                    need -= seats[room]
                if need <= 0 and chosen:
                    e.update(date=w["date"], start=text(a), end=text(b), classroom=chosen[0], extraRooms=chosen[1:], roomDetails=[])
                    placed.append((e, a, b))
                    break
            if e.get("date"):
                break
    return state


def measure(kind, name, planner, before, after, settings, **more):
    if kind == "exams":
        q, score = evaluate_exams(after), exam_objective(after)
        broken, total = check_exams(before, after, settings), len(after["exams"])
        unplaced = sum(not e.get("date") for e in after["exams"])
    else:
        q = evaluate_courses(before, after, settings)
        score, unplaced, total = course_objective(q), q["unplaced"], q["classes"]
        broken = check_courses(before, after, settings, engine="team" if planner == "team" else "builtin")
    weighed = {k: round(v, 2) for k, v in score.items() if isinstance(v, (int, float))}
    return dict(kind=kind, term=name, planner=planner, violations=len(broken), examples=[str(b)[:160] for b in broken[:3]], total=total, unplaced=unplaced, score=weighed,
                counts={k: round(v, 2) for k, v in q["objective_terms"].items() if v is not None}, **more)


def one(kind, name, planner, seconds, seed):
    import comet_sighted as M
    from run_job import process

    real = term(name)
    settings = {} if kind == "exams" or ":" in name else dict(SITE)
    if planner == "real":
        return measure(kind, name, planner, real, real, settings)
    blank = real if kind == "exams" else without_times(real)
    t = time.monotonic()
    if planner == "greedy" and kind == "exams":
        after = greedy_exams(blank)
    elif planner == "greedy":
        from semester_check import evict_violators

        after = greedy_courses(blank)
        evict_violators(after, settings, {}, blank, "")
    else:
        M.SEED, M.THREADS = seed, 1
        with contextlib.redirect_stdout(io.StringIO()):
            out = process(dict(kind=kind, state=deepcopy(blank), settings=dict(settings, engine=planner, seconds=seconds, leaveOut=True) if kind == "courses" else dict(settings, seconds=seconds)))
        team, after = out.get("teamModel") or {}, out["candidate"]
        return measure(kind, name, planner, blank, after, settings, seed=seed, seconds=round(time.monotonic() - t, 1), objective=team.get("objective"), gap=team.get("gap"),
                       memoryMB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024)
    return measure(kind, name, planner, blank, after, settings, seconds=round(time.monotonic() - t, 1))


def main():
    from provenance import about

    ap = argparse.ArgumentParser()
    ap.add_argument("--terms", default="202601,202501,202401")
    ap.add_argument("--invented", default="1,2")
    ap.add_argument("--universities", default="anadolu:1:1:tight,lakeside:1:1:tight,alnoor:1:1:tight,nordhavn:1:1:tight,delsol:1:1:tight")
    ap.add_argument("--exams", default="1,2")
    ap.add_argument("--seconds", type=int, default=120)
    ap.add_argument("--seeds", default="1,2,3")
    ap.add_argument("--jobs", type=int, default=2)
    ap.add_argument("--out", default=os.path.join(HERE, "results", "baselines.json"))
    ap.add_argument("--one", help=argparse.SUPPRESS)
    a = ap.parse_args()
    if a.one:
        return print("\n@@" + json.dumps(one(*json.loads(a.one))))
    listed = lambda x: [v for v in x.split(",") if v]
    past, more = listed(a.terms), [f"invented-{s}" for s in listed(a.invented)] + listed(a.universities)
    exams, seeds = [f"exams-{s}" for s in listed(a.exams)] + listed(a.universities), [int(s) for s in listed(a.seeds)]
    jobs = [("courses", n, "real", 0, 0) for n in past] + [("courses", n, p, a.seconds, 0) for p in ("greedy", "builtin") for n in past + more]
    jobs += [("courses", n, "team", a.seconds, s) for s in seeds for n in past + more] + [("exams", n, p, a.seconds, 0) for n in exams for p in ("greedy", "search")]
    made, rows = about(), []

    def run(job):
        p = subprocess.run([sys.executable, os.path.abspath(__file__), "--one", json.dumps(job)], capture_output=True, text=True, env=dict(os.environ, PYTHONUTF8="1"))
        line = next((x[2:] for x in p.stdout.splitlines() if x.startswith("@@")), None)
        return json.loads(line) if line else dict(kind=job[0], term=job[1], planner=job[2], error=p.stderr[-600:])

    with ThreadPoolExecutor(a.jobs) as pool:
        for r in pool.map(run, jobs):
            rows.append(r)
            print(r["kind"], r["term"], r["planner"], r.get("seed", ""), r.get("error") or f"unplaced {r['unplaced']}/{r['total']} violations {r['violations']} score {r['score'].get('total')} {r.get('seconds', '')} s", flush=True)
            with open(a.out, "w", encoding="utf-8") as f:
                json.dump(dict(made, secondsLimit=a.seconds, threads=1, rows=rows), f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
