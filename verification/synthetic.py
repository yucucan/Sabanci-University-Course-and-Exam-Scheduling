"""Reproducible synthetic instances for the solver test (no project code).

instances() returns dicts with
  id, family
  tables     the team model's sheets as lists of rows (table instances), or
  state      a website workspace (workspace instances)
  expect     "feasible" (a timetable was planted), "infeasible" (proved by construction),
             "invalid" (the input must be refused) or None (decided by exact_oracle.py)
  why        what the instance is about
  kind       "exams" for an exam run (otherwise courses)
  settings   settings of the run besides the engine and the seconds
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
            # As an import stores them: the website knows labs and recitations, a discussion is one of the latter.
            row.update(activityType="Lab" if s["type"] == "lab" else "Recitation", scheduleType="Weekly", linkedSection="",
                       **(dict(sourceType="discussion") if s["type"] == "discussion" else {}))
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


# ------------------------------------------------------------------ soft blocks
def soft_blocks(seed):
    """A tiny instance whose courses share a soft block, small enough for the exact optimum."""
    r = random.Random(40_000 + seed)
    t = tiny_optimum(500 + seed)
    names = sorted({s["course"] for s in t["sections"]})
    t["academic_blocks"] = [dict(block="SOFT", course=c) for c in names]
    t["soft_blocks"] = [dict(block="SOFT", weight=r.choice((0, 10, 50, 100)))]
    t["weights"] = [w for w in t.get("weights", []) if w["name"] != "soft_block"] + [dict(name="soft_block", weight=r.choice((1, 20)))]
    return t


# ------------------------------------------------------------------ runs that keep the timetable
CLOCK = lambda h, end=False: f"{8 + h:02d}:40" if not end else f"{9 + h:02d}:30"


def kept(seed, broken):
    """A full valid timetable with some classes taken out, and in half of the cases some moved
    onto others: putting everything back is always possible."""
    r = random.Random(50_000 + seed)
    slots, n = r.randint(3, 6), r.randint(6, 16)
    rooms = [room(f"R{i}", r.choice((20, 30, 40)), building=f"B{i % 2}") for i in range(r.randint(2, 4))]
    used, taught, rows = set(), set(), []
    for i in range(n):
        for _ in range(80):
            x, teacher, length = r.choice(rooms), f"T{r.randrange(max(2, n // 2))}", r.choice((1, 1, 2))
            day, h = r.choice(DAYS), r.randrange(slots - length + 1)
            hours = {(day, h + k) for k in range(length)}
            if any((x["room"], c) in used for c in hours) or any((teacher, c) in taught for c in hours):
                continue
            used |= {(x["room"], c) for c in hours}
            taught |= {(teacher, c) for c in hours}
            place = dict(day=FULL[day], start=CLOCK(h), end=CLOCK(h + length - 1, True), classroom=x["room"])
            rows.append((sec(f"C{i} 1-0", f"C{i} 1", staff=teacher, size=r.randint(5, x["capacity"]), dist=str(length)), place))
            break
    order = list(range(len(rows)))
    r.shuffle(order)
    gone = set(order[: r.randint(1, 4)])
    moved = set(order[len(gone): len(gone) + r.randint(1, 2)]) if broken else set()
    sections = []
    for i, (row, place) in enumerate(rows):
        if i in moved:  # onto the place of a class of the same length that stays
            other = next((p for j, (q, p) in enumerate(rows) if j not in gone | moved and q["distribution"] == row["distribution"]), place)
            place = dict(other)
        locked = i not in gone | moved and r.random() < 0.2
        sections.append(row if i in gone else web(row, **place, fixedTime=locked))
    return workspace(slots, rooms, sections)


# ------------------------------------------------------------------ exams
def exam(course, seats=20, kind="Final", minutes=120, **more):
    return dict(dict(course=course, type=kind, sourceExam=course, duration=minutes, demand=seats, gradingLoad=0, assistantCount=0), **more)


def period(date, start="09:00", end="11:00", kind="Final", **more):
    return dict(type=kind, date=date, start=start, end=end, **more)


def exam_term(rooms, exams, windows, sections=(), shared=(), groups=None, people=None, exam_rooms=False, inputs=None, **extra):
    staff = [sec("Z 9-0", "Z 9", staff=p, size=1) for p in sorted(people or {})]
    state = workspace(3, rooms, [*sections, *staff], people=people, **extra)
    state["courses"] = [c for c in state["courses"] if c["code"] != "Z 9"]
    state["exams"], state["examWindows"] = exams, windows
    tables = dict(shared_students=[dict(exam_a=a, exam_b=b, shared_students=n) for a, b, n in shared])
    if exam_rooms:
        tables["exam_rooms"] = [dict(room=x["room"], exam_capacity=x["capacity"]) for x in rooms]
    state["modelInputs"] = dict(exam=dict(tables=tables, **(inputs or {})), confirmedExamGroups=groups or {})
    return state


MON, TUE, WED = "2027-01-04", "2027-01-05", "2027-01-06"


def random_exams(seed):
    """Up to seven exams in a few periods and rooms: a mix of feasible and infeasible."""
    r = random.Random(60_000 + seed)
    rooms = [room(f"R{i}", r.choice((20, 30, 40))) for i in range(r.randint(1, 3))]
    if r.random() < 0.4:
        rooms = [dict(x, web=dict(examCapacity=x["capacity"] // 2)) for x in rooms]
    fixed = r.random() < 0.6
    windows = [period(d, s, e, workbookPeriod=True) if fixed else period(d, s, e)
               for d in r.sample((MON, TUE, WED), r.randint(1, 3)) for s, e in (("09:00", "11:00"), ("12:00", "14:30"))[: r.randint(1, 2)]]
    exams = [exam(f"E{i} 1", r.randint(5, 45), minutes=r.choice((90, 120))) for i in range(r.randint(2, 7))]
    names = [e["course"] for e in exams]
    shared = [(*r.sample(names, 2), r.randint(1, 9)) for _ in range(r.randint(0, 4))]
    groups = {n: ["G1"] for n in r.sample(names, r.randint(0, len(names)))}
    inputs = dict(gradingDeadline="2027-01-08", maxGradingLoad=r.choice((5, 10, 20))) if r.random() < 0.4 else {}
    for e in exams if inputs else []:
        e.update(assistantCount=r.choice((0, 1, 2)), minGradingDays=r.choice((0, 2, 3)))
    return exam_term(rooms, exams, windows, shared=shared, groups=groups, inputs=inputs)


def exam_edges():
    """(expect, why, state, settings)."""
    R, Q = room("R1", 40), room("R2", 40)
    A, B = exam("A 1"), exam("B 1")
    one, two = [period(MON)], [period(MON), period(MON, "12:00", "14:00")]
    seats = lambda x, n: dict(x, web=dict(examCapacity=n))
    busy = lambda cell: dict(availability={cell: "Unavailable"})
    class_ = lambda c, staff="T1", at="MONDAY", where="R1", **k: web(sec(c + "-0", c, staff=staff), **dict(
        dict(day=at, start="09:40", end="10:30", classroom=where), **k))
    placed = dict(date=MON, start="09:00", end="11:00", classroom="R1", extraRooms=[], roomDetails=[])
    f = []

    def add(expect, why, *a, settings=None, **k):
        f.append((expect, why, exam_term(*a, **k), settings or {}))

    add("feasible", "two exams, two rooms, one period", [R, Q], [A, B], one)
    add("infeasible", "two exams, one room, one period", [R], [A, B], one)
    add("infeasible", "shared students, one period", [R, Q], [A, B], one, shared=[("A 1", "B 1", 3)])
    add("feasible", "shared students, two periods", [R, Q], [A, B], two, shared=[("A 1", "B 1", 3)])
    add("feasible", "a pair listed with no students", [R, Q], [A, B], one, shared=[("A 1", "B 1", 0)])
    add("infeasible", "confirmed group, one period", [R, Q], [A, B], one, groups={"A 1": ["g"], "B 1": ["g"]})
    three = [period(MON), period(MON, "12:00", "14:00"), period(MON, "15:00", "17:00")]
    group = {f"E{i} 1": ["g"] for i in range(3)}
    add("infeasible", "three exams of a group on one day", [R], [exam(n) for n in group], three, groups=group)
    add("feasible", "three exams of a group on two days", [R], [exam(n) for n in group], [*three, period(TUE)], groups=group)
    add("feasible", "an exam in two rooms", [R, Q], [exam("A 1", 70)], one)
    add("infeasible", "an exam larger than every room together", [R, Q], [exam("A 1", 81)], one)
    add("infeasible", "exam seats fewer than class seats", [seats(R, 10)], [A], one)
    add("feasible", "exam seats more than class seats", [seats(R, 60)], [exam("A 1", 55)], one)
    add("infeasible", "a room of the exam list with zero seats", [seats(R, 0)], [A], one, exam_rooms=True)
    add("infeasible", "only a room outside the exam list is free", [seats(R, 20), Q], [A, B], one, exam_rooms=True)
    add("infeasible", "no period of the type", [R], [exam("A 1", kind="Midterm")], one)
    add("feasible", "midterm and final of one course", [R], [A, exam("A 1", kind="Midterm")], [*one, period(TUE, kind="Midterm")])
    add("infeasible", "exam longer than the period", [R], [exam("A 1", minutes=150)], one)
    add("feasible", "exam as long as the period", [R], [exam("A 1", minutes=120)], one)
    add("feasible", "two short exams in one long period", [R], [exam("A 1", minutes=60), exam("B 1", minutes=60)], one)
    add("infeasible", "two short exams in one official period", [R], [exam("A 1", minutes=60), exam("B 1", minutes=60)],
        [period(MON, workbookPeriod=True)])
    add("infeasible", "room closed at the exam", [dict(R, web=busy("0-9"))], [A], one)
    add("feasible", "room closed the hour after the exam", [dict(R, web=busy("0-11"))], [A], [period(MON, "09:00", "11:00")])
    add("infeasible", "proctor away", [R], [exam("A 1", invigilator="t1@x.invalid")], one, people=dict(T1=busy("0-9")))
    add("infeasible", "one proctor for two exams", [R, Q], [exam(c, invigilator="t1@x.invalid") for c in ("A 1", "B 1")], one, people=dict(T1={}))
    add("infeasible", "the room has a class", [R], [A], one, sections=[class_("K 1")])
    add("feasible", "the room has a class, classes are over", [R], [A], one, sections=[class_("K 1")], settings=dict(avoidTeaching=False))
    add("feasible", "the room has a class in another half of the term", [R], [A], one,
        sections=[class_("K 1", fromDate="2026-09-28", toDate="2026-11-15")])
    add("infeasible", "the course itself has a class", [R, Q], [A], one, sections=[class_("A 1")])
    add("infeasible", "the proctor teaches", [R, Q], [exam("A 1", invigilator="t1@x.invalid")], one, sections=[class_("K 1")])
    add("infeasible", "a class every second week, this week", [R], [A], one, sections=[class_("K 1", scheduleType="Biweekly", weekAnchor="2026-12-21")])
    add("feasible", "a class every second week, the other week", [R], [A], one, sections=[class_("K 1", scheduleType="Biweekly", weekAnchor="2026-12-28")])
    grade = lambda **k: [exam("A 1", 40, assistantCount=1, **k)]
    add("feasible", "grading load within the limit", [R], grade(), one, inputs=dict(gradingDeadline="2027-01-08", maxGradingLoad=10))
    add("infeasible", "grading load above the limit", [R], grade(), one, inputs=dict(gradingDeadline="2027-01-07", maxGradingLoad=10))
    add("feasible", "grading limit without a due date", [R], grade(), one, inputs=dict(maxGradingLoad=10))
    add("feasible", "grading limit with a number of days", [R], grade(minGradingDays=4), one, inputs=dict(maxGradingLoad=10))
    add("infeasible", "grading limit with too few days", [R], grade(minGradingDays=3), one, inputs=dict(maxGradingLoad=10))
    add("infeasible", "fewer days than the exam needs", [R], grade(minGradingDays=5), one, inputs=dict(gradingDeadline="2027-01-08"))
    add("feasible", "a due date and no assistants", [R], [exam("A 1", 40)], one, inputs=dict(gradingDeadline="2027-01-08", maxGradingLoad=1))
    add("feasible", "a limit for finals leaves midterms alone", [R], [exam("A 1", 40, "Midterm", assistantCount=1)], [period(MON, kind="Midterm")],
        inputs=dict(gradingDeadline="2027-01-04", maxGradingLoad=1))
    add("infeasible", "a placed exam holds the only room", [R], [dict(A, **placed), B], one)
    add("feasible", "placed exams may move", [R], [dict(A, **placed), exam("B 1", minutes=60)], [*one, period(TUE, "09:00", "10:00")],
        settings=dict(reschedule=True))
    add("feasible", "no exams", [R], [], one)
    add("infeasible", "no periods", [R], [A], [])
    add("infeasible", "no rooms", [], [A], one)
    add("feasible", "an exam on Saturday", [R], [A], [period("2027-01-09")])
    add("feasible", "exam with a proctor in its second room", [R, Q], [exam("A 1", 70, roomDetails=[dict(room="R2", staff="t1@x.invalid")])],
        one, people=dict(T1={}))
    return f


# ------------------------------------------------------------------ the site's own run settings
SITE = dict(relaxations=dict(nonLectureStaff=True, teamLectures=True))


def site_settings():
    """(expect, why, state, settings): what the Create timetable button sends."""
    R = [room("R1", 40), room("R2", 40)]
    mon = lambda x, n=0: web(x, day="MONDAY", start="08:40", end="09:30", classroom=f"R{n + 1}")
    lecture, lab = sec("A 1-0", "A 1"), sec("B 1-L", "B 1", "lab")
    twins = [sec(f"A 1-{i}", "A 1") for i in range(2)]
    pair = lambda **k: dict(modelInputs=dict(course=dict(tables={}, clashWeights=[dict(courseA="A 1", courseB="B 1", **k)])))
    two = [lecture, sec("B 1-0", "B 1", staff="T2")]
    return [
        ("feasible", "an assistant teaches the lab at the lead's hour", workspace(1, R, [lecture, lab], days=("Mon",)), SITE),
        ("infeasible", "the lead teaches the lab too", workspace(1, R, [lecture, lab], days=("Mon",)), {}),
        ("infeasible", "one assistant in two labs", workspace(1, R, [web(sec(f"{c} 1-L", f"{c} 1", "lab"), teachingAssistant="t2@x.invalid")
                                                                    for c in "AB"] + [sec("Z 1-0", "Z 1", staff="T2")], days=("Mon",)), SITE),
        ("feasible", "two parallel lectures as published", workspace(1, R, [mon(x, i) for i, x in enumerate(twins)], days=("Mon",)), SITE),
        ("infeasible", "parallel lectures that were never published", workspace(1, R, twins, days=("Mon",)), SITE),
        ("infeasible", "a third parallel lecture", workspace(1, [*R, room("R3", 40)], [mon(x, i) for i, x in enumerate(twins)]
                                                             + [sec("A 1-2", "A 1")], days=("Mon",)), SITE),
        ("feasible", "clash weight, one hour", workspace(1, R, two, days=("Mon",), **pair(weight=80)), SITE),
        ("feasible", "clash weight, two hours", workspace(2, R, two, days=("Mon",), **pair(weight=80)), SITE),
        ("feasible", "clash weight of zero", workspace(2, R, two, days=("Mon",), **pair(weight=0)), SITE),
        ("feasible", "blocks switched off on the Rules page", workspace(1, R, two, days=("Mon",), modelInputs=dict(course=dict(tables=dict(
            academic_blocks=[dict(block="X", course=c) for c in ("A 1", "B 1")])))), dict(relaxations=dict(SITE["relaxations"], academicBlocks="soft"))),
    ]


def choice_group(seed):
    """Courses in a "keep one combination free" group of the Rules page. The first section of each
    course has an hour of its own in the plan it is built from, so everything fits as long as there
    are as many hours as courses. Returns (expect, why, state)."""
    r = random.Random(60_000 + seed)
    n, fits = r.randint(2, 4), seed % 4 != 3
    counts = [r.choice((1, 2, 2, 3)) for _ in range(n)]
    lengths = [r.choice((1, 1, 2)) for _ in range(n)]
    slots = sum(lengths) if fits else sum(lengths) - 1
    sections = [sec(f"C{i} 1-{j}", f"C{i} 1", staff=f"T{i}{j}", size=30, dist=str(lengths[i])) for i in range(n) for j in range(counts[i])]
    rule = dict(name="Year 1", type="Different Time", elements=", ".join(f"C{i} 1" for i in range(n)), enforcement="Hard",
                importance=50, blockPolicy="Multi-Section Choice")
    state = workspace(slots, [room(f"R{k}", 40) for k in range(len(sections))], sections, days=("Mon",), standardRules=[rule])
    return "feasible" if fits else "infeasible", f"{n} courses, {slots} hours, seed {seed}", state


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
    for seed in range(70, 90):
        add("random-small", None, f"seed {seed}", tables=random_small(seed))
    for seed in range(20):
        add("soft-block", None, f"seed {seed}", tables=soft_blocks(seed))
    for seed in range(24):
        add("keep", "feasible", f"{'fix' if seed % 2 else 'fill'} {seed}", state=kept(seed, seed % 2),
            settings=dict(SITE, keep="fix" if seed % 2 else "fill"))
    for seed in range(40):
        add("exams", None, f"seed {seed}", state=random_exams(seed), kind="exams")
    for expect, why, s, settings in exam_edges():
        add("exams", expect, why, state=s, settings=settings, kind="exams")
    for expect, why, s, settings in site_settings():
        add("site-settings", expect, why, state=s, settings=settings)
    for seed in range(20):
        expect, why, s = choice_group(seed)
        add("choice-group", expect, why, state=s, settings=SITE)
    return out


if __name__ == "__main__":
    from collections import Counter

    everything = instances()
    print(len(everything), Counter(i["family"] for i in everything), Counter(i["expect"] for i in everything))
