"""Plants one fault at a time in the course model and looks whether the tests notice.

    python verification/mutate.py [--jobs 3] [--only text] [--out docs/evidence/results/mutations.json]

A fault is made in the source of model/comet_sighted.py (Stage 1 and 2, the room classes, the start and
the preparation of the data) or prototype/team_model.py (build_tables): a row of the model is left out, a
sense, a right-hand side, a weight or a condition is changed. Each runs in a copy of the repository with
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
MODEL, TEAM = "model/comet_sighted.py", "prototype/team_model.py"
PLACES = {MODEL: ("solve_stage1", "solve_stage2", "pairs_together", "allowed_starts", "block_singles", "room_slots", "open_class", "meet", "clash_var"),
          TEAM: ("build_tables", "travel_sites", "grid")}
SUITES = ("test_rules", "test_model_input", "test_formulations", "test_backend_paths", "test_verification", "test_instances", "test_configuration", "test_highs", "test_metamorphic")
SWAP = {ast.LtE: ast.GtE, ast.GtE: ast.LtE, ast.Lt: ast.LtE, ast.Gt: ast.GtE, ast.Eq: ast.NotEq, ast.NotEq: ast.Eq, ast.In: ast.NotIn, ast.NotIn: ast.In}
SIGNS = {ast.LtE: "<=", ast.GtE: ">=", ast.Lt: "<", ast.Gt: ">", ast.Eq: "==", ast.NotEq: "!=", ast.In: "in", ast.NotIn: "not in"}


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

    for f in ast.walk(ast.parse(text)):
        if not (isinstance(f, ast.FunctionDef) and f.name in PLACES[file]):
            continue
        for node in ast.walk(f):
            short = " ".join(source(node).split())[:110] if hasattr(node, "lineno") else ""
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and getattr(node.value.func, "attr", "") == "addConstr":
                yield put(node, "pass", f"row left out: {short}")
                row = node.value.args[0]
                if isinstance(row, ast.Compare) and isinstance(row.ops[0], (ast.LtE, ast.GtE)):
                    right = row.comparators[0]
                    more = "+ 1" if isinstance(row.ops[0], ast.LtE) else "- 1"
                    yield put(right, f"({source(right)}) {more}", f"right-hand side one looser: {short}")
            elif isinstance(node, ast.If):
                yield put(node.test, f"(not ({source(node.test)}))", f"condition reversed: if {' '.join(source(node.test).split())[:100]}")
            elif isinstance(node, ast.AugAssign) and getattr(node.target, "id", "") == "extra_obj":
                yield put(node, "pass", f"objective term left out: {short}")
            elif isinstance(node, ast.Return) and f.name in ("room_slots", "open_class", "meet", "pairs_together") and node.value is not None and not isinstance(node.value, ast.Constant):
                yield put(node.value, f"(not ({source(node.value)}))" if f.name in ("open_class", "meet") else "[]" if f.name == "room_slots" else "0", f"{f.name} returns something else")


def try_one(folder, file, line, what, code):
    path = os.path.join(folder, file)
    good = open(path, encoding="utf-8").read()
    t0 = time.monotonic()
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(code)
        for suite in SUITES:
            try:
                run = subprocess.run([sys.executable, "-m", "unittest", "-f", suite], cwd=os.path.join(folder, "verification"), capture_output=True,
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
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "evidence", "results", "mutations.json"))
    a = ap.parse_args()
    todo = [(file, *x) for file in (MODEL, TEAM) for x in faults(file) if a.only in x[1]]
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
        rows = []
        with ThreadPoolExecutor(a.jobs) as pool:
            for r in pool.map(work, todo):
                rows.append(r)
                if not r["noticedBy"]:
                    print(f"survived  {r['file']}:{r['line']} {r['fault']}", flush=True)
                with open(a.out, "w", encoding="utf-8") as f:
                    json.dump(dict(made, suites=SUITES, faults=len(todo), noticed=sum(bool(x["noticedBy"]) for x in rows), rows=rows), f, ensure_ascii=False, indent=1)
    print(len(rows), "faults,", sum(bool(r["noticedBy"]) for r in rows), "noticed", dict(Counter(r["noticedBy"] for r in rows)))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
