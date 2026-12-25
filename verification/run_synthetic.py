"""Run every synthetic instance through the solver and judge it with the independent checker.

    .venv/Scripts/python verification/run_synthetic.py [--jobs 4] [--only TEXT] [--strict]

Table instances run twice: the team model alone (model/comet_sighted.py) and the whole website
path (workbook import, prototype/run_job.py). Website instances run the website path only.
Runs use the leaveOut setting; --strict runs them without it, so that an instance that does not
fit must be refused. Writes verification/results/synthetic.json and prints every disagreement.
"""

import argparse
import base64
import contextlib
import io
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]

from exact_oracle import GaveUp, best_objective, is_feasible, most_sections  # noqa: E402
from exam_checker import GaveUp as ExamsGaveUp, all_exams_fit, check_exams  # noqa: E402
from feasibility_checker import check_kept, check_tables, check_workspace, objective  # noqa: E402
from independent import checker as independent  # noqa: E402
from provenance import about  # noqa: E402
from synthetic import SITE, instances, workspace  # noqa: E402

SECONDS = 10
TOLERANCE = 0.002  # the model's MIPGap is 0.1 %


def workbook(tables):
    from openpyxl import Workbook

    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in tables.items():
        ws = wb.create_sheet(name)
        head = list(rows[0]) if rows else []
        ws.append(head)
        for r in rows:
            ws.append([r[k] for k in head])
    raw = io.BytesIO()
    wb.save(raw)
    return base64.b64encode(raw.getvalue()).decode()


def run_model_alone(tables, seconds=SECONDS):
    """('timetable', rows, result) or ('refused', message, None)."""
    import comet_sighted as M
    import pandas as pd

    M.VERBOSE, M.TIME_LIMIT, M.DAYS = False, seconds, ["Mon", "Tue", "Wed", "Thu", "Fri"]
    M.DEADLINE, M.WARM_START, M.MAX_ROOM_CLASSES, M.DIFF_DAYS = None, None, None, True
    M.MORNING_LIMIT, M.LEAVE_OUT, M.EXPLAIN, M.START_PROVEN = 4, False, True, False  # the website path sets these per run
    M.KEEP_PUBLISHED, M.MAY_LEAVE_OUT, M.WEIGHT_OVERRIDES = bool(tables.get("published_meetings")), False, {}
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            out = M.run_model(M.prepare_data({k: pd.DataFrame(v) for k, v in tables.items() if v}))
    except (ValueError, RuntimeError) as exc:
        return "refused", str(exc), None
    rows = [dict(section=r.section, meeting=int(r.meeting), day=r.day, start_slot=int(r.start_slot), room=r.room)
            for r in out["timetable"].itertuples()]
    return "timetable", rows, out


def judge_exams(inst, seconds):
    """Exam runs have one engine: a search for the times, then HiGHS for the rooms."""
    from run_job import process

    t0, notes, settings = time.monotonic(), [], inst.get("settings") or {}
    note = lambda code, text: notes.append(dict(code=code, text=str(text)[:600]))
    expect, before = inst["expect"], inst["state"]
    truth = expect
    try:
        truth = "feasible" if all_exams_fit(before, settings) else "infeasible"
        if expect and truth != expect:
            note("bad-instance", f"built as {expect}, the search says {truth}")
    except ExamsGaveUp:
        pass
    record = dict(id=inst["id"], family=inst["family"], why=inst["why"], expect=truth, notes=notes)
    try:
        result = process(dict(kind="exams", state=deepcopy(before), settings=dict(settings, seconds=min(seconds, 5))))
    except Exception as exc:
        record["website"] = "crash"
        note("exam-crash", f"{type(exc).__name__}: {exc}")
    else:
        m = result["metrics"]
        record["website"] = f"{m['placed']}/{m['exams']}"
        broken = check_exams(before, result["candidate"], settings, m)
        for v in broken[:8]:
            note("exam-violation", v)
        if bool(broken) != bool(m["hardViolations"]):
            note("checkers-disagree", f"website checker: {result['violations'][:3]}")
        if not m["unplaced"] and not broken and truth == "infeasible":
            note("exams-solve-infeasible", "every exam placed without a violation")
        second_opinion(note, "exams", before, result, settings)
        # The search is a documented heuristic, so an exam it misses is counted, not an error;
        # with a single exam there is nothing to be unlucky about.
        record["missed"] = bool(m["unplaced"] and truth == "feasible")
        if record["missed"] and m["exams"] == 1:
            note("exam-unplaced", result["findings"][:2])
    record["elapsed"] = round(time.monotonic() - t0, 2)
    return record


def second_opinion(note, kind, before, result, settings, engine="builtin"):
    """The checker in independent/, whose author never saw the planner or feasibility_checker.py."""
    after, left = result["candidate"], result["metrics"]["unplaced"]
    if kind == "courses":
        broken = independent.check_courses(before, after, settings, engine=engine)
        missing = sum(not all(m["day"] for m in [r] + r["additionalMeetings"]) for c in after["courses"] if c.get("scheduleStatus") != "Off" for r in c["sections"] + c["labs"])
    else:
        broken = independent.check_exams(before, after, settings)
        missing = sum(not e.get("date") for e in after["exams"])
    for v in broken[:8]:
        note("independent-violation", v)
    if missing != left:
        note("independent-count", f"{missing} without a time, reported {left}")


def judge(job):
    inst, strict, seconds = job
    if inst.get("kind") == "exams":
        return judge_exams(inst, seconds)
    from run_job import process

    t0, notes = time.monotonic(), []
    note = lambda code, text: notes.append(dict(code=code, text=str(text)[:600]))
    expect, truth = inst["expect"], inst["expect"]
    tables = inst.get("tables")
    if tables and expect != "invalid":
        try:
            exact = "feasible" if is_feasible(tables) else "infeasible"
            if expect and exact != expect:
                note("bad-instance", f"built as {expect}, the search says {exact}")
            truth = exact
        except GaveUp:
            pass
    record = dict(id=inst["id"], family=inst["family"], why=inst["why"], expect=truth, notes=notes)
    if tables:
        try:
            verdict, got, out = run_model_alone(tables, seconds)
        except Exception as exc:  # anything but a readable refusal is a crash
            verdict = "crash"
            note("model-crash", f"{type(exc).__name__}: {exc}")
        record["model"] = verdict
        if verdict == "timetable":
            for v in check_tables(tables, got)[:8]:
                note("model-violation", v)
            if out["errors"]:
                note("model-own-check", out["errors"][:3])
            if truth in ("infeasible", "invalid"):
                note("model-accepts-" + truth, "a timetable was returned")
            cost = objective(tables, got)
            record["objective"], record["gap"] = cost, out["gap"]
            if out["objective"] is not None and abs(cost - out["objective"]) > 1e-4 + 1e-6 * cost:
                note("model-objective", f"reported {out['objective']}, recomputed {cost}")
            if inst["family"] in ("optimum", "soft-block"):
                best = record["optimum"] = best_objective(tables)
                if cost > best * (1 + TOLERANCE) + 1e-6:
                    note("model-not-optimal", f"{cost} instead of {best} (gap reported {out['gap']})")
        elif verdict == "refused":
            record["refusal"] = got[:300]
            if truth == "feasible":
                note("model-false-infeasible", got)
    # The website path.
    extra_settings = inst.get("settings") or {}
    site = bool(extra_settings.get("relaxations"))
    keep = extra_settings.get("keep")
    before, announced = inst.get("state"), set()
    if before is None:
        try:
            done = process(dict(kind="import", state=workspace(1, [], [], days=()), settings={}, upload=workbook(tables)))
            before = done["candidate"]
            # Differences that the website announces to the planner are limitations, not faults.
            announced |= {"staff-clash" for f in done["findings"] if "are not checked" in f}
        except ValueError as exc:
            record["website"] = "import refused"
            if truth != "invalid":
                note("import-refused", exc)
        except Exception as exc:
            record["website"] = "import crash"
            note("import-crash", f"{type(exc).__name__}: {exc}")
    if before is not None:
        try:
            t1 = time.monotonic()
            result = process(dict(kind="courses", state=deepcopy(before), settings=dict(
                extra_settings, engine="team", seconds=max(20, seconds) if keep else seconds, leaveOut=not strict)))
            record["seconds"] = round(time.monotonic() - t1, 2)
        except Exception as exc:
            record["website"] = "refused" if isinstance(exc, ValueError) else "crash"
            if truth != "invalid" and not (strict and truth == "infeasible" and isinstance(exc, ValueError)):
                note("website-no-timetable", f"{type(exc).__name__}: {exc}")
        else:
            m, team = result["metrics"], result.get("teamModel") or dict(solver="built-in", leftOut=[])
            record.update(website=f"{m['placed']}/{m['sections']}", solver=team["solver"])
            after = result["candidate"]
            if (extra_settings.get("relaxations") or {}).get("academicBlocks") == "soft":
                strip = lambda s: dict(s, modelInputs={})
                broken = check_workspace(strip(before), strip(after), claimed=m, site_settings=site)
            else:
                broken = check_workspace(before, after, claimed=m, site_settings=site)
            if keep == "fill" or keep and team["solver"] == "built-in":
                broken += check_kept(before, after)
            if tables and truth != "invalid":
                announced |= {"block-seats" for f in result["findings"] if "estimated block sizes were used" in f}
                extra = [v for v in table_rules(tables, result["candidate"]) if v.code not in announced]
                broken += extra
                record["announced"] = sorted(announced)
            for v in broken[:8]:
                note("website-violation", v)
            second_opinion(note, "courses", before, result, extra_settings, "team" if team["solver"] != "built-in" else "builtin")
            if bool(broken) != bool(m["hardViolations"]) and not all("[metrics]" in v for v in broken):
                note("checkers-disagree", f"website checker: {result['violations'][:3]}")
            if m["unplaced"] and truth == "feasible":
                note("website-unplaced", [f"{x['section']}: {x['reason']}" for x in team["leftOut"]][:4])
            if not m["unplaced"] and not broken and truth == "infeasible" and not announced:
                note("website-solves-infeasible", "every section placed without a violation")
            if tables and m["unplaced"] and truth == "infeasible" and not strict:
                try:
                    most = most_sections(tables)
                    if m["placed"] < most:
                        note("website-leaves-too-many", f"{m['placed']} placed, {most} possible")
                except GaveUp:
                    pass
            if truth == "invalid" and not (inst["why"] == "no staff" and not m["placed"]):  # the import keeps such a class, to be staffed later
                note("website-accepts-invalid", record["website"])
            if tables and inst["family"] in ("random-small", "planted"):
                # Again with the settings of the Create timetable button.
                try:
                    again = process(dict(kind="courses", state=deepcopy(before), settings=dict(SITE, engine="team", seconds=seconds, leaveOut=True)))
                    for v in check_workspace(before, again["candidate"], claimed=again["metrics"], site_settings=True)[:8]:
                        note("site-violation", v)
                    if again["metrics"]["placed"] < m["placed"]:
                        note("site-places-fewer", f"{again['metrics']['placed']} instead of {m['placed']}")
                except Exception as exc:
                    note("site-crash", f"{type(exc).__name__}: {exc}")
    record["elapsed"] = round(time.monotonic() - t0, 2)
    return record


def table_rules(tables, candidate):
    """The team model's stricter rules, on what the website finally shows (weekdays only)."""
    slot = {r["start"]: r["slot"] for r in tables["time_grid"]}
    rows, here = [], set()
    for c in candidate["courses"]:
        for r in c["sections"] + c["labs"]:
            meetings = [r] + r["additionalMeetings"]
            if all(m["day"] and m["start"] in slot for m in meetings):
                here.add(r["name"])
                rows += [dict(section=r["name"], meeting=k + 1, day=m["day"][:3].title(), start_slot=slot[m["start"]],
                              room=m["classroom"]) for k, m in enumerate(meetings)]
    if len(here) != len(tables["sections"]):
        return []  # with sections left out the block seats are no longer comparable
    return check_tables(tables, rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--only", default="")
    ap.add_argument("--strict", action="store_true", help="without the leaveOut setting")
    ap.add_argument("--seconds", type=float, default=SECONDS)
    ap.add_argument("--out", default=os.path.join(HERE, "results", "synthetic.json"))
    a = ap.parse_args()
    made = about()
    todo = [i for i in instances() if a.only in i["id"] or a.only in i["why"]]
    with ProcessPoolExecutor(a.jobs) as pool:
        records = list(pool.map(judge, [(i, a.strict, a.seconds) for i in todo]))
    a.out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(dict(made, seeds="part of each instance (synthetic.py)", leaveOut=not a.strict, seconds=a.seconds, instances=records), f, ensure_ascii=False, indent=1)
    from collections import Counter

    for r in records:
        for n in r["notes"]:
            print(f"{r['id']} ({r['why']}; {r['expect']}; site {r.get('website')}): {n['code']}: {n['text']}")
    print(f"\n{len(records)} instances", dict(Counter(r["expect"] for r in records)))
    exams = [r for r in records if "missed" in r]
    print(f"exam runs: {len(exams)}, feasible ones where the search left an exam out: {[r['id'] for r in exams if r['missed']]}")
    print("clean:", sum(not r["notes"] for r in records), "| notes:", dict(Counter(n["code"] for r in records for n in r["notes"])))
    return any(r["notes"] for r in records)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
