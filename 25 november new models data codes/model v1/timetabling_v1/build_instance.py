"""
Build the test instance from the public Fall 2026-27 (term 202601) schedule.

Source: raw/bannerweb_202601.json, a snapshot of the public BannerWeb class
schedule collected by the open-source SUchedule project (MIT license,
github.com/aburakayaz/suchedule). It contains course codes, section groups,
meeting days/hours, rooms and instructor names exactly as published.

What is REAL (from BannerWeb): courses, sections, section types (lecture,
recitation, lab, ...), weekly meeting pattern (e.g. 2+1), the published day,
hour and room of every meeting, which room each meeting used, which sections
share an instructor.

What is SYNTHETIC (generated here, seed fixed): room capacities, expected
enrollments, academic blocks, instructor unavailability and preferences,
fixed-time requests. They are generated so that the PUBLISHED schedule is a
feasible solution, which gives the model a real baseline to compare against.

Instructor names are replaced by codes (INS001, ...). No names are written out.

Usage:  python build_instance.py            -> writes data/*.csv
"""
import csv
import json
import os
import random
import re
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw", "bannerweb_202601.json")
SEATS = os.path.join(HERE, "raw", "bannerweb_seats_202601.json")
PLANS = os.path.join(HERE, "raw", "course_plans_fall.csv")
OUT = os.path.join(HERE, "data")
SEED = 491
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]
N_SLOTS = 11                       # 08:40-09:30 ... 18:40-19:30
TYPE_NAME = {"": "lecture", "R": "recitation", "D": "discussion", "L": "lab",
             "S": "studio", "N": "other", "E": "other"}


def label(slot):
    h = 8 + slot
    return f"{h:02d}:40-{h + 1:02d}:30"


def primary(instr):
    """Primary instructor of a section: the one marked (P), else the first."""
    names = [n.strip() for n in instr.split(",") if n.strip()]
    for n in names:
        if "(P)" in n:
            return n.replace("(P)", "").strip()
    return names[0].replace("(P)", "").strip() if names else ""


def main():
    rnd = random.Random(SEED)
    raw = json.load(open(RAW, encoding="utf-8"))
    places, instructors = raw["places"], raw["instructors"]

    # ---------------------------------------------------------- 1. read sections
    secs = []
    for c in raw["courses"]:
        for cl in c["classes"]:
            for s in cl["sections"]:
                ms = sorted({(m["day"], m["start"], m["duration"], m["place"])
                             for m in s["schedule"]
                             if m["start"] >= 0 and m["day"] < 5})
                if not ms:
                    continue                    # TBA only: online, thesis, project...
                # one meeting per (day,start,length); keep the first room
                seen, meet = set(), []
                for d, st, du, pl in ms:
                    if (d, st, du) not in seen:
                        seen.add((d, st, du))
                        meet.append((d, st, du, places[pl]))
                secs.append(dict(code=c["code"], group=s["group"], crn=s["crn"],
                                 type=TYPE_NAME.get(cl["type"], "other"),
                                 instr=primary(instructors[s["instructors"]]),
                                 meet=meet))

    # --------------------------------------- 2. merge double coded / cross-listed
    key = defaultdict(list)
    for s in secs:
        key[(tuple(s["meet"]), s["instr"])].append(s)
    merged = []
    for group in key.values():
        codes = sorted({g["code"] for g in group})
        base = dict(group[0])
        base["codes"] = "/".join(codes)
        base["double_coded"] = len(codes) > 1
        base["n_merged"] = len(group)
        base["crns"] = [g["crn"] for g in group]
        merged.append(base)

    # ------------------------------------------------- 2b. real seats (BannerWeb)
    # raw/bannerweb_seats_202601.json: {crn: [quota, registered, xlist_quota, xlist_registered]}
    # read from the public "Detailed Class Information" page of each CRN on Nov 24, 2026.
    seats = {}
    if os.path.exists(SEATS):
        raw_seats = json.load(open(SEATS))
        seats = {k: v for k, v in raw_seats.items() if isinstance(v, list)}
        cancelled = {k for k, v in raw_seats.items() if not isinstance(v, list)}
        # sections whose CRNs no longer exist on BannerWeb were cancelled after the snapshot
        merged = [s for s in merged if not all(c in cancelled for c in s["crns"])]
    for s in merged:
        q = [seats[c][0] for c in s["crns"] if c in seats]
        a = [seats[c][1] for c in s["crns"] if c in seats]
        s["quota"] = sum(q) if q else None
        s["registered"] = sum(a) if a else None

    # ----------------------------------------------------------------- 3. rooms
    # Capacity is not public. Estimate: a room holds at least the largest quota
    # (or registration) of any section published in it, rounded up to 5 seats.
    used_rooms = sorted({m[3] for s in merged for m in s["meet"] if m[3]})
    lab_rooms = {m[3] for s in merged if s["type"] == "lab" for m in s["meet"]}
    need = defaultdict(int)
    for s in merged:
        n = max(s["quota"] or 0, s["registered"] or 0)
        for m in s["meet"]:
            if m[3]:
                need[m[3]] = max(need[m[3]], n)
    cap_choices = [30, 40, 50, 60, 80, 100, 150, 250]
    cap_weights = [12, 22, 18, 14, 12, 10, 8, 4]
    rooms = {}
    for r in used_rooms:
        equip = "lab" if r in lab_rooms else "projector"
        if need[r] > 0:
            cap, src = -(-need[r] // 5) * 5, "estimated from BannerWeb quotas"
        else:
            cap = rnd.choice([30, 40, 60]) if r in lab_rooms else rnd.choices(cap_choices, cap_weights)[0]
            src = "synthetic"
        rooms[r] = dict(cap=cap, equip=equip, src=src)

    # ------------------------------------------- 4. sections, enrollment, meetings
    sections, meetings = [], []
    by_course = defaultdict(list)
    for i, s in enumerate(sorted(merged, key=lambda x: (x["codes"], x["type"], x["group"]))):
        sid = f'{s["codes"].replace(" ", "")}-{s["type"][:3].upper()}-{s["group"]}'
        s["sid"] = sid
        if s["registered"]:
            s["enroll"], s["enroll_src"] = s["registered"], "BannerWeb registered"
        elif s["quota"]:
            s["enroll"], s["enroll_src"] = s["quota"], "BannerWeb quota"
        else:
            room_caps = [rooms[m[3]]["cap"] for m in s["meet"] if m[3] in rooms]
            cap = min(room_caps) if room_caps else 30
            s["enroll"], s["enroll_src"] = max(5, round(cap * rnd.uniform(0.55, 0.95))), "synthetic"
        s["req"] = "lab" if s["type"] == "lab" else ""
        by_course[s["codes"]].append(s)
    ins_code = {}
    for s in merged:
        if s["instr"] and s["instr"] not in ins_code:
            ins_code[s["instr"]] = f"INS{len(ins_code) + 1:03d}"
    for s in merged:
        s["ins"] = ins_code.get(s["instr"], "")
        # parts in published order (Mon..Fri)
        s["meet"].sort()
        sections.append([s["sid"], s["codes"], s["code"], s["type"], s["ins"],
                         "+".join(str(m[2]) for m in s["meet"]), s["enroll"], s["req"],
                         int(s["double_coded"]), s["quota"] or "", s["enroll_src"]])
        for k, (d, st, du, r) in enumerate(s["meet"]):
            meetings.append([s["sid"], k, DAYS[d], st, du, r])

    # --------------------------------------------- 5. synthetic academic blocks
    # Undergraduate lecture courses of the same subject and level (e.g. CS 2xx).
    # A block is only formed from courses whose sections never overlap in the
    # published schedule, so the published schedule respects every block.
    def hours(course):
        hs = set()
        for s in by_course[course]:
            if s["type"] != "lecture":
                continue
            for d, st, du, _ in s["meet"]:
                hs |= {(d, h) for h in range(st, st + du)}
        return hs

    # Real blocks: required courses of the same Fall semester in the official
    # recommended course plans (raw/course_plans_fall.csv, FENS programs).
    blocks, block_src = [], {}
    plans = defaultdict(list)
    for r in csv.DictReader(open(PLANS, encoding="utf-8")):
        plans[(r["program"], r["semester"])].append(r["course"])
        block_src[(r["program"], r["semester"])] = r["source"]
    for (prog, sem), cs in sorted(plans.items()):
        cs = [c for c in cs if any(c in k.split("/") for k in by_course)]
        if len(cs) >= 2:
            blocks.append((f"PLAN_{prog}_S{sem}", cs, block_src[(prog, sem)]))
    covered = {"CS", "EE", "ME", "IE", "DSA", "ENS", "MATH", "MAT", "PHYS", "BIO",
               "CHEM", "NS", "MS", "MFG", "IF", "TLL", "AL", "HIST", "SPS", "CIP", "PROJ"}
    groups = defaultdict(list)
    for c in by_course:
        m = re.match(r"([A-Z]+) ?(\d)(\d\d)", c)
        if m and m.group(1) not in covered and int(m.group(2)) in (1, 2, 3, 4) and hours(c):
            groups[(m.group(1), m.group(2))].append(c)
    for (subj, lvl), cs in sorted(groups.items()):
        cs = sorted(cs)
        rnd.shuffle(cs)
        current, occ = [], set()
        for c in cs:
            h = hours(c)
            if not (h & occ):
                current.append(c)
                occ |= h
            if len(current) == 4:
                break
        if len(current) >= 2:
            blocks.append((f"SYN_{subj}{lvl}", current, "synthetic"))

    # ------------------------------------- 6. synthetic instructor availability
    teach = defaultdict(set)
    for s in merged:
        for d, st, du, _ in s["meet"]:
            teach[s["ins"]] |= {(d, h) for h in range(st, st + du)}
    unavail, prefs = [], []
    for ins in sorted(teach):
        if not ins:
            continue
        if rnd.random() < 0.30:                       # one blocked half-day
            for _ in range(10):
                d = rnd.randrange(5)
                half = range(0, 4) if rnd.random() < 0.5 else range(4, N_SLOTS)
                if not any((d, h) in teach[ins] for h in half):
                    unavail += [[ins, DAYS[d], h] for h in half]
                    break
        if rnd.random() < 0.30 and not any((d, 0) in teach[ins] for d in range(5)):
            prefs += [[ins, DAYS[d], 0, 3] for d in range(5)]   # avoids 08:40

    # ------------------------------------------------ 7. synthetic fixed times
    fixed = []
    for s in merged:
        if s["type"] == "lecture" and rnd.random() < 0.03:
            d, st, du, _ = s["meet"][0]
            fixed.append([s["sid"], 0, DAYS[d], st])

    # ------------------------------------------------------------------ write
    os.makedirs(OUT, exist_ok=True)

    def write(name, header, rows):
        with open(os.path.join(OUT, name), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(header)
            w.writerows(rows)

    write("time_grid.csv", ["day", "slot", "label"],
          [[d, t, label(t)] for d in DAYS for t in range(N_SLOTS)])
    # Friday 12:40-14:30 is closed for Friday prayer (YOK directive); it is also
    # empty in the published Fall 2026-27 schedule. Add other common hours here.
    write("common_hours.csv", ["day", "slot", "note"],
          [["Fri", 4, "Friday prayer (YOK directive)"],
           ["Fri", 5, "Friday prayer (YOK directive)"]])
    # FENS lectures are almost absent on Wednesday 13:40-14:30 in the published
    # schedule: probably a faculty meeting hour (TO CONFIRM). Used as a soft rule.
    write("faculty_hours.csv", ["faculty", "subjects", "day", "slot", "note"],
          [["FENS", "CS;EE;ME;IE;DSA;ENS;MATH;MAT;PHYS;BIO;CHEM;NS;MS;MFG;ENRG;IF", "Wed", 5,
            "Wed 13:40-14:30 almost empty for FENS in the published Fall 2026-27 schedule; likely a faculty meeting hour - TO CONFIRM"]])
    write("rooms.csv", ["room", "capacity", "equipment", "capacity_source"],
          [[r, v["cap"], v["equip"], v["src"]] for r, v in rooms.items()])
    write("sections.csv", ["section", "codes", "course", "type", "instructor",
                           "dist_of_hours", "expected_enrollment", "class_req",
                           "double_coded", "quota", "enrollment_source"], sections)
    write("published_meetings.csv", ["section", "part", "day", "start_slot",
                                     "length", "room"], meetings)
    write("academic_blocks.csv", ["block", "course", "source"],
          [[b, c, src] for b, cs, src in blocks for c in cs])
    write("instructor_unavailability.csv", ["instructor", "day", "slot"], unavail)
    write("instructor_preferences.csv", ["instructor", "day", "slot", "penalty"], prefs)
    write("fixed_times.csv", ["section", "part", "day", "start_slot"], fixed)

    n_dc = sum(1 for s in merged if s["double_coded"])
    print(f"Sections with weekly meetings: {len(secs)} -> {len(merged)} after merging "
          f"{n_dc} double coded / cross-listed groups")
    print(f"Meetings: {len(meetings)} | rooms: {len(rooms)} ({len(lab_rooms)} labs) | "
          f"instructors: {len(ins_code)} | blocks: {len(blocks)} | "
          f"unavailable hours: {len(unavail)} | fixed: {len(fixed)}")


if __name__ == "__main__":
    main()
