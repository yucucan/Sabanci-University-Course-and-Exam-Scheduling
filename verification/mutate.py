"""Plants one fault at a time in the course model, the exam planner and the room model and looks whether the tests notice.

    python verification/mutate.py [--jobs 3] [--only text] [--out docs/evidence/results/mutations.json]

A fault is made in the source of model/comet_sighted.py (Stage 1 and 2, the room classes, the start and
the preparation of the data) prototype/team_model.py (build_tables), prototype/semester.py (the exam planner) or prototype/room_stage.py:
a row of the model or a term of the objective is left out, a right-hand side, a comparison or a condition is changed. Each runs in a copy of the repository with
the quick suites, which stop at the first failure. A fault that no test notices is listed as "survived".
"""

import argparse
import ast
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from queue import Queue

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MODEL, TEAM, EXAMS, ROOMS = "model/comet_sighted.py", "prototype/team_model.py", "prototype/semester.py", "prototype/room_stage.py"
PLACES = {MODEL: ("solve_stage1", "solve_stage2", "pairs_together", "allowed_starts", "block_singles", "room_slots", "open_class", "meet", "at_once", "together", "fewest_hours", "minutes_taught", "clash_var"),
          TEAM: ("build_tables", "travel_sites", "grid", "site_relations", "linked_elsewhere", "dates_of"),
          EXAMS: ("exam_run", "exam_grading_violation", "beside_classes", "in_exam_run", "lone_lectures", "shared_by_course", "active_on", "confirmed_groups"),
          ROOMS: ("refine", "exam_items", "course_items")}
SUITES = ("test_rules", "test_model_input", "test_site_tables", "test_solver_review", "test_formulations", "test_backend_paths", "test_verification", "test_instances", "test_configuration", "test_highs", "test_metamorphic")
EXAM_SUITES = ("test_solver_review", "test_backend_paths", "test_exam_limits", "test_rooms", "prototype/test_semester.py", "test_midterms", "test_one_exam", "test_verification", "test_quality")
# Faults that change nothing a timetable or its score could show; each was looked at by hand.
SAME_MEANING = {
    "condition reversed: if len(counts) <= 2 * len(exempt)": "chooses between two ways to write the same count (test_formulations.py proves both)",
    "condition reversed: if len(here) > 2": "an extra variable that only makes the rows shorter",
    **dict.fromkeys(('>= in sol[x[key]] > 0.5', '>= in sol[out[s]] > 0.5', '>= in sol[y[s, k, r]] > 0.5'), "a chosen variable is 1, any other 0"),
    **dict.fromkeys(('>= in len(terms) > 1', '>= in len(secs) > 1', '>= in len(K[s]) > 1', '< in len(here) <= most', '>= in len(terms) > n_rooms', '>= in len(here) > 2', '>= in len(here) > 1', '>= in len(options) > 1'), "adds rows that every timetable meets"),
    **dict.fromkeys(('<= in a < r', '<= in b < t'), "the two are never the same class"),
    '>= in len(lecs) * len(others) > len(lecs) + len(others)': "chooses between two ways to write the same rule (test_formulations.py proves both)",
    '<= in len(start_of) < len(A)': "looks for the places that are missing, and none is",
    '> in len(xkeys) >= REPAIR_MAX_VARS': "a model of exactly this size may be mended or not",
    '< in m.NumNZs <= DIRECT_FIRST': "a model of exactly this size may be solved in one piece or not",
    '< in weight <= 0': "a term with weight 0",
    '<= instead of ==: m.addConstr(chain[0] == gp.quicksum(ends.get(0, [])), name=f"done[{l},0]")': "a smaller number of finished lectures only costs more",
    '<= instead of ==: m.addConstr(chain[T] == chain[T - 1] + gp.quicksum(ends.get(T, [])), name=f"done[{l},{T}]")': "a smaller number of finished lectures only costs more",
    '>= in len(pattern) > 1': "the only length is read the same way before",
    '>= in max(map(len, together(D, [*here, s], d))) > rooms': "only the timetable that the solver starts from",
    'not in in frozenset((s, r)) in D["pooled"]': "a longer way to add up the same minutes",
    '<= in hours[h - 1][1] < begins': "a break of no length",
    '>= in len(group) > 1': "adds rows that every timetable meets",
    '>= in len(g) > 1': "adds rows that every timetable meets",
    '< in held <= other': "the groups come from a set, so no two are equal",
    '>= in len(c) > 3': "a kind of rooms has two parts or at least five",
    '<= in sol.obj * sol.gap < 0.5 - 0.4': "differs only when the bound is exactly the limit",
    '>= instead of ==: m.addConstr(gp.quicksum(y[s, k, r] for r in D["class_rooms"][cls[(s, k)]]) == 1, name=f"room[{s},{k}]")': "a second room is never cheaper, and only one is used",
    '!= in r == q': "a class has one meeting a day, and always meets itself",
    # exams
    '!= in win["type"] == "Final"': "the first day is the same for every date of an exam, so it changes no choice",
    '>= in min_days > 0': "fewer days than none were refused a line above",
    '>= in step > 0': "the step is 1 or -1",
    '<= in sum(id(e) in spot for e in queue) < len(old_plan)': "as many exams have a place in the old plan as in the new one: either may stay",
    '<= in label(e) < label(o)': "no two exams have one name",
    '>= in v.X > 0.5': "a chosen room is 1, any other 0",
    '>= in len(active) > 1': "a row for one room that is taken once",
    '<= in seats[c] < item["demand"]': "a room with exactly the seats is on the list already",
    'not in in code in item["initial"]': "only the plan that the solver starts from",
    '>= instead of ==: model.addConstr(quicksum(x.values()) == 1)': "a second room is never cheaper, and only the first is used",
    '<= in rank < best[0]': "the first of two equal places or the last",
    '> in base + w["room"] >= best[0]': "looks at more places that cannot be cheaper",
    '> in base + w["room"] + w["crowding"] * len(over) / 100 >= best[0]': "looks at more places that cannot be cheaper",
    'weight taken as 0: w["room"] (column 63)': "looks at more places that cannot be cheaper",
    'weight taken as 0: w["room"] (column 35)': "looks at more places that cannot be cheaper",
    'weight taken as 0: w["crowding"] (column 47)': "looks at more places that cannot be cheaper",
    '> in (left, now) >= (gone, cost - 1e-6)': "a plan that is exactly a millionth cheaper",
    '> in after >= before - 1e-6': "a plan that is exactly a millionth cheaper",
    **dict.fromkeys(('> in tries >= REPLAN_TRIES * (5 if homeless else 1)', '!= in tries % 2 == 0', '!= in win["type"] == first["type"]', 'not in in id(e) in partners[id(first)]', 'not in in id(e) in movable',
                     '<= in e["start"] < win["end"]', '<= in win["start"] < e["end"]', '!= in e["date"] == first["date"]', '>= in len(queue) > 1'), "only which exams the search tries next; the planner still keeps the cheapest plan it sees"),
    **dict.fromkeys(('> in time.monotonic() >= deadline', '<= in time.monotonic() < deadline', '< in model.Params.TimeLimit <= 0', '>= in load > max_load + 1e-9'), "the very instant of the deadline, or a billionth above the limit"),
    "condition reversed: if len(options) > 1": "one variable for a sum; that two meetings of one class do not overlap follows from the rule for its teacher",
}
OTHER = {ast.LtE: ("<=", "<"), ast.GtE: (">=", ">"), ast.Lt: ("<", "<="), ast.Gt: (">", ">="), ast.Eq: ("==", "!="), ast.NotEq: ("!=", "=="), ast.In: ("in", "not in"), ast.NotIn: ("not in", "in")}


def faults(file):
    """(line, what, new source) for every fault."""
    text = open(os.path.join(ROOT, file), encoding="utf-8").read()
    raw, starts = text.encode(), [0]
    for line in raw.split(b"\n"):
        starts.append(starts[-1] + len(line) + 1)
    at = lambda node, end=False: starts[(node.end_lineno if end else node.lineno) - 1] + (node.end_col_offset if end else node.col_offset)
    source = lambda node: raw[at(node):at(node, True)].decode()

    def put(node, new, what):
        return node.lineno, what, (raw[:at(node)] + new.encode() + raw[at(node, True):]).decode()

    def comparison(node, new):
        a, b = at(node.left, True), at(node.comparators[0])
        old = OTHER[type(node.ops[0])][0]
        i = a + raw[a:b].index(old.encode())
        return node.lineno, (raw[:i] + new.encode() + raw[i + len(old):]).decode()

    for f in ast.walk(ast.parse(text)):
        if not (isinstance(f, ast.FunctionDef) and f.name in PLACES[file]):
            continue
        rows = {id(c) for n in ast.walk(f) if isinstance(n, ast.Call) and getattr(n.func, "attr", "") == "addConstr" for c in n.args[:1]}
        for node in ast.walk(f):
            short = " ".join(source(node).split())[:110] if hasattr(node, "lineno") else ""
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and getattr(node.value.func, "attr", "") == "addConstr":
                yield put(node, "pass", f"row left out: {short}")
                row = node.value.args[0]
                if isinstance(row, ast.Compare) and isinstance(row.ops[0], (ast.LtE, ast.GtE)):
                    right = row.comparators[0]
                    more = "+ 1" if isinstance(row.ops[0], ast.LtE) else "- 1"
                    yield put(right, f"({source(right)}) {more}", f"right-hand side one looser: {short}")
                elif isinstance(row, ast.Compare) and isinstance(row.ops[0], ast.Eq):
                    for sign in ("<=", ">="):
                        line, new = comparison(row, sign)
                        yield line, f"{sign} instead of ==: {short}", new
            elif isinstance(node, ast.Compare) and id(node) not in rows and len(node.ops) == 1 and type(node.ops[0]) in OTHER:
                line, new = comparison(node, OTHER[type(node.ops[0])][1])
                yield line, f"{OTHER[type(node.ops[0])][1]} in {short}", new
            elif isinstance(node, ast.If):
                yield put(node.test, f"(not ({source(node.test)}))", f"condition reversed: if {' '.join(source(node.test).split())[:100]}")
            elif isinstance(node, ast.AugAssign) and getattr(node.target, "id", "") in ("extra_obj", "c"):
                yield put(node, "pass", f"objective term left out: {short}")
            elif isinstance(node, ast.Subscript) and isinstance(node.ctx, ast.Load) and getattr(node.value, "id", "") in ("w", "weights") and file in (EXAMS, ROOMS):
                yield put(node, "0", f"weight taken as 0: {short} (column {node.col_offset})")
            elif isinstance(node, ast.Return) and f.name in ("room_slots", "open_class", "meet", "at_once", "pairs_together", "fewest_hours", "minutes_taught") and node.value is not None and not isinstance(node.value, ast.Constant):
                yield put(node.value, f"(not ({source(node.value)}))" if f.name in ("open_class", "meet", "at_once") else "[]" if f.name == "room_slots" else "0", f"{f.name} returns something else")


def try_one(folder, file, line, what, code):
    path = os.path.join(folder, file)
    good = open(path, encoding="utf-8").read()
    t0 = time.monotonic()
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(code)
        for suite in SUITES if file in (MODEL, TEAM) else EXAM_SUITES:
            try:
                which = ["discover", "-f", "-s", "../prototype", "-p", os.path.basename(suite)] if "/" in suite else ["-f", suite]
                run = subprocess.run([sys.executable, "-m", "unittest", *which], cwd=os.path.join(folder, "verification"), capture_output=True,
                                     text=True, timeout=180, env=dict(os.environ, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1"))
            except subprocess.TimeoutExpired:
                return dict(file=file, line=line, fault=what, noticedBy=suite, how="does not end", seconds=round(time.monotonic() - t0, 1))
            if run.returncode:
                first = next((x for x in run.stderr.splitlines() if x.startswith(("FAIL:", "ERROR:"))), "crash")
                return dict(file=file, line=line, fault=what, noticedBy=suite, how=first[:160], seconds=round(time.monotonic() - t0, 1))
        return dict(file=file, line=line, fault=what, noticedBy=None, seconds=round(time.monotonic() - t0, 1))
    finally:
        with open(path, "w", encoding="utf-8") as f:
            f.write(good)


def main():
    sys.path.insert(0, HERE)
    from provenance import about

    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--only", default="")
    ap.add_argument("--files", default="", help="only these files, with commas between them")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--quick", action="store_true", help="only the five suites that take a few seconds together")
    ap.add_argument("--again", metavar="FILE", help="try only the faults that this result file says nobody noticed (and that mean something), and keep its other rows")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "evidence", "results", "mutations.json"))
    a = ap.parse_args()
    global SUITES
    if a.quick:
        SUITES = SUITES[:5]
    todo = [(file, *x) for file in PLACES if not a.files or file in a.files.split(",") for x in faults(file) if a.only in x[1]]
    kept = []
    if a.again:
        with open(a.again, encoding="utf-8") as f:
            kept = [r for r in json.load(f)["rows"] if r["noticedBy"] or r.get("sameMeaning")]
        done = Counter((r["file"], r["line"], r["fault"]) for r in kept)
        missed, todo = todo, []
        for x in missed:
            if done[x[:3]] > 0:
                done[x[:3]] -= 1
            else:
                todo.append(x)
        if +done:
            sys.exit(f"The file is about another version of the model: {list(+done)[:3]}")
    if a.list:
        for file, line, what, _ in todo:
            print(f"{file}:{line} {what}")
        return print(len(todo), "faults")
    made, folders = about(), Queue()
    with tempfile.TemporaryDirectory() as base:
        for i in range(a.jobs):
            folder = os.path.join(base, str(i))
            for part in ("model", "prototype", "verification", "independent", "config", "frontend", "scripts", "docs/evidence"):
                if os.path.isdir(os.path.join(ROOT, part)):
                    shutil.copytree(os.path.join(ROOT, part), os.path.join(folder, part), ignore=shutil.ignore_patterns("__pycache__", ".hypothesis", "node_modules", "dist"))
            folders.put(folder)

        def work(job):
            folder = folders.get()
            try:
                return try_one(folder, *job)
            finally:
                folders.put(folder)

        clean = work((MODEL, 0, "none", open(os.path.join(ROOT, MODEL), encoding="utf-8").read()))
        if clean["noticedBy"]:
            sys.exit(f"The suites fail without a fault: {clean}")
        rows = list(kept)
        with ThreadPoolExecutor(a.jobs) as pool:
            for r in pool.map(work, todo):
                rows.append(r)
                if not r["noticedBy"]:
                    r["sameMeaning"] = SAME_MEANING.get(r["fault"])
                    print(f"survived  {r['file']}:{r['line']} {r['fault']}" + (f" (same meaning: {r['sameMeaning']})" if r["sameMeaning"] else ""), flush=True)
                with open(a.out, "w", encoding="utf-8") as f:
                    json.dump(dict(made, suites=dict(courses=SUITES, exams=EXAM_SUITES), faults=len(kept) + len(todo), noticed=sum(bool(x["noticedBy"]) for x in rows), sameMeaning=sum(bool(x.get("sameMeaning")) for x in rows), rows=rows), f, ensure_ascii=False, indent=1)
    print(len(rows), "faults,", sum(bool(r["noticedBy"]) for r in rows), "noticed", dict(Counter(r["noticedBy"] for r in rows)))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
