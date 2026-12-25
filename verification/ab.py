"""Compares versions of the course model on the same instances, seeds, time and one thread each.

    python verification/ab.py before=/path/to/other/checkout now=. [--only 10,11] [--seeds 3] [--seconds 10] [--jobs 3] --out FILE
    python verification/ab.py now=. big=.:REPAIR_MAX_VARS=100000        (a setting of comet_sighted.py after the colon)

The versions run one after the other on each instance and seed, so that a busy moment hits all of them.
Prints per instance the mean objective, and overall in how many pairs a version is better or worse.
"""

import argparse
import contextlib
import io
import json
import math
import os
import resource
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))


def university(name):
    """The tables of "alnoor:1:1:tight": an invented university, its seed, its scale and the kind of term."""
    sys.path.insert(1, os.path.join(HERE, "..", "prototype"))
    from team_model import build_tables
    from universities import term

    who, seed, scale, kind = name.split(":")
    return build_tables(term(who, int(seed), float(scale), kind)[0], dict(engine="team"))[0]


def child(root, settings, name, seed, seconds):
    """One run in a process of its own: a version is imported once and memory is its own."""
    sys.path[:0] = [os.path.join(root, "model"), HERE]
    import comet_sighted as M
    import pandas as pd
    from feasibility_checker import check_tables
    from synthetic import instances

    tables = university(name) if ":" in name else next(i for i in instances() if i["id"] == name)["tables"]
    M.VERBOSE, M.EXPLAIN, M.TIME_LIMIT, M.THREADS, M.SEED = False, False, seconds, 1, seed
    M.KEEP_PUBLISHED = ":" not in name and bool(tables.get("published_meetings"))
    for item in filter(None, settings.split(",")):
        key, value = item.split("=")
        if not hasattr(M, key):
            raise SystemExit(f"comet_sighted has no {key}")
        setattr(M, key, json.loads(value))
    out = dict(instance=name, seed=seed)
    t = time.monotonic()
    with contextlib.redirect_stdout(io.StringIO()):
        try:
            D = M.prepare_data(dict(tables) if ":" in name else {k: pd.DataFrame(v) for k, v in tables.items() if v})
            start, _, value = M.solve_stage1(D)
            out.update(objective=round(value, 6), gap=D["stage1_gap"])
            if out["gap"] is not None and math.isinf(out["gap"]):
                out["gap"] = None
        except (ValueError, RuntimeError) as exc:
            out["error"] = f"{type(exc).__name__}: {exc}"[:200]
    out.update(seconds=round(time.monotonic() - t, 2), memoryMB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024)
    print("\n@@" + json.dumps(out))


def main():
    from provenance import about
    from synthetic import instances

    ap = argparse.ArgumentParser()
    ap.add_argument("versions", nargs="+", metavar="label=folder[:SETTING=value,...]")
    ap.add_argument("--only", default="10,11", help="starts of instance names, or invented universities as name:seed:scale:kind")
    ap.add_argument("--seeds", type=int, default=3)
    ap.add_argument("--seconds", type=float, default=10)
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    versions = []
    for v in a.versions:
        label, rest = v.split("=", 1)
        root, _, settings = rest.partition(":")
        versions.append((label, os.path.abspath(root), settings))
    names = a.only.split(",") if ":" in a.only else [i["id"] for i in instances() if i.get("tables") and i["id"].startswith(tuple(a.only.split(",")))]
    made = about()

    def group(job):
        name, seed = job
        rows = []
        for label, root, settings in versions:
            run = subprocess.run([sys.executable, os.path.abspath(__file__), "--child", root, settings, name, str(seed), str(a.seconds)], capture_output=True, text=True)
            line = next((x[2:] for x in run.stdout.splitlines() if x.startswith("@@")), None)
            rows.append(dict(json.loads(line) if line else dict(instance=name, seed=seed, error=run.stderr[-300:]), version=label))
        return rows

    with ThreadPoolExecutor(a.jobs) as pool:
        rows = [r for rs in pool.map(group, [(n, s) for s in range(1, a.seeds + 1) for n in names]) for r in rs]
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(dict(made, secondsLimit=a.seconds, threads=1, versions=[dict(label=x, settings=z, commit=subprocess.run(["git", "-C", y, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()) for x, y, z in versions], rows=rows), f, indent=0)
    report(rows, [v[0] for v in versions])


def report(rows, labels):
    by = {(r["version"], r["instance"], r["seed"]): r for r in rows}
    keys = sorted({(r["instance"], r["seed"]) for r in rows})
    print("instance".ljust(16), *(x.rjust(12) for x in labels))
    for name in sorted({k[0] for k in keys}):
        cells = [[by[x, name, s].get("objective") for n, s in keys if n == name] for x in labels]
        print(name.ljust(16), *(f"{sum(c) / len(c):12.2f}" if None not in c else "no timetable" for c in cells))
    base = labels[0]
    for x in labels[1:]:
        ratios, better, worse = [], 0, 0
        for k in keys:
            p, q = by[(base, *k)].get("objective"), by[(x, *k)].get("objective")
            if p and q:
                ratios.append(math.log(q / p))
                better += q < p - 1e-6
                worse += q > p + 1e-6
        n = len(ratios)
        mean = sum(ratios) / n
        spread = 1.96 * math.sqrt(sum((r - mean) ** 2 for r in ratios) / max(1, n - 1) / n)
        t = [sum(by[(v, *k)].get("seconds", 0) for k in keys) for v in (base, x)]
        print(f"{x} against {base}: {better} better, {worse} worse of {n}; objective x{math.exp(mean):.3f} (95%: {math.exp(mean - spread):.3f} to {math.exp(mean + spread):.3f}); seconds {t[0]:.0f} -> {t[1]:.0f}")


if __name__ == "__main__":
    sys.path.insert(0, HERE)
    if sys.argv[1:2] == ["--child"]:
        child(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]), float(sys.argv[6]))
    else:
        main()
