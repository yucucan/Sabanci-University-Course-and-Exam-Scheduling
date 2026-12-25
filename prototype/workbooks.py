"""Read the two Fall 2026 workbook layouts into a reviewable workspace candidate."""

import base64
import datetime as dt
import hashlib
import io
import json
import math
import re
import unicodedata
import zipfile
import zlib
from collections import Counter, defaultdict
from xml.etree.ElementTree import ParseError
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from university import calendar_hours, config, faculty_of, stamp, university

DAYS = dict(
    zip(
        ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"),
        ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
    )
)


# What opening something that is not a whole workbook raises, from the zip file down to its sheets.
DAMAGED = (zipfile.BadZipFile, zlib.error, EOFError, KeyError, InvalidFileException, ParseError)


def clock(value):
    return f"{value // 60:02d}:{value % 60:02d}"


def minutes(value):
    hour, minute = map(int, value.split(":"))
    return hour * 60 + minute


class Row(dict):
    """A row of a sheet, with its number in Excel."""

    number = 0


def numbered(rows):
    return ((getattr(r, "number", 0) or i, r) for i, r in enumerate(rows, 2))


def padded(value):
    """"8:40" as the "08:40" that the website stores; anything else as it is."""
    text = str(value).strip()
    return "0" + text if re.fullmatch(r"\d:\d\d", text) else text


def rows_of(workbook):
    tables = {}
    for sheet in workbook:
        # The stored sheet size can be missing or wrong in a read-only workbook: count while reading.
        rows = iter(sheet.values)
        columns = next(rows, ())
        # Empty cells after the last title are not columns.
        while columns and columns[-1] is None:
            columns = columns[:-1]
        if len(columns) > 100:
            raise ValueError(f"{sheet.title}: sheet exceeds the import limit")
        columns = [None if c is None else str(c) for c in columns]
        titles = [c for c in columns if c is not None]
        if len(set(titles)) != len(titles):
            raise ValueError(f"{sheet.title} row 1: duplicate column")
        records = []
        for n, row in enumerate(rows, 2):
            if n > 20000 or len(row) > 100:
                raise ValueError(f"{sheet.title}: sheet exceeds the import limit")
            row = [(v.strip() or None) if isinstance(v, str) else v for v in row]
            if any(v is not None for v in row):
                # A row may end early when its last cells are empty.
                record = Row((c, v) for c, v in zip(columns, (*row, *[None] * (len(columns) - len(row)))) if c is not None)
                record.number = n
                records.append(record)
        tables[sheet.title] = records
    return tables


# Sheets whose rows mean nothing with one of these cells empty (TABLE_COLUMNS in frontend/workspace-schema.js).
FILLED_COLUMNS = {
    "academic_blocks": "block course",
    "instructor_preferences": "instructor day slot penalty",
    "instructor_unavailability": "instructor day slot",
    "fixed_times": "section part day start_slot",
    "shared_students": "exam_a exam_b shared_students",
    "weights": "name",
    "team_fixed_times": "section meeting day slot",
}


def need_columns(rows, sheet, columns):
    missing = set(columns.split()) - rows[0].keys() if rows else ()
    if missing:
        raise ValueError(f"{sheet} row 1: missing columns " + ", ".join(sorted(missing)))


# What Excel shows in a cell whose formula failed. Read as a text it would be one person or room for all such cells.
FAILED = {"#N/A", "#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#NUM!", "#NULL!", "#SPILL!", "#CALC!"}


def no_failed_cells(rows, sheet):
    for i, row in numbered(rows):
        for column, value in row.items():
            if isinstance(value, str) and value in FAILED:
                raise ValueError(f"{sheet} row {i}: {column} holds the Excel error {value}. Correct the cell and choose the file again.")


def need_cells(rows, sheet, columns):
    for i, row in numbered(rows):
        for column in columns.split():
            if row[column] is None:
                raise ValueError(f"{sheet} row {i}: {column} is empty")


def whole(value):
    """A whole number: a TRUE or FALSE cell is not one, although Python counts it as 1 or 0."""
    return isinstance(value, int) and not isinstance(value, bool)


# Columns that hold numbers; TRUE or FALSE there would count as 1 or 0.
NUMBER_COLUMNS = [
    "slot", "start_slot", "part", "length", "capacity", "expected_enrollment", "penalty", "students", "hours",
    "grading_load", "teaching_assistants", "ta_count", "taCount", "grading_days", "min_grading_days", "gradingDays",
    "shared_students", "number",
]


def optional_count(value, row, column, sheet="exams"):
    """A whole number from 0, or None for an empty cell."""
    if value is None or value == "":
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if not whole(value) or value < 0:
        raise ValueError(f"{sheet} row {row}: {column} must be a whole number")
    return value


def merge(rows, key, record):
    for old in rows:
        if old[key] == record[key]:
            old.update(record)
            return old
    rows.append(record)
    return record


def named(rows, value):
    if not any(r["name"] == value for r in rows):
        rows.append({"name": value})


OTHER_FACULTY = "Other"


def ascii_name(text):
    text = text.replace("ı", "i").replace("İ", "I")
    return "".join(c for c in unicodedata.normalize("NFKD", text) if c.isascii())


def slot_hours(grid, day, slot):
    """The hours of an availability calendar that stand for one teaching slot: those that touch no
    other slot of the day, or else all that it touches, which closes a part of its neighbours too."""
    standard = any(start.endswith(":40") for start, _ in grid.values())
    hours = lambda cell: set(calendar_hours(minutes(cell[0]), minutes(cell[1]), standard))
    others = set().union(*(hours(cell) for (d, h), cell in grid.items() if d == day and h != slot))
    mine = hours(grid[day, slot])
    return mine - others or mine or {minutes(grid[day, slot][0]) // 60}


def also_closed(grid, away):
    """The teaching slots that nobody named but that share a calendar hour with a named one. away: {(person, day): slots}."""
    out = []
    for (person, day), slots in away.items():
        cells = set().union(*(slot_hours(grid, day, h) for h in slots))
        standard = any(start.endswith(":40") for start, _ in grid.values())
        for (d, h), (a, b) in grid.items():
            if d == day and h not in slots and cells & set(calendar_hours(minutes(a), minutes(b), standard)):
                out.append(f"{person} {day} {a}")
    return out


def place_of(state, code, row, old):
    """(campus, building) of a room: what the file says, else what the semester has, else the start of its name."""
    text = lambda key: str(row.get(key) or "").strip()
    building = text("building") or old.get("building") or code.rsplit(" ", 1)[0]
    known = [b["campus"] for b in state["buildings"] if b["name"] == building]
    campus = text("campus") or (old["campus"] if old.get("campus") in known else known[0] if known else university(state).campus)
    named(state["campuses"], campus)
    if campus not in known:
        state["buildings"].append({"name": building, "campus": campus})
    return campus, building


def staff_member(state, person, faculty, department, availability):
    """The staff record for a name as the workbook writes it, added when it is new. The same
    written name is the same person. A code such as INS007 has no surname to split off."""
    person = " ".join(person.split())
    for old in state["instructors"]:
        # Someone added on the website has no code: the files that the website writes hold the full name.
        if person in (old.get("code"), f"{old['name']} {old['surname']}") or old["email"] == person.lower() + "@import.invalid":
            # Hours added to the file since; what was marked on the website stays.
            old["availability"] = {**(old.get("availability") or {}), **availability}
            return old
    first, _, last = person.rpartition(" ")
    base = re.sub(r"[^a-z0-9]+", ".", ascii_name(person).lower()).strip(".") or "staff"
    used, email, n = {p["email"] for p in state["instructors"]}, base, 2
    while email + "@import.invalid" in used:
        email, n = f"{base}.{n}", n + 1
    record = dict(
        code=person,
        name=first or last,
        surname=last if first else "(coded)",
        role="Instructor",
        email=email + "@import.invalid",
        faculty=faculty,
        department=department,
        min=0,
        max=24,
        availability=availability,
    )
    state["instructors"].append(record)
    return record


def course(state, code, faculty=None):
    found = next((c for c in state["courses"] if c["code"] == code), None)
    if found:
        return found
    subject = code.split()[0]
    faculty = str(faculty or faculty_of().get(subject, OTHER_FACULTY))
    named(state["faculties"], faculty)
    if not any(d["abbreviation"] == subject for d in state["departments"]):
        state["departments"].append({"name": subject, "abbreviation": subject, "faculty": faculty})
    record = {
        "code": code,
        "name": code,
        "department": subject,
        "patterns": "",
        "sections": [],
        "labs": [],
        "distributions": [],
        "scheduleStatus": "On",
    }
    state["courses"].append(record)
    return record


def rooms(state, rows, exam=False):
    seen = set()
    for i, r in numbered(rows):
        code, cap = r["room"], r["capacity"]
        if not isinstance(code, str) or not code.strip() or code in seen or not whole(cap) or cap < 1:
            raise ValueError(f"rooms row {i}: invalid room or capacity")
        seen.add(code)
        old = next((item for item in state["classrooms"] if item["code"] == code), {})
        campus, building = place_of(state, code, r, old)
        kind = (
            old.get("type", "Classroom")
            if exam
            else str(r.get("category") or r.get("room_type") or "") or ("Laboratory" if "lab" in str(r.get("equipment")) else "Classroom")
        )
        named(state["classroomTypes"], kind)
        record = {
            "code": code,
            "name": code,
            "capacity": old.get("capacity", cap) if exam else cap,
            "type": kind,
            "campus": campus,
            "building": building,
            "gap": old.get("gap", 0),
        }
        if exam:
            record.update(examCapacity=cap, examCapacitySource=r["capacity_source"])
        else:
            record.update(equipment=str(r["equipment"] or ""), capacitySource=r["capacity_source"])
        merge(state["classrooms"], "code", record)
    return seen


def course_tables(state, t):
    known_rooms = rooms(state, t["rooms"])
    grid = {(r["day"], r["slot"]): [padded(v) for v in str(r["label"]).split("-")] for r in t["time_grid"]}
    for i, r in numbered(t["time_grid"]):
        try:
            begin, end = map(minutes, grid[r["day"], r["slot"]])
        except ValueError:
            begin = end = 0
        if r["day"] not in DAYS or not whole(r["slot"]) or not 0 <= begin < end <= 1440:
            raise ValueError(f"time_grid row {i}: invalid day, slot or interval")
    for sheet in ["common_hours", "instructor_preferences", "instructor_unavailability"]:
        for i, r in numbered(t[sheet]):
            if (r["day"], r["slot"]) not in grid:
                raise ValueError(f"{sheet} row {i}: unknown teaching period")
    if len(grid) != len(t["time_grid"]):
        raise ValueError("time_grid: duplicate day and slot")
    closed = {(r["day"], r["slot"]) for r in t["common_hours"]}
    # Unchanged rows keep their record IDs, so that a later revision undo still merges cleanly.
    kept_ids = {(w.get("day"), w.get("start"), w.get("end")): w.get("_id") for w in state["timeStructure"]}
    state["timeStructure"] = [
        {"day": DAYS[d], "start": v[0], "end": v[1]} for (d, h), v in grid.items() if (d, h) not in closed
    ]
    for w in state["timeStructure"]:
        if kept_ids.get((w["day"], w["start"], w["end"])):
            w["_id"] = kept_ids[w["day"], w["start"], w["end"]]
    parts = defaultdict(dict)
    for sheet in ("fixed_times", "published_meetings"):
        for i, r in numbered(t[sheet]):
            if not isinstance(r["start_slot"], (int, float)):
                raise ValueError(f"{sheet} row {i}: start_slot must be a number")
    fixed = {}
    for i, r in numbered(t["fixed_times"]):
        here = (r["day"], r["start_slot"])
        if fixed.setdefault((r["section"], r["part"]), here) != here:
            raise ValueError(f"fixed_times row {i}: {r['section']} part {r['part']} has another time in an earlier row")
    for i, r in numbered(t["published_meetings"]):
        sid, p, d, h, n, room = (r[k] for k in ("section", "part", "day", "start_slot", "length", "room"))
        if (
            p in parts[sid]
            or not whole(n)
            or n < 1
            or any((d, h + j) not in grid for j in range(n))
            or room
            and room not in known_rooms
        ):
            raise ValueError(f"published_meetings row {i}: invalid meeting part, room or slot")
        parts[sid][p] = {
            "day": DAYS[d].upper(),
            "start": grid[d, h][0],
            "end": grid[d, h + n - 1][1],
            "classroom": room or "",
            "fixedTime": (sid, p) in fixed,
            "blocks": n,
        }
        if (sid, p) in fixed and fixed[sid, p] != (d, h):
            requested, slot = fixed[sid, p]
            if any((requested, slot + j) not in grid for j in range(n)):
                raise ValueError(f"fixed_times: {sid} part {p + 1} does not fit the time grid")
            parts[sid][p].update(
                day=DAYS[requested].upper(),
                start=grid[requested, slot][0],
                end=grid[requested, slot + n - 1][1],
            )
    staff_slots = defaultdict(dict)
    away = defaultdict(set)
    for r in t["instructor_unavailability"]:
        d, h = r["day"], r["slot"]
        away[" ".join(str(r["instructor"]).split()), d].add(h)
        mine = staff_slots[" ".join(str(r["instructor"]).split())]
        mine.update({f"{list(DAYS).index(d)}-{hour}": "Unavailable" for hour in slot_hours(grid, d, h)})
    # A class about whose place the file says nothing keeps the one it has here, as an exam does.
    here = {s["name"]: s for c in state["courses"] for s in c["sections"] + c["labs"]}
    given, windows = set(parts) | {s for s, _ in fixed}, [(DAYS[d].upper(), *hours) for (d, _), hours in grid.items()]
    starts, stops = {(d, a) for d, a, _ in windows}, {(d, b) for d, _, b in windows}

    def places_here(sid, lengths):
        old = here.get(sid)
        old = [old, *(old.get("additionalMeetings") or [])] if old and sid not in given else []
        if len(old) != len(lengths) or not any(m.get("day") for m in old):
            return None
        kept = []
        for m, n in zip(old, lengths):
            if m.get("day"):
                inside = sum(d == m["day"] and m["start"] <= a and b <= m["end"] for d, a, b in windows)
                if (m["day"], m["start"]) not in starts or (m["day"], m["end"]) not in stops or inside != n:
                    return None
            kept.append({**{k: m.get(k) or "" for k in ("day", "start", "end", "classroom")}, "fixedTime": bool(m.get("fixedTime")), "blocks": n})
        return kept

    seen, unplaced, kept_places, unstaffed = set(), 0, 0, []
    for i, r in numbered(t["sections"]):
        sid, code, person = r["section"], r["course"], r["instructor"]
        try:
            lengths = list(map(int, str(r["dist_of_hours"]).split("+")))
        except ValueError:
            raise ValueError(f"sections row {i}: dist_of_hours '{r['dist_of_hours']}' should look like 2+1")
        if not isinstance(sid, str) or not sid.strip() or not isinstance(code, str) or not code.strip():
            raise ValueError(f"sections row {i}: section and course are required")
        if person is not None and not isinstance(person, str):
            raise ValueError(f"sections row {i}: instructor should be a name")
        person = (person or "").strip()
        kind = str(r["type"]).strip().lower()
        if kind not in ("lecture", "recitation", "lab", "discussion"):
            raise ValueError(f"sections row {i}: type '{r['type']}' should be lecture, recitation, lab or discussion")
        if not whole(r["expected_enrollment"]) or r["expected_enrollment"] < 0:
            raise ValueError(f"sections row {i}: expected_enrollment must be a whole number")
        if min(lengths, default=0) < 1:
            raise ValueError(f"sections row {i}: every meeting needs at least one block")
        # A meeting without a published time waits for one.
        if kept := places_here(sid, lengths):
            parts[sid] = dict(enumerate(kept))
            kept_places += 1
        if missing := [(p, n) for p, n in enumerate(lengths) if p not in parts[sid]]:
            for p, n in missing:
                parts[sid][p] = {"day": "", "start": "", "end": "", "classroom": "", "fixedTime": False, "blocks": n}
                if (sid, p) in fixed:
                    d, h = fixed[sid, p]
                    if any((d, h + j) not in grid for j in range(n)):
                        raise ValueError(f"fixed_times: {sid} part {p + 1} does not fit the time grid")
                    parts[sid][p].update(
                        day=DAYS[d].upper(), start=grid[d, h][0], end=grid[d, h + n - 1][1], fixedTime=True
                    )
                else:
                    unplaced += 1
        if (
            sid in seen
            or set(parts[sid]) != set(range(len(lengths)))
            or any(parts[sid][p]["blocks"] != n for p, n in enumerate(lengths))
        ):
            raise ValueError(f"sections row {i}: missing, duplicate or inconsistent parts for {sid}")
        seen.add(sid)
        c = course(state, code, r.get("faculty"))
        faculty = next(d["faculty"] for d in state["departments"] if d["abbreviation"] == c["department"])
        people = [v.strip() for v in person.split(";") if v.strip()]
        no_lead = person.startswith(";")  # the website writes an assistant without a lead this way
        if no_lead or not people:
            unstaffed.append(sid)
        if people[3:]:
            state.setdefault("_importNotes", []).append(
                f"{sid} lists {len(people)} teachers; the website keeps three, so clashes of {', '.join(people[3:])} are not checked."
            )
        lead, *others = [None] if not people else (
            staff_member(state, name, faculty, c["department"], staff_slots[" ".join(name.split())])
            for name in people[: 2 if no_lead else 3]
        )
        if no_lead and lead:
            lead, others = None, [lead, *others]
        group = "sections" if kind == "lecture" else "labs"
        record = dict(
            name=sid,
            demand=r["expected_enrollment"],
            instructor=f"{lead['name']} {lead['surname']}" if lead else "",
            # Team-taught sections ("I11;I12"): the 2nd and 3rd person are kept in the
            # assistant fields so that every teacher is kept out of parallel classes.
            teachingAssistant=others[0]["email"] if others else "",
            learningAssistant=others[1]["email"] if len(others) > 1 else "",
            sourceType=kind,
            codes=str(r["codes"] or ""),
            enrollmentSource=str(r["enrollment_source"] or ""),
            equipment=str(r["class_req"] or ""),
            pattern=str(r["dist_of_hours"]),
            additionalMeetings=[parts[sid][p] for p in range(1, len(lengths))],
            **parts[sid][0],
        )
        # Columns that the website adds to its own files. Without them a class keeps what it has.
        for column, key in dict(from_date="fromDate", to_date="toDate", staff_policy="staffPolicy").items():
            if column in r:
                record[key] = str(r[column] or "")[: 10 if key != "staffPolicy" else None]
        if group == "labs":
            record.update(
                activityType="Lab" if kind == "lab" else "Recitation",
            )
            old_lab = next((row for row in c["labs"] if row["name"] == sid), {})
            anchor = r["alternate_weeks_from"] if "alternate_weeks_from" in r else old_lab.get("weekAnchor")
            anchor = str(anchor)[:10] if anchor else ""
            weekly = not anchor or "alternate_weeks_from" not in r and old_lab.get("scheduleType") != "Biweekly"
            record.update(
                scheduleType="Weekly" if weekly else "Biweekly",
                linkedSection=r["linked_section"] or "" if "linked_section" in r else old_lab.get("linkedSection") or "",
            )
            if not weekly:
                record["weekAnchor"] = anchor
        for other in state["courses"]:  # a corrected type or course moves the section
            for kind in ("sections", "labs"):
                if other is not c or kind != group:
                    other[kind] = [row for row in other[kind] if row["name"] != sid or not row.get("sourceType")]
        merge(c[group], "name", record)
    unknown = sorted((set(parts) ^ seen) | {s for s, p in fixed if s not in seen or p not in parts[s]})
    if unknown:
        named = ", ".join(unknown[:5]) + (f" (+{len(unknown) - 5} more)" if len(unknown) > 5 else "")
        raise ValueError(f"published_meetings or fixed_times: unknown section or part: {named}")
    notes = state.setdefault("_importNotes", [])
    if unplaced and not t.get("_unpublished_ok"):
        notes.append(f"{unplaced} meeting(s) have no published time yet. They wait for a place.")
    if kept_places:
        notes.append(f"{kept_places} section(s) have no published time in the file. They keep the time and room they have here.")
    listed = lambda names: ", ".join(names[:10]) + (f" (+{len(names) - 10} more)" if len(names) > 10 else "")
    people = {name for p in state["instructors"] for name in (p.get("code"), f"{p['name']} {p['surname']}")}
    if strangers := sorted({person for person, _ in away} - people):
        notes.append(f"instructor_unavailability names people who are not in the semester, so their hours were left out: {listed(strangers)}")
    codes = {c["code"] for c in state["courses"]}
    if strangers := sorted({str(r["course"]) for r in t["academic_blocks"]} - codes):
        notes.append(f"academic_blocks names courses that are not in the semester: {listed(strangers)}")
    if shared := also_closed(grid, away):
        notes.append(f"The calendars of people have whole hours. An hour in which someone cannot teach also closes the one beside it: {', '.join(shared[:10])}" + (f" (+{len(shared) - 10} more)" if len(shared) > 10 else ""))
    if unstaffed:
        notes.append(f"{len(unstaffed)} section(s) have no instructor: {listed(unstaffed)}")
    return {
        "sections": len(seen),
        "meetings": sum(map(len, parts.values())),
        "rooms": len(known_rooms),
        "unknownRooms": sum(not v["classroom"] for group in parts.values() for v in group.values()),
    }


def new_length(state, e, duration):
    """A placed exam gets another duration: it keeps its start when it still fits its period, or else waits again."""
    if not e.get("date") or e["duration"] == duration:
        return
    end = minutes(e["start"]) + duration
    if any(w["type"] == e["type"] and w["date"] == e["date"] and w["start"] <= e["start"] and end <= minutes(w["end"]) for w in state["examWindows"]):
        e["end"] = clock(end)
        return
    state.setdefault("_importNotes", []).append(f"{e.get('sourceExam') or e['course']} no longer fits its period with its new length and waits for a place.")
    e.update(date="", start="", end="", classroom="", extraRooms=[], invigilator="", roomDetails=[])


def midterm_tables(state, t):
    """The optional sheets midterms and midterm_slots. Returns the names of the midterms, for shared_students."""
    if t.get("midterm_slots"):
        windows = []
        for i, r in numbered(t["midterm_slots"]):
            a, b = (v.strftime("%H:%M") if isinstance(v, dt.time) else str(v) for v in (r["start"], r["end"]))
            try:
                day = dt.date.fromisoformat(str(r["date"])[:10]).isoformat()
                window = dict(type="Midterm", date=day, start=clock(minutes(a)), end=clock(minutes(b)))
                right = 0 <= minutes(a) < minutes(b) < 1440 and window not in windows
            except ValueError:
                right = False
            if not right:
                raise ValueError(f"midterm_slots row {i}: invalid or duplicate period")
            windows.append(window)
        state["examWindows"] = [w for w in state["examWindows"] if w["type"] != "Midterm"] + windows
    seen = set()
    for i, r in numbered(t.get("midterms") or []):
        label, hours, number = r["exam"], r["hours"], r["number"]
        students = optional_count(r["students"], i, "students", "midterms")
        number = optional_count(number, i, "number", "midterms") or 1
        if not isinstance(label, str) or not label.split("/")[0].strip() or (label, number) in seen or not students or not isinstance(hours, (int, float)) or not 1 <= round(hours * 60) < 1440:
            raise ValueError(f"midterms row {i}: invalid or duplicate exam")
        seen.add((label, number))
        assistants = optional_count(r.get("teaching_assistants"), i, "teaching_assistants", "midterms") or 0
        record = dict(course=course(state, label.split("/")[0].strip())["code"], type="Midterm", number=number, sourceExam=label,
                      duration=round(hours * 60), demand=students, assistantCount=assistants, taCount=assistants)
        existing = next((e for e in state["exams"] if e["type"] == "Midterm" and (e.get("sourceExam") or e["course"]) == label and (e.get("number") or 1) == number), None)
        if existing:
            new_length(state, existing, record["duration"])
            existing.update(record)
        else:
            state["exams"].append(record)
    return {label for label, _ in seen}


def exam_tables(state, t):
    known_rooms = rooms(state, t["exam_rooms"], True)
    periods, ends = [], {}
    time = lambda v: v.strftime("%H:%M") if isinstance(v, dt.time) else padded(v) if v else v
    for i, r in numbered(t["exam_slots"]):
        start, end = time(r["start"]), time(r.get("end"))
        try:
            date = dt.date.fromisoformat(str(r["date"])[:10])
            last = minutes(str(end)) if end else minutes(str(start)) + 150
            inside = 0 <= minutes(str(start)) < last < 1440
        except ValueError:
            inside = False
        if not inside or list(DAYS)[date.weekday()] != r["weekday"] or (date.isoformat(), start) in periods:
            raise ValueError(f"exam_slots row {i}: invalid or duplicate period")
        periods.append((date.isoformat(), start))
        ends[periods[-1]] = clock(last) if end else None
    # A period without an end is 150 minutes long, or as long as the longest exam where the next one begins later.
    longest = max((round(r["hours"] * 60) for r in t["exams"] if isinstance(r["hours"], (int, float)) and 0 < r["hours"] < 24), default=150)
    for d, s in periods:
        if not ends[d, s]:
            after = min((minutes(b) for a, b in periods if a == d and b > s), default=1439)
            ends[d, s] = clock(max(minutes(s) + 150, min(minutes(s) + longest, after)))
    earlier = {
        (w["type"], w["date"], w["start"], w["end"]): w.get("_id")
        for w in state["examWindows"]
        if w.get("workbookPeriod")
    }
    state["examWindows"] = [w for w in state["examWindows"] if not w.get("workbookPeriod")]
    for d, s in periods:
        end = ends[d, s]
        existing = next(
            (
                w
                for w in state["examWindows"]
                if (w["type"], w["date"], w["start"], w["end"]) == ("Final", d, s, end)
            ),
            None,
        )
        if not existing:
            window = dict(type="Final", date=d, start=s, end=end, workbookPeriod=True)
            if earlier.get(("Final", d, s, end)):
                window["_id"] = earlier["Final", d, s, end]
            state["examWindows"].append(window)
    seen = set()
    for i, r in numbered(t["exams"]):
        label = r["exam"]
        students = optional_count(r["students"], i, "students")
        hours, load = r["hours"], r["grading_load"]
        if not isinstance(label, str) or not label.split("/")[0].strip() or label in seen or not students or not isinstance(hours, (int, float)) or not 1 <= round(hours * 60) < 1440:
            raise ValueError(f"exams row {i}: invalid or duplicate exam")
        if not isinstance(load, (int, float)) or not 0 <= load < math.inf:
            raise ValueError(f"exams row {i}: grading_load must be a number from 0")
        seen.add(label)
        c = course(state, label.split("/")[0].strip())
        ta_val = optional_count(r.get("ta_count", r.get("taCount", r.get("teaching_assistants"))), i, "teaching_assistants") or 0
        min_days = optional_count(r.get("grading_days", r.get("min_grading_days", r.get("gradingDays"))), i, "grading_days")
        record = dict(
            course=c["code"],
            type="Final",
            sourceExam=label,
            duration=round(hours * 60),
            demand=students,
            gradingLoad=load,
            assistantCount=ta_val,
            taCount=ta_val,
        )
        if min_days is not None:
            record["minGradingDays"] = min_days
        existing = next((e for e in state["exams"] if e["type"] == "Final" and e.get("sourceExam") == label), None)
        if existing:
            new_length(state, existing, record["duration"])
            existing.update(record)
        else:
            state["exams"].append(record)
    names = seen | midterm_tables(state, t)
    for i, r in numbered(t["shared_students"]):
        if r["exam_a"] not in names or r["exam_b"] not in names or not isinstance(r["shared_students"], (int, float)) or r["shared_students"] < 0:
            raise ValueError(f"shared_students row {i}: invalid exam pair")
    # The schedule in the file is an example, so a row of it that does not fit is left out.
    occupied, reference, skipped = set(), set(), 0
    demand = {r["exam"]: r["students"] for r in t["exams"]}
    capacity = {r["room"]: r["capacity"] for r in t["exam_rooms"]}
    for r in t["model_schedule"]:
        names = [v.strip() for v in str(r["rooms"] or "").split(",")]
        start = time(r["start"])
        slot = (str(r["date"])[:10], start)
        bookings = [(*slot, room) for room in names]
        if (
            r["exam"] in reference
            or demand.get(r["exam"]) != r["students"]
            or slot not in periods
            or any(n not in known_rooms for n in names)
            or any(b in occupied for b in bookings)
            or len(set(names)) != len(names)
            or sum(capacity[n] for n in names) < r["students"]
        ):
            skipped += 1
            continue
        reference.add(r["exam"])
        occupied.update(bookings)
    if skipped:
        state.setdefault("_importNotes", []).append(f"{skipped} row(s) of model_schedule do not fit the exams, periods or rooms and were left out.")
    return {
        "exams": len(seen),
        "periods": len(periods),
        "rooms": len(known_rooms),
        "referencePlacements": len(reference),
    }


TEAM_WEIGHT_NAMES = {"room": "room_change", "morning": "morning_rec", "pref": "instructor_pref",
                     "empty": "empty_seats", "fac": "faculty_hour"}


def _cell(v):
    return v.strip() if isinstance(v, str) else v


def is_team_book(t):
    """The team model's workbook (model/comet_sighted.py, e.g. veri_s1.0.xlsx)."""
    head = t.get("sections", [{}])[0] if t.get("sections") else {}
    return {"distribution", "enrollment", "room_req"} <= set(head)


def team_tables(state, t):
    """Translate the team model's sheets into the Fall 2026 course layout used by the website.
    The team model's extra sheets (prerequisites, block_enrollment, order_*, faculty_hours)
    are kept unchanged so the team model engine can read them back."""
    for sheet in ("time_grid", "rooms", "sections"):
        if not t.get(sheet):
            raise ValueError(f"Team model workbook: the {sheet} sheet is missing or empty")
    starts = {}
    for i, r in numbered(t["time_grid"]):
        start = r.get("start")
        if isinstance(start, dt.time):
            start = start.strftime("%H:%M")
        try:
            begin = minutes(str(start).strip())
        except ValueError:
            raise ValueError(f"time_grid row {i}: start '{start}' should look like 08:40")
        if not whole(r.get("slot")) or r["slot"] in starts:
            raise ValueError(f"time_grid row {i}: slot must be a unique whole number")
        starts[r["slot"]] = begin
    if sorted(starts) != list(range(len(starts))):
        raise ValueError("time_grid: slots must be numbered 0, 1, 2, ... without gaps")
    # The hours of the semester, or else of the installation; the file has only their starts.
    own = Counter(minutes(s["end"]) - minutes(s["start"]) for s in state["timeStructure"])
    rules = ((state.get("modelInputs") or {}).get("university") or {}).get("rules") or {}
    uni, length = university(state), config().get("slots", {}).get("minutes", 50)
    if own:
        length = own.most_common(1)[0][0]
    elif rules != config().get("rules"):
        length = uni.block - uni.pause
    grid = [
        dict(day=d, slot=h, label=f"{clock(starts[h])}-{clock(starts[h] + length)}")
        for d in (day[:3].title() for day in uni.days)
        for h in sorted(starts)
    ]
    sections = []
    for i, r in numbered(t["sections"]):
        kind = str(_cell(r.get("type")) or "").lower()
        if kind not in ("lecture", "recitation", "lab", "discussion"):
            raise ValueError(f"sections row {i}: type '{r.get('type')}' should be lecture, recitation, lab or discussion")
        req = str(_cell(r.get("room_req")) or "none").lower()
        enrollment = r.get("enrollment")
        if isinstance(enrollment, float) and enrollment.is_integer():
            enrollment = int(enrollment)
        sections.append(
            Row(
                section=_cell(r.get("section")),
                codes=_cell(r.get("course")),
                course=_cell(r.get("course")),
                type=kind,
                instructor=_cell(r.get("instructor")),
                dist_of_hours=str(_cell(r.get("distribution"))),
                expected_enrollment=enrollment,
                class_req="" if req == "none" else req,
                enrollment_source="team model workbook",
                faculty=_cell(r.get("faculty")) or None,
            )
        )
        sections[-1].number = i
    rooms_rows = [
        dict(
            room=_cell(r.get("room")),
            capacity=r.get("capacity"),
            equipment="" if (has := str(_cell(r.get("equipment")) or "none").lower()) == "none" else has,
            capacity_source="team model workbook",
            building=_cell(r.get("building")),
        )
        for r in t["rooms"]
    ]

    def fixed_rows(rows, sheet):
        out = []
        for check in (need_columns, need_cells):
            check(rows, sheet, FILLED_COLUMNS["team_fixed_times"])
        for i, r in numbered(rows):
            if not whole(r.get("meeting")) or r["meeting"] < 1:
                raise ValueError(f"{sheet} row {i}: meeting numbers start at 1")
            out.append(dict(section=r["section"], part=r["meeting"] - 1, day=r["day"], start_slot=r["slot"]))
        return out

    out = {k: v for k, v in t.items() if k not in ("sections", "rooms", "time_grid", "fixed_times", "published_meetings")}
    out.update(
        sections=sections,
        rooms=rooms_rows,
        time_grid=grid,
        fixed_times=fixed_rows(t.get("fixed_times", []), "fixed_times"),
        published_meetings=[],
        weights=[
            dict(name=TEAM_WEIGHT_NAMES.get(r["name"], r["name"]), weight=r["weight"]) for r in t.get("weights", [])
        ],
        _unpublished_ok=True,
    )
    for sheet in ("time_grid", "rooms", "sections"):
        no_failed_cells(t[sheet], sheet)
    for sheet in ("common_hours", "instructor_preferences", "instructor_unavailability", "academic_blocks"):
        out.setdefault(sheet, [])
    if t.get("published_meetings"):
        out["team_published_meetings"] = t["published_meetings"]
    return out


# Extra sheets of the team model workbook that only the team model engine reads.
TEAM_EXTRA_COLUMNS = {
    "block_enrollment": "block section students",
    "prerequisites": "course prerequisite",
    "order_exceptions": "course",
    "order_required": "course",
    "faculty_hours": "faculty day slot",
}


ROOM_LIST_COLUMNS = {"BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"}


def is_room_list(t):
    return len(t) >= 1 and ROOM_LIST_COLUMNS <= {str(k).strip().upper() for k in (next(iter(t.values())) or [{}])[0]}


def room_list(state, t):
    """The university's classroom list (BUILDING CODE, ROOM CODE, CATEGORY, CAPACITY).
    Matching rooms get the official capacity and category; rooms missing from the list
    are kept and reported, because departmental rooms are an open question."""
    rows = next(iter(t.values()))
    seen, updated, added = set(), 0, 0
    for i, raw in numbered(rows):
        r = {str(k).strip().upper(): _cell(v) for k, v in raw.items()}
        building, code, category, cap = (r.get(k) for k in ("BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"))
        if isinstance(cap, float) and cap.is_integer():
            cap = int(cap)
        if not building or code in (None, "") or not category or not whole(cap) or cap < 1:
            raise ValueError(f"row {i}: building, room, category and a positive whole capacity are required")
        name = f"{building} {code}"
        if name in seen:
            raise ValueError(f"row {i}: {name} appears twice")
        seen.add(name)
        named(state["classroomTypes"], category)
        old = next((room for room in state["classrooms"] if room["code"] == name), None)
        campus, building = place_of(state, name, dict(building=building), old or {})
        equipment = set(filter(None, str((old or {}).get("equipment", "")).split(";")))
        equipment = (equipment | {"lab"}) if category == "Laboratory" else (equipment - {"lab"})
        record = dict(
            code=name,
            name=(old or {}).get("name", name),
            capacity=cap,
            type=category,
            campus=campus,
            building=building,
            gap=(old or {}).get("gap", 0),
            equipment=";".join(sorted(equipment)),
            capacitySource=f"{university(state).name} classroom list",
        )
        if old:
            updated += any(old.get(k) != v for k, v in record.items())
            old.update(record)
        else:
            added += 1
            state["classrooms"].append(record)
    missing = sorted(room["code"] for room in state["classrooms"] if room["code"] not in seen)
    return {"rooms": len(seen), "updated": updated, "added": added, "notInList": len(missing)}, missing


def import_book(state, raw):
    stamp(state)
    content = base64.b64decode(raw, validate=True)
    if len(content) > 2_000_000:
        raise ValueError("Workbook exceeds the 2 MB upload limit")
    checksum = hashlib.sha256(content).hexdigest()
    stream = io.BytesIO(content)
    try:
        with zipfile.ZipFile(stream) as archive:
            # Count the bytes that really come out: the sizes in the archive's headers can be forged.
            expanded = 0
            for member in archive.infolist():
                with archive.open(member) as part:
                    while chunk := part.read(1 << 16):
                        expanded += len(chunk)
                        if expanded > 32_000_000:
                            raise ValueError("Workbook is too large when expanded")
        book = load_workbook(stream, read_only=True, data_only=True)
        try:
            t = rows_of(book)
        finally:
            book.close()
    except DAMAGED as exc:
        raise ValueError(
            "This is not an Excel workbook, or the file is damaged. Open it in Excel, save it as .xlsx and choose it again."
        ) from exc
    if is_room_list(t):
        checksum_rooms = state.setdefault("modelInputs", {}).get("rooms", {}).get("checksum")
        if checksum_rooms == checksum:
            return {"candidate": state, "metrics": {"changed": 0}, "findings": ["This room list was already imported."]}
        before = {r["code"]: dict(r) for r in state["classrooms"]}
        metrics, missing = room_list(state, t)
        state["modelInputs"]["rooms"] = {"checksum": checksum}
        changes = [
            {"table": "rooms", "name": r["code"], "change": "added" if r["code"] not in before else "updated"}
            for r in state["classrooms"]
            if before.get(r["code"]) != r
        ]
        metrics["changed"] = len(changes)
        return {
            "candidate": state,
            "metrics": metrics,
            "changes": changes,
            "findings": [
                "Capacities and categories now come from the university's classroom list.",
                *(
                    [
                        f"{len(missing)} room(s) used in this semester are not in the list and were kept: "
                        + ", ".join(missing[:20])
                        + (" …" if len(missing) > 20 else "")
                    ]
                    if missing
                    else []
                ),
            ],
        }
    team = is_team_book(t)
    if team:
        t = team_tables(state, t)
    kind = "course" if "sections" in t else "exam" if "exams" in t else None
    if not kind:
        raise ValueError(
            "Expected a course or exam workbook (Fall 2026 layout), a team model workbook or the university room list"
        )
    required = (
        {
            "sections": "section codes course type instructor dist_of_hours expected_enrollment class_req enrollment_source",
            "rooms": "room capacity equipment capacity_source",
            "published_meetings": "section part day start_slot length room",
            "fixed_times": "section part day start_slot",
            "time_grid": "day slot label",
            "common_hours": "day slot",
            "instructor_preferences": "instructor day slot penalty",
            "instructor_unavailability": "instructor day slot",
            "academic_blocks": "block course",
        }
        if kind == "course"
        else {
            "exams": "exam students hours grading_load teaching_assistants",
            "exam_rooms": "room capacity capacity_source",
            "shared_students": "exam_a exam_b shared_students",
            "exam_slots": "date weekday start",
            "model_schedule": "exam date start rooms students",
            "comparison": "schedule",
            "real_2025_schedule": "course",
        }
    )
    if team:
        t.setdefault("weights", [])
        for sheet, columns in TEAM_EXTRA_COLUMNS.items():
            if t.get(sheet):
                required[sheet] = columns
    if kind == "exam":
        for sheet, columns in {"midterms": "exam number students hours teaching_assistants", "midterm_slots": "date start end"}.items():
            if t.get(sheet):
                required[sheet] = columns
    for sheet, columns in {**required, "weights": "name weight"}.items():
        if sheet not in t:
            raise ValueError(f"Missing sheet {sheet}")
        need_columns(t[sheet], sheet, columns)
        if sheet not in ("comparison", "real_2025_schedule"):  # nothing is read from these
            no_failed_cells(t[sheet], sheet)
        need_cells(t[sheet], sheet, FILLED_COLUMNS.get(sheet, ""))
        for i, row in numbered(t[sheet]):
            for column in NUMBER_COLUMNS:
                if isinstance(row.get(column), bool):
                    raise ValueError(f"{sheet} row {i}: {column} must be a number, not TRUE or FALSE")
    for i, row in numbered(t["weights"]):
        weight = row["weight"]
        if isinstance(weight, bool) or not isinstance(weight, (float, int)) or not math.isfinite(weight) or weight < 0:
            raise ValueError(f"weights row {i}: expected a nonnegative weight")
    sources = state.setdefault("modelInputs", {})
    # The same file is imported again in full: it restores records deleted on the website since.
    unchanged_state = json.dumps(state, sort_keys=True, default=str) if sources.get(kind, {}).get("checksum") == checksum else None
    previous = sources.get(kind, {}).get("tables", {})
    changes = []
    for sheet, keys in (
        {"sections": ["section"], "published_meetings": ["section", "part"], "rooms": ["room"]}
        if kind == "course"
        else {"exams": ["exam"], "exam_slots": ["date", "start"], "exam_rooms": ["room"], "midterms": ["exam", "number"], "midterm_slots": ["date", "start"]}
    ).items():
        if sheet not in t:
            continue

        def keyed(rows, keys=keys):
            return {tuple(str(row[k]) for k in keys): row for row in rows}

        old, new = keyed(previous.get(sheet, [])), keyed(t[sheet])
        for key in old.keys() | new.keys():
            if json.dumps(old.get(key), default=str, sort_keys=True) != json.dumps(
                new.get(key), default=str, sort_keys=True
            ):
                changes.append(
                    {
                        "table": sheet,
                        "name": " / ".join(key),
                        "change": "added"
                        if key not in old
                        else "absent from new source"
                        if key not in new
                        else "updated",
                    }
                )
    metrics = (course_tables if kind == "course" else exam_tables)(state, t)
    notes = state.pop("_importNotes", [])
    t.pop("_unpublished_ok", None)
    kept_meta = {
        k: v
        for k, v in (sources.get(kind) or {}).items()
        if k not in ("checksum", "tables")
    }
    sources[kind] = {**kept_meta, "checksum": checksum, "tables": t}
    if unchanged_state is not None and json.dumps(state, sort_keys=True, default=str) == unchanged_state:
        return {
            "candidate": state,
            "metrics": {"changed": 0},
            "findings": ["This workbook was already imported."],
        }
    return {
        "candidate": state,
        "metrics": metrics,
        "changes": sorted(changes, key=lambda v: (v["table"], v["name"])),
        "findings": [
            *notes,
            "Matching records are updated by source identifier. Existing catalogue entries absent from the new file are retained.",
            *(
                [
                    "Team model workbook: sections without a time here start unplaced. Generate a course run (the team model engine reads "
                    "prerequisites, block enrollment and order rules from this workbook)."
                ]
                if team
                else []
            ),
        ],
    }
