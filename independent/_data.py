"""Reads a semester (one JSON object) into plain records. Shared by checker.py and evaluator.py.

Written from MODEL_SPEC.md only. Nothing here raises on odd data: what cannot be read becomes None.
"""
import re
from collections import defaultdict
from datetime import date

DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
RULES = {"block_minutes": 60, "max_break_minutes": 10, "morning_until": "12:40",
         "short_break_minutes": 60, "exams_per_group_per_day": 2,
         "finals_days": 10, "midterm_gap_days": 21}
FOREVER = 10 ** 9


# ---- single values -------------------------------------------------------------------------------
def text(x):
    """Any value as one trimmed line; None and missing are ''."""
    return "" if x is None or isinstance(x, bool) else " ".join(str(x).split())


def key(x):
    """For comparing names without regard to case or spacing."""
    return text(x).casefold()


def num(x, default=0):
    """A number; blank gives the default, unreadable gives None."""
    if text(x) == "":
        return default
    try:
        value = float(text(x).replace(",", "."))
    except ValueError:
        return None
    if value != value or abs(value) == float("inf"):
        return None
    return int(value) if value == int(value) else value


def number(x, default=0):
    value = num(x, default)
    return default if value is None else value


def minutes(x):
    """'09:40' -> 580, else None."""
    found = re.fullmatch(r"(\d{1,2}):(\d{2})(:\d{2})?", text(x))
    if not found:
        return None
    value = int(found[1]) * 60 + int(found[2])
    return value if int(found[2]) < 60 and value <= 1440 else None


def clock(m):
    return "" if m is None else f"{int(m) // 60:02d}:{int(m) % 60:02d}"


def weekday(x):
    """'MONDAY', 'Monday' or 'Mon' -> 0, else None."""
    k = key(x)
    return next((i for i, d in enumerate(DAYS) if k and k in (d.casefold(), d[:3].casefold())), None)


def day_number(x):
    """ISO date -> proleptic day number (1 is a Monday), else None."""
    try:
        return date.fromisoformat(text(x)[:10]).toordinal()
    except ValueError:
        return None


def words(x, separators=",;"):
    """'a, b' or ['a', 'b'] -> ['a', 'b']."""
    if isinstance(x, (list, tuple, set)):
        return [text(i) for i in x if text(i)]
    return [w for w in (text(p) for p in re.split(f"[{re.escape(separators)}]", text(x))) if w]


# ---- containers ----------------------------------------------------------------------------------
def dig(obj, *path):
    for step in path:
        obj = obj.get(step) if isinstance(obj, dict) else None
    return obj


def rows(obj, *path):
    found = dig(obj, *path)
    return [r for r in found if isinstance(r, dict)] if isinstance(found, list) else []


def is_hard(rule):
    """A row of standardRules or orderRules without `enforcement` is Hard."""
    return key(rule.get("enforcement")) in ("", "hard")


def mapping(obj, *path):
    found = dig(obj, *path)
    return found if isinstance(found, dict) else {}


def course_table(semester, name):
    return rows(semester, "modelInputs", "course", "tables", name)


def get_rules(semester, rules=None):
    """Defaults, then the semester's own numbers, then the argument."""
    out = dict(RULES)
    for source in (mapping(semester, "modelInputs", "university", "rules"), rules or {}):
        out.update({k: v for k, v in source.items() if k in RULES and text(v)})
    for name, default in RULES.items():
        if name == "morning_until":
            out[name] = minutes(out[name]) if minutes(out[name]) is not None else minutes(default)
        else:
            out[name] = number(out[name], default)
    out["block_minutes"] = max(1, out["block_minutes"])
    return out


def first_weekday(semester):
    """The day the university's week begins with: the first readable one of `days`, else Monday (0)."""
    days = dig(semester, "modelInputs", "university", "days")
    found = (weekday(d) for d in days) if isinstance(days, list) else ()
    return next((d for d in found if d is not None), 0)


def week_number(date_, week_begins):
    """The university's week of a date: a number that grows by one on every weekday `week_begins`."""
    return (date_ - 1 - week_begins) // 7


class Settings:
    """Run settings with the relaxations folded in. `s.on("teamLectures")` is a yes/no question."""

    def __init__(self, raw=None):
        self.raw = dict(raw) if isinstance(raw, dict) else {}
        relax = self.raw.get("relaxations")
        if isinstance(relax, (list, tuple)):
            relax = {str(r): True for r in relax}
        self.raw.update(relax if isinstance(relax, dict) else {})
        self.margin = number(self.raw.get("capacityMargin"))
        self.blocks = key(self.raw.get("academicBlocks")) or "lectures_single"
        kind = key(self.raw.get("examType"))
        self.exam_type = kind if kind in ("final", "midterm") else None  # None: both kinds

    def on(self, name, default=False):
        value = self.raw.get(name)
        if value is None:
            return default
        return key(value) in ("true", "1", "yes", "on") if isinstance(value, str) else bool(value)


# ---- calendars: a set of week numbers, kept as (first, last, parity or None) -----------------------
def common_weeks(x, y):
    """Is there a week in both sets?"""
    if x[2] is not None and y[2] is not None and x[2] != y[2]:
        return False
    parity = x[2] if x[2] is not None else y[2]
    low, high = max(x[0], y[0]), min(x[1], y[1])
    if parity is not None and (low - parity) % 2:
        low += 1
    return low <= high


def in_week(weeks, w):
    return weeks[0] <= w <= weeks[1] and (weeks[2] is None or (w - weeks[2]) % 2 == 0)


def candidate_weeks(sets):
    """Weeks among which every possible combination of classes at its fullest appears."""
    return sorted({w + step for s in sets for w in [s[0]] for step in (0, 1)})


def peak(sets):
    """The largest number of these week sets that hold in one and the same week."""
    if all(s == (-FOREVER, FOREVER, None) for s in sets):
        return len(sets)
    return max((sum(in_week(s, w) for s in sets) for w in candidate_weeks(sets)), default=0)


# ---- records -------------------------------------------------------------------------------------
class Person:
    def __init__(self, label, row=None):
        self.label, self.row, self.known = label, row or {}, row is not None
        self.max = number(self.row.get("max"), 24)


class Meeting:
    """One weekly occurrence. `ok` when day and times can be used for comparisons."""

    def __init__(self, cls, index, raw, blocks):
        self.cls, self.index, self.blocks = cls, index, blocks
        self.day_text, self.room = text(raw.get("day")), text(raw.get("classroom"))
        self.day, self.start, self.end = weekday(raw.get("day")), minutes(raw.get("start")), minutes(raw.get("end"))
        self.raw, self.fixed = raw, raw.get("fixedTime") is True or key(raw.get("fixedTime")) == "true"
        self.ok = None not in (self.day, self.start, self.end) and self.start < self.end
        self.weeks = cls.weeks_on(self.day) if self.ok else None

    def week_start(self):
        """Minutes since the university's week began."""
        return (self.day - self.cls.week_begins) % 7 * 1440 + self.start

    def week_end(self):
        return self.week_start() + self.end - self.start


class Class_:
    def __init__(self, course, raw, kind, uid, week_begins=0):
        self.course, self.raw, self.kind, self.uid, self.week_begins = course, raw, kind, uid, week_begins
        self.code, self.name = text(course.get("code")), text(raw.get("name"))
        self.lecture = kind == "lecture"
        self.type = "lecture" if self.lecture else key(raw.get("activityType")) or key(raw.get("sourceType")) or "lab"
        self.discussion = "discussion" in (self.type, key(raw.get("sourceType")))
        self.ordered = not self.lecture and not self.discussion
        self.demand = number(raw.get("demand"))
        self.policy = key(raw.get("staffPolicy"))
        self.linked = text(raw.get("linkedSection"))
        self.codes = [self.code] + [c for c in words(raw.get("codes"), "/") if c != self.code]
        # calendar
        self.bad_dates = []
        ends = []
        for field in ("fromDate", "toDate"):
            value = text(raw.get(field)) or text(course.get(field))
            ends.append(day_number(value))
            if value and ends[-1] is None:
                self.bad_dates.append(f"{field} {value!r}")
        self.first, self.last, self.parity = ends[0], ends[1], None
        if key(raw.get("scheduleType")) == "biweekly" and text(raw.get("weekAnchor")):
            anchor = day_number(raw.get("weekAnchor"))
            if anchor is None:
                self.bad_dates.append(f"weekAnchor {text(raw.get('weekAnchor'))!r}")
            else:
                self.parity = (anchor - 1) // 7 % 2
        self.single = False
        more = raw.get("additionalMeetings")
        parts = [raw] + ([p for p in more if isinstance(p, dict)] if isinstance(more, list) else [])
        self.meetings = [Meeting(self, i, p, num(p.get("blocks"), None)) for i, p in enumerate(parts)]
        self.placed = any(m.day_text for m in self.meetings)
        self.usable = [m for m in self.meetings if m.ok]

    def weeks(self):
        """The weeks, Monday to Sunday, in which some day of its calendar lies."""
        return (-FOREVER if self.first is None else (self.first - 1) // 7, FOREVER if self.last is None else (self.last - 1) // 7, self.parity)

    def weeks_on(self, day):
        low = -FOREVER if self.first is None else -((day + 1 - self.first) // 7)
        high = FOREVER if self.last is None else (self.last - 1 - day) // 7
        return low, high, self.parity


class Semester:
    def __init__(self, raw):
        self.raw = raw if isinstance(raw, dict) else {}
        self.slots = defaultdict(list)  # weekday -> sorted (start, end)
        for r in rows(self.raw, "timeStructure"):
            d, a, b = weekday(r.get("day")), minutes(r.get("start")), minutes(r.get("end"))
            if None not in (d, a, b) and a < b:
                self.slots[d].append((a, b))
        for d in self.slots:
            self.slots[d] = sorted(set(self.slots[d]))
        self.forty = any(a % 60 == 40 for d in self.slots.values() for a, _ in d)
        self.rooms = {}
        for r in rows(self.raw, "classrooms"):
            self.rooms.setdefault(text(r.get("code")), r)
        self.rooms.pop("", None)
        self._people()
        self.classes, seen, week_begins = [], defaultdict(int), first_weekday(self.raw)
        for course in rows(self.raw, "courses"):
            if key(course.get("scheduleStatus")) == "off":
                continue
            mine = []
            for table, kind in (("sections", "lecture"), ("labs", "practice")):
                for r in rows(course, table):
                    uid = (text(course.get("code")), kind, text(r.get("name")))
                    seen[uid] += 1
                    mine.append(Class_(course, r, kind, uid + (seen[uid],), week_begins))
            for c in mine:
                c.single = sum(o.type == c.type and o.kind == c.kind for o in mine) == 1
            self.classes += mine
        self.by_course = defaultdict(list)
        for c in self.classes:
            self.by_course[c.code].append(c)

    # -- people
    def _people(self):
        self.by_mail, self.by_name, self.strangers, loose = {}, {}, {}, defaultdict(list)
        for r in rows(self.raw, "instructors"):
            full = text(f"{text(r.get('name'))} {text(r.get('surname'))}")
            p = Person(full or text(r.get("email")), r)
            if key(r.get("email")):
                self.by_mail.setdefault(key(r.get("email")), p)
                loose[key(r.get("email")).split("@")[0]].append(p)
            if full:
                self.by_name.setdefault(key(full), p)
            loose[key(r.get("name"))].append(p)
        self.loose = {k: v[0] for k, v in loose.items() if k and len({id(p) for p in v}) == 1}

    def stranger(self, token):
        return self.strangers.setdefault(key(token), Person(text(token)))

    def lead(self, cls):
        """The person named in `instructor`; an unknown name gives a Person with known=False."""
        name = text(cls.raw.get("instructor"))
        return (self.by_name.get(key(name)) or self.stranger(name)) if name else None

    def person(self, token):
        """By e-mail, else by full name."""
        k = key(token)
        return self.by_mail.get(k) or self.by_name.get(k) or self.stranger(token)

    def table_person(self, token):
        """Model tables write people in short forms: also try the e-mail's local part and the first name."""
        k = key(token)
        return self.by_mail.get(k) or self.by_name.get(k) or self.loose.get(k)

    def assistants(self, cls):
        return [self.person(t) for f in ("teachingAssistant", "learningAssistant") for t in words(cls.raw.get(f))]

    def listed(self, cls):
        lead = self.lead(cls)
        return list(dict.fromkeys(([lead] if lead else []) + self.assistants(cls)))

    def active(self, cls, settings):
        if cls.policy == "coordinator only" or (not cls.lecture and settings.on("nonLectureStaff")):
            return list(dict.fromkeys(self.assistants(cls)))
        return self.listed(cls)

    # -- time
    def cells(self, row, day, start, end, wanted):
        """Availability cells marked `wanted` that overlap the time, as (start, end)."""
        out = []
        marks = row.get("availability") if isinstance(row, dict) else None
        for cell, mark in (marks.items() if isinstance(marks, dict) else ()):
            found = re.fullmatch(r"(\d)-(\d{1,2})", text(cell))
            if found and key(mark) == wanted and int(found[1]) == day:
                a, b = self.cell_time(int(found[2]))
                if a < end and start < b:
                    out.append((a, b))
        return sorted(out)

    def cell_time(self, hour):
        return (hour * 60 + 40, hour * 60 + 90) if self.forty else (hour * 60, hour * 60 + 60)

    def covered(self, m):
        """Teaching slots (day, start) that the meeting overlaps."""
        return [(m.day, a) for a, b in self.slots.get(m.day, ()) if a < m.end and m.start < b]

    def slots_between(self, day, start, end, max_break):
        """The numbers of successive slots that run from start to end: {} when none do, seldom more than one."""
        slots, found = self.slots.get(day, ()), set()
        ends, n = {b for a, b in slots if a == start}, 1
        while ends:
            if end in ends:
                found.add(n)
            ends, n = {b for a, b in slots for e in ends if 0 <= a - e <= max_break and b <= end}, n + 1
        return found

    def is_interval(self, day, start, end, n, max_break):
        """Do n successive slots, each 0..max_break minutes after the last, run from start to end?"""
        slots = self.slots.get(day, ())
        ends = {b for a, b in slots if a == start}
        for _ in range(int(n) - 1):
            ends = {b for a, b in slots for e in ends if 0 <= a - e <= max_break}
        return n == int(n) and n >= 1 and end in ends

    # -- groups
    def groups(self):
        """{(origin, name): (policy, set of course codes)}: academic blocks and choice rules (C16)."""
        out, policies = {}, {text(k): key(v) for k, v in mapping(self.raw, "modelInputs", "course", "blockPolicies").items()}
        for r in course_table(self.raw, "academic_blocks"):
            block, course = text(r.get("block")), text(r.get("course"))
            if block and course:
                out.setdefault(("block", block), (policies.get(block, ""), set()))[1].add(course)
        codes = {text(c.get("code")) for c in rows(self.raw, "courses")}
        for i, r in enumerate(rows(self.raw, "standardRules")):
            names = set(words(r.get("elements")))
            if is_hard(r) and (key(r.get("type")), key(r.get("blockPolicy"))) == ("different time", "multi-section choice") and len(names) > 1 and names <= codes:
                out[("rule", text(r.get("name")) or f"rule {i + 1}")] = ("multi-section choice", names)
        return out


def overlap(a, b):
    """Two usable meetings at one time on a date they share."""
    return a.day == b.day and a.start < b.end and b.start < a.end and common_weeks(a.weeks, b.weeks)


def share_dates(a, b):
    """Do the dates of two classes (first to last day, open without one) have a day in common?"""
    return max(c.first or 0 for c in (a, b)) <= min(c.last or FOREVER for c in (a, b))


def classes_overlap(a, b):
    return next(((m, n) for m in a.usable for n in b.usable if overlap(m, n)), None)


def held_on(classes, date_):
    """The meetings of these classes that take place on a date (their dates and weeks)."""
    day, week = (date_ - 1) % 7, (date_ - 1) // 7
    return [m for c in classes for m in c.usable if m.day == day and in_week(m.weeks, week)]


def first_meeting(c):
    return min(c.usable, key=Meeting.week_start, default=None)


def starts_too_early(practice, lecture):
    """The practice class starts before the lecture has finished one meeting of a week they share."""
    p, l = first_meeting(practice), first_meeting(lecture)
    return bool(p and l and p.week_start() < l.week_end() and common_weeks(p.weeks, l.weeks))


class Exam:
    def __init__(self, sem, raw, nth):
        self.raw, self.course, self.type = raw, text(raw.get("course")), key(raw.get("type"))
        self.name = text(raw.get("sourceExam")) or self.course
        self.uid = (self.name, self.type, nth)
        self.date_text, self.date = text(raw.get("date")), day_number(raw.get("date"))
        self.placed = bool(self.date_text)
        self.start, self.end = minutes(raw.get("start")), minutes(raw.get("end"))
        self.ok = self.placed and None not in (self.date, self.start, self.end) and self.start < self.end
        self.main = text(raw.get("classroom"))
        self.rooms = ([self.main] if self.main else []) + words(raw.get("extraRooms"))
        self.details = [(text(r.get("room")), [sem.person(t) for t in words(r.get("staff"))]) for r in rows(raw, "roomDetails")]
        self.duties = [sem.person(t) for t in words(raw.get("invigilator"))] + [p for _, s in self.details for p in s]
        self.proctors = list(dict.fromkeys(self.duties))
        self.demand = number(raw.get("demand"))
        self.groups = set(words(raw.get("confirmedGroups"))) | \
            set(words(mapping(sem.raw, "modelInputs", "confirmedExamGroups").get(self.name)))


def read_exams(sem):
    out, seen = [], defaultdict(int)
    for r in rows(sem.raw, "exams"):
        k = (text(r.get("sourceExam")) or text(r.get("course")), key(r.get("type")))
        seen[k] += 1
        out.append(Exam(sem, r, seen[k]))
    return out


def exam_seats(room):
    own = num(room.get("examCapacity"), None)
    return own if isinstance(own, int) else number(room.get("capacity"))


def shared_students(semester):
    """{frozenset of two exam names: students}; the larger number when a pair is listed twice."""
    out = {}
    for r in rows(semester, "modelInputs", "exam", "tables", "shared_students"):
        pair, n = frozenset((text(r.get("exam_a")), text(r.get("exam_b")))), number(r.get("shared_students"))
        if len(pair) == 2 and n > 0:
            out[pair] = max(n, out.get(pair, 0))
    return out


def exams_overlap(a, b):
    return a.date == b.date and a.start < b.end and b.start < a.end
