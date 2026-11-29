"""
Course timetabling model, v1 (two stages).

Stage 1 decides the day and start hour of every meeting (each part of a
section's weekly hours, e.g. the "2" and the "1" of a 2+1 course).
Stage 2 assigns a classroom to every meeting, one day at a time.
Splitting the problem this way keeps it small enough to solve the whole
university (all sections of Fall 2026-27) on a laptop.

Every rule is tagged with its row in 2.BusinessRequirements.md (R..).
Rules marked [TEAM] are working assumptions of the team, not stated by
the client; each can be switched off with a flag.

Needs only scipy (>= 1.9, included in Anaconda) and pandas/matplotlib for
the report. Solver: HiGHS, which ships inside scipy.

Usage
    python model.py                          # base run, timetable from scratch
    python model.py --keep-published         # base run, stay close to the published schedule
    python model.py --weight empty_seats=0.05 --weight instructor_pref=1   # other weights
    python model.py --scenario close-room    # close the largest classroom, re-plan
    python model.py --scenario close-5       # close the five largest classrooms
    python model.py --scenario enrollment    # double the enrollment of the 5 largest lectures that still fit a room
    python model.py --scenario close-room --no-stability   # scenario from scratch
    python model.py --evaluate-published     # only score the published schedule
"""
import argparse
import csv
import os
import time
from collections import defaultdict

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_matrix

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
RESULTS = os.path.join(HERE, "results")
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]
AFTERNOON = 4                     # slot 4 = 12:40; R12 "afternoon" starts here [TEAM]

# ------------------------------------------------------------------- weights
# R1: the importance of each goal is set by the USER (supervisor, Nov 26, 2026):
# different weights give different timetables. Defaults below; change them in
# weights.csv (next to this file) or on the command line:
#     python model.py --weight instructor_pref=1 --weight empty_seats=0.05
DEFAULT_WEIGHTS = {
    "unplaced":        (1000, "per section that cannot be placed (R1)"),
    "moved":           (10,   "per meeting moved away from its published time; only when re-planning (R19)"),
    "room_change":     (5,    "per meeting moved to another classroom; only when re-planning (R19)"),
    "faculty_hour":    (3,    "per hour in a faculty meeting hour, FENS Wed 13:40-14:30 (R5, to confirm)"),
    "morning_rec":     (2,    "per recitation/lab/discussion starting before 12:40 (R12)"),
    "instructor_pref": (0.1,  "per point of instructor request penalty (R15)"),
    "empty_seats":     (0.01, "per empty seat-hour in the assigned classroom (R17)"),
}
W = {k: v[0] for k, v in DEFAULT_WEIGHTS.items()}


def load_weights(overrides=()):
    """Defaults -> weights.csv (if present) -> --weight name=value."""
    path = os.path.join(HERE, "weights.csv")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r["name"] in W:
                    W[r["name"]] = float(r["weight"])
    for o in overrides:
        k, v = o.split("=")
        if k not in W:
            raise SystemExit(f"unknown weight {k}; choose from {', '.join(W)}")
        W[k] = float(v)


def write_default_weights():
    path = os.path.join(HERE, "weights.csv")
    if not os.path.exists(path):
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["name", "weight", "meaning"])
            for k, (v, m) in DEFAULT_WEIGHTS.items():
                w.writerow([k, v, m])


# ----------------------------------------------------------------- small helper
class LinearModel:
    """Collects binary variables and rows, then calls scipy's HiGHS MILP."""

    def __init__(self):
        self.obj, self.rows, self.lb, self.ub = [], [], [], []

    def var(self, cost=0.0):
        self.obj.append(cost)
        return len(self.obj) - 1

    def add(self, coefs, lb=-np.inf, ub=np.inf):
        if coefs:
            self.rows.append(coefs)
            self.lb.append(lb)
            self.ub.append(ub)

    def solve(self, time_limit):
        n = len(self.obj)
        r, c, v = [], [], []
        for i, coefs in enumerate(self.rows):
            for j, a in coefs.items():
                r.append(i)
                c.append(j)
                v.append(a)
        A = coo_matrix((v, (r, c)), shape=(len(self.rows), n)).tocsr()
        res = milp(np.array(self.obj), integrality=np.ones(n),
                   bounds=Bounds(0, 1),
                   constraints=LinearConstraint(A, self.lb, self.ub),
                   options={"time_limit": time_limit, "disp": False,
                            "mip_rel_gap": 0.001})
        return res

    @property
    def size(self):
        return len(self.obj), len(self.rows)


# ------------------------------------------------------------------- data
def read(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return list(csv.DictReader(f))


def load(scenario):
    D = {}
    grid = read("time_grid.csv")
    D["n_slots"] = max(int(r["slot"]) for r in grid) + 1
    D["label"] = {(r["day"], int(r["slot"])): r["label"] for r in grid}
    D["rooms"] = {r["room"]: dict(cap=int(r["capacity"]), equip=r["equipment"])
                  for r in read("rooms.csv")}
    D["sections"] = {r["section"]: dict(codes=r["codes"], course=r["codes"],
                                        type=r["type"], ins=r["instructor"],
                                        parts=[int(x) for x in r["dist_of_hours"].split("+")],
                                        enroll=int(r["expected_enrollment"]),
                                        req=r["class_req"])
                     for r in read("sections.csv")}
    D["published"] = {(r["section"], int(r["part"])): (r["day"], int(r["start_slot"]), r["room"])
                      for r in read("published_meetings.csv")}
    D["common"] = {(r["day"], int(r["slot"])) for r in read("common_hours.csv")}
    D["unavail"] = {(r["instructor"], r["day"], int(r["slot"]))
                    for r in read("instructor_unavailability.csv")}
    D["pref"] = {(r["instructor"], r["day"], int(r["slot"])): int(r["penalty"])
                 for r in read("instructor_preferences.csv")}
    D["fixed"] = {(r["section"], int(r["part"])): (r["day"], int(r["start_slot"]))
                  for r in read("fixed_times.csv")}
    D["faculty_hours"] = defaultdict(set)      # subject -> {(day, slot)}
    if os.path.exists(os.path.join(DATA, "faculty_hours.csv")):
        for r in read("faculty_hours.csv"):
            for subj in r["subjects"].split(";"):
                D["faculty_hours"][subj].add((r["day"], int(r["slot"])))
    D["blocks"] = defaultdict(set)
    for r in read("academic_blocks.csv"):
        D["blocks"][r["block"]].add(r["course"])
    D["note"] = "base data"

    if scenario in ("close-room", "close-5"):   # P5: classrooms close for renovation
        n_close = 1 if scenario == "close-room" else 5
        big = sorted(D["rooms"], key=lambda r: -D["rooms"][r]["cap"])[:n_close]
        for r in big:
            del D["rooms"][r]
        D["note"] = "closed: " + ", ".join(big)
    elif scenario == "enrollment":           # P4: enrollment doubles in large sections
        biggest = max(r["cap"] for r in D["rooms"].values())
        fits = [s for s, sec in D["sections"].items()
                if sec["type"] == "lecture" and 2 * sec["enroll"] <= biggest]
        top = sorted(fits, key=lambda s: -D["sections"][s]["enroll"])[:5]
        for s in top:
            D["sections"][s]["enroll"] *= 2
        D["note"] = "enrollment doubled in " + ", ".join(top)
    return D


def lecture_clash_exempt(D):
    """Instructors whose lectures already overlap in the published schedule
    (team-taught or simultaneous sections, e.g. NS 101). The clash rule is not
    applied to them, otherwise the published schedule itself would be infeasible."""
    occ = defaultdict(int)
    for (s, k), (d, t, _) in D["published"].items():
        sec = D["sections"][s]
        if sec["type"] == "lecture" and sec["ins"]:
            for h in range(t, t + sec["parts"][k]):
                occ[(sec["ins"], d, h)] += 1
    return {i for (i, _, _), n in occ.items() if n > 1}


# --------------------------------------------------------- stage 1: times
def stage1(D, stability, time_limit, rules):
    S, n = D["sections"], D["n_slots"]
    exempt = lecture_clash_exempt(D)
    M = LinearModel()
    x = {}                                     # (s,k,day,start) -> var
    u = {s: M.var(W["unplaced"]) for s in S}      # R1

    for s, sec in S.items():
        lecture = sec["type"] == "lecture"
        for k, L in enumerate(sec["parts"]):
            pub = D["published"].get((s, k))
            for d in DAYS:
                for t in range(n - L + 1):                       # R7, R8: one block in the day
                    hrs = [(d, h) for h in range(t, t + L)]
                    if any(dh in D["common"] for dh in hrs):     # R5
                        continue
                    if lecture and any((sec["ins"], dd, h) in D["unavail"] for dd, h in hrs):
                        continue                                  # R4
                    if (s, k) in D["fixed"] and D["fixed"][(s, k)] != (d, t):
                        continue                                  # R6
                    cost = 0.0
                    if lecture:                                   # R15 instructor requests
                        cost += sum(D["pref"].get((sec["ins"], d, h), 0) for _, h in hrs) * W["instructor_pref"]
                    if rules["rec_afternoon"] and sec["type"] in ("recitation", "lab", "discussion") \
                            and t < AFTERNOON:
                        cost += W["morning_rec"]                     # R12
                    if stability and pub and (pub[0], pub[1]) != (d, t):
                        cost += W["moved"]                           # R19
                    fh = D["faculty_hours"].get(sec["course"].split()[0], ())
                    cost += W["faculty_hour"] * sum(1 for dh in hrs if dh in fh)   # faculty hour [TO CONFIRM]
                    x[(s, k, d, t)] = M.var(cost)

    cover = defaultdict(list)                  # (d,h) -> [(s,k,var)]
    for (s, k, d, t), v in x.items():
        for h in range(t, t + S[s]["parts"][k]):
            cover[(d, h)].append((s, k, v))

    # (1) each part placed exactly once, or the whole section is unplaced (R1)
    by_part = defaultdict(list)
    for (s, k, d, t), v in x.items():
        by_part[(s, k)].append(v)
    for s, sec in S.items():
        for k in range(len(sec["parts"])):
            coefs = {v: 1 for v in by_part[(s, k)]}
            coefs[u[s]] = 1
            M.add(coefs, 1, 1)

    # (2) parts of one section on different days [TEAM: true for every section
    #     in the published Fall 2026-27 schedule, not stated by the client]
    if rules["diff_days"]:
        for s, sec in S.items():
            if len(sec["parts"]) > 1:
                for d in DAYS:
                    M.add({x[key]: 1 for key in day_index(x, s, d)}, ub=1)

    # (3) an instructor teaches one lecture at a time (R3)
    by_ins = defaultdict(set)
    for s, sec in S.items():
        if sec["type"] == "lecture" and sec["ins"] and sec["ins"] not in exempt:
            by_ins[sec["ins"]].add(s)
    for (d, h), items in cover.items():
        per = defaultdict(dict)
        for s, k, v in items:
            i = S[s]["ins"]
            if s in by_ins.get(i, ()):
                per[i][v] = 1
        for coefs in per.values():
            if len(coefs) > 1:
                M.add(coefs, ub=1)

    # (4) academic blocks (R2). Students take ONE lecture section of each
    #     course in a block, so the rule depends on how many sections a course has:
    #     - two single-section courses: their lectures never overlap;
    #     - a single-section course A and a multi-section course B: at least one
    #       section of B does not overlap A (w[b] = 1 if section b overlaps A);
    #     - two multi-section courses: not modeled yet [OPEN] (e.g. first-year block).
    lec_of = defaultdict(list)
    for s, sec in S.items():
        if sec["type"] == "lecture":
            for c in sec["codes"].split("/"):
                lec_of[c].append(s)
    occ_v = defaultdict(dict)                  # (s,d,h) -> {var:1}
    for (d, h), items in cover.items():
        for s, k, v in items:
            occ_v[(s, d, h)][v] = 1
    D["block_pairs"] = {"single-single": 0, "single-multi": 0, "multi-multi (not modeled)": 0}
    done_pairs = set()
    for b, cs in D["blocks"].items():
        cs = [c for c in cs if lec_of.get(c)]
        singles = [c for c in cs if len(lec_of[c]) == 1]
        multis = [c for c in cs if len(lec_of[c]) > 1]
        # single-single: one row per hour over all single courses of the block
        if len(singles) > 1:
            D["block_pairs"]["single-single"] += len(singles) * (len(singles) - 1) // 2
            for d in DAYS:
                for h in range(n):
                    coefs = {}
                    for c in singles:
                        coefs.update(occ_v.get((lec_of[c][0], d, h), {}))
                    if len(coefs) > 1:
                        M.add(coefs, ub=1)
        for a in singles:
            sa = lec_of[a][0]
            for bc in multis:
                if (a, bc) in done_pairs:
                    continue
                done_pairs.add((a, bc))
                D["block_pairs"]["single-multi"] += 1
                w = {}
                for sb in lec_of[bc]:
                    if sb == sa:
                        continue
                    w[sb] = M.var(0)
                    for d in DAYS:
                        for h in range(n):
                            A_ = occ_v.get((sa, d, h), {})
                            B_ = occ_v.get((sb, d, h), {})
                            if A_ and B_:
                                coefs = dict(A_)
                                coefs.update(B_)
                                coefs[w[sb]] = -1
                                M.add(coefs, ub=1)   # both run at (d,h) -> w = 1
                if w:
                    M.add({v: 1 for v in w.values()}, ub=len(w) - 1)
        D["block_pairs"]["multi-multi (not modeled)"] += len(multis) * (len(multis) - 1) // 2

    # (5) recitation/lab/discussion does not overlap the lecture of its own
    #     course when the course has a single lecture section [TEAM, R12]
    if rules["coreq_no_overlap"]:
        lectures = defaultdict(list)
        for s, sec in S.items():
            if sec["type"] == "lecture":
                lectures[sec["course"]].append(s)
        single = {c: ls[0] for c, ls in lectures.items() if len(ls) == 1}
        for (d, h), items in cover.items():
            here = defaultdict(dict)
            for s, k, v in items:
                here[s][v] = 1
            for s, coefs in here.items():
                sec = S[s]
                if sec["type"] != "lecture" and single.get(sec["course"]) in here:
                    lec = here[single[sec["course"]]]
                    M.add({**coefs, **lec}, ub=1)

    # (6) enough rooms of each size every hour (R9, R10). Stage 2 picks the
    #     actual room; this keeps stage 1 from creating hours that no room
    #     assignment can serve.
    caps = sorted({r["cap"] for r in D["rooms"].values()})
    labs = [r for r in D["rooms"].values() if r["equip"] == "lab"]
    for (d, h), items in cover.items():
        prev = 0
        for q in caps:
            supply = sum(1 for r in D["rooms"].values() if r["cap"] >= q)
            coefs = {v: 1 for s, k, v in items if S[s]["enroll"] > prev}
            if len(coefs) > supply:
                M.add(coefs, ub=supply)
            prev = q
        lab_coefs = {v: 1 for s, k, v in items if S[s]["req"] == "lab"}
        if len(lab_coefs) > len(labs):
            M.add(lab_coefs, ub=len(labs))
        # sections larger than every room can never be placed
    too_big = [s for s, sec in S.items() if sec["enroll"] > max(caps)]
    for s in too_big:
        M.add({u[s]: 1}, 1, 1)

    nv, nr = M.size
    t0 = time.time()
    res = M.solve(time_limit)
    sol = res.x if res.x is not None else None
    if sol is None:
        raise SystemExit(f"Stage 1 found no solution: {res.message}")
    times = {(s, k): (d, t) for (s, k, d, t), v in x.items() if sol[v] > 0.5}
    unplaced = {s for s in S if sol[u[s]] > 0.5}
    return dict(times=times, unplaced=unplaced, vars=nv, rows=nr,
                seconds=time.time() - t0, status=res.message, gap=getattr(res, "mip_gap", None),
                exempt=exempt, too_big=too_big)


_day_cache = {}


def day_index(x, s, d):
    """Keys of x for section s on day d (built once)."""
    if not _day_cache:
        for key in x:
            _day_cache.setdefault((key[0], key[2]), []).append(key)
    return _day_cache.get((s, d), [])


# --------------------------------------------------------- stage 2: rooms
def stage2(D, times, stability, time_limit):
    S, R = D["sections"], D["rooms"]
    rooms_of = {}
    unassigned = set()
    for d in DAYS:
        M = LinearModel()
        y, v = {}, {}
        todays = [(s, k, t) for (s, k), (dd, t) in times.items() if dd == d]
        for s, k, t in todays:
            sec = S[s]
            pub = D["published"].get((s, k))
            v[(s, k)] = M.var(W["unplaced"])
            for r, room in R.items():
                if room["cap"] < sec["enroll"]:
                    continue                                       # R9
                if sec["req"] and sec["req"] != room["equip"]:
                    continue                                       # R10
                cost = sec["parts"][k] * (room["cap"] - sec["enroll"]) * W["empty_seats"]   # R17
                if stability and pub and pub[2] != r:
                    cost += W["room_change"]                           # R19
                y[(s, k, r)] = M.var(cost)
        for s, k, t in todays:
            coefs = {y[key]: 1 for key in y if key[0] == s and key[1] == k}
            coefs[v[(s, k)]] = 1
            M.add(coefs, 1, 1)                                     # one room per meeting (R8)
        use = defaultdict(dict)
        for (s, k, r), var in y.items():
            t = times[(s, k)][1]
            for h in range(t, t + S[s]["parts"][k]):
                use[(r, h)][var] = 1
        for coefs in use.values():
            if len(coefs) > 1:
                M.add(coefs, ub=1)                                 # one meeting per room per hour
        if not todays:
            continue
        res = M.solve(time_limit)
        sol = res.x
        for (s, k, r), var in y.items():
            if sol[var] > 0.5:
                rooms_of[(s, k)] = r
        for key, var in v.items():
            if sol[var] > 0.5:
                unassigned.add(key)
    return rooms_of, unassigned


# --------------------------------------------------------------- reporting
def evaluate(D, times, rooms_of, unplaced, stability=False):
    S, R = D["sections"], D["rooms"]
    placed = [s for s in S if s not in unplaced]
    moved = sum(1 for key, (d, t) in times.items()
                if key in D["published"] and D["published"][key][:2] != (d, t))
    moved_room = sum(1 for key, r in rooms_of.items()
                     if key in D["published"] and D["published"][key][2] != r)
    changed_sections = {key[0] for key, (d, t) in times.items()
                        if key in D["published"] and
                        (D["published"][key][:2] != (d, t) or D["published"][key][2] != rooms_of.get(key))}
    rec_morning = sum(1 for (s, k), (d, t) in times.items()
                      if S[s]["type"] in ("recitation", "lab", "discussion") and t < AFTERNOON)
    seat_h = sum(S[s]["parts"][k] * S[s]["enroll"] for (s, k), r in rooms_of.items())
    cap_h = sum(S[s]["parts"][k] * R[r]["cap"] for (s, k), r in rooms_of.items() if r in R)
    room_hours = sum(S[s]["parts"][k] for (s, k) in rooms_of)
    fac_hours = sum(1 for (s, k), (d, t) in times.items()
                    for h in range(t, t + S[s]["parts"][k])
                    if (d, h) in D["faculty_hours"].get(S[s]["course"].split()[0], ()))
    pref_pts = sum(D["pref"].get((S[s]["ins"], d, h), 0) for (s, k), (d, t) in times.items()
                   if S[s]["type"] == "lecture" for h in range(t, t + S[s]["parts"][k]))
    empty = cap_h - seat_h
    terms = {"unplaced": len(unplaced), "moved": moved, "room_change": moved_room,
             "faculty_hour": fac_hours, "morning_rec": rec_morning,
             "instructor_pref": pref_pts, "empty_seats": empty}
    if not stability:                      # from scratch: changes are not penalized
        terms.pop("moved"); terms.pop("room_change")
    avail = len(R) * (len(DAYS) * D["n_slots"] - len(D["common"]))
    return {"sections": len(S), "placed": len(placed), "unplaced": len(unplaced),
            "meetings moved in time": moved, "meetings moved to another room": moved_room,
            "sections changed": len(changed_sections),
            "recitation/lab/discussion before 12:40": rec_morning,
            "seat occupancy %": round(100 * seat_h / cap_h, 1) if cap_h else 0,
            "room-hours used %": round(100 * room_hours / avail, 1),
            "faculty-hour meetings": fac_hours, "instructor request penalty": pref_pts,
            "WEIGHTED OBJECTIVE (lower is better)": round(sum(W[k] * v for k, v in terms.items()), 1)}


def published_solution(D):
    times = {key: (d, t) for key, (d, t, r) in D["published"].items()}
    rooms_of = {key: r for key, (d, t, r) in D["published"].items() if r in D["rooms"]}
    return times, rooms_of


def write_results(D, times, rooms_of, unplaced, tag):
    os.makedirs(RESULTS, exist_ok=True)
    S = D["sections"]
    path = os.path.join(RESULTS, f"timetable_{tag}.csv")
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["section", "codes", "type", "instructor", "part", "day", "start", "end",
                    "room", "room_capacity", "expected_enrollment", "published_day",
                    "published_start", "published_room", "changed"])
        for (s, k), (d, t) in sorted(times.items(), key=lambda kv: (DAYS.index(kv[1][0]), kv[1][1], kv[0])):
            if s in unplaced:
                continue
            L = S[s]["parts"][k]
            r = rooms_of.get((s, k), "")
            pd_, pt, pr = D["published"].get((s, k), ("", "", ""))
            changed = int((pd_, pt) != (d, t) or pr != r)
            w.writerow([s, S[s]["codes"], S[s]["type"], S[s]["ins"], k + 1, d,
                        D["label"][(d, t)][:5], D["label"][(d, t + L - 1)][6:], r,
                        D["rooms"].get(r, {}).get("cap", ""), S[s]["enroll"],
                        pd_, D["label"].get((pd_, pt), "")[:5], pr, changed])
    with open(os.path.join(RESULTS, f"unplaced_{tag}.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["section", "codes", "type", "expected_enrollment"])
        for s in sorted(unplaced):
            w.writerow([s, S[s]["codes"], S[s]["type"], S[s]["enroll"]])
    return path


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--scenario", choices=["base", "close-room", "close-5", "enrollment"], default="base")
    p.add_argument("--keep-published", action="store_true",
                   help="base run: stay close to the published schedule (R19). Scenarios always do.")
    p.add_argument("--no-stability", action="store_true", help="scenarios: re-plan from scratch")
    p.add_argument("--weight", action="append", default=[], metavar="NAME=VALUE",
                   help="change one objective weight, e.g. --weight empty_seats=0.05")
    p.add_argument("--no-diff-days", action="store_true")
    p.add_argument("--no-rec-afternoon", action="store_true")
    p.add_argument("--no-coreq", action="store_true")
    p.add_argument("--time-limit", type=float, default=300)
    p.add_argument("--evaluate-published", action="store_true")
    a = p.parse_args()

    write_default_weights()
    load_weights(a.weight)
    D = load(a.scenario)
    print(f"Scenario: {a.scenario} ({D['note']})")
    if a.evaluate_published:
        times, rooms_of = published_solution(D)
        print(evaluate(D, times, rooms_of, set()))
        return
    rules = dict(diff_days=not a.no_diff_days, rec_afternoon=not a.no_rec_afternoon,
                 coreq_no_overlap=not a.no_coreq)
    # From scratch is the default (supervisor, Nov 26: no "current schedule" is
    # assumed). Re-planning scenarios stay close to the published schedule.
    stability = (a.keep_published or a.scenario != "base") and not a.no_stability
    print("Mode:", "re-plan, stay close to the published schedule" if stability else "from scratch")
    print("Weights:", ", ".join(f"{k}={v:g}" for k, v in W.items()))
    r1 = stage1(D, stability, a.time_limit, rules)
    print(f"Stage 1 (times): {r1['vars']:,} variables, {r1['rows']:,} constraints, "
          f"{r1['seconds']:.1f} s, {r1['status']}")
    rooms_of, unassigned = stage2(D, r1["times"], stability, a.time_limit)
    unplaced = set(r1["unplaced"]) | {s for s, k in unassigned}
    print(f"Stage 2 (rooms): {len(rooms_of)} meetings got a room, {len(unassigned)} did not")
    tag = a.scenario + ("_keep" if a.scenario == "base" and stability else
                        "_scratch" if a.scenario != "base" and not stability else "")
    path = write_results(D, r1["times"], rooms_of, unplaced, tag)
    res = evaluate(D, r1["times"], rooms_of, unplaced, stability)
    for k, v in res.items():
        print(f"  {k}: {v}")
    if r1["too_big"]:
        print("  Larger than every classroom:", ", ".join(r1["too_big"]))
    print(f"Results: {path}")


if __name__ == "__main__":
    main()
