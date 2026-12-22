"""How the team model scales: time, model size, gap and memory against the number of sections.

    .venv/Scripts/python verification/benchmark.py [--seconds 60] [--solvers gurobi,highs] [--quick]

Two series, one case at a time so that timings are not disturbed (keep the computer otherwise idle):
  planted   synthetic timetables of growing size that are known to be feasible (model alone)
  budgets   one real semester with growing time budgets (whole website path)
Every timetable is judged by the independent checker. Writes verification/results/benchmark.json.
"""

import argparse
import contextlib
import io
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.join(HERE, "..", "local-imports", "past-semesters", "defterdar")
SIZES = (10, 20, 40, 80, 160, 320)  # courses; about 2.6 sections each


def peak_memory_mb():
    if sys.platform != "win32":
        import resource

        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(peak / (2**20 if sys.platform == "darwin" else 2**10))
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
            (n, ctypes.c_size_t) for n in ("peak", "now", "a", "b", "c", "d", "pagefile", "peakPagefile")]

    c = Counters(cb=ctypes.sizeof(Counters))
    kernel = ctypes.WinDLL("kernel32")
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
    kernel.K32GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(c), c.cb)
    return round(c.peak / 2**20)


def one_case(kind, value, seed, solver, seconds, threads):
    """Runs in its own process, so that memory is this case's own."""
    sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model")]
    import comet_sighted as M

    solves = []
    solve = M.solve

    def timed(m, *args, **kwargs):
        m.update()
        entry = dict(variables=m.NumVars, constraints=m.NumConstrs, nonzeros=m.NumNZs)
        t = time.monotonic()
        out = solve(m, *args, **kwargs)
        entry.update(seconds=round(time.monotonic() - t, 2), gap=getattr(out, "gap", None))
        solves.append(entry)
        return out

    M.solve = timed
    with contextlib.redirect_stdout(io.StringIO()):
        if solver == "gurobi":
            M.gurobi_env().setParam("Threads", threads)
        if kind == "planted":
            import pandas as pd
            from feasibility_checker import check_tables
            from synthetic import planted

            tables = planted(seed, value)
            M.VERBOSE, M.SOLVER, M.TIME_LIMIT = False, solver, seconds
            t0 = time.monotonic()
            M.DEADLINE = t0 + seconds
            row = dict(sections=len(tables["sections"]))
            try:
                out = M.run_model(M.prepare_data({k: pd.DataFrame(v) for k, v in tables.items() if v}))
            except (ValueError, RuntimeError) as exc:
                row.update(failed=f"{type(exc).__name__}: {exc}"[:200])
            else:
                rows = [dict(section=r.section, meeting=int(r.meeting), day=r.day, start_slot=int(r.start_slot), room=r.room)
                        for r in out["timetable"].itertuples()]
                row.update(objective=out["objective"], gap=out["gap"], placed=len({r["section"] for r in rows}),
                           violations=len(check_tables(tables, rows)))
            row["seconds"] = round(time.monotonic() - t0, 1)
        else:
            from run_past_semesters import one_term

            r = one_term(os.path.join(ARCHIVE, f"semester-{value}.json"), seconds, solver, threads)
            row = {k: r.get(k) for k in ("sections", "placed", "violations", "objective", "gap", "seconds", "error") if k in r}
    biggest = max(solves, key=lambda s: s["nonzeros"], default={})
    row.update(solves=len(solves), solveSeconds=round(sum(s["seconds"] for s in solves), 1), memoryMB=peak_memory_mb(),
               **{k: biggest.get(k) for k in ("variables", "constraints", "nonzeros")})
    return dict(series=kind, value=value, seed=seed, solver=solver, budget=seconds, **row)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--threads", type=int, default=8)
    ap.add_argument("--solvers", default="gurobi,highs")
    ap.add_argument("--seeds", type=int, default=2)
    ap.add_argument("--term", default="202601")
    ap.add_argument("--budgets", default="60,150,300")
    ap.add_argument("--quick", action="store_true", help="only the small sizes, one seed")
    ap.add_argument("--out", default=os.path.join(HERE, "results", "benchmark.json"))
    ap.add_argument("--case", help=argparse.SUPPRESS)
    a = ap.parse_args()
    if a.case:
        print("\nRESULT " + json.dumps(one_case(*json.loads(a.case))), flush=True)
        return
    a.out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    sizes = SIZES[:3] if a.quick else SIZES
    cases = [("planted", n, seed, solver, a.seconds, a.threads)
             for solver in a.solvers.split(",") for n in sizes for seed in range(1 if a.quick else a.seeds)]
    if not a.quick and a.budgets:
        cases += [("budgets", a.term, 0, a.solvers.split(",")[0], int(b), a.threads) for b in a.budgets.split(",")]
    rows = []
    for case in cases:
        p = subprocess.run([sys.executable, os.path.abspath(__file__), "--case", json.dumps(case)], capture_output=True, text=True,
                           encoding="utf-8", errors="replace", env=dict(os.environ, PYTHONUTF8="1"))
        line = next((x for x in reversed(p.stdout.splitlines()) if x.startswith("RESULT ")), None)
        r = json.loads(line[7:]) if line else dict(series=case[0], value=case[1], solver=case[3], failed=p.stderr[-300:])
        rows.append(r)
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(dict(threads=a.threads, cases=rows), f, ensure_ascii=False, indent=1)
        print(json.dumps({k: v for k, v in r.items() if v is not None}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
