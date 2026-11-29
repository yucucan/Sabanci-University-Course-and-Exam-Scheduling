"""
Independent check of a timetable produced by model.py (does not use model code).

Usage:  python validate.py results/timetable_base.csv
"""
import csv
import os
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))


def read(name):
    with open(os.path.join(HERE, "data", name), encoding="utf-8") as f:
        return list(csv.DictReader(f))


def main(path):
    slot = {r["label"][:5]: int(r["slot"]) for r in read("time_grid.csv")}
    sec = {r["section"]: r for r in read("sections.csv")}
    rooms = {r["room"]: r for r in read("rooms.csv")}
    common = {(r["day"], int(r["slot"])) for r in read("common_hours.csv")}
    unav = {(r["instructor"], r["day"], int(r["slot"])) for r in read("instructor_unavailability.csv")}
    blocks = defaultdict(list)
    for r in read("academic_blocks.csv"):
        blocks[r["block"]].append(r["course"])
    lec_hours = defaultdict(set)          # section -> {(day, hour)}
    rows = list(csv.DictReader(open(path, encoding="utf-8")))

    room_h, ins_h, days = defaultdict(list), defaultdict(list), defaultdict(list)
    problems = defaultdict(list)
    for r in rows:
        s = sec[r["section"]]
        t0 = slot[r["start"]]
        L = int(s["dist_of_hours"].split("+")[int(r["part"]) - 1])
        hrs = [(r["day"], h) for h in range(t0, t0 + L)]
        days[r["section"]].append(r["day"])
        if r["room"] not in rooms:
            problems["no room"].append(r["section"])
        else:
            if int(rooms[r["room"]]["capacity"]) < int(r["expected_enrollment"]):
                problems["R9 capacity"].append(r["section"])
            if s["class_req"] and s["class_req"] != rooms[r["room"]]["equipment"]:
                problems["R10 equipment"].append(r["section"])
        for dh in hrs:
            room_h[(r["room"],) + dh].append(r["section"])
            if dh in common:
                problems["R5 common hour"].append(r["section"])
            if s["type"] == "lecture":
                ins_h[(s["instructor"],) + dh].append(r["section"])
                if (s["instructor"],) + dh in unav:
                    problems["R4 unavailable"].append(r["section"])
                lec_hours[r["section"]].add(dh)
    for k, v in room_h.items():
        if len(v) > 1:
            problems["room double-booked"].append(f"{k}: {v}")
    # R2: a student takes one lecture section per course; single-section pairs must
    # not overlap, and a multi-section course must keep one section free of a
    # single-section course. Two multi-section courses are not checked [OPEN].
    lec_of = defaultdict(list)
    for sid, sv in sec.items():
        if sv["type"] == "lecture" and sid in lec_hours:
            for c in sv["codes"].split("/"):
                lec_of[c].append(sid)
    for b, cs in blocks.items():
        cs = [c for c in cs if lec_of.get(c)]
        for i, a in enumerate(cs):
            for c in cs[i + 1:]:
                A, B = lec_of[a], lec_of[c]
                if len(A) > 1 and len(B) > 1:
                    continue
                if len(A) > 1:
                    A, B = B, A
                if not [sb for sb in B if sb == A[0] or not (lec_hours[A[0]] & lec_hours[sb])]:
                    problems["R2 academic block clash"].append(f"{b}: {a} / {c}")
    ins_clash = [f"{k}: {v}" for k, v in ins_h.items() if len(v) > 1]
    for s, ds in days.items():
        if len(ds) != len(set(ds)):
            problems["two parts on one day"].append(s)

    print(f"Checked {len(rows)} meetings of {len(days)} sections in {path}")
    for name in ["room double-booked", "R2 academic block clash", "R4 unavailable",
                 "R5 common hour", "R9 capacity", "R10 equipment", "no room",
                 "two parts on one day"]:
        n = len(problems[name])
        print(f"  {'OK ' if n == 0 else 'FAIL'} {name}: {n}")
    print(f"  info lecture overlaps of one instructor: {len(ins_clash)} "
          f"(allowed only for team-taught courses that already overlap in the published schedule)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "results", "timetable_base.csv"))
