"""
Independent check of results/exam_schedule.csv (does not use exam_model.py).

Usage:  python validate_exam.py [seat_factor]    e.g. python validate_exam.py 0.5
"""
import csv
import os
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))


def read(*p, **kw):
    with open(os.path.join(HERE, *p), encoding="utf-8") as f:
        return list(csv.DictReader(f, **kw))


def main(max_per_day=2, seat_factor=1.0):
    rows = read("results", "exam_schedule.csv")
    exams = {r["exam"]: r for r in read("exam_data", "exams.csv")}
    cap = {r["room"]: int(int(r["capacity"]) * seat_factor) for r in read("exam_data", "exam_rooms.csv")}
    shared = [(r["exam_a"], r["exam_b"]) for r in read("exam_data", "shared_students.csv")]
    at = {r["exam"]: (r["date"], r["slot"]) for r in rows}
    problems = defaultdict(list)
    for e in exams:
        if e not in at:
            problems["X2 exam without a slot"].append(e)
    for a, b in shared:
        if a in at and b in at and at[a] == at[b]:
            problems["X7 shared students in one slot"].append(f"{a} / {b}")
    exam_of = {c: e for e in exams for c in e.split("/")}
    cohorts = defaultdict(set)
    for r in read("data", "academic_blocks.csv"):
        if r["course"] in exam_of:
            cohorts[r["block"]].add(exam_of[r["course"]])
    for b, es in cohorts.items():
        per_day = defaultdict(int)
        for e in es:
            if e in at:
                per_day[at[e][0]] += 1
        for d, n in per_day.items():
            if n > max_per_day:
                problems["X3 more than 2 exams a day"].append(f"{b} on {d}: {n}")
    booked = defaultdict(list)
    for r in rows:
        rs = [x.strip() for x in r["rooms"].split(",") if x.strip()]
        if sum(cap[x] for x in rs) < int(r["students"]):
            problems["X6 not enough seats"].append(r["exam"])
        for x in rs:
            booked[(x, r["date"], r["slot"])].append(r["exam"])
    for k, v in booked.items():
        if len(v) > 1:
            problems["X6 room double-booked"].append(f"{k}: {v}")
    print(f"Checked {len(rows)} exams")
    for name in ["X2 exam without a slot", "X7 shared students in one slot",
                 "X3 more than 2 exams a day", "X6 not enough seats", "X6 room double-booked"]:
        n = len(problems[name])
        print(f"  {'OK ' if n == 0 else 'FAIL'} {name}: {n}")


if __name__ == "__main__":
    import sys
    main(seat_factor=float(sys.argv[1]) if len(sys.argv) > 1 else 1.0)
