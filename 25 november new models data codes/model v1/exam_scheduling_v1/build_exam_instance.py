"""
Build the test instance for the FINAL EXAM model (Fall 2026-27).

Reads the course instance made by build_instance.py (data/*.csv) and writes
exam_data/*.csv. What is real, estimated or assumed is stated per column in
exam_data/README.csv.

Real:      courses with a weekly lecture, registrations (BannerWeb, Nov 24, 2026),
           academic blocks from official course plans, exam period
           (academic calendar: Jan 4-13, 2027), classrooms.
Estimated: students shared by two courses (from academic blocks), room capacities.
Official:  4 exam periods a day (09:00-11:30, 11:50-14:20, 14:40-17:10,
           17:30-20:00) and at most 2 exams per student per day (confirmed by
           the supervisor on Nov 26, 2026).
Assumed:   teaching assistants per course. Each is a parameter below.

Usage:  python build_exam_instance.py
"""
import csv
import os
import random
from collections import defaultdict
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
OUT = os.path.join(HERE, "exam_data")
SEED = 492

# ------------------------------------------------------------------ parameters
PERIOD_START, PERIOD_END = date(2027, 1, 4), date(2027, 1, 13)   # academic calendar
SLOTS = ["09:00", "11:50", "14:40", "17:30"]  # OFFICIAL: four exam periods a day (confirmed Nov 26, 2026)
EXAM_HOURS = 2.5                             # REAL: each slot is 2.5 h (e.g. 09:00-11:30)
STUDENTS_PER_TA = 40                         # ASSUMED, for the synthetic TA count
MAX_EXAMS_PER_DAY = 2                        # OFFICIAL: "Each student is limited to a maximum of two exams per day"


def read(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return list(csv.DictReader(f))


def write(name, header, rows):
    with open(os.path.join(OUT, name), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def main():
    rnd = random.Random(SEED)
    os.makedirs(OUT, exist_ok=True)

    # ------------------------------------------------- 1. one final per course
    # A course = the codes of its lecture sections (double coded codes together).
    reg = defaultdict(int)
    n_sec = defaultdict(int)
    for s in read("sections.csv"):
        if s["type"] != "lecture":
            continue
        reg[s["codes"]] += int(s["expected_enrollment"])
        n_sec[s["codes"]] += 1
    exams = []
    for codes in sorted(reg):
        first = codes.split("/")[0]
        num = int("".join(ch for ch in first.split()[-1] if ch.isdigit()) or 0)
        level = "undergraduate" if num < 500 else "graduate"
        students = reg[codes]
        tas = max(0, round(students / STUDENTS_PER_TA + rnd.uniform(-1, 1)))   # synthetic
        load = round(students / (1 + tas), 1)
        exams.append([codes, level, n_sec[codes], students, EXAM_HOURS, tas, load])
    write("exams.csv", ["exam", "level", "lecture_sections", "students", "hours",
                        "teaching_assistants", "grading_load"], exams)

    # ------------------------------------------------------ 2. exam slots
    slots = []
    d = PERIOD_START
    while d <= PERIOD_END:
        for i, t in enumerate(SLOTS):
            slots.append([d.isoformat(), d.strftime("%a"), i, t])
        d += timedelta(days=1)
    write("exam_slots.csv", ["date", "weekday", "slot", "start"], slots)

    # ---------------------------------------- 3. students shared by two exams
    # No student-level data. Estimate: two courses in the same academic block
    # are taken by the same cohort, so they share min(students A, students B).
    exam_of = {}
    for codes in reg:
        for c in codes.split("/"):
            exam_of[c] = codes
    blocks = defaultdict(list)
    src = {}
    for r in read("academic_blocks.csv"):
        if r["course"] in exam_of:
            blocks[r["block"]].append(exam_of[r["course"]])
            src[r["block"]] = "official course plan" if r["source"].startswith("http") else "synthetic block"
    shared = {}
    for b, es in blocks.items():
        es = sorted(set(es))
        for i, a in enumerate(es):
            for c in es[i + 1:]:
                n = min(reg[a], reg[c])
                if (a, c) not in shared or n > shared[(a, c)][0]:
                    shared[(a, c)] = (n, b, src[b])
    write("shared_students.csv", ["exam_a", "exam_b", "shared_students", "block", "basis"],
          [[a, c, n, b, s] for (a, c), (n, b, s) in sorted(shared.items())])

    # ------------------------------------------------------------ 4. rooms
    write("exam_rooms.csv", ["room", "capacity", "capacity_source"],
          [[r["room"], r["capacity"], r["capacity_source"]] for r in read("rooms.csv")])

    # ---------------------------------------------------------- 5. readme
    readme = [
        ["exams.csv", "exam, level, lecture_sections, students", "REAL (BannerWeb registrations, Nov 24, 2026)"],
        ["exams.csv", "hours", f"REAL: slots are {EXAM_HOURS} h long (2025-26 Fall announcement)"],
        ["exams.csv", "teaching_assistants", f"SYNTHETIC: about one per {STUDENTS_PER_TA} students"],
        ["exams.csv", "grading_load", "students / (1 + teaching_assistants); a measure for X5"],
        ["exam_slots.csv", "date, weekday", "REAL: final exam period Jan 4-13, 2027 (academic calendar), weekends included"],
        ["exam_slots.csv", "slot, start", f"OFFICIAL: {len(SLOTS)} periods a day (09:00-11:30, 11:50-14:20, 14:40-17:10, 17:30-20:00), confirmed by the supervisor on Nov 26, 2026"],
        ["shared_students.csv", "shared_students", "ESTIMATED: courses in the same academic block share min(students); no student-level data"],
        ["shared_students.csv", "basis", "official course plan = real block; synthetic block = invented"],
        ["exam_rooms.csv", "capacity", "ESTIMATED: largest section quota held in the room"],
        ["parameters", "max exams per student per day", f"{MAX_EXAMS_PER_DAY} (OFFICIAL rule, confirmed by the supervisor on Nov 26, 2026)"],
    ]
    write("README.csv", ["file", "column", "status"], readme)

    print(f"Exams: {len(exams)} ({sum(1 for e in exams if e[1] == 'undergraduate')} undergraduate) | "
          f"slots: {len(slots)} ({(PERIOD_END - PERIOD_START).days + 1} days x {len(SLOTS)}) | "
          f"pairs with shared students: {len(shared)} | rooms: {len(read('rooms.csv'))}")


if __name__ == "__main__":
    main()
