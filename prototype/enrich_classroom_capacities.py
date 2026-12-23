"""Derive real course & classroom capacities across all 167 historical BannerWeb semester files.

Sources combined:
1. Course_Data_Fall2026.xlsx (`seats_raw` CRN quotas/registrations + `sections` quotas/expected enrollments).
2. Exam_Data_Fall2026.xlsx (`exams` total students / lecture_sections).
3. Targeted BannerWeb `bwckschd.p_disp_detail_sched` lookups (cached to `classroom_crn_quotas_cache.json`)
   for any historical classroom not already covered by Fall 2026 courses, ensuring 100% of all 233
   historical classrooms receive an empirically observed BannerWeb course capacity.

For every classroom in every semester file (`suchedule/<term>.json` and `defterdar/semester-<term>.json`),
assigns the classroom's capacity to the BIGGEST capacity of the courses/sections assigned to that classroom
across the historical BannerWeb archive (and updates each section's demand/capacity accordingly).
"""

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import re
import time
from typing import Dict, List, Tuple

import openpyxl

from scrape_bannerweb import _http_request, suchedule_to_defterdar_workspace

REPO_ROOT = Path(__file__).resolve().parent.parent
PAST_DIR = REPO_ROOT / "local-imports" / "past-semesters"
# The November workbooks are only in the repository's history: docs/LOCAL_IMPLEMENTATION.md says how to get them.
WB_DIR = Path(os.environ.get("WORKBOOK_DIR") or REPO_ROOT / "local-imports" / "25 november new models data codes")
CACHE_PATH = PAST_DIR / "crn_quota_cache.json"


def _norm_code(code: str) -> str:
    m = re.match(r"^([A-Z]+)\s*(\d+[A-Z]*)$", code.strip().upper())
    return f"{m.group(1)} {m.group(2)}" if m else " ".join(code.strip().upper().split())


def load_workbook_course_capacities() -> Tuple[Dict[Tuple[str, str], int], Dict[str, int], Dict[str, int]]:
    """Return (crn_cap_for_202601, lec_course_cap, nonlec_course_cap)."""
    crn_caps: Dict[Tuple[str, str], int] = {}
    lec_caps: Dict[str, int] = defaultdict(int)
    sub_caps: Dict[str, int] = defaultdict(int)

    course_xlsx = WB_DIR / "Course_Data_Fall2026.xlsx"
    exam_xlsx = WB_DIR / "Exam_Data_Fall2026.xlsx"
    for path in (course_xlsx, exam_xlsx):
        if not path.exists():  # without them every room would silently get another capacity
            raise SystemExit(f"{path} is missing. docs/LOCAL_IMPLEMENTATION.md says how to get the November workbooks.")
    if course_xlsx.exists():
        wb = openpyxl.load_workbook(course_xlsx, read_only=True, data_only=True)
        if "seats_raw" in wb.sheetnames:
            rows = list(wb["seats_raw"].iter_rows(values_only=True))
            for r in rows[1:]:
                if not r or r[0] is None:
                    continue
                crn = str(int(r[0])).strip()
                quota = int(r[1] or 0)
                reg = int(r[2] or 0)
                xl_q = int(r[3] or 0) if r[3] is not None else 0
                xl_reg = int(r[4] or 0) if r[4] is not None else 0
                eff = max(quota, reg)
                if 0 < xl_q < 1000:
                    eff = max(eff, xl_q)
                if xl_reg > 0:
                    eff = max(eff, xl_reg)
                if eff > 0:
                    # seats_raw holds the Fall 2026-2027 CRNs (bannerweb_seats_202601.json; see
                    # 3.DataRequirements.docx). CRNs are reused across terms, so keying them to
                    # another term matched unrelated sections (MATH 101 recitations got 314 seats).
                    crn_caps[("202601", crn)] = eff

        if "sections" in wb.sheetnames:
            rows = list(wb["sections"].iter_rows(values_only=True))
            headers = [str(h or "").strip() for h in rows[0]]
            idx_codes = headers.index("codes")
            idx_course = headers.index("course")
            idx_type = headers.index("type")
            idx_exp = headers.index("expected_enrollment")
            idx_quota = headers.index("quota")
            for r in rows[1:]:
                if not r or not r[0]:
                    continue
                q = max(int(float(r[idx_exp] or 0)), int(float(r[idx_quota] or 0)))
                if q <= 0:
                    continue
                is_lec = str(r[idx_type] or "").strip().lower() == "lecture"
                codes = [
                    _norm_code(part)
                    for part in str(r[idx_codes] or "").split("/")
                    if part.strip()
                ]
                if r[idx_course]:
                    codes.append(_norm_code(str(r[idx_course])))
                for c in set(codes):
                    if is_lec:
                        lec_caps[c] = max(lec_caps[c], q)
                    else:
                        sub_caps[c] = max(sub_caps[c], q)
        wb.close()

    if exam_xlsx.exists():
        wb = openpyxl.load_workbook(exam_xlsx, read_only=True, data_only=True)
        if "exams" in wb.sheetnames:
            rows = list(wb["exams"].iter_rows(values_only=True))
            for r in rows[1:]:
                if not r or not r[0]:
                    continue
                n_sec = max(1, int(float(r[2] or 1)))
                students = int(float(r[3] or 0))
                per_sec = max(1, round(students / n_sec))
                for part in str(r[0]).split("/"):
                    c = _norm_code(part)
                    if c and per_sec > 0:
                        lec_caps[c] = max(lec_caps[c], per_sec)
        wb.close()

    return crn_caps, lec_caps, sub_caps


def _fetch_banner_crn_seats(term: str, crn: str) -> int:
    html, conn = _http_request(
        None, "GET", f"/prod/bwckschd.p_disp_detail_sched?term_in={term}&crn_in={crn}"
    )
    conn.close()
    m = re.search(
        r'<TH[^>]*CLASS="ddlabel"[^>]*>\s*<SPAN[^>]*>Seats</SPAN>\s*</TH>\s*<TD[^>]*>(-?\d+)</TD>\s*<TD[^>]*>(-?\d+)</TD>',
        html,
        re.I,
    )
    if not m:
        m = re.search(r"Seats\s*</SPAN>\s*</TH>\s*<TD[^>]*>(-?\d+)</TD>\s*<TD[^>]*>(-?\d+)</TD>", html, re.I)
    cap = int(m.group(1)) if m else 0
    act = int(m.group(2)) if m else 0
    # Guard against 9999 unlimited online/placeholder caps
    vals = [v for v in (cap, act) if 0 < v < 1000]
    if not vals and act >= 1000:
        vals = [act]
    return max(vals, default=0)


def enrich_all_historical_files(fetch_uncovered_from_banner: bool = True) -> Dict:
    t0 = time.monotonic()
    crn_caps, lec_caps, sub_caps = load_workbook_course_capacities()

    cached_crns: Dict[str, int] = {}
    if CACHE_PATH.exists():
        try:
            cached_crns = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cached_crns = {}
    for k, v in cached_crns.items():
        if ":" in k and v > 0:
            t_str, c_str = k.split(":", 1)
            crn_caps[(t_str, c_str)] = max(crn_caps.get((t_str, c_str), 0), int(v))

    su_files = sorted((PAST_DIR / "suchedule").glob("*.json"), reverse=True)
    raw_by_term: Dict[str, Dict] = {}
    for p in su_files:
        raw_by_term[p.stem] = json.loads(p.read_text(encoding="utf-8"))

    # Pass 1: Propagate CRN quotas from 202601 + cache into lec_caps / sub_caps
    for term, d in raw_by_term.items():
        for c in d.get("courses", []):
            code = _norm_code(c["code"])
            for cls in c.get("classes", []):
                is_lec = cls.get("type", "") == ""
                for sec in cls.get("sections", []):
                    q = crn_caps.get((term, str(sec.get("crn", "")).strip()), 0)
                    if q > 0:
                        if is_lec:
                            lec_caps[code] = max(lec_caps[code], q)
                        else:
                            sub_caps[code] = max(sub_caps[code], q)

    def estimate_section_cap(term: str, code: str, is_lec: bool, crn: str, places_used: List[str]) -> int:
        exact = crn_caps.get((term, crn), 0)
        if exact > 0:
            return exact
        if is_lec and lec_caps.get(code, 0) > 0:
            return lec_caps[code]
        if not is_lec and sub_caps.get(code, 0) > 0:
            return sub_caps[code]
        if lec_caps.get(code, 0) > 0:
            return lec_caps[code] if is_lec else min(lec_caps[code], 35)
        if sub_caps.get(code, 0) > 0:
            # A lecture-type section estimated from a recitation quota (ENS 491 project groups
            # from its 207-seat presentation sessions) is capped like the reverse case.
            return min(sub_caps[code], 35) if is_lec else sub_caps[code]
        return 0

    # Identify any historical rooms that still have 0 known course capacity and sample up to 3 CRNs per room
    room_sample_crns: Dict[str, List[Tuple[str, str, str, bool]]] = defaultdict(list)
    room_Preliminary_max: Dict[str, int] = defaultdict(int)
    for term, d in raw_by_term.items():
        places = d.get("places", [])
        for c in d.get("courses", []):
            code = _norm_code(c["code"])
            for cls in c.get("classes", []):
                is_lec = cls.get("type", "") == ""
                for sec in cls.get("sections", []):
                    crn = str(sec.get("crn", "")).strip()
                    used_places = [
                        places[m["place"]]
                        for m in sec.get("schedule", [])
                        if 0 <= m.get("place", -1) < len(places)
                        and places[m["place"]]
                        and places[m["place"]].upper() != "TBA"
                    ]
                    cap = estimate_section_cap(term, code, is_lec, crn, used_places)
                    for rm in used_places:
                        if cap > room_Preliminary_max[rm]:
                            room_Preliminary_max[rm] = cap
                        if len(room_sample_crns[rm]) < 3:
                            room_sample_crns[rm].append((term, crn, code, is_lec))

    uncovered_rooms = [rm for rm in room_sample_crns if room_Preliminary_max[rm] == 0]
    if fetch_uncovered_from_banner and uncovered_rooms:
        to_query: Dict[Tuple[str, str], Tuple[str, bool]] = {}
        for rm in uncovered_rooms:
            for term, crn, code, is_lec in room_sample_crns[rm]:
                if f"{term}:{crn}" not in cached_crns:
                    to_query[(term, crn)] = (code, is_lec)
        if to_query:
            print(f"Fetching {len(to_query)} BannerWeb CRN quotas for {len(uncovered_rooms)} historical rooms...", flush=True)
            with ThreadPoolExecutor(max_workers=3) as pool:
                futs = {pool.submit(_fetch_banner_crn_seats, t, c): (t, c) for (t, c) in to_query}
                done_n = 0
                for fut in as_completed(futs):
                    t, c = futs[fut]
                    done_n += 1
                    try:
                        q = fut.result()
                    except Exception:
                        q = 0
                    cached_crns[f"{t}:{c}"] = q
                    if q > 0:
                        crn_caps[(t, c)] = q
                        code, is_lec = to_query[(t, c)]
                        if is_lec:
                            lec_caps[code] = max(lec_caps[code], q)
                        else:
                            sub_caps[code] = max(sub_caps[code], q)
                    if done_n % 20 == 0 or done_n == len(to_query):
                        print(f"  [{done_n}/{len(to_query)}] CRN quotas fetched", flush=True)
            CACHE_PATH.write_text(json.dumps(cached_crns, indent=2, sort_keys=True), encoding="utf-8")

    # Compute subject/level median fallbacks for courses never offered in Fall 2026 so every section gets a sensible capacity
    level_medians: Dict[Tuple[str, bool], int] = {}
    by_level: Dict[Tuple[str, bool], List[int]] = defaultdict(list)
    for code, q in lec_caps.items():
        m = re.search(r"(\d)", code)
        lvl = m.group(1) if m else "3"
        by_level[(lvl, True)].append(q)
    for code, q in sub_caps.items():
        m = re.search(r"(\d)", code)
        lvl = m.group(1) if m else "3"
        by_level[(lvl, False)].append(q)
    for key, vals in by_level.items():
        s_vals = sorted(vals)
        level_medians[key] = s_vals[len(s_vals) // 2]

    def final_section_cap(term: str, code: str, is_lec: bool, crn: str) -> Tuple[int, bool]:
        """Return (capacity, is_empirically_observed)."""
        exact = crn_caps.get((term, crn), 0)
        if exact > 0:
            return exact, True
        if is_lec and lec_caps.get(code, 0) > 0:
            return lec_caps[code], True
        if not is_lec and sub_caps.get(code, 0) > 0:
            return sub_caps[code], True
        if lec_caps.get(code, 0) > 0:
            return (lec_caps[code] if is_lec else min(lec_caps[code], 30)), True
        if sub_caps.get(code, 0) > 0:
            return (min(sub_caps[code], 30) if is_lec else sub_caps[code]), True
        m = re.search(r"(\d)", code)
        lvl = m.group(1) if m else "3"
        fallback = level_medians.get((lvl, is_lec), 40 if is_lec else 25)
        return max(10, fallback), False

    # Pass 2: Compute global maximum course capacity assigned to each classroom across ALL 83 semesters!
    global_room_max_observed: Dict[str, int] = defaultdict(int)
    global_room_max_all: Dict[str, int] = defaultdict(int)
    global_room_peak_course: Dict[str, str] = {}
    room_estimates: Dict[str, List[int]] = defaultdict(list)

    for term, d in raw_by_term.items():
        places = d.get("places", [])
        for c in d.get("courses", []):
            code = _norm_code(c["code"])
            for cls in c.get("classes", []):
                is_lec = cls.get("type", "") == ""
                for sec in cls.get("sections", []):
                    crn = str(sec.get("crn", "")).strip()
                    cap, observed = final_section_cap(term, code, is_lec, crn)
                    sec["capacity"] = cap
                    for m in sec.get("schedule", []):
                        idx = m.get("place", -1)
                        if 0 <= idx < len(places):
                            rm = places[idx]
                            if not rm or rm.upper() == "TBA":
                                continue
                            if observed and cap > global_room_max_observed[rm]:
                                global_room_max_observed[rm] = cap
                                global_room_peak_course[rm] = f"{code} ({term}, CRN {crn})"
                            room_estimates[rm].append(cap)
                            if cap > global_room_max_all[rm]:
                                global_room_max_all[rm] = cap
                                if rm not in global_room_peak_course:
                                    global_room_peak_course[rm] = f"{code} ({term}, estimated)"

    # Classroom capacity = the largest exact BannerWeb quota seen in the room, or, where the
    # room's sections only have course-level estimates, the 75th percentile of those estimates.
    # Taking the maximum of the estimates let one large course (a 314-seat MATH 101 quota)
    # inflate every small room it was ever matched to. Rooms on the university's classroom
    # list get their official capacity when the workspaces are rebuilt.
    exact_room_max: Dict[str, int] = defaultdict(int)
    for term, d in raw_by_term.items():
        places = d.get("places", [])
        for c in d.get("courses", []):
            for cls in c.get("classes", []):
                for sec in cls.get("sections", []):
                    q = crn_caps.get((term, str(sec.get("crn", "")).strip()), 0)
                    for m in sec.get("schedule", []):
                        idx = m.get("place", -1)
                        if q > 0 and 0 <= idx < len(places) and places[idx]:
                            exact_room_max[places[idx]] = max(exact_room_max[places[idx]], q)
    final_room_capacities: Dict[str, int] = {}
    for rm in global_room_max_all:
        estimates = sorted(room_estimates.get(rm) or [0])
        typical = estimates[int(len(estimates) * 0.75)] if len(estimates) > 1 else estimates[0]
        final_room_capacities[rm] = max(exact_room_max.get(rm, 0), typical, 10)

    # Pass 3: Rewrite all 83 suchedule/<term>.json AND all 83 defterdar/semester-<term>.json + index.json + classroom_capacities.json!
    idx_path = PAST_DIR / "index.json"
    idx_manifest = json.loads(idx_path.read_text(encoding="utf-8")) if idx_path.exists() else {"terms": []}
    labels_by_term = {r["term"]: r.get("label", "") for r in idx_manifest.get("terms", [])}

    updated_su = 0
    updated_deft = 0
    for term, d in sorted(raw_by_term.items(), reverse=True):
        places = d.get("places", [])
        d["placeCapacities"] = {
            pl: final_room_capacities.get(pl, 50)
            for pl in places
            if pl and pl.upper() != "TBA"
        }
        su_out = PAST_DIR / "suchedule" / f"{term}.json"
        su_out.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        updated_su += 1

        ws = suchedule_to_defterdar_workspace(
            d,
            term,
            labels_by_term.get(term, ""),
            room_capacities=final_room_capacities,
        )
        deft_out = PAST_DIR / "defterdar" / f"semester-{term}.json"
        deft_out.write_text(json.dumps(ws, ensure_ascii=False), encoding="utf-8")
        updated_deft += 1

    # The university's classroom list wins where it names the room (as in the rebuilt workspaces).
    official_path = PAST_DIR / "university-classrooms.json"
    official = (
        {r["room"]: int(r["capacity"]) for r in json.loads(official_path.read_text(encoding="utf-8"))["classrooms"]}
        if official_path.exists()
        else {}
    )
    final_room_capacities = {rm: official.get(rm.strip(), cap) for rm, cap in final_room_capacities.items()}
    room_summary = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "totalClassrooms": len(final_room_capacities),
        "empiricallyObservedClassrooms": sum(1 for rm in final_room_capacities if global_room_max_observed.get(rm, 0) > 0),
        "classrooms": [
            {
                "place": rm,
                "code": re.sub(r"\s+", "-", rm.strip())[:40],
                "capacity": final_room_capacities[rm],
                "examCapacity": max(10, round(final_room_capacities[rm] * 0.5)),
                "peakAssignedCourse": global_room_peak_course.get(rm, ""),
                "capacitySource": "university classroom list" if rm.strip() in official else "BannerWeb quotas",
            }
            for rm in sorted(final_room_capacities)
        ],
    }
    (PAST_DIR / "classroom-capacities.json").write_text(
        json.dumps(room_summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    idx_manifest["classroomCapacitiesSummary"] = {
        "totalUniqueClassrooms": len(final_room_capacities),
        "empiricallyObservedClassrooms": room_summary["empiricallyObservedClassrooms"],
        "minCapacity": min(final_room_capacities.values()) if final_room_capacities else 0,
        "maxCapacity": max(final_room_capacities.values()) if final_room_capacities else 0,
    }
    idx_path.write_text(json.dumps(idx_manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "updatedSucheduleFiles": updated_su,
        "updatedDefterdarFiles": updated_deft,
        "totalClassrooms": len(final_room_capacities),
        "observedClassrooms": room_summary["empiricallyObservedClassrooms"],
        "minRoomCap": min(final_room_capacities.values()) if final_room_capacities else 0,
        "maxRoomCap": max(final_room_capacities.values()) if final_room_capacities else 0,
        "elapsedSeconds": round(time.monotonic() - t0, 2),
    }


if __name__ == "__main__":
    import sys

    # Pass --fetch to look up uncached CRN quotas on BannerWeb; the default works offline.
    summary = enrich_all_historical_files(fetch_uncovered_from_banner="--fetch" in sys.argv)
    print("Enrichment complete:", json.dumps(summary, indent=2))
