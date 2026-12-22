"""Reproducible synthetic instances for the solver test (no project code).

instances() returns dicts with
  id, family
  tables     the team model's sheets as lists of rows (table instances), or
  state      a website workspace (workspace instances)
  expect     "feasible" (a timetable was planted), "infeasible" (proved by construction),
             "invalid" (the input must be refused) or None (decided by exact_oracle.py)
  why        what the instance is about
"""

import random

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri")
FULL = dict(Mon="MONDAY", Tue="TUESDAY", Wed="WEDNESDAY", Thu="THURSDAY", Fri="FRIDAY",
            Sat="SATURDAY", Sun="SUNDAY")


def grid(slots, first=8):
    return [dict(slot=h, start=f"{first + h:02d}:40") for h in range(slots)]


def room(name, seats, equipment="none", building="B1"):
    return dict(room=name, capacity=seats, equipment=equipment, building=building)


def sec(name, course, kind="lecture", staff="T1", size=20, need="none", dist="1", faculty="F1"):
    return dict(section=name, course=course, type=kind, instructor=staff, enrollment=size, room_req=need,
                distribution=dist, faculty=faculty)


def book(slots, rooms, sections, **sheets):
    return dict(time_grid=grid(slots), rooms=rooms, sections=sections, **sheets)


def closed_except(slots, open_cells):
    return [dict(day=d, slot=h) for d in DAYS for h in range(slots) if (d, h) not in open_cells]


# ------------------------------------------------------------------ random small instances
def random_small(seed):
    """Up to seven sections, few hours and rooms: a mix of feasible and infeasible."""
    r = random.Random(seed)
    slots = r.randint(2, 4)
    keep = r.sample([(d, h) for d in DAYS for h in range(slots)], min(5 * slots, r.randint(5, 12)))
    rooms = [room(f"R{i}", r.choice((20, 30, 40)), r.choice(("none", "none", "lab"))) for i in range(r.randint(1, 3))]
    sections, courses = [], [f"{r.choice(('CS', 'MA'))} {100 + i}" for i in range(r.randint(2, 4))]
    teachers = [f"T{i}" for i in range(r.randint(2, 4))]
    for i, c in enumerate(courses):
        for j in range(r.choice((1, 1, 2))):
            staff = ";".join(r.sample(teachers, 2 if r.random() < 0.15 else 1))
            sections.append(sec(f"{c}-{j}", c, staff=staff, size=r.choice((10, 20, 30)), dist=r.choice(("1", "2", "1+1"))))
        if r.random() < 0.45:
            sections.append(sec(f"{c}-L", c, r.choice(("lab", "recitation", "discussion")), r.choice(teachers),
                                r.choice((10, 20)), r.choice(("none", "none", "lab"))))
    t = book(slots, rooms, sections[:7], common_hours=closed_except(slots, keep))
    here = sorted({s["course"] for s in t["sections"]})
    if r.random() < 0.7 and len(here) > 1:
        t["academic_blocks"] = [dict(block="B", course=c) for c in r.sample(here, r.randint(2, len(here)))]
    if r.random() < 0.4:
        t["instructor_unavailability"] = [dict(instructor=r.choice(teachers), day=d, slot=h) for d, h in r.sample(keep, 2)]
    if r.random() < 0.3:
        s = r.choice(t["sections"])
        d, h = r.choice([k for k in keep])
        if h + int(s["distribution"][0]) <= slots:
            t["fixed_times"] = [dict(section=s["section"], meeting=1, day=d, slot=h)]
    if r.random() < 0.3:
        t["order_required"] = [dict(course=r.choice(here))]
    if r.random() < 0.5:
        t["instructor_preferences"] = [dict(instructor=r.choice(teachers), day=d, slot=h, penalty=r.randint(1, 10))
                                       for d, h in r.sample(keep, 3)]
    if r.random() < 0.3:
        t["faculty_hours"] = [dict(faculty="F1", day=d, slot=h) for d, h in r.sample(keep, 1)]
    return t


def tiny_optimum(seed):
    """Three or four one-meeting sections with every cost term: small enough for the true optimum."""
    r = random.Random(10_000 + seed)
    slots = 6
    keep = r.sample([(d, h) for d in DAYS[:3] for h in range(slots)], 7)
    sections = [
        sec("CS 101-A", "CS 101", staff="T1", size=20, dist=r.choice(("1", "2"))),
        sec("CS 102-A", "CS 102", staff="T2", size=25),
        sec("CS 101-R", "CS 101", r.choice(("recitation", "lab")), "T3", 15),
    ]
    if r.random() < 0.6:
        sections.append(sec("CS 101-B", "CS 101", staff="T4", size=20))
    t = book(slots, [room("R1", 30), room("R2", 25), room("R3", 60)], sections, common_hours=closed_except(slots, keep))
    t["instructor_preferences"] = [dict(instructor=r.choice(("T1", "T2", "T4")), day=d, slot=h, penalty=r.randint(1, 60))
                                   for d, h in r.sample(keep, 4)]
    t["faculty_hours"] = [dict(faculty="F1", day=d, slot=h) for d, h in r.sample(keep, 2)]
    if r.random() < 0.3:
        t["prerequisites"] = [dict(course="CS 102", prerequisite="CS 101")]
    if r.random() < 0.3:
        t["order_exceptions"] = [dict(course="CS 101")]
    if r.random() < 0.4:
        t["weights"] = [dict(name="order", weight=r.choice((0, 4))), dict(name="spread_lec", weight=3)]
    return t


# ------------------------------------------------------------------ planted timetables
def planted(seed, n_courses, slots=9, slack=0.35):
    """Draws a complete timetable first and derives an instance that it satisfies."""
    r = random.Random(20_000 + seed)
    sections, busy, staff_busy, own = [], {}, {}, {}
    rooms = [room(f"H{i}", r.choice((30, 45, 60, 90, 120, 200)), building=f"B{i % 3}") for i in range(max(2, n_courses // 5))]
    rooms += [room(f"L{i}", r.choice((24, 30, 48)), "lab") for i in range(max(1, n_courses // 12))]
    size_of = {x["room"]: x["capacity"] for x in rooms}
    placed = {}

    def place(name, course, kind, dist, lab, avoid):
        """Random free room, teacher and hours; returns the section row or None when full."""
        for _ in range(60):
            teacher = f"T{r.randrange(max(3, int(n_courses * (1 + slack))))}"
            x = r.choice([q["room"] for q in rooms if (q["equipment"] == "lab") == lab])
            days, cells, spots = r.sample(DAYS, len(dist)), set(), []
            for d, n in zip(days, dist):
                h = r.randrange(slots - n + 1)
                spots.append((d, h))
                cells |= {(d, h + i) for i in range(n)}
            if cells & busy.setdefault(x, set()) or cells & staff_busy.setdefault(teacher, set()) or cells & avoid:
                continue
            busy[x] |= cells
            staff_busy[teacher] |= cells
            placed[name] = (spots, cells)
            size = max(1, int(size_of[x] * r.uniform(0.5, 1.0)))
            sections.append(sec(name, course, kind, teacher, size, "lab" if lab else "none", "+".join(map(str, dist)),
                                f"F{r.randrange(3)}"))
            return cells
        return None

    for i in range(n_courses):
        c = f"{r.choice(('CS', 'MATH', 'EE', 'ECON', 'IE'))} {100 + i}"
        lectures = set()
        for j in range(r.choice((1, 1, 1, 2, 3))):
            cells = place(f"{c}-{j}", c, "lecture", r.choice(([2, 1], [1, 1, 1], [3], [2, 2])), False, set())
            lectures |= cells or set()
        if lectures and r.random() < 0.5:
            lab = r.random() < 0.4
            for j in range(r.randint(1, 3)):
                place(f"{c}-P{j}", c, "lab" if lab else "recitation", [2] if lab else [1], lab, lectures)
        own[c] = lectures
    t = book(slots, rooms, sections)
    # Blocks of single-lecture courses whose planted hours do not meet.
    alone, by_course = {}, {}
    for s in sections:
        by_course.setdefault(s["course"], []).append(s)
    for c, group in by_course.items():
        if [s["type"] for s in group].count("lecture") == 1:
            alone[c] = set().union(*(placed[s["section"]][1] for s in group))
    rows = []
    for b in range(n_courses // 6):
        used = set()
        for c in r.sample(sorted(alone), min(4, len(alone))):
            if not used & alone[c]:
                used |= alone[c]
                rows.append(dict(block=f"BL{b}", course=c))
    t["academic_blocks"] = rows
    away = []
    for teacher, cells in sorted(staff_busy.items()):
        for d, h in r.sample([(d, h) for d in DAYS for h in range(slots)], 6):
            if (d, h) not in cells:
                away.append(dict(instructor=teacher, day=d, slot=h))
    t["instructor_unavailability"] = away
    t["fixed_times"] = [dict(section=n, meeting=1, day=placed[n][0][0][0], slot=placed[n][0][0][1])
                        for n in r.sample(sorted(placed), len(placed) // 10)]
    t["instructor_preferences"] = [dict(instructor=f"T{r.randrange(n_courses)}", day=r.choice(DAYS), slot=r.randrange(slots),
                                        penalty=r.randint(1, 10)) for _ in range(n_courses)]
    return t


def packed(seed):
    """Every room is used in every open hour: feasible, with no slack at all."""
    r = random.Random(30_000 + seed)
    slots, n_rooms = r.choice(((3, 2), (4, 2), (4, 3), (5, 3)))
    sections = []
    for i in range(n_rooms):
        for d in DAYS:
            h = 0
            while h < slots:
                n = min(r.choice((1, 2)), slots - h)
                k = len(sections)
                # Each teacher has one section, each course one section; sizes tie them to a room size.
                sections.append(sec(f"C{k} 1-0", f"C{k} 1", staff=f"T{k}", size=20 + 10 * i, dist=str(n)))
                h += n
    r.shuffle(sections)
    return book(slots, [room(f"R{i}", 20 + 10 * i) for i in range(n_rooms)], sections)


# ------------------------------------------------------------------ impossible by construction
def impossible(kind, seed, fixed_up=False):
    """One reason per kind that rules out every timetable. With fixed_up=True exactly that
    reason is removed, so the nearly identical instance has a timetable again."""
    r = random.Random(40_000 + seed)
    ok, k = fixed_up, 2 + seed % 3
    two = {(DAYS[i], 0) for i in range(k)}
    rooms = [room("R1", 40), room("R2", 40)]
    free = {(d, h) for d in DAYS for h in range(3)}
    if kind == "room-hours":          # k open hours, one room, k + 1 one-hour sections
        n = k if ok else k + 1
        return book(1, rooms[:1], [sec(f"A{i} 1-0", f"A{i} 1", staff=f"T{i}") for i in range(n)],
                    common_hours=closed_except(1, two))
    if kind == "staff-hours":         # one teacher, k open hours, k + 1 sections
        n = k if ok else k + 1
        return book(1, [room(f"R{i}", 40) for i in range(n)], [sec(f"A{i} 1-0", f"A{i} 1") for i in range(n)],
                    common_hours=closed_except(1, two))
    if kind == "block-hours":         # k + 1 single-section courses of one block in k hours
        n = k if ok else k + 1
        return book(1, [room(f"R{i}", 40) for i in range(n)],
                    [sec(f"A{i} 1-0", f"A{i} 1", staff=f"T{i}") for i in range(n)],
                    academic_blocks=[dict(block="B", course=f"A{i} 1") for i in range(n)],
                    common_hours=closed_except(1, two))
    if kind == "capacity":            # nobody else is affected by the one oversized section
        return book(3, rooms, [sec("A 1-0", "A 1", size=40 if ok else 41 + seed), sec("B 1-0", "B 1", staff="T2")])
    if kind == "equipment":
        return book(3, rooms + ([room("LAB", 30, "lab")] if ok else []),
                    [sec("A 1-0", "A 1"), sec("A 1-L", "A 1", "lab", "T2", 20, "lab")])
    if kind == "fixed-staff":         # one teacher fixed twice at the same hour
        return book(3, rooms, [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2" if ok else "T1")],
                    fixed_times=[dict(section=s, meeting=1, day="Tue", slot=1) for s in ("A 1-0", "B 1-0")])
    if kind == "fixed-room":          # two sections fixed at one hour, one room fits them
        return book(3, [room("R1", 40), room("R2", 40 if ok else 10)], [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2")],
                    fixed_times=[dict(section=s, meeting=1, day="Tue", slot=1) for s in ("A 1-0", "B 1-0")])
    if kind == "fixed-closed":
        return book(3, rooms, [sec("A 1-0", "A 1")], common_hours=[dict(day="Tue", slot=2 if ok else 1)],
                    fixed_times=[dict(section="A 1-0", meeting=1, day="Tue", slot=1)])
    if kind == "own-lecture":         # one teacher's lectures fill every open hour, so the lab has none left
        return book(1, rooms, [sec(f"A 1-{i}", "A 1") for i in range(k - 1 if ok else k)]
                    + [sec("A 1-L", "A 1", "lab", "T9")], common_hours=closed_except(1, two))
    if kind == "days":                # six meetings on different days, five days
        return book(3, rooms, [sec("A 1-0", "A 1", dist="+".join(["1"] * (5 if ok else 6)))])
    if kind == "order":               # the lab must follow the lecture, which is fixed last
        return book(2, rooms, [sec("A 1-0", "A 1"), sec("A 1-L", "A 1", "lab", "T2")],
                    order_required=[dict(course="A 1")],
                    fixed_times=[dict(section="A 1-0", meeting=1, day="Fri", slot=0 if ok else 1)])
    if kind == "seats":               # both sections of the partner course clash with the lecture
        cells = {("Mon", 0), ("Tue", 0)} if ok else {("Mon", 0)}
        return book(1, [room(f"R{i}", 40) for i in range(3)],
                    [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2"), sec("B 1-1", "B 1", staff="T3")],
                    academic_blocks=[dict(block="B", course="A 1"), dict(block="B", course="B 1")],
                    block_enrollment=[dict(block="B", section="A 1-0", students=10),
                                      dict(block="B", section="B 1-0", students=10),
                                      dict(block="B", section="B 1-1", students=10)],
                    common_hours=closed_except(1, cells))
    if kind == "seats-short":         # the partner course has fewer block seats than students
        return book(3, rooms, [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2"), sec("B 1-1", "B 1", staff="T3")],
                    academic_blocks=[dict(block="B", course="A 1"), dict(block="B", course="B 1")],
                    block_enrollment=[dict(block="B", section="A 1-0", students=10),
                                      dict(block="B", section="B 1-0", students=6 if ok else 4),
                                      dict(block="B", section="B 1-1", students=5)])
    if kind == "away":
        return book(2, rooms, [sec("A 1-0", "A 1")], instructor_unavailability=[
            dict(instructor="T1", day=d, slot=h) for d in DAYS for h in range(2) if not (ok and d == "Wed")])
    if kind == "length":              # a meeting longer than the day
        return book(3, rooms, [sec("A 1-0", "A 1", dist="3" if ok else "4")])
    if kind == "split-day":           # two free hours that are not next to each other
        return book(3, rooms, [sec("A 1-0", "A 1", dist="2")],
                    common_hours=closed_except(3, {("Mon", 0), ("Mon", 1 if ok else 2)}))
    raise KeyError(kind)


IMPOSSIBLE = ("room-hours staff-hours block-hours capacity equipment fixed-staff fixed-room fixed-closed own-lecture "
              "days order seats seats-short away length split-day").split()


# ------------------------------------------------------------------ edge cases (tables)
def edge_tables():
    base = lambda **k: sec("A 1-0", "A 1", **k)
    many_rooms = [room(f"R{i:02d}", 21 + i) for i in range(12)]
    yes = {
        "one section": book(1, [room("R", 20)], [base()]),
        "exactly full room": book(1, [room("R", 20)], [base(size=20)]),
        "zero enrolment": book(2, [room("R", 20)], [base(size=0), sec("B 1-0", "B 1", staff="T2", size=0)]),
        "zero enrolment in a block": book(2, [room("R", 20)], [base(size=0), sec("B 1-0", "B 1", staff="T2", size=0),
                                                              sec("B 1-1", "B 1", staff="T3", size=0)],
                                          academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")]),
        "one-seat room": book(1, [room("R", 1)], [base(size=1)]),
        "meeting fills the day": book(11, [room("R", 20)], [base(dist="11")]),
        "five meetings": book(1, [room("R", 20)], [base(dist="1+1+1+1+1")]),
        "Turkish names": book(2, [room("Karaköy Şişli", 40, building="Çağ")],
                              [sec("ÇĞİ 101-Ö", "ÇĞİ 101", staff="Işıl Öğüt", size=30), sec("ŞÜ 1-ı", "ŞÜ 1", staff="İpek")],
                              academic_blocks=[dict(block="BİL_Ü", course=c) for c in ("ÇĞİ 101", "ŞÜ 1")]),
        "two co-teachers": book(1, [room("R", 40), room("Q", 40)], [base(staff="T1;T2"), sec("B 1-0", "B 1", staff="T2;T3")]),
        "four co-teachers": book(1, [room("R", 40), room("Q", 40)], [base(staff="T1;T2;T3;T4"), sec("B 1-0", "B 1", staff="T4")],
                                 common_hours=closed_except(1, {("Mon", 0), ("Tue", 0)})),
        "same person twice on a section": book(1, [room("R", 40)], [base(staff="T1;T1")]),
        "more than eight room sizes": book(1, many_rooms, [sec(f"S{i} 1-0", f"S{i} 1", staff=f"T{i}") for i in range(12)],
                                           common_hours=closed_except(1, {("Mon", 0)})),
        "more than eight room sizes, two hours": book(2, many_rooms, [sec(f"S{i} 1-0", f"S{i} 1", staff=f"T{i}", dist="2")
                                                                      for i in range(12)],
                                                      common_hours=closed_except(2, {("Mon", 0), ("Mon", 1)})),
        "first hour closed all week": book(6, [room("R", 40), room("Q", 40)], [base(), sec("A 1-R", "A 1", "recitation", "T2")],
                                           common_hours=[dict(day=d, slot=0) for d in DAYS],
                                           instructor_preferences=[dict(instructor="T1", day=d, slot=h, penalty=9) for d in DAYS
                                                                   for h in range(1, 6) if (d, h) != ("Mon", 3)],
                                           faculty_hours=[dict(faculty="F1", day="Mon", slot=4)]),
        "last hour closed all week": book(3, [room("R", 40)], [base()], common_hours=[dict(day=d, slot=2) for d in DAYS]),
        "midday closed all week": book(5, [room("R", 40)], [base(dist="2"), sec("B 1-0", "B 1", staff="T2", dist="2")],
                                       common_hours=[dict(day=d, slot=2) for d in DAYS]),
        "one day closed": book(3, [room("R", 40)], [base(dist="1+1+1+1")], common_hours=[dict(day="Wed", slot=h) for h in range(3)]),
        "lab type without lab room request": book(2, [room("R", 40)], [base(), sec("A 1-L", "A 1", "lab", "T2")]),
        "ordinary class in a lab room": book(1, [room("L", 40, "lab")], [base()]),
        "special equipment": book(1, [room("R", 40), room("X", 40, "teal")], [base(need="teal")],
                                  common_hours=closed_except(1, {("Mon", 0)})),
        "special equipment is scarce": book(1, [room("R", 40), room("X", 40, "teal")],
                                            [base(need="teal"), sec("B 1-0", "B 1", staff="T2", need="teal")],
                                            common_hours=closed_except(1, {("Mon", 0), ("Tue", 0)})),
        "course only with labs": book(2, [room("R", 40)], [sec("A 1-L", "A 1", "lab"), sec("A 1-M", "A 1", "lab", "T2")]),
        "block with a missing course": book(2, [room("R", 40)], [base()], academic_blocks=[dict(block="B", course=c)
                                                                                         for c in ("A 1", "GONE 9")]),
        "duplicate block row": book(2, [room("R", 40)], [base()], academic_blocks=[dict(block="B", course="A 1")] * 2),
        "course twice prerequisite of itself": book(2, [room("R", 40)], [base()], prerequisites=[
            dict(course="A 1", prerequisite="A 1")]),
        "every meeting fixed": book(2, [room("R", 40)], [base(dist="1+1")], fixed_times=[
            dict(section="A 1-0", meeting=1, day="Mon", slot=0), dict(section="A 1-0", meeting=2, day="Tue", slot=1)]),
        "all weights zero": book(2, [room("R", 40)], [base()], weights=[dict(name=n, weight=0) for n in (
            "moved room fac morning pref empty order samecode spread_lec spread_other").split()]),
        "required practice sections in a block": book(1, [room("R", 40), room("Q", 40)],
                                                      [base(), sec("A 1-R", "A 1", "recitation", "T2"), sec("B 1-0", "B 1", staff="T3"),
                                                       sec("B 1-R", "B 1", "recitation", "T4")],
                                                      academic_blocks=[dict(block="B", course=c) for c in ("A 1", "B 1")],
                                                      common_hours=closed_except(1, {(d, 0) for d in DAYS[:4]})),
    }
    no = {
        "four co-teachers, one hour": book(1, [room("R", 40), room("Q", 40)],
                                           [base(staff="T1;T2;T3;T4"), sec("B 1-0", "B 1", staff="T4")],
                                           common_hours=closed_except(1, {("Mon", 0)})),
        "special equipment missing": book(1, [room("R", 40)], [base(need="teal")]),
        "required practice sections short of an hour": book(
            1, [room("R", 40), room("Q", 40)],
            [base(), sec("A 1-R", "A 1", "recitation", "T2"), sec("B 1-0", "B 1", staff="T3"),
             sec("B 1-R", "B 1", "recitation", "T4")],
            academic_blocks=[dict(block="B", course=c) for c in ("A 1", "B 1")],
            common_hours=closed_except(1, {(d, 0) for d in DAYS[:3]})),
    }
    bad = {
        "no staff": book(2, [room("R", 40)], [base(staff="")]),
        "duplicate section": book(2, [room("R", 40)], [base(), base()]),
        "duplicate room": book(2, [room("R", 40), room("R", 30)], [base()]),
        "negative enrolment": book(2, [room("R", 40)], [base(size=-1)]),
        "zero-hour meeting": book(2, [room("R", 40)], [base(dist="0")]),
        "text distribution": book(2, [room("R", 40)], [base(dist="two")]),
        "unknown type": book(2, [room("R", 40)], [base(kind="seminar")]),
        "fixed outside the grid": book(2, [room("R", 40)], [base()], fixed_times=[dict(section="A 1-0", meeting=1, day="Mon", slot=7)]),
        "fixed for a missing meeting": book(2, [room("R", 40)], [base()], fixed_times=[
            dict(section="A 1-0", meeting=2, day="Mon", slot=0)]),
        "negative weight": book(2, [room("R", 40)], [base()], weights=[dict(name="order", weight=-1)]),
        "gap in the slots": dict(book(2, [room("R", 40)], [base()]), time_grid=[dict(slot=0, start="08:40"), dict(slot=2, start="10:40")]),
    }
    for expect, group in (("feasible", yes), ("infeasible", no), ("invalid", bad)):
        for why, t in group.items():
            yield expect, why, t


# ------------------------------------------------------------------ website workspaces
def workspace(slots, rooms, sections, days=DAYS, people=None, **extra):
    """A minimal website semester. sections: rows of sec(), plus website fields under 'web'."""
    clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    state = {k: [] for k in ("campuses buildings faculties departments buildingScores courseTypes campusTravel buildingTravel "
                             "campusBuildingTravel instructors classrooms courses standardRules orderRules exams examWindows "
                             "hardConstraints softConstraints").split()}
    state["classroomTypes"] = [dict(name="Classroom"), dict(name="Laboratory")]
    state["timeStructure"] = [dict(day=FULL[d].title(), start=clock(520 + 60 * h), end=clock(570 + 60 * h))
                              for d in days for h in range(slots)]
    for x in rooms:
        lab = x["equipment"] == "lab"
        state["classrooms"].append(dict(dict(code=x["room"], name=x["room"], capacity=x["capacity"], building=x["building"],
                                             campus="Main", type="Laboratory" if lab else "Classroom", gap=0,
                                             equipment="lab" if lab else ""), **x.get("web", {})))
    for name in sorted({p for s in sections for p in s["instructor"].split(";")}):
        state["instructors"].append(dict(dict(name=name, surname="X", email=f"{name.lower()}@x.invalid", role="Instructor",
                                              min=0, max=24, availability={}), **(people or {}).get(name, {})))
    for s in sections:
        c = next((c for c in state["courses"] if c["code"] == s["course"]), None)
        if c is None:
            c = dict(code=s["course"], name=s["course"], department=s["course"].split()[0], patterns="", sections=[], labs=[],
                     distributions=[], scheduleStatus="On")
            state["courses"].append(c)
        staff = s["instructor"].split(";")
        lengths = [int(v) for v in s["distribution"].split("+")]
        empty = dict(day="", start="", end="", classroom="", fixedTime=False)
        row = dict(name=s["section"], demand=s["enrollment"], instructor=f"{staff[0]} X",
                   teachingAssistant=f"{staff[1].lower()}@x.invalid" if len(staff) > 1 else "", learningAssistant="",
                   equipment="lab" if s["room_req"] == "lab" else "", pattern=s["distribution"], blocks=lengths[0],
                   additionalMeetings=[dict(empty, blocks=n) for n in lengths[1:]], **empty)
        if s["type"] != "lecture":
            row.update(activityType=s["type"].title(), scheduleType="Weekly", linkedSection="")
        row.update(s.get("web", {}))
        c["sections" if s["type"] == "lecture" else "labs"].append(row)
    state.update(extra)
    return state


def web(row, **fields):
    return dict(row, web=fields)


def workspaces():
    """(expect, why, state): rules that only exist on the website."""
    R = [room("R1", 40), room("R2", 40, building="B2")]
    A, B = sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2")
    same = sec("B 1-0", "B 1")                 # taught by the same person as A
    shut = lambda day, *hours: {f"{day}-{h}": "Unavailable" for h in hours}
    at = lambda day, start, end, room_="R1", **k: dict(day=day, start=start, end=end, classroom=room_, **k)
    f = []

    def add(expect, why, *a, **k):
        f.append((expect, why, workspace(*a, **k)))

    for n in (1, 2, 3):
        week = {k: v for d in range(5) for k, v in shut(d, *range(8, 8 + n)).items()}
        most = {k: v for k, v in week.items() if k != "2-8"}
        add("feasible", f"room closed except one hour ({n} slots)", n, [dict(R[0], web=dict(availability=most))], [A])
        add("infeasible", f"only room closed all week ({n} slots)", n, [dict(R[0], web=dict(availability=week))], [A])
        add("feasible", f"one of two rooms closed ({n} slots)", n, [dict(R[0], web=dict(availability=week)), R[1]], [A, B])
    add("infeasible", "two sections, room open one hour", 1, [dict(R[0], web=dict(availability={f"{d}-8": "Unavailable" for d in range(4)}))], [A, B])
    for kind, ok in (("Same Time", True), ("Same Day", True), ("Different Day", True), ("Different Time", True)):
        add("feasible", f"{kind} rule", 2, R, [A, B], standardRules=[dict(name="r", type=kind, elements="A 1, B 1")])
        add("feasible", f"{kind} rule on section names", 2, R, [A, B], standardRules=[dict(name="r", type=kind, elements="A 1-0,B 1-0")])
    add("infeasible", "Same Time rule, one teacher", 2, R, [A, same], standardRules=[dict(name="r", type="Same Time", elements="A 1, B 1")])
    add("infeasible", "Different Day rule, one teaching day", 3, R, [A, B], days=("Mon",),
        standardRules=[dict(name="r", type="Different Day", elements="A 1, B 1")])
    add("infeasible", "Different Time rule, one hour", 1, R, [A, B], days=("Mon",),
        standardRules=[dict(name="r", type="Different Time", elements="A 1, B 1")])
    add("feasible", "Order rule", 2, R, [A, B], orderRules=[dict(name="o", before="B 1", after="A 1")])
    add("infeasible", "Order rule both ways", 2, R, [A, B], orderRules=[dict(name="o", before="B 1", after="A 1"),
                                                                       dict(name="p", before="A 1", after="B 1")])
    add("feasible", "soft rule only", 2, R, [A, B], standardRules=[dict(name="r", type="Same Time", elements="A 1, B 1", enforcement="Soft", importance=80)])
    for minutes in (10, 30):
        add("feasible", f"travel of {minutes} minutes", 3, [room("R1", 40), room("R2", 25, building="B2")],
            [sec("A 1-0", "A 1", size=40), sec("B 1-0", "B 1", size=40), sec("C 1-0", "C 1", size=20)],
            buildingTravel=[dict(zip(("from", "to", "minutes"), ("B1", "B2", minutes)))])
    add("feasible", "room needs 30 minutes between classes", 3, [dict(R[0], web=dict(gap=30))], [A, B], days=("Mon",))
    add("infeasible", "room needs 30 minutes, two back-to-back hours", 2, [dict(R[0], web=dict(gap=30))], [A, B], days=("Mon",))
    add("feasible", "daily limit of one hour", 3, R, [A, same], people=dict(T1=dict(max=1)))
    add("infeasible", "daily limit, one teaching day", 3, R, [A, same], days=("Mon",), people=dict(T1=dict(max=1)))
    add("infeasible", "daily limit below the meeting length", 3, R, [sec("A 1-0", "A 1", dist="2")], people=dict(T1=dict(max=1)))
    halves = dict(fromDate="2026-09-28", toDate="2026-11-15"), dict(fromDate="2026-11-16", toDate="2027-01-10")
    add("feasible", "two half-term courses share one hour", 1, R[:1], [web(A, **halves[0]), web(same, **halves[1])], days=("Mon",))
    add("infeasible", "overlapping half-term courses", 1, R[:1], [web(A, **halves[0]), web(same, **halves[0])], days=("Mon",))
    weeks = [dict(scheduleType="Biweekly", weekAnchor=a) for a in ("2026-09-28", "2026-10-05")]
    labs = [sec("A 1-L", "A 1", "lab"), sec("B 1-L", "B 1", "lab")]
    add("feasible", "alternate-week labs share one hour", 1, R[:1], [web(labs[0], **weeks[0]), web(labs[1], **weeks[1])], days=("Mon",))
    add("infeasible", "same-week labs in one hour", 1, R[:1], [web(labs[0], **weeks[0]), web(labs[1], **weeks[0])], days=("Mon",))
    add("feasible", "weekend grid only", 2, R, [A, B], days=("Sat", "Sun"))
    add("feasible", "needs the weekend", 1, R[:1], [sec(f"A{i} 1-0", f"A{i} 1", staff=f"T{i}") for i in range(6)], days=(*DAYS, "Sat"))
    pool = [web(sec(f"A 1-{i}", "A 1"), staffPolicy="Team-Taught Pool") for i in range(2)]
    add("feasible", "team-taught pool in one hour", 1, R, pool, days=("Mon",))
    add("feasible", "coordinator only", 1, R, [web(A, staffPolicy="Coordinator Only"), web(same, staffPolicy="Coordinator Only")], days=("Mon",))
    kept = web(A, **at("TUESDAY", "09:40", "10:30", fixedTime=True))
    add("feasible", "fixed published time", 3, R, [kept, B])
    add("infeasible", "two fixed times, one teacher", 3, R, [kept, web(same, **at("TUESDAY", "09:40", "10:30", "R2", fixedTime=True))])
    add("feasible", "published clash that may move", 3, R, [web(A, **at("TUESDAY", "09:40", "10:30")), web(same, **at("TUESDAY", "09:40", "10:30"))])
    add("feasible", "published in a room that is too small", 3, [R[0], room("S", 5)], [web(A, **at("TUESDAY", "09:40", "10:30", "S"))])
    add("feasible", "published in an unknown room", 3, R, [web(A, **at("TUESDAY", "09:40", "10:30", "GONE"))])
    add("feasible", "published on a weekend day without grid", 3, R, [web(A, **at("SATURDAY", "09:40", "10:30"))])
    add("feasible", "fixed on the weekend", 3, R, [web(A, **at("SATURDAY", "09:40", "10:30", fixedTime=True))], days=(*DAYS, "Sat"))
    add("feasible", "no sections", 2, R, [])
    add("feasible", "no rooms and no sections", 2, [], [])
    add("infeasible", "no rooms", 2, [], [A])
    off = workspace(1, R[:1], [A, B], days=("Mon",))
    off["courses"][1]["scheduleStatus"] = "Off"
    f.append(("feasible", "an Off course frees the hour", off))
    for policy, expect in (("Off", "feasible"), ("Soft (Weighted)", "feasible"), ("All-Pairs", "infeasible"),
                           ("Lectures Only", "infeasible"), ("Multi-Section Choice", "infeasible")):
        add(expect, f"block policy {policy}, one hour", 1, R, [A, B], days=("Mon",), modelInputs=dict(course=dict(
            blockPolicies=dict(X=policy), tables=dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")]))))
    pair = [sec("A 1-0", "A 1"), sec("B 1-0", "B 1", staff="T2"), sec("B 1-1", "B 1", staff="T3")]
    rows = dict(academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")])
    three = [room(f"R{i}", 40) for i in range(3)]
    add("infeasible", "block policy All-Pairs, two hours for three", 1, three, [*pair, sec("C 1-0", "C 1", staff="T4")], days=("Mon", "Tue"),
        modelInputs=dict(course=dict(blockPolicies=dict(X="All-Pairs"), tables=dict(academic_blocks=rows["academic_blocks"] + [
            dict(block="X", course="C 1")]))))
    add("feasible", "block policy All-Pairs keeps every section apart", 1, three, pair, days=("Mon", "Tue"),
        modelInputs=dict(course=dict(blockPolicies=dict(X="All-Pairs"), tables=rows)))
    add("feasible", "joint course codes", 1, R, [web(A, codes="A 1/Z 9"), B], days=("Mon", "Tue"), modelInputs=dict(course=dict(
        tables=dict(academic_blocks=[dict(block="X", course="Z 9"), dict(block="X", course="B 1")]))))
    add("infeasible", "joint course codes, one hour", 1, R, [web(A, codes="A 1/Z 9"), B], days=("Mon",), modelInputs=dict(course=dict(
        tables=dict(academic_blocks=[dict(block="X", course="Z 9"), dict(block="X", course="B 1")]))))
    return f


def instances():
    out = []

    def add(family, expect, why, **body):
        out.append(dict(id=f"{len(out) + 1:03d}-{family}", family=family, expect=expect, why=why, **body))

    for seed in range(70):
        add("random-small", None, f"seed {seed}", tables=random_small(seed))
    for seed in range(25):
        add("optimum", None, f"seed {seed}", tables=tiny_optimum(seed))
    for seed in range(24):
        add("planted", "feasible", f"seed {seed}", tables=planted(seed, 6 + 3 * seed))
    for seed in range(8):
        add("packed", "feasible", f"seed {seed}", tables=packed(seed))
    for kind in IMPOSSIBLE:
        for seed in range(3):
            add("impossible", "infeasible", f"{kind} {seed}", tables=impossible(kind, seed))
        add("just-possible", "feasible", kind, tables=impossible(kind, 1, fixed_up=True))
    for expect, why, t in edge_tables():
        add("edge", expect, why, tables=t)
    for expect, why, s in workspaces():
        add("website", expect, why, state=s)
    return out


if __name__ == "__main__":
    from collections import Counter

    everything = instances()
    print(len(everything), Counter(i["family"] for i in everything), Counter(i["expect"] for i in everything))
