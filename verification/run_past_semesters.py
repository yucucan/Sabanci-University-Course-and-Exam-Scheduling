"""Re-plan every archived semester with the team model and judge it with both checkers (feasibility_checker.py and independent/).

    .venv/Scripts/python verification/run_past_semesters.py [--jobs 2] [--seconds 150] [--only 2026]

Each term is a separate process, like a website run. Writes verification/results/past-semesters.json
after every term, so an interrupted run can be continued with --resume.
"""

import argparse
import itertools
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.join(HERE, "..", "local-imports", "past-semesters", "defterdar")


def one_term(path, seconds, threads, strict=False, site=False):
    """Runs in its own process: solve, check, print one JSON line."""
    sys.path[:0] = [HERE, os.path.join(HERE, "..", "prototype"), os.path.join(HERE, "..", "model"), os.path.join(HERE, "..")]
    import contextlib
    import io

    import comet_sighted as M
    from collections import Counter
    from feasibility_checker import check_workspace
    from independent.checker import check_courses
    from run_job import process
    from synthetic import SITE

    with open(path, encoding="utf-8") as f:
        before = json.load(f)
    record = dict(term=re.search(r"\d{6}", os.path.basename(path)).group(), solver=None)
    with contextlib.redirect_stdout(io.StringIO()):
        M.THREADS = threads
        record["publishedClashes"] = len(check_workspace(before, before))
        t0 = time.monotonic()
        try:
            settings = dict(SITE if site else {}, engine="team", seconds=seconds, leaveOut=not strict)
            result = process(dict(kind="courses", state=json.loads(json.dumps(before)), settings=dict(settings)))
        except Exception as exc:
            record.update(error=f"{type(exc).__name__}: {exc}"[:600], seconds=round(time.monotonic() - t0, 1))
            return record
        record["seconds"] = round(time.monotonic() - t0, 1)
        broken = check_workspace(before, result["candidate"], claimed=result["metrics"], site_settings=site)
        independent = check_courses(before, result["candidate"], settings, engine="team")
    m, team = result["metrics"], result["teamModel"]
    record.update(
        solver=team["solver"], sections=m["sections"], placed=m["placed"], violations=len(broken),
        violationKinds=dict(Counter(v.code for v in broken)), examples=broken[:5],
        websiteViolations=m["hardViolations"], independentViolations=len(independent), independentExamples=[str(x)[:200] for x in independent[:5]], objective=team["objective"], gap=team["gap"],
        keptFromBuiltin=len(team["keptFromBuiltin"]), leftOut=[f"{x['section']}: {x['reason']}" for x in team["leftOut"]][:30],
        modelErrors=team["modelErrors"][:5],
    )
    return record


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=2)
    ap.add_argument("--threads", type=int, default=8)
    ap.add_argument("--seconds", type=int, default=150)
    ap.add_argument("--only", default="")
    ap.add_argument("--strict", action="store_true", help="without the leaveOut setting")
    ap.add_argument("--site", action="store_true", help="with the settings of the Create timetable button")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--out", default=os.path.join(HERE, "results", "past-semesters.json"))
    ap.add_argument("--term", help=argparse.SUPPRESS)
    a = ap.parse_args()
    if a.term:
        print("\nRESULT " + json.dumps(one_term(a.term, a.seconds, a.threads, a.strict, a.site)), flush=True)
        return
    from provenance import about

    made = about()
    a.out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    done = {}
    if a.resume and os.path.exists(a.out):
        with open(a.out, encoding="utf-8") as f:
            done = {r["term"]: r for r in json.load(f)["terms"]}
    files = sorted(f for f in os.listdir(ARCHIVE) if re.search(a.only or ".", f) and re.search(r"\d{6}", f).group() not in done)
    # A full term needs about 3 GB, so only one large term runs at a time; the other workers
    # take the small ones.
    size = {f: os.path.getsize(os.path.join(ARCHIVE, f)) for f in files}
    small = [f for f in files if size[f] < 0.4 * max(size.values())] if a.jobs > 1 else []
    large = sorted(set(files) - set(small), key=lambda f: -size[f])

    def run(name):
        args = [sys.executable, os.path.abspath(__file__), "--term", os.path.join(ARCHIVE, name), "--seconds", str(a.seconds),
                "--threads", str(a.threads), *(["--strict"] if a.strict else []), *(["--site"] if a.site else [])]
        p = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", env=dict(os.environ, PYTHONUTF8="1"))
        line = next((x for x in reversed(p.stdout.splitlines()) if x.startswith("RESULT ")), None)
        term = re.search(r"\d{6}", name).group()
        r = json.loads(line[7:]) if line else dict(term=term, error=f"exit {p.returncode}: {p.stderr[-400:]}")
        done[term] = r
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(dict(made, leaveOut=not a.strict, siteSettings=a.site, seconds=a.seconds, threads=a.threads, jobs=a.jobs,
                           terms=[done[k] for k in sorted(done)]), f, ensure_ascii=False, indent=1)
        print(term, r.get("error") or f"{r['placed']}/{r['sections']} violations {r['violations']} (site {r['websiteViolations']}, independent {r['independentViolations']}) "
              f"obj {r['objective']} gap {r['gap']} {r['seconds']} s {r['solver']}", flush=True)

    with ThreadPoolExecutor(1) as one, ThreadPoolExecutor(max(1, a.jobs - 1)) as others:
        for done_ in itertools.chain(one.map(run, large), others.map(run, small)):
            pass
    rows = list(done.values())
    good = [r for r in rows if "error" not in r]
    print(f"\n{len(rows)} terms, {len(rows) - len(good)} failed runs, {sum(r['violations'] for r in good)} violations ({sum(r['independentViolations'] for r in good)} independent), "
          f"{sum(r['placed'] for r in good)}/{sum(r['sections'] for r in good)} sections placed")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
