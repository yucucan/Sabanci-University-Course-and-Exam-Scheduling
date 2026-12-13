"""End-to-end validation and solver benchmark across all 167 historical BannerWeb semester files.

Every past term is run through the built-in course scheduler with BENCHMARK_SECONDS (default
30) seconds, first with the default rules and then, when something is left unplaced, with the
Fit-All relaxations. Placement rates count sections as the scheduler does."""

from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import os
from pathlib import Path
import subprocess
import time
from typing import Dict, Tuple

from run_job import process

REPO_ROOT = Path(__file__).resolve().parent.parent
PAST_DIR = REPO_ROOT / "local-imports" / "past-semesters"


SECONDS = float(os.environ.get("BENCHMARK_SECONDS", "30"))


def _benchmark_one_semester(term_and_path: Tuple[str, str, str]) -> Dict:
    term, label, path_str = term_and_path
    p = Path(path_str)
    t_load = time.perf_counter()
    ws = json.loads(p.read_text(encoding="utf-8"))
    load_ms = (time.perf_counter() - t_load) * 1000.0

    # Verify classroom capacity invariant: every room capacity >= max demand assigned to it
    room_caps = {r["code"]: r["capacity"] for r in ws["classrooms"]}
    room_overflows = 0
    for c in ws["courses"]:
        for s in (*c["sections"], *c["labs"]):
            for m in [s, *s.get("additionalMeetings", [])]:
                rc = m.get("classroom")
                if rc and rc in room_caps and s["demand"] > room_caps[rc]:
                    room_overflows += 1

    # Run full Python + HiGHS solver under strict rules AND Fit-All mode to measure placement & timing
    t_strict = time.perf_counter()
    strict_res = process(
        {
            "kind": "courses",
            "state": ws,
            "settings": {"seconds": SECONDS},
        }
    )
    strict_ms = (time.perf_counter() - t_strict) * 1000.0

    # Sections as the scheduler counts them (sections and labs of courses that are On).
    total_secs = strict_res["metrics"]["sections"]
    strict_placed = strict_res["metrics"]["placed"]
    strict_unplaced = strict_res["metrics"]["unplaced"]
    fit_placed = strict_placed
    fit_ms = 0.0
    if strict_unplaced > 0:
        t_fit = time.perf_counter()
        fit_res = process(
            {
                "kind": "courses",
                "state": ws,
                "settings": {
                    "seconds": SECONDS,
                    "relaxations": {
                        "nonLectureStaff": True,
                        "academicBlocks": "lectures_single",
                        "teamLectures": True,
                        "sameDayParts": True,
                    },
                },
            }
        )
        fit_ms = (time.perf_counter() - t_fit) * 1000.0
        fit_placed = max(strict_placed, fit_res["metrics"]["placed"])

    return {
        "term": term,
        "label": label,
        "courses": len(ws["courses"]),
        "sections": total_secs,
        "classrooms": len(ws["classrooms"]),
        "maxRoomCapacity": max(room_caps.values(), default=0),
        "roomCapacityOverflows": room_overflows,
        "strictPlaced": strict_placed,
        "strictUnplaced": strict_unplaced,
        "strictHardViolations": len(strict_res.get("violations", [])),
        "strictUnplacedReasons": _reasons(strict_res),
        "strictSeatUtilPct": strict_res["metrics"].get("seatUtilizationPercent", 0),
        "fitAllPlaced": fit_placed,
        "loadMs": round(load_ms, 2),
        "strictSolveMs": round(strict_ms, 1),
        "fitAllSolveMs": round(fit_ms, 1),
    }


def _reasons(result: Dict) -> Dict[str, int]:
    out: Dict[str, int] = {}
    for finding in result.get("findings", []):
        if " — " in finding:
            reason = finding.split(" — ", 1)[1]
            out[reason] = out.get(reason, 0) + 1
    return out


def run_full_167_benchmark() -> Dict:
    wall_start = time.perf_counter()
    idx_path = PAST_DIR / "index.json"
    assert idx_path.exists(), "Missing index.json"
    idx = json.loads(idx_path.read_text(encoding="utf-8"))
    labels = {r["term"]: r.get("label", "") for r in idx.get("terms", [])}

    su_files = sorted((PAST_DIR / "suchedule").glob("*.json"))
    deft_files = sorted((PAST_DIR / "defterdar").glob("semester-*.json"))
    assert len(su_files) == 83, f"Expected 83 suchedule files, found {len(su_files)}"
    assert len(deft_files) == 83, f"Expected 83 defterdar files, found {len(deft_files)}"

    # 1. Check all 83 SUchedule JSON files + classroom capacity upper-bound rule
    t_su = time.perf_counter()
    su_checked = 0
    su_cap_violations = 0
    for sp in su_files:
        d = json.loads(sp.read_text(encoding="utf-8"))
        places = d.get("places", [])
        pcaps = d.get("placeCapacities", {})
        for c in d.get("courses", []):
            for cls in c.get("classes", []):
                for sec in cls.get("sections", []):
                    cap = int(sec.get("capacity", 0))
                    if cap <= 0:
                        su_cap_violations += 1
                    for m in sec.get("schedule", []):
                        pi = m.get("place", -1)
                        if 0 <= pi < len(places):
                            pl = places[pi]
                            # Every used room needs a capacity. A section's size estimate may exceed
                            # its room's: room capacities are no longer the maximum of the estimates
                            # (that inflated small rooms). The rebuilt workspaces are checked for
                            # room overflows below.
                            if pl and pl.upper() != "TBA" and pcaps.get(pl, 0) <= 0:
                                su_cap_violations += 1
        su_checked += 1
    su_check_ms = round((time.perf_counter() - t_su) * 1000.0, 1)

    # 2. Validate all 83 Defterdar JSON files through standalone WorkspaceSchema / server checked()
    t_schema = time.perf_counter()
    npx_cmd = "npx.cmd" if os.name == "nt" else "npx"
    schema_proc = subprocess.run(
        [
            npx_cmd,
            "tsx",
            "-e",
            (
                "import fs from 'node:fs'; import path from 'node:path'; "
                "import { checked } from './server/workspace-state'; "
                "const dir='local-imports/past-semesters/defterdar'; "
                "const files=fs.readdirSync(dir).filter(f=>f.endsWith('.json')); "
                "let ok=0; for(const f of files){ checked(JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'))); ok++; } "
                "console.log(JSON.stringify({validated: ok}));"
            ),
        ],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    schema_out = json.loads(schema_proc.stdout.strip().splitlines()[-1])
    schema_ms = round((time.perf_counter() - t_schema) * 1000.0, 1)

    # 3. Run Python + HiGHS solver across all 83 semesters in parallel
    tasks = [
        (p.stem.replace("semester-", ""), labels.get(p.stem.replace("semester-", ""), ""), str(p))
        for p in sorted(deft_files, reverse=True)
    ]
    workers = min(4, max(2, (os.cpu_count() or 4) // 2))
    results = []
    t_solve_wall = time.perf_counter()
    with ProcessPoolExecutor(max_workers=workers) as pool:
        futs = {pool.submit(_benchmark_one_semester, t): t[0] for t in tasks}
        for fut in as_completed(futs):
            res = fut.result()
            results.append(res)
            print(
                f"[{len(results):02d}/{len(tasks):02d}] {res['term']}: {res['strictPlaced']}/{res['sections']} strict "
                f"({res['fitAllPlaced']}/{res['sections']} fit), {res['strictHardViolations']} violations, "
                f"{res['roomCapacityOverflows']} room overflows, {res['strictSolveMs']}ms",
                flush=True,
            )
    solve_wall_s = round(time.perf_counter() - t_solve_wall, 2)
    results.sort(key=lambda r: r["term"], reverse=True)

    tot_secs = sum(r["sections"] for r in results)
    tot_strict_placed = sum(r["strictPlaced"] for r in results)
    tot_fit_placed = sum(r["fitAllPlaced"] for r in results)
    tot_strict_ms = sum(r["strictSolveMs"] for r in results)
    tot_fit_ms = sum(r["fitAllSolveMs"] for r in results)

    report = {
        "testedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "filesVerified": 1 + su_checked + schema_out["validated"],
        "indexVerified": 1,
        "sucheduleFilesVerified": su_checked,
        "sucheduleCapacityViolations": su_cap_violations,
        "sucheduleValidationMs": su_check_ms,
        "defterdarSchemaValidated": schema_out["validated"],
        "defterdarSchemaValidationMs": schema_ms,
        "parallelWorkers": workers,
        "secondsPerSemester": SECONDS,
        "totalSectionsTested": tot_secs,
        "totalStrictPlaced": tot_strict_placed,
        "strictPlacementRatePct": round(100.0 * tot_strict_placed / max(1, tot_secs), 2),
        "totalFitAllPlaced": tot_fit_placed,
        "fitAllPlacementRatePct": round(100.0 * tot_fit_placed / max(1, tot_secs), 2),
        "totalHardViolations": sum(r["strictHardViolations"] for r in results),
        "totalRoomCapacityOverflows": sum(r["roomCapacityOverflows"] for r in results),
        "avgStrictSolveMsPerSemester": round(tot_strict_ms / len(results), 1),
        "maxStrictSolveMs": max(r["strictSolveMs"] for r in results),
        "minStrictSolveMs": min(r["strictSolveMs"] for r in results),
        "cumulativeCpuSolveSeconds": round((tot_strict_ms + tot_fit_ms) / 1000.0, 2),
        "solverWallClockSeconds": solve_wall_s,
        "totalWallClockSeconds": round(time.perf_counter() - wall_start, 2),
        "semesters": results,
    }
    (PAST_DIR / "benchmark-report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return report


if __name__ == "__main__":
    rep = run_full_167_benchmark()
    summary = {k: v for k, v in rep.items() if k != "semesters"}
    print("167-File Benchmark Summary:\n" + json.dumps(summary, indent=2))
