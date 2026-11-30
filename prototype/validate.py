"""Check a generated timetable independently against the selected input CSVs."""
import argparse
import csv
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read(folder, name):
    with (folder / name).open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def minutes(value):
    hour, minute = map(int, value.split(":"))
    if not (0 <= hour <= 24 and 0 <= minute < 60 and (hour < 24 or minute == 0)):
        raise ValueError(f"Invalid time {value!r}")
    return 60 * hour + minute


def check(data_dir, results_dir, soft_capacity=False):
    sections = {f'{r["course"]}-{r["section"]}': r for r in read(data_dir, "sections.csv")}
    rooms = {r["room"]: r for r in read(data_dir, "rooms.csv")}
    grid = {}
    starts = {}
    for row in read(data_dir, "time_grid.csv"):
        start, end = map(minutes, row["label"].split("-"))
        day, slot = row["day"], int(row["slot"])
        grid[day, slot] = end
        starts[day, start] = slot
    unavailable = {(r["instructor"], r["day"], int(r["slot"]))
                   for r in read(data_dir, "instructor_unavailability.csv")}
    common = {(r["day"], int(r["slot"])) for r in read(data_dir, "common_hours.csv")}
    fixed = {(f'{r["course"]}-{r["section"]}', int(r["session"])): (r["day"], int(r["start_slot"]))
             for r in read(data_dir, "fixed_times.csv")}
    blocks = defaultdict(set)
    for r in read(data_dir, "academic_blocks.csv"):
        blocks[r["course"]].add(r["block"])

    errors = []
    occupied_rooms, occupied_staff, section_days = set(), set(), set()
    block_courses = defaultdict(set)
    parts = Counter()
    timetable = read(results_dir, "timetable.csv")
    for line, row in enumerate(timetable, 2):
        section, room, day = row["section"], row["room"], row["day"]
        try:
            sec, space = sections[section], rooms[room]
            course, instructor = sec["course"], sec["instructor"]
            lengths = list(map(int, sec["dist_of_hours"].split("+")))
            part = int(row["session"]) - 1
            if not 0 <= part < len(lengths):
                raise ValueError("unknown session number")
            length = lengths[part]
            start = starts[day, minutes(row["start"])]
            end = grid[day, start + length - 1]
            if minutes(row["end"]) != end or int(row["hours"]) != length:
                errors.append(f"{section}: incorrect session length or end")
            capacity, demand = int(space["capacity"]), int(sec["expected_enrollment"])
            if (row["course"], row["instructor"]) != (course, instructor) or (
                int(row["room_capacity"]), int(row["expected_enrollment"]), int(row["empty_seats"])
            ) != (capacity, demand, capacity - demand):
                errors.append(f"{section}: reported course, instructor or seat counts disagree with input")
            if capacity < demand and not soft_capacity:
                errors.append(f"{section}: room too small")
            if not set(filter(None, sec["class_req"].split(";"))) <= set(filter(None, space["equipment"].split(";"))):
                errors.append(f"{section}: missing room equipment")
            if (section, part) in fixed and fixed[section, part] != (day, start):
                errors.append(f"{section} session {part + 1}: fixed time not kept")
            parts[section, part] += 1
            if (section, day) in section_days:
                errors.append(f"{section}: multiple sessions on {day}")
            section_days.add((section, day))
            for slot in range(start, start + length):
                if (day, slot) not in grid or (day, slot) in common:
                    errors.append(f"{section}: closed or missing slot {day} {slot}")
                if (instructor, day, slot) in unavailable:
                    errors.append(f"{section}: instructor unavailable on {day} {slot}")
                for resource, bookings in [(room, occupied_rooms), (instructor, occupied_staff)]:
                    booking = resource, day, slot
                    if booking in bookings:
                        errors.append(f"{section}: double booking {booking}")
                    bookings.add(booking)
                for block in blocks[course]:
                    block_courses[block, day, slot].add(course)
        except (ValueError, KeyError, TypeError) as exc:
            errors.append(f"Timetable row {line}: invalid data ({exc})")

    for booking, courses in block_courses.items():
        if len(courses) > 1:
            errors.append(f"Academic block clash at {booking}: {sorted(courses)}")
    # Earlier complete timetables had no unplaced.csv. Missing sections in those
    # files cannot be distinguished from an accidentally truncated export.
    manifest = results_dir / "unplaced.csv"
    unplaced = Counter(row["section"] for row in read(results_dir, manifest.name)) if manifest.exists() else Counter()
    for section, count in unplaced.items():
        if section not in sections or count != 1:
            errors.append(f"Invalid unplaced section: {section}")
    for section, record in sections.items():
        expected = 0 if section in unplaced else 1
        for part, _ in enumerate(record["dist_of_hours"].split("+")):
            if parts[section, part] != expected:
                errors.append(f"{section} session {part + 1}: expected {expected} placement(s), found {parts[section, part]}")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--results", type=Path, default=Path("results"))
    parser.add_argument("--soft-capacity", action="store_true", help="allow room capacity exceptions")
    args = parser.parse_args()
    try:
        errors = check(HERE / args.data, HERE / args.results, args.soft_capacity)
    except (OSError, KeyError, ValueError, TypeError, csv.Error) as exc:
        raise SystemExit(f"Validation failed: {exc}") from exc
    if errors:
        raise SystemExit("\n".join(errors))
    print("All checks passed.")
