"""
Final exam scheduling prototype (Fall 2026-27). Reads exam_data/*.csv
(made by build_exam_instance.py).

Decision: the day and slot of every course's final exam.

Rules (BRD X1-X7). OFFICIAL (Student Resources, confirmed by the supervisor on
Nov 26, 2026): four exam periods a day, 09:00-11:30, 11:50-14:20, 14:40-17:10,
17:30-20:00, and at most two exams per student per day. The importance of each
soft goal is set by the user (exam_weights.csv or --weight name=value).
  hard  - every exam gets one slot (or is reported unplaced)                 X2
  hard  - two exams that share students are never in the same slot           X3/X7
  hard  - a cohort (an academic block) has at most MAX_PER_DAY exams a day   X3
  hard  - seats: the students sitting in one slot fit in all rooms together  X6
  stage 2 - rooms: each exam is split over as few classrooms as possible,
          one exam per room per slot                                          X6
  soft  - staggering: shared students with two exams on the same day, or on
          two consecutive days, cost points                                   X4
  soft  - grading load: exams with a high grading load placed late cost points X5

Two references: a greedy "compressed" schedule (earliest feasible slot, biggest
exams first) and the REAL Fall 2025-26 final exam schedule (archived public
BannerWeb page), compared on the exams the two terms have in common.

Usage:
    python exam_model.py
    python exam_model.py --max-per-day 3
    python exam_model.py --seat-factor 0.5  # every other seat empty in exams
    python exam_model.py --weight next_day=3 --weight grading=0  # other weights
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
DATA = os.path.join(HERE, "exam_data")
COURSE_DATA = os.path.join(HERE, "data")
RESULTS = os.path.join(HERE, "results")

# Weights: set by the USER (supervisor, Nov 26, 2026). Defaults below; change
# them in exam_weights.csv (next to this file) or with --weight name=value.
DEFAULT_WEIGHTS = {
    "unplaced": (1000, "per exam that cannot be placed (X2)"),
    "same_day": (5.0,  "per 100 shared students with two exams on the same day (X4)"),
    "next_day": (1.0,  "per 100 shared students with exams on consecutive days (X4)"),
    "grading":  (0.5,  "per (grading load / 40) per day of delay (X5)"),
    "room":     (1.0,  "stage 2: per classroom used, each room needs a proctor (X6)"),
}
W = {k: v[0] for k, v in DEFAULT_WEIGHTS.items()}


def load_weights(overrides=()):
    path = os.path.join(HERE, "exam_weights.csv")
    if not os.path.exists(path):
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["name", "weight", "meaning"])
            for k, (v, m) in DEFAULT_WEIGHTS.items():
                w.writerow([k, v, m])
    with open(path, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["name"] in W:
                W[r["name"]] = float(r["weight"])
    for o in overrides:
        k, v = o.split("=")
        if k not in W:
            raise SystemExit(f"unknown weight {k}; choose from {', '.join(W)}")
        W[k] = float(v)

SEAT_FACTOR = 1.0      # ASSUMED: share of a room's seats usable in an exam (to confirm)


def read(path):
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def load():
    exams = {r["exam"]: dict(students=int(r["students"]), load=float(r["grading_load"]),
                             level=r["level"]) for r in read(os.path.join(DATA, "exams.csv"))}
    slots = read(os.path.join(DATA, "exam_slots.csv"))
    days = list(dict.fromkeys(s["date"] for s in slots))
    T = [(s["date"], int(s["slot"]), s["start"], s["weekday"]) for s in slots]
    shared = {(r["exam_a"], r["exam_b"]): int(r["shared_students"])
              for r in read(os.path.join(DATA, "shared_students.csv"))}
    seats = sum(int(int(r["capacity"]) * SEAT_FACTOR) for r in read(os.path.join(DATA, "exam_rooms.csv")))
    # cohorts = academic blocks, expressed as exams
    exam_of = {c: e for e in exams for c in e.split("/")}
    cohorts = defaultdict(set)
    for r in read(os.path.join(COURSE_DATA, "academic_blocks.csv")):
        if r["course"] in exam_of:
            cohorts[r["block"]].add(exam_of[r["course"]])
    return exams, T, days, shared, seats, cohorts


class LinearModel:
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
        r, c, v = [], [], []
        for i, coefs in enumerate(self.rows):
            for j, a in coefs.items():
                r.append(i)
                c.append(j)
                v.append(a)
        n = len(self.obj)
        A = coo_matrix((v, (r, c)), shape=(len(self.rows), n)).tocsr()
        return milp(np.array(self.obj), integrality=np.ones(n), bounds=Bounds(0, 1),
                    constraints=LinearConstraint(A, self.lb, self.ub),
                    options={"time_limit": time_limit, "mip_rel_gap": 0.001})


def solve(exams, T, days, shared, seats, cohorts, max_per_day, time_limit, forbidden=()):
    M = LinearModel()
    day_idx = {d: i for i, d in enumerate(days)}
    x = {}
    for e, ex in exams.items():
        for t in T:
            x[(e, t)] = M.var(W["grading"] * ex["load"] / 40 * day_idx[t[0]])      # X5
    u = {e: M.var(W["unplaced"]) for e in exams}
    for e in exams:                                                             # X2
        coefs = {x[(e, t)]: 1 for t in T}
        coefs[u[e]] = 1
        M.add(coefs, 1, 1)
    for (a, b) in shared:                                                       # X3/X7
        for t in T:
            M.add({x[(a, t)]: 1, x[(b, t)]: 1}, ub=1)
    for b, es in cohorts.items():                                               # X3
        if len(es) > max_per_day:
            for d in days:
                M.add({x[(e, t)]: 1 for e in es for t in T if t[0] == d}, ub=max_per_day)
    for t in T:                                                                 # X6
        M.add({x[(e, t)]: ex["students"] for e, ex in exams.items()}, ub=seats)
    for e, t in forbidden:          # slots in which stage 2 found no rooms for e
        M.add({x[(e, t)]: 1}, ub=0)
    # X4 staggering: s = 1 if exams a and b are on day d (resp. d and d+1)
    for (a, b), n in shared.items():
        for i, d in enumerate(days):
            xa = {x[(a, t)]: 1 for t in T if t[0] == d}
            xb = {x[(b, t)]: 1 for t in T if t[0] == d}
            s = M.var(W["same_day"] * n / 100)
            M.add({**xa, **xb, s: -1}, ub=1)
            if i + 1 < len(days):
                d2 = days[i + 1]
                for p, q in ((a, b), (b, a)):
                    xp = {x[(p, t)]: 1 for t in T if t[0] == d}
                    xq = {x[(q, t)]: 1 for t in T if t[0] == d2}
                    s2 = M.var(W["next_day"] * n / 100)
                    M.add({**xp, **xq, s2: -1}, ub=1)
    t0 = time.time()
    res = M.solve(time_limit)
    if res.x is None:
        raise SystemExit(f"No solution: {res.message}")
    sol = res.x
    assign = {e: t for (e, t), v in x.items() if sol[v] > 0.5}
    return assign, time.time() - t0, len(M.obj), len(M.rows), res.message


def assign_rooms(assign, exams, time_limit=30):
    """Stage 2: for every slot, split each exam over classrooms so that its
    students fit, one exam per room, using as few rooms as possible (X6)."""
    rooms = {r["room"]: int(int(r["capacity"]) * SEAT_FACTOR)
             for r in read(os.path.join(DATA, "exam_rooms.csv"))}
    by_slot = defaultdict(list)
    for e, t in assign.items():
        by_slot[t].append(e)
    out, short = {}, []
    for t, es in by_slot.items():
        M = LinearModel()
        y = {(e, r): M.var(W["room"] + 0.001 * c) for e in es for r, c in rooms.items()}
        v = {e: M.var(W["unplaced"]) for e in es}
        for e in es:      # enough seats, or the exam is flagged
            coefs = {y[(e, r)]: c for r, c in rooms.items()}
            coefs[v[e]] = exams[e]["students"]
            M.add(coefs, lb=exams[e]["students"])
        for r in rooms:   # one exam per room per slot
            M.add({y[(e, r)]: 1 for e in es}, ub=1)
        res = M.solve(time_limit)
        sol = res.x
        for e in es:
            out[e] = sorted(r for r in rooms if sol[y[(e, r)]] > 0.5)
            if sol[v[e]] > 0.5:
                short.append(e)
    return out, short, rooms


def greedy_compressed(exams, T, shared, seats, cohorts, max_per_day):
    """Reference: biggest exams first, each into the earliest slot that breaks no hard rule."""
    conflict = defaultdict(set)
    for a, b in shared:
        conflict[a].add(b)
        conflict[b].add(a)
    cohort_of = defaultdict(list)
    for b, es in cohorts.items():
        for e in es:
            cohort_of[e].append(b)
    assign, used = {}, defaultdict(int)
    for e in sorted(exams, key=lambda k: -exams[k]["students"]):
        for t in T:
            if used[t] + exams[e]["students"] > seats:
                continue
            if any(assign.get(o) == t for o in conflict[e]):
                continue
            if any(sum(1 for o in cohorts[b] if o in assign and assign[o][0] == t[0]) >= max_per_day
                   for b in cohort_of[e]):
                continue
            assign[e] = t
            used[t] += exams[e]["students"]
            break
    return assign


def real_2025(exams, T):
    """Real Fall 2025-26 final exam schedule (raw/final_exams_202501.tsv, archived
    from the public BannerWeb page), mapped onto this term's exams by course code
    and by day of the exam period (day 1 = Jan 4) and slot start time."""
    path = os.path.join(HERE, "raw", "final_exams_202501.tsv")
    if not os.path.exists(path):
        return {}
    exam_of = {c: e for e in exams for c in e.split("/")}
    by_day_slot = {}
    days = list(dict.fromkeys(t[0] for t in T))
    for t in T:
        by_day_slot[(days.index(t[0]), t[2])] = t
    assign = {}
    for r in csv.DictReader(open(path, encoding="utf-8"), delimiter="\t"):
        e = exam_of.get(r["course"])
        if not e or e in assign:
            continue
        day = int(r["date"][:2]) - 4
        t = by_day_slot.get((day, r["time"][:5]))
        if t:
            assign[e] = t
    return assign


def measures(name, assign, exams, days, shared, cohorts):
    di = {d: i for i, d in enumerate(days)}
    same = sum(n for (a, b), n in shared.items() if a in assign and b in assign and assign[a][0] == assign[b][0])
    nxt = sum(n for (a, b), n in shared.items() if a in assign and b in assign
              and abs(di[assign[a][0]] - di[assign[b][0]]) == 1)
    spread = [len({assign[e][0] for e in es if e in assign}) / max(1, len([e for e in es if e in assign]))
              for es in cohorts.values() if len(es) > 1]
    heavy = sorted(exams, key=lambda e: -exams[e]["load"])[:30]
    heavy_day = np.mean([di[assign[e][0]] + 1 for e in heavy if e in assign])
    last = max(di[t[0]] for t in assign.values()) + 1
    grading = sum(exams[e]["load"] / 40 * di[t[0]] for e, t in assign.items())
    obj = (W["unplaced"] * (len(exams) - len(assign)) + W["same_day"] * same / 100
           + W["next_day"] * nxt / 100 + W["grading"] * grading)
    return [name, len(assign), len(exams) - len(assign), same, nxt,
            round(100 * np.mean(spread), 1), round(heavy_day, 1), last, round(obj, 1)]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--max-per-day", type=int, default=2)
    p.add_argument("--time-limit", type=float, default=120)
    p.add_argument("--seat-factor", type=float, default=SEAT_FACTOR,
                   help="share of a room's seats usable in an exam, e.g. 0.5 for every other seat")
    p.add_argument("--weight", action="append", default=[], metavar="NAME=VALUE",
                   help="change one objective weight, e.g. --weight next_day=3")
    a = p.parse_args()
    globals()["SEAT_FACTOR"] = a.seat_factor
    load_weights(a.weight)
    print("Weights:", ", ".join(f"{k}={v:g}" for k, v in W.items()))
    exams, T, days, shared, seats, cohorts = load()
    print(f"{len(exams)} exams, {len(T)} slots ({len(days)} days), {len(shared)} pairs with shared "
          f"students, {seats} seats in all rooms, {len(cohorts)} cohorts")
    greedy = greedy_compressed(exams, T, shared, seats, cohorts, a.max_per_day)
    opt, secs, nv, nr, msg = solve(exams, T, days, shared, seats, cohorts, a.max_per_day, a.time_limit)
    print(f"Model: {nv:,} variables, {nr:,} constraints, {secs:.1f} s, {msg}")
    head = ["schedule", "placed", "unplaced", "shared students, same day",
            "shared students, consecutive days", "cohort exams on distinct days %",
            "avg day of 30 heaviest-grading exams", "last day used",
            "weighted objective, stage 1 (lower is better)"]
    real = real_2025(exams, T)
    common = {e for e in real}
    sub = lambda d: {e: t for e, t in d.items() if e in common}
    sub_ex = {e: exams[e] for e in common}
    sub_sh = {k: v for k, v in shared.items() if k[0] in common and k[1] in common}
    rows = [measures("greedy (compressed reference)", greedy, exams, days, shared, cohorts),
            measures("model", opt, exams, days, shared, cohorts)]
    if real:
        rows += [measures(f"REAL Fall 2025-26 schedule ({len(common)} exams in common)", real, sub_ex, days, sub_sh, cohorts),
                 measures(f"model, same {len(common)} exams", sub(opt), sub_ex, days, sub_sh, cohorts)]
    os.makedirs(RESULTS, exist_ok=True)
    with open(os.path.join(RESULTS, "exam_comparison.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows(rows)
    for r in rows:
        print("  " + " | ".join(f"{h}: {v}" for h, v in zip(head, r)))
    rooms_of, short, rooms = assign_rooms(opt, exams)
    forbidden = set()
    for it in range(4):             # stage 2 found no rooms: forbid that slot and re-solve
        if not short:
            break
        forbidden |= {(e, opt[e]) for e in short}
        print(f"  re-solving stage 1 without the slots of: {', '.join(short)}")
        opt, secs, nv, nr, msg = solve(exams, T, days, shared, seats, cohorts, a.max_per_day,
                                       a.time_limit, forbidden)
        rooms_of, short, rooms = assign_rooms(opt, exams)
    rows[1] = measures("model", opt, exams, days, shared, cohorts)
    if real:
        rows[3] = measures(f"model, same {len(common)} exams", sub(opt), sub_ex, days, sub_sh, cohorts)
    n_rooms = [len(rooms_of[e]) for e in opt]
    print(f"Stage 2 (rooms): {sum(n_rooms)} room bookings, at most {max(n_rooms)} rooms for one exam, "
          f"{len(short)} exams without enough seats{': ' + ', '.join(short) if short else ''}")
    for name, assign in (("exam_schedule.csv", opt), ("exam_schedule_greedy.csv", greedy)):
        with open(os.path.join(RESULTS, name), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["exam", "date", "weekday", "slot", "start", "students", "grading_load",
                        "rooms", "seats"])
            for e, t in sorted(assign.items(), key=lambda kv: (kv[1][0], kv[1][1], kv[0])):
                rs = rooms_of.get(e, []) if assign is opt else []
                w.writerow([e, t[0], t[3], t[1], t[2], exams[e]["students"], exams[e]["load"],
                            ", ".join(rs), sum(rooms[r] for r in rs)])
    with open(os.path.join(RESULTS, "exam_comparison.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows(rows)
    print(f"Results: {RESULTS}/exam_schedule.csv, exam_schedule_greedy.csv, exam_comparison.csv")


if __name__ == "__main__":
    main()
