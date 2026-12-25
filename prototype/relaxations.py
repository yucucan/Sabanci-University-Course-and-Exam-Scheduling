"""The rules that a run may relax, and the parallel lectures that a published timetable shows."""

from collections import defaultdict

from university import university
from workbooks import minutes


COURSE_RELAXATION_KEYS = {
    "academicBlocks",       # "lectures_single" (default, team model rule) | "strict" | "soft"
    "nonLectureStaff",      # bool: recitations/labs/discussions use TAs rather than lead instructor
    "teamLectures",         # bool: allow published simultaneous lecture multiplicity per course/instructor
    "sameDayParts",         # bool: allow non-overlapping split parts of one section on the same day
    "allowOverflow",        # bool: allow smaller rooms (matching equipment) when capacity is exceeded
    "ignoreUnavailability", # bool: allow overriding Unavailable calendar blocks and daily max hours
}

def normalize_relaxations(settings):
    raw = (settings or {}).get("relaxations") or {}
    if not isinstance(raw, dict):
        raw = {}
    # Default = the team model's rule (model/comet_sighted.py (4a)/(4b-c)): blocks apply to
    # lectures; single-section courses never overlap and every multi-section course keeps a
    # clash-free section. "strict" keeps every section of every block course apart.
    blocks_mode = raw.get("academicBlocks", "lectures_single")
    if blocks_mode not in ("strict", "lectures_single", "soft"):
        blocks_mode = "lectures_single"
    return {
        "academicBlocks": blocks_mode,
        "nonLectureStaff": bool(raw.get("nonLectureStaff", False)),
        "teamLectures": bool(raw.get("teamLectures", False)),
        "sameDayParts": bool(raw.get("sameDayParts", False)),
        "allowOverflow": bool(raw.get("allowOverflow", False)),
        "ignoreUnavailability": bool(raw.get("ignoreUnavailability", False)),
    }


def effective_team(c, kind, r, base_info, names, rel):
    if r.get("staffPolicy") == "Coordinator Only" or (kind == "labs" and rel["nonLectureStaff"]):
        return {v for v in (r.get("teachingAssistant"), r.get("learningAssistant")) if v}
    return base_info["team"]


def published_team_caps(state, original=None):
    """Max simultaneous lecture sections of the same course taught by one coded instructor."""
    uni = university(state)
    from semester import DAY, context, on_one_date, parts, section_info, sections, tables

    source = original if original is not None else state
    ctx = context(source)
    _, _, names, _ = ctx
    caps = defaultdict(lambda: 1)
    dates = {r["name"]: section_info(c, kind, r, ctx) for c, kind, r in sections(source)}
    # Halves of the term and alternate weeks at one hour are not at once.
    at_once = lambda held, day: max(map(len, on_one_date(list(held.values()), next((d for d in DAY if d[:3] == str(day)[:3].upper()), "MONDAY"))))

    pub_rows = tables(source, "course").get("published_meetings", [])
    sec_rows = {r["section"]: r for r in tables(source, "course").get("sections", [])}
    if pub_rows and sec_rows:
        occ = defaultdict(dict)
        for row in pub_rows:
            srow = sec_rows.get(row["section"])
            if not srow or srow.get("type") != "lecture" or not srow.get("instructor"):
                continue
            # Only the lead of a team-taught section ("I11;I12"), written as the workbook writes it.
            lead = " ".join(str(srow["instructor"]).split(";")[0].split())
            email = names.get(lead) or names.get(lead + " (coded)") or (lead.lower() + "@import.invalid")
            for offset in range(int(row["length"])):
                occ[srow["course"], email, row["day"], int(row["start_slot"]) + offset][row["section"]] = dates.get(row["section"], {})
        for (ccode, email, day, _), held in occ.items():
            caps[ccode, email] = max(caps[ccode, email], at_once(held, day))

    slot_counts = defaultdict(dict)
    for c, kind, r in sections(source):
        if kind != "sections":
            continue
        info = section_info(c, kind, r, ctx)
        for p in parts(r):
            if not p.get("day") or not p.get("start") or not p.get("end"):
                continue
            a, b = minutes(p["start"]), minutes(p["end"])
            for h in range(a, b, uni.block):
                for staff in info["team"]:
                    slot_counts[c["code"], staff, p["day"], h][r["name"]] = info
    for (ccode, staff, day, _), held in slot_counts.items():
        caps[ccode, staff] = max(caps[ccode, staff], at_once(held, day))
    return {k: v for k, v in caps.items() if v > 1}
