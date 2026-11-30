"""Read the two Fall 2026 workbook layouts into a reviewable workspace candidate."""

import base64
import datetime as dt
import hashlib
import io
import json
import zipfile
from collections import defaultdict
from openpyxl import load_workbook

DAYS = dict(
    zip(
        ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"),
        ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
    )
)


def clock(value):
    return f"{value // 60:02d}:{value % 60:02d}"


def minutes(value):
    hour, minute = map(int, value.split(":"))
    return hour * 60 + minute


def rows_of(workbook):
    tables = {}
    for sheet in workbook:
        if sheet.max_row > 20000 or sheet.max_column > 100:
            raise ValueError(f"{sheet.title}: sheet exceeds the import limit")
        rows = iter(sheet.values)
        columns = next(rows, ())
        if len(set(columns)) != len(columns):
            raise ValueError(f"{sheet.title} row 1: duplicate column")
        tables[sheet.title] = [dict(zip(columns, row)) for row in rows if any(v is not None for v in row)]
    return tables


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


def course(state, code):
    found = next((c for c in state["courses"] if c["code"] == code), None)
    if found:
        return found
    subject = code.split()[0]
    faculty = "Imported subjects"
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
    campus = "Sabancı University"
    named(state["campuses"], campus)
    seen = set()
    for i, r in enumerate(rows, 2):
        code, cap = r["room"], r["capacity"]
        if not isinstance(code, str) or code in seen or not isinstance(cap, int) or cap < 1:
            raise ValueError(f"rooms row {i}: invalid room or capacity")
        seen.add(code)
        building = code.rsplit(" ", 1)[0]
        old = next((item for item in state["classrooms"] if item["code"] == code), {})
        if not any(b["name"] == building for b in state["buildings"]):
            state["buildings"].append({"name": building, "campus": campus})
        kind = (
            old.get("type", "Classroom")
            if exam
            else ("Laboratory" if "lab" in str(r.get("equipment")) else "Classroom")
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
            record.update(equipment=r["equipment"], capacitySource=r["capacity_source"])
        merge(state["classrooms"], "code", record)
    return seen


def course_tables(state, t):
    known_rooms = rooms(state, t["rooms"])
    grid = {(r["day"], r["slot"]): r["label"].split("-") for r in t["time_grid"]}
    for i, r in enumerate(t["time_grid"], 2):
        ends = grid[r["day"], r["slot"]]
        if (
            r["day"] not in DAYS
            or not isinstance(r["slot"], int)
            or len(ends) != 2
            or not 0 <= minutes(ends[0]) < minutes(ends[1]) <= 1440
        ):
            raise ValueError(f"time_grid row {i}: invalid day, slot or interval")
    for sheet in ["common_hours", "instructor_preferences", "instructor_unavailability"]:
        for i, r in enumerate(t[sheet], 2):
            if (r["day"], r["slot"]) not in grid:
                raise ValueError(f"{sheet} row {i}: unknown teaching period")
    if len(grid) != len(t["time_grid"]):
        raise ValueError("time_grid: duplicate day and slot")
    closed = {(r["day"], r["slot"]) for r in t["common_hours"]}
    state["timeStructure"] = [
        {"day": DAYS[d], "start": v[0], "end": v[1]} for (d, h), v in grid.items() if (d, h) not in closed
    ]
    parts = defaultdict(dict)
    fixed = {(r["section"], r["part"]): (r["day"], r["start_slot"]) for r in t["fixed_times"]}
    for i, r in enumerate(t["published_meetings"], 2):
        sid, p, d, h, n, room = (r[k] for k in ("section", "part", "day", "start_slot", "length", "room"))
        if (
            p in parts[sid]
            or not isinstance(n, int)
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
            parts[sid][p].update(
                day=DAYS[requested].upper(),
                start=grid[requested, slot][0],
                end=grid[requested, slot + n - 1][1],
            )
    staff_slots = defaultdict(dict)
    for r in t["instructor_unavailability"]:
        d, h = r["day"], r["slot"]
        staff_slots[r["instructor"]][f"{list(DAYS).index(d)}-{minutes(grid[d, h][0]) // 60}"] = (
            "Unavailable"
        )
    seen = set()
    for i, r in enumerate(t["sections"], 2):
        sid, code, person = r["section"], r["course"], r["instructor"]
        lengths = list(map(int, str(r["dist_of_hours"]).split("+")))
        if (
            sid in seen
            or set(parts[sid]) != set(range(len(lengths)))
            or any(parts[sid][p]["blocks"] != n for p, n in enumerate(lengths))
        ):
            raise ValueError(f"sections row {i}: missing, duplicate or inconsistent parts for {sid}")
        seen.add(sid)
        c = course(state, code)
        faculty = next(d["faculty"] for d in state["departments"] if d["abbreviation"] == c["department"])
        email = person.lower() + "@import.invalid"
        if not any(p["email"] == email for p in state["instructors"]):
            state["instructors"].append(
                dict(
                    name=person,
                    surname="(coded)",
                    role="Instructor",
                    email=email,
                    faculty=faculty,
                    department=c["department"],
                    min=0,
                    max=24,
                    availability=staff_slots[person],
                )
            )
        group = "sections" if r["type"] == "lecture" else "labs"
        record = dict(
            name=sid,
            demand=r["expected_enrollment"],
            instructor=person + " (coded)",
            teachingAssistant="",
            learningAssistant="",
            sourceType=r["type"],
            codes=r["codes"],
            enrollmentSource=r["enrollment_source"],
            equipment=r["class_req"] or "",
            pattern=r["dist_of_hours"],
            additionalMeetings=[parts[sid][p] for p in range(1, len(lengths))],
            **parts[sid][0],
        )
        if group == "labs":
            record.update(
                activityType="Lab" if r["type"] == "lab" else "Recitation",
                scheduleType="Weekly",
                linkedSection="",
            )
        merge(c[group], "name", record)
    if set(parts) != seen or any(s not in seen or p not in parts[s] for s, p in fixed):
        raise ValueError("published_meetings or fixed_times: unknown section or part")
    return {
        "sections": len(seen),
        "meetings": sum(map(len, parts.values())),
        "rooms": len(known_rooms),
        "unknownRooms": sum(not v["classroom"] for group in parts.values() for v in group.values()),
    }


def exam_tables(state, t):
    known_rooms = rooms(state, t["exam_rooms"], True)
    periods = []
    for i, r in enumerate(t["exam_slots"], 2):
        date = dt.date.fromisoformat(str(r["date"])[:10])
        start = r["start"]
        if isinstance(start, dt.time):
            start = start.strftime("%H:%M")
        if list(DAYS)[date.weekday()] != r["weekday"] or (date.isoformat(), start) in periods:
            raise ValueError(f"exam_slots row {i}: invalid or duplicate period")
        periods.append((date.isoformat(), start))
    state["examWindows"] = [w for w in state["examWindows"] if not w.get("workbookPeriod")]
    for d, s in periods:
        end = clock(minutes(s) + 150)
        existing = next(
            (
                w
                for w in state["examWindows"]
                if (w["type"], w["date"], w["start"], w["end"]) == ("Final", d, s, end)
            ),
            None,
        )
        if not existing:
            state["examWindows"].append(dict(type="Final", date=d, start=s, end=end, workbookPeriod=True))
    seen = set()
    for i, r in enumerate(t["exams"], 2):
        label = r["exam"]
        if label in seen or r["students"] < 1 or r["hours"] <= 0:
            raise ValueError(f"exams row {i}: invalid or duplicate exam")
        seen.add(label)
        c = course(state, label.split("/")[0].strip())
        record = dict(
            course=c["code"],
            type="Final",
            sourceExam=label,
            duration=round(r["hours"] * 60),
            demand=r["students"],
            gradingLoad=r["grading_load"],
            assistantCount=r["teaching_assistants"],
        )
        existing = next((e for e in state["exams"] if e.get("sourceExam") == label), None)
        if existing:
            existing.update(record)
        else:
            state["exams"].append(record)
    for i, r in enumerate(t["shared_students"], 2):
        if r["exam_a"] not in seen or r["exam_b"] not in seen or r["shared_students"] < 0:
            raise ValueError(f"shared_students row {i}: invalid exam pair")
    occupied = set()
    reference = set()
    demand = {r["exam"]: r["students"] for r in t["exams"]}
    capacity = {r["room"]: r["capacity"] for r in t["exam_rooms"]}
    for i, r in enumerate(t["model_schedule"], 2):
        names = [v.strip() for v in r["rooms"].split(",")]
        slot = (str(r["date"])[:10], r["start"])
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
            raise ValueError(f"model_schedule row {i}: invalid reference allocation")
        reference.add(r["exam"])
        occupied.update(bookings)
    return {
        "exams": len(seen),
        "periods": len(periods),
        "rooms": len(known_rooms),
        "referencePlacements": len(reference),
    }


def import_book(state, raw):
    content = base64.b64decode(raw, validate=True)
    if len(content) > 2_000_000:
        raise ValueError("Workbook exceeds the 2 MB upload limit")
    checksum = hashlib.sha256(content).hexdigest()
    stream = io.BytesIO(content)
    with zipfile.ZipFile(stream) as archive:
        if sum(m.file_size for m in archive.infolist()) > 32_000_000:
            raise ValueError("Workbook is too large when expanded")
    book = load_workbook(stream, read_only=True, data_only=True)
    try:
        t = rows_of(book)
    finally:
        book.close()
    kind = "course" if "sections" in t else "exam" if "exams" in t else None
    if not kind:
        raise ValueError("Expected a Fall course or exam workbook")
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
    for sheet, columns in {**required, "weights": "name weight"}.items():
        if sheet not in t:
            raise ValueError(f"Missing sheet {sheet}")
        if t[sheet]:
            missing = set(columns.split()) - t[sheet][0].keys()
            if missing:
                raise ValueError(f"{sheet} row 1: missing columns " + ", ".join(sorted(missing)))
    for i, row in enumerate(t["weights"], 2):
        if not isinstance(row["weight"], (float, int)) or row["weight"] < 0:
            raise ValueError(f"weights row {i}: expected a nonnegative weight")
    sources = state.setdefault("modelInputs", {})
    if sources.get(kind, {}).get("checksum") == checksum:
        return {
            "candidate": state,
            "metrics": {"changed": 0},
            "findings": ["This workbook was already imported."],
        }
    previous = sources.get(kind, {}).get("tables", {})
    changes = []
    for sheet, keys in (
        {"sections": ["section"], "published_meetings": ["section", "part"], "rooms": ["room"]}
        if kind == "course"
        else {"exams": ["exam"], "exam_slots": ["date", "start"], "exam_rooms": ["room"]}
    ).items():

        def keyed(rows):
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
    sources[kind] = {"checksum": checksum, "tables": t}
    return {
        "candidate": state,
        "metrics": metrics,
        "changes": sorted(changes, key=lambda v: (v["table"], v["name"])),
        "findings": [
            "Matching records are updated by source identifier. Existing catalogue entries absent from the new file are retained."
        ],
    }
