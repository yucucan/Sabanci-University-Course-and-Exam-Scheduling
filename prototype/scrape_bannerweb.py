"""Fetch public Sabanci University BannerWeb schedules across all terms (SUchedule + Defterdar formats).

Preserves the SUcheduleCourseScraper schema (courses, instructors, places) while using stdlib HTTPS/HTML
parsing (or requests/BeautifulSoup if installed) and optionally exporting Defterdar workspace JSON files.
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from html import unescape
from html.parser import HTMLParser
import http.client
import json
from pathlib import Path
import re
import ssl
import sys
import time
from typing import Dict, List, Optional, Tuple
import urllib.parse

BANNER_HOST = "suis.sabanciuniv.edu"
TERM_LIST_PATH = "/prod/bwckschd.p_disp_dyn_sched"
PROC_TERM_PATH = "/prod/bwckgens.p_proc_term_date"
COURSES_PATH = "/prod/bwckschd.p_get_crse_unsec"

DAY_NAMES = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]
SLOT_STARTS_40 = [
    "08:40", "09:40", "10:40", "11:40", "12:40",
    "13:40", "14:40", "15:40", "16:40", "17:40", "18:40",
]
SLOT_ENDS_30 = [
    "09:30", "10:30", "11:30", "12:30", "13:30",
    "14:30", "15:30", "16:30", "17:30", "18:30", "19:30",
]


class _SelectOptionParser(HTMLParser):
    def __init__(self, target_select_name: Optional[str] = None):
        super().__init__()
        self.target_select_name = target_select_name
        self.in_select = target_select_name is None
        self.cur_val: Optional[str] = None
        self.cur_txt: List[str] = []
        self.options: List[Tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        d = {k.lower(): (v or "") for k, v in attrs}
        t = tag.lower()
        if t == "select" and self.target_select_name:
            if d.get("name") == self.target_select_name:
                self.in_select = True
        elif t == "option" and self.in_select:
            self.cur_val = d.get("value", "")
            self.cur_txt = []

    def handle_data(self, data: str) -> None:
        if self.in_select and self.cur_val is not None:
            self.cur_txt.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "select" and self.target_select_name and self.in_select:
            self.in_select = False
        elif t == "option" and self.in_select and self.cur_val is not None:
            label = " ".join("".join(self.cur_txt).split())
            self.options.append((self.cur_val, label))
            self.cur_val = None


class _BannerScheduleParser(HTMLParser):
    """Stream-parses BannerWeb bwckschd.p_get_crse_unsec HTML into raw section headers + meeting rows."""

    def __init__(self):
        super().__init__()
        self.entries: List[Tuple[str, List[List[str]]]] = []
        self._in_ddlabel = False
        self._in_ddlabel_a = False
        self._cur_header: List[str] = []
        self._pending_header: Optional[str] = None
        self._table_depth = 0
        self._in_sched_table = False
        self._in_tr = False
        self._in_td = False
        self._cur_row: List[str] = []
        self._cur_cell: List[str] = []
        self._cur_meetings: List[List[str]] = []

    def _flush_pending(self) -> None:
        if self._pending_header is not None:
            self.entries.append((self._pending_header, self._cur_meetings))
            self._pending_header = None
            self._cur_meetings = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        d = {k.lower(): (v or "") for k, v in attrs}
        t = tag.lower()
        cls = d.get("class", "").lower()
        if t == "th" and "ddlabel" in cls:
            self._flush_pending()
            self._in_ddlabel = True
            self._cur_header = []
        elif self._in_ddlabel and t == "a" and self._pending_header is None and not self._cur_header:
            self._in_ddlabel_a = True
        elif t == "table":
            if self._pending_header is not None:
                summary = d.get("summary", "").lower()
                if "scheduled meeting times" in summary or ("datadisplaytable" in cls and self._table_depth >= 1):
                    self._in_sched_table = True
            self._table_depth += 1
        elif self._in_sched_table and t == "tr":
            self._in_tr = True
            self._cur_row = []
        elif self._in_sched_table and self._in_tr and t == "td":
            self._in_td = True
            self._cur_cell = []

    def handle_data(self, data: str) -> None:
        if self._in_ddlabel_a:
            self._cur_header.append(data)
        elif self._in_td:
            self._cur_cell.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "a" and self._in_ddlabel_a:
            self._in_ddlabel_a = False
            self._pending_header = " ".join(unescape("".join(self._cur_header)).split())
        elif t == "th" and self._in_ddlabel:
            self._in_ddlabel = False
        elif t == "td" and self._in_td:
            self._in_td = False
            self._cur_row.append(" ".join(unescape("".join(self._cur_cell)).split()))
        elif t == "tr" and self._in_tr:
            self._in_tr = False
            if self._cur_row:
                self._cur_meetings.append(self._cur_row)
        elif t == "table":
            self._table_depth = max(0, self._table_depth - 1)
            if self._in_sched_table:
                self._in_sched_table = False

    def close(self) -> None:
        super().close()
        self._flush_pending()


def _http_request(
    conn: Optional[http.client.HTTPSConnection],
    method: str,
    path: str,
    body: Optional[bytes] = None,
) -> Tuple[str, http.client.HTTPSConnection]:
    ctx = ssl.create_default_context()
    headers = {"User-Agent": "Mozilla/5.0 (Defterdar Academic Schedule Archive)"}
    if body is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
        headers["Content-Length"] = str(len(body))
    for attempt in range(3):
        try:
            if conn is None:
                conn = http.client.HTTPSConnection(BANNER_HOST, timeout=45, context=ctx)
            conn.request(method, path, body=body, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            if resp.status != 200:
                raise RuntimeError(f"HTTP {resp.status} for {path}")
            return raw.decode("utf-8", errors="replace"), conn
        except Exception:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
                conn = None
            if attempt == 2:
                raise
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError("Unreachable")


def list_available_terms(conn: Optional[http.client.HTTPSConnection] = None) -> List[Tuple[str, str]]:
    html, conn = _http_request(conn, "GET", TERM_LIST_PATH)
    parser = _SelectOptionParser("p_term")
    parser.feed(html)
    return [(val.strip(), label) for val, label in parser.options if val.strip().isdigit()]


class SUcheduleCourseScraper:
    """Compatible implementation of SUcheduleCourseScraper across all historical BannerWeb terms."""

    def __init__(self, term: int, output_path: str = "data.min.json"):
        self.term = term
        self.output_path = output_path
        self.instructors: List[str] = []
        self.places: List[str] = []
        self.raw_sections: List[Dict] = []
        self._conn: Optional[http.client.HTTPSConnection] = None

    def close(self) -> None:
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def run(self) -> Dict:
        try:
            course_codes = self.get_course_codes()
            if len(course_codes) <= 1:
                result = {"courses": [], "instructors": [], "places": []}
                self.write_json_file(**result, path=self.output_path)
                return result
            course_datas = self.get_courses_data(codes=course_codes)
            self.write_json_file(
                courses=course_datas,
                places=self.places,
                instructors=self.instructors,
                path=self.output_path,
            )
            return {"courses": course_datas, "instructors": self.instructors, "places": self.places}
        finally:
            self.close()

    def get_course_codes(self) -> List[str]:
        payload = urllib.parse.urlencode(
            {"p_calling_proc": "bwckschd.p_disp_dyn_sched", "p_term": str(self.term)}
        ).encode("utf-8")
        html, self._conn = _http_request(self._conn, "POST", PROC_TERM_PATH, payload)
        parser = _SelectOptionParser()
        parser.feed(html)
        codes = [val for val, _ in parser.options if val and val.isupper() and val.isalpha()]
        seen = set()
        deduped = []
        for c in codes:
            if c not in seen:
                seen.add(c)
                deduped.append(c)
        return ["dummy", *deduped]

    def get_courses_data(self, codes: List[str]) -> List[Dict]:
        pairs = [
            ("term_in", str(self.term)),
            *[("sel_subj", c) for c in codes],
            ("sel_day", "dummy"),
            ("sel_schd", "dummy"),
            ("sel_schd", "%"),
            ("sel_insm", "dummy"),
            ("sel_insm", "%"),
            ("sel_camp", "dummy"),
            ("sel_camp", "%"),
            ("sel_levl", "dummy"),
            ("sel_levl", "%"),
            ("sel_sess", "dummy"),
            ("sel_sess", "%"),
            ("sel_instr", "dummy"),
            ("sel_instr", "%"),
            ("sel_ptrm", "dummy"),
            ("sel_ptrm", "%"),
            ("sel_attr", "dummy"),
            ("sel_attr", "%"),
            ("sel_crse", ""),
            ("sel_title", ""),
            ("sel_from_cred", ""),
            ("sel_to_cred", ""),
            ("begin_hh", "0"),
            ("begin_mi", "0"),
            ("begin_ap", "a"),
            ("end_hh", "0"),
            ("end_mi", "0"),
            ("end_ap", "a"),
        ]
        body = urllib.parse.urlencode(pairs).encode("utf-8")
        html, self._conn = _http_request(self._conn, "POST", COURSES_PATH, body)
        return self.parse_courses_html(html)

    def parse_courses_html(self, html: str) -> List[Dict]:
        parser = _BannerScheduleParser()
        parser.feed(html)
        parser.close()
        course_informations: List[Dict] = []
        self.raw_sections = []
        for header_text, rows in parser.entries:
            info = self._build_course_information(header_text, rows)
            if info and info["section"]:
                course_informations.append(info)
                self.raw_sections.append(info)
        return self.set_course_informations(course_informations)

    @staticmethod
    def _build_course_information(header_text: str, rows: List[List[str]]) -> Optional[Dict]:
        parts = header_text.split(" - ")
        if len(parts) < 4:
            parts = header_text.split("-")
        if len(parts) < 4:
            return None
        name_part = " - ".join(parts[:-3]).strip()
        crn_part = parts[-3].strip()
        code_part = parts[-2].strip()
        group_part = parts[-1].strip()
        section_rows = []
        for schedule in rows:
            if len(schedule) < 7:
                continue
            section_rows.append(
                {
                    "day": schedule[2],
                    "time": schedule[1],
                    "place": schedule[3],
                    "dateRange": schedule[4],
                    "scheduleType": schedule[5],
                    "instructor": schedule[6],
                    "group": group_part,
                }
            )
        return {
            "name": name_part,
            "crn": crn_part,
            "code": code_part,
            "section": section_rows,
        }

    def set_course_informations(self, course_informations: List[Dict]) -> List[Dict]:
        data: List[Dict] = []
        for course_info in course_informations:
            name = self.set_course_name(course_info["name"])
            code = self.set_course_code(course_info["code"])
            crn = self.remove_blank_spaces(course_info["crn"])
            course_class = self.set_course_class(course_info["section"], course_info["code"], crn)

            course = next((item for item in data if item["code"] == code), None)
            if course is not None:
                classes = next(
                    (item for item in course["classes"] if item["type"] == course_class["type"]),
                    None,
                )
                if classes is None:
                    course["classes"].append(
                        {"type": course_class["type"], "sections": [course_class["sections"]]}
                    )
                else:
                    classes["sections"].append(course_class["sections"])
            else:
                data.append(
                    {
                        "name": name or code,
                        "code": code,
                        "classes": [
                            {"type": course_class["type"], "sections": [course_class["sections"]]}
                        ],
                    }
                )
        return data

    def set_course_class(self, section: List[Dict], code: str, crn: str) -> Dict:
        code = self.remove_blank_spaces(code)
        course_type = self.set_course_type(code)
        return {"type": course_type, "sections": self.set_course_sections(section, crn)}

    def set_course_sections(self, section: List[Dict], crn: str) -> Dict:
        schedules = []
        group = self.remove_blank_spaces(section[0]["group"]) if section else ""
        for schedule in section:
            raw_days = schedule["day"].strip()
            day_chars = [ch for ch in raw_days if ch in "MTWRFSU"] or [raw_days]
            start, duration = self.set_course_time(schedule["time"])
            place = self.set_place(schedule["place"])
            for d_ch in day_chars:
                schedules.append(
                    {
                        "day": self.set_course_day(d_ch),
                        "place": place,
                        "start": start,
                        "duration": duration,
                    }
                )
        return {
            "crn": crn,
            "schedule": schedules,
            "group": group,
            "instructors": self.set_course_instructor(section[0]["instructor"]) if section else -1,
        }

    @staticmethod
    def set_course_name(name: str) -> str:
        if "Lab" in name and "Labor" not in name:
            name = name.replace("Lab", "")
        if "Recitation" in name:
            name = name.replace("Recitation", "")
        if "Discussion" in name:
            name = name.replace("Discussion", "")
        return name.strip(" ,")

    @staticmethod
    def set_course_code(code: str) -> str:
        code = code.strip()
        # Strip only the class-type letters set_course_type knows (CS 201R -> CS 201), so a
        # course whose code ends in another letter is not merged into a different course.
        if code and code[-1] in ("L", "D", "R", "N", "S", "E") and code[:-1].rstrip()[-1:].isdigit():
            code = code[:-1].strip()
        return code

    @staticmethod
    def remove_blank_spaces(text: str) -> str:
        return text.strip()

    @staticmethod
    def set_course_type(code: str) -> str:
        code = code.strip()
        if code and code[-1] in ("L", "D", "R", "N", "S", "E"):
            return code[-1]
        return ""

    @staticmethod
    def set_course_day(day: str) -> int:
        day_list = ["M", "T", "W", "R", "F", "S", "U"]
        try:
            return day_list.index(day)
        except ValueError:
            return 5

    @staticmethod
    def set_course_time(time_str: str) -> Tuple[int, int]:
        parts = [p.strip() for p in time_str.lower().split(" - ")]
        if len(parts) != 2:
            return -1, -1
        start_list = [
            "8:40 am", "9:40 am", "10:40 am", "11:40 am", "12:40 pm", "1:40 pm", "2:40 pm",
            "3:40 pm", "4:40 pm", "5:40 pm", "6:40 pm",
            "8:00 am", "9:00 am", "10:00 am", "11:00 am", "12:00 pm", "1:00 pm", "2:00 pm",
            "3:00 pm", "4:00 pm", "5:00 pm", "6:00 pm",
            "9:30 am", "10:30 am", "11:30 am", "12:30 pm", "1:30 pm", "2:30 pm", "3:30 pm",
            "4:30 pm", "5:30 pm", "6:30 pm", "7:30 pm",
        ]
        end_list = [
            "9:30 am", "10:30 am", "11:30 am", "12:30 pm", "1:30 pm", "2:30 pm", "3:30 pm",
            "4:30 pm", "5:30 pm", "6:30 pm", "7:30 pm",
            "9:00 am", "10:00 am", "11:00 am", "12:00 pm", "1:00 pm", "2:00 pm", "3:00 pm",
            "4:00 pm", "5:00 pm", "6:00 pm", "7:00 pm",
            "10:15 am", "11:15 am", "12:15 pm", "1:15 pm", "2:15 pm", "3:15 pm", "4:15 pm",
            "5:15 pm", "6:15 pm", "7:15 pm", "8.15 pm", "8:15 pm",
        ]
        try:
            start = start_list.index(parts[0]) % 11
            end_idx = end_list.index(parts[1])
            end = 10 if end_idx >= 33 else end_idx % 11
            duration = end - start + 1 if end >= start else -1
        except ValueError:
            start, duration = -1, -1
        return start, duration

    def set_course_instructor(self, instructor: str) -> int:
        cleaned = re.sub(r"\(\s*P\s*\)", "", instructor)
        cleaned = " ".join(cleaned.split()).strip(" ,") or "Staff"
        if cleaned not in self.instructors:
            self.instructors.append(cleaned)
        return self.instructors.index(cleaned)

    def set_place(self, place: str) -> int:
        place = place.replace("Fac.of Arts and Social Sci.", "FASS")
        place = place.replace("Sabancı Business School", "FMAN")
        place = place.replace("Fac. of Engin. and Nat. Sci.", "FENS")
        place = place.replace("School of Languages Building", "SL")
        place = place.replace("University Center", "UC")
        place = " ".join(place.split())
        if place not in self.places:
            self.places.append(place)
        return self.places.index(place)

    @staticmethod
    def write_json_file(
        courses: List[Dict],
        instructors: List[str],
        places: List[str],
        path: str = "data.min.json",
    ) -> None:
        out = Path(path)
        out.parent.mkdir(parents=True, exist_ok=True)
        payload = {"courses": courses, "instructors": instructors, "places": places}
        out.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def suchedule_to_defterdar_workspace(
    su_data: Dict,
    term_code: str,
    term_label: str = "",
    room_capacities: Optional[Dict[str, int]] = None,
    university_rooms: Optional[Dict[str, int]] = None,
) -> Dict:
    """Convert a scraped SUchedule JSON dict into a valid Defterdar workspace JSON object.

    BannerWeb lists one CRN per registration group, so a single class often appears as
    several sections: joint groups of one course (CIP 101 A and AY) and cross-listed
    courses (CS 48011 / CS 58011) that meet together in the same room with the same
    instructor. Those are merged into one booking (``codes`` lists every course code), so
    the published timetable is not reported as double-booked. A meeting with no room (TBA)
    keeps an empty room. ``university_rooms`` (place -> seats from the university's
    classroom list) overrides the estimated capacity of the rooms it names; a section that
    met only in such rooms gets at most that many students, since BannerWeb's capacity is a
    registration quota, not an enrollment."""
    campus = "Sabancı University"
    buildings_known = ["FENS", "FASS", "FMAN", "SL", "UC", "Other"]
    faculty = "Sabancı University"
    place_caps = su_data.get("placeCapacities") or {}

    # Extract subjects
    subjects = sorted(
        {
            (c["code"].split()[0] if c["code"].split() else "GEN")
            for c in su_data.get("courses", [])
        }
    ) or ["CS"]

    departments = [
        {"name": subj, "abbreviation": subj, "faculty": faculty} for subj in subjects
    ]

    # Rooms from places
    classrooms = []
    valid_room_codes = set()
    for idx, place in enumerate(su_data.get("places", [])):
        if not place or place.upper() == "TBA" or not re.search(r"\d", place):
            continue  # TBA, or only a building or campus name ("FMAN"): not a bookable room
        code = re.sub(r"\s+", "-", place.strip())[:40]
        if not code or code in valid_room_codes:
            continue
        valid_room_codes.add(code)
        bldg = next((b for b in buildings_known[:-1] if place.startswith(b)), "Other")
        cap = int(
            (university_rooms or {}).get(place.strip())
            or (room_capacities or {}).get(place)
            or place_caps.get(place)
            or 0
        )
        if cap <= 0:
            cap = 80
        classrooms.append(
            {
                "code": code,
                "name": place,
                "capacity": cap,
                "examCapacity": max(10, round(cap * 0.5)),
                "type": "Laboratory" if "LAB" in code.upper() else "Classroom",
                "campus": campus,
                "building": bldg,
                "gap": 0,
            }
        )
    if not classrooms:
        classrooms.append(
            {
                "code": "TBA-ROOM",
                "name": "Unassigned Room",
                "capacity": 100,
                "examCapacity": 50,
                "type": "Classroom",
                "campus": campus,
                "building": "Other",
                "gap": 0,
            }
        )
        valid_room_codes.add("TBA-ROOM")

    # Instructors (anonymized codes INS001.. for privacy consistency, keeping mapping in memory)
    instructors = []
    inst_names_out = []
    default_dept = subjects[0]
    for idx, raw_inst in enumerate(su_data.get("instructors", [])):
        code_name = f"INS{idx + 1:03d}"
        surname = "(imported)"
        email = f"ins{idx + 1:03d}@import.local"
        instructors.append(
            {
                "name": code_name,
                "surname": surname,
                "email": email,
                "role": "Instructor",
                "faculty": faculty,
                "department": default_dept,
                "min": 0,
                "max": 12,
            }
        )
        inst_names_out.append(f"{code_name} {surname}")
    if not instructors:
        instructors.append(
            {
                "name": "INS001",
                "surname": "(imported)",
                "email": "ins001@import.local",
                "role": "Instructor",
                "faculty": faculty,
                "department": default_dept,
                "min": 0,
                "max": 12,
            }
        )
        inst_names_out.append("INS001 (imported)")

    place_list = su_data.get("places", [])

    def room_code_for(p_idx: int) -> str:
        if 0 <= p_idx < len(place_list):
            cand = re.sub(r"\s+", "-", place_list[p_idx].strip())[:40]
            if cand in valid_room_codes:
                return cand
        return ""  # TBA: no room was published (never another class's room)

    def valid_meeting(m: Dict) -> bool:
        d_i, s_i, dur = m.get("day", -1), m.get("start", -1), m.get("duration", -1)
        return 0 <= d_i < 7 and 0 <= s_i < 11 and 1 <= dur <= 3 and s_i + dur - 1 < 11

    # Joint and cross-listed CRNs: same instructor, same meetings in the same real rooms.
    groups: Dict[Tuple, List[Tuple[str, Dict]]] = {}
    for c in su_data.get("courses", []):
        for cls_group in c.get("classes", []):
            for sec in cls_group.get("sections", []):
                sched = sec.get("schedule", [])
                if not sched or not all(valid_meeting(m) and room_code_for(m.get("place", -1)) for m in sched):
                    continue
                key = (
                    sec.get("instructors", 0),
                    tuple(sorted((m["day"], m["start"], m["duration"], m["place"]) for m in sched)),
                )
                groups.setdefault(key, []).append((c["code"].strip(), sec))
    merged_into: Dict[int, Dict] = {}  # id(secondary section) -> primary info
    joint_of: Dict[int, Dict] = {}  # id(primary section) -> {"codes": [...], "quota": n}
    for members in groups.values():
        if len(members) < 2:
            continue
        codes = list(dict.fromkeys(code for code, _ in members))
        quota = sum(max(1, int(sec.get("capacity") or 35)) for _, sec in members)
        joint_of[id(members[0][1])] = {"codes": codes, "quota": quota, "count": len(members)}
        for _, sec in members[1:]:
            merged_into[id(sec)] = members[0][1]
    real_caps = {
        re.sub(r"\s+", "-", k.strip())[:40]: v for k, v in (university_rooms or {}).items()
    }

    courses_out = []
    seen_codes = set()
    for c in su_data.get("courses", []):
        code = c["code"].strip()
        if not code or code in seen_codes:
            continue
        seen_codes.add(code)
        dept = code.split()[0] if code.split() and code.split()[0] in subjects else default_dept
        secs_out = []
        labs_out = []
        used_sec_names = set()
        had_times = False
        for cls_group in c.get("classes", []):
            c_type = cls_group.get("type", "")
            is_lec = c_type == ""
            for sec in cls_group.get("sections", []):
                if id(sec) in merged_into:
                    continue  # taught together with another CRN; booked once
                grp = sec.get("group") or "0"
                base_name = f"{code}-{c_type or 'LEC'}-{grp}"
                sec_name = base_name
                suffix = 2
                while sec_name in used_sec_names:
                    sec_name = f"{base_name}-{suffix}"
                    suffix += 1
                used_sec_names.add(sec_name)
                inst_idx = sec.get("instructors", 0)
                inst_str = (
                    inst_names_out[inst_idx]
                    if 0 <= inst_idx < len(inst_names_out)
                    else inst_names_out[0]
                )
                valid_meetings = []
                for m in sec.get("schedule", []):
                    d_i = m.get("day", -1)
                    s_i = m.get("start", -1)
                    dur = m.get("duration", -1)
                    if valid_meeting(m):
                        day_up = DAY_NAMES[d_i]
                        start_t = SLOT_STARTS_40[s_i]
                        end_t = SLOT_ENDS_30[s_i + dur - 1]
                        rm_c = room_code_for(m.get("place", -1))
                        # Avoid duplicate overlapping meeting parts on the same section
                        if not any(
                            vm["day"] == day_up and vm["start"] < end_t and start_t < vm["end"]
                            for vm in valid_meetings
                        ):
                            valid_meetings.append(
                                {
                                    "day": day_up,
                                    "start": start_t,
                                    "end": end_t,
                                    "classroom": rm_c,
                                    "blocks": dur,
                                }
                            )
                raw_inst_list = su_data.get("instructors", [])
                raw_inst_name = raw_inst_list[inst_idx] if 0 <= inst_idx < len(raw_inst_list) else ""
                is_placeholder_inst = raw_inst_name.strip().upper() in ("TBA", "STAFF", "")
                pat = "+".join(str(vm["blocks"]) for vm in valid_meetings) if valid_meetings else "1"
                if valid_meetings:
                    had_times = True
                if any(not vm["classroom"] for vm in valid_meetings):
                    # No room was published (TBA). A booking needs a room, so the section is
                    # imported unplaced with its meeting pattern; a course run places it.
                    valid_meetings = []
                first_m = valid_meetings[0] if valid_meetings else {"day": "", "start": "", "end": "", "classroom": ""}
                extra_m = valid_meetings[1:] if len(valid_meetings) > 1 else []
                joint = joint_of.get(id(sec))
                sec_demand = joint["quota"] if joint else max(1, int(sec.get("capacity") or 35))
                real_in = {vm["classroom"] for vm in valid_meetings} & set(real_caps)
                if real_in:
                    sec_demand = max(1, min(sec_demand, min(real_caps[r] for r in real_in)))
                row_obj = {
                    "name": sec_name,
                    "demand": sec_demand,
                    "instructor": inst_str,
                    "teachingAssistant": "",
                    "learningAssistant": "",
                    "classroom": first_m["classroom"],
                    "day": first_m["day"],
                    "start": first_m["start"],
                    "end": first_m["end"],
                    "pattern": pat,
                }
                if is_placeholder_inst:
                    row_obj["staffPolicy"] = "Coordinator Only"
                if joint and len(joint["codes"]) > 1:
                    row_obj["codes"] = "/".join(joint["codes"])
                if joint:
                    row_obj["enrollmentSource"] = f"BannerWeb quota of {joint['count']} CRNs taught together"
                if extra_m:
                    row_obj["additionalMeetings"] = extra_m
                if is_lec:
                    secs_out.append(row_obj)
                else:
                    row_obj["activityType"] = "Recitation" if c_type in ("R", "D") else "Lab"
                    row_obj["scheduleType"] = "Weekly"
                    row_obj["linkedSection"] = ""
                    labs_out.append(row_obj)

        has_any_scheduled = had_times
        total_cap = sum(s["demand"] for s in secs_out) or sum(l["demand"] for l in labs_out) or 35
        planned_secs = len(secs_out) or len(labs_out) or 1
        sec_cap = max([s["demand"] for s in secs_out] or [l["demand"] for l in labs_out] or [35])
        courses_out.append(
            {
                "code": code,
                "name": c.get("name") or code,
                "department": dept,
                "scheduleStatus": "On" if (has_any_scheduled or len(su_data.get("courses", [])) <= 5) else "Off",
                "patterns": secs_out[0]["pattern"] if secs_out else (labs_out[0]["pattern"] if labs_out else "2+1"),
                "capacity": total_cap,
                "plannedSections": planned_secs,
                "sectionCapacity": sec_cap,
                "sections": secs_out,
                "labs": labs_out,
                "distributions": [],
            }
        )

    # Guarantee every classroom capacity >= largest section assigned to it in this semester too
    room_by_code = {r["code"]: r for r in classrooms}
    for c_obj in courses_out:
        for s_obj in (*c_obj["sections"], *c_obj["labs"]):
            for m_obj in [s_obj, *s_obj.get("additionalMeetings", [])]:
                rc = m_obj.get("classroom")
                if rc in real_caps:
                    continue  # official capacity; never inflate it
                if rc and rc in room_by_code and s_obj["demand"] > room_by_code[rc]["capacity"]:
                    room_by_code[rc]["capacity"] = s_obj["demand"]
                    room_by_code[rc]["examCapacity"] = max(10, round(s_obj["demand"] * 0.5))

    # BannerWeb lists the course coordinator instead of the person in the room: on
    # recitations and labs, and on courses such as CIP 101 or parallel team-taught lectures.
    # When one person is listed on overlapping sections of a course, they cannot teach them
    # all, so those sections are marked "Coordinator Only" (no staff clash is assumed).
    for c_obj in courses_out:
        for rows_kind in (c_obj["sections"], c_obj["labs"]):
            by_person: Dict[str, List[Dict]] = {}
            for r_obj in rows_kind:
                by_person.setdefault(r_obj["instructor"], []).append(r_obj)
            for rows in by_person.values():
                meets = [(r, m) for r in rows for m in [r, *r.get("additionalMeetings", [])] if m.get("day")]
                for i, (r1, m1) in enumerate(meets):
                    for r2, m2 in meets[i + 1:]:
                        if (
                            r1 is not r2
                            and m1["day"] == m2["day"]
                            and m1["start"] < m2["end"]
                            and m2["start"] < m1["end"]
                        ):
                            r1["staffPolicy"] = r2["staffPolicy"] = "Coordinator Only"

    # Friday 12:40-14:30 is kept free, unless this term's published timetable used it.
    friday_used = any(
        m_obj.get("day") == "FRIDAY" and m_obj["start"] < "14:30" and "12:40" < m_obj["end"]
        for c_obj in courses_out
        for s_obj in (*c_obj["sections"], *c_obj["labs"])
        for m_obj in [s_obj, *s_obj.get("additionalMeetings", [])]
    )
    time_structure = []
    for day_title in ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]:
        for s_t, e_t in zip(SLOT_STARTS_40, SLOT_ENDS_30):
            if day_title == "Friday" and s_t in ("12:40", "13:40") and not friday_used:
                continue
            time_structure.append({"day": day_title, "start": s_t, "end": e_t})

    # One person listed on more meetings of a course than one person could hold in a week
    # (BannerWeb lists the CIP 101 coordinator on 40+ three-hour project groups with no
    # published time) is the coordinator, not the teacher: those sections are "Coordinator Only"
    # too. Capacity = disjoint runs of consecutive teaching slots in the week.
    runs: List[int] = []
    for day_title in ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]:
        run = 0
        for s_t in SLOT_STARTS_40:
            if any(t["day"] == day_title and t["start"] == s_t for t in time_structure):
                run += 1
            else:
                if run:
                    runs.append(run)
                run = 0
        if run:
            runs.append(run)

    def meeting_lengths(r_obj: Dict) -> List[int]:
        parts = [int(x) for x in str(r_obj.get("pattern") or "").split("+") if x.isdigit()]
        return parts or [1]

    for c_obj in courses_out:
        for rows_kind in (c_obj["sections"], c_obj["labs"]):
            by_person = {}
            for r_obj in rows_kind:
                by_person.setdefault(r_obj["instructor"], []).append(r_obj)
            for rows in by_person.values():
                if len(rows) < 2 or all(r.get("staffPolicy") == "Coordinator Only" for r in rows):
                    continue
                lengths = [n for r in rows for n in meeting_lengths(r)]
                if len(set(lengths)) == 1:
                    too_many = len(lengths) > sum(run // lengths[0] for run in runs)
                else:
                    too_many = sum(lengths) > sum(runs)
                if too_many:
                    for r_obj in rows:
                        r_obj["staffPolicy"] = "Coordinator Only"

    return {
        "campuses": [{"name": campus}],
        "buildings": [{"name": b, "campus": campus} for b in buildings_known],
        "faculties": [{"name": faculty}],
        "departments": departments,
        "buildingScores": [],
        "classroomTypes": [{"name": "Classroom"}, {"name": "Laboratory"}],
        "courseTypes": [{"name": "Lecture"}, {"name": "Laboratory"}, {"name": "Recitation"}],
        "timeStructure": time_structure,
        "campusTravel": [],
        "buildingTravel": [],
        "campusBuildingTravel": [],
        "instructors": instructors,
        "classrooms": classrooms,
        "courses": courses_out,
        "standardRules": [],
        "orderRules": [],
        "hardConstraints": [],
        "softConstraints": [],
        "exams": [],
        "examWindows": [],
    }


def _scrape_one_term(
    term_code: str,
    term_label: str,
    out_dir: Path,
    export_defterdar: bool,
    skip_existing_non_empty: bool = False,
) -> Dict:
    t0 = time.monotonic()
    su_path = out_dir / "suchedule" / f"{term_code}.json"
    deft_path = out_dir / "defterdar" / f"semester-{term_code}.json"
    result = None
    if skip_existing_non_empty and su_path.exists():
        try:
            cached = json.loads(su_path.read_text(encoding="utf-8"))
            if cached.get("courses"):
                result = cached
        except Exception:
            result = None
    if result is None:
        scraper = SUcheduleCourseScraper(term=int(term_code), output_path=str(su_path))
        result = scraper.run()
    total_sections = sum(
        len(cls.get("sections", []))
        for c in result["courses"]
        for cls in c.get("classes", [])
    )
    repo_root = Path(__file__).resolve().parent.parent

    def _portable(p: Path) -> str:
        try:
            return p.resolve().relative_to(repo_root).as_posix()
        except ValueError:
            return p.as_posix()

    deft_file = None
    if export_defterdar and result["courses"]:
        if not (skip_existing_non_empty and deft_path.exists()):
            ws = suchedule_to_defterdar_workspace(result, term_code, term_label)
            deft_path.parent.mkdir(parents=True, exist_ok=True)
            deft_path.write_text(json.dumps(ws, ensure_ascii=False), encoding="utf-8")
        deft_file = _portable(deft_path)
    return {
        "term": term_code,
        "label": term_label,
        "courses": len(result["courses"]),
        "sections": total_sections,
        "instructors": len(result["instructors"]),
        "places": len(result["places"]),
        "sucheduleFile": _portable(su_path),
        "defterdarFile": deft_file,
        "elapsedSeconds": round(time.monotonic() - t0, 2),
    }


def scrape_all_terms(
    out_dir: Path,
    max_workers: int = 3,
    export_defterdar: bool = True,
    only_terms: Optional[List[str]] = None,
    skip_existing_non_empty: bool = False,
) -> Dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    terms = list_available_terms()
    if only_terms:
        allow = set(only_terms)
        terms = [(t, lbl) for t, lbl in terms if t in allow]

    summaries: List[Dict] = []
    errors: List[Dict] = []
    started = time.monotonic()

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        future_map = {
            pool.submit(
                _scrape_one_term, t_code, t_lbl, out_dir, export_defterdar, skip_existing_non_empty
            ): (t_code, t_lbl)
            for t_code, t_lbl in terms
        }
        for fut in as_completed(future_map):
            t_code, t_lbl = future_map[fut]
            try:
                info = fut.result()
                summaries.append(info)
                print(
                    f"[{len(summaries) + len(errors):02d}/{len(terms):02d}] {t_code} ({t_lbl}): "
                    f"{info['courses']} courses, {info['sections']} sections, {info['places']} places ({info['elapsedSeconds']}s)",
                    flush=True,
                )
            except Exception as exc:
                errors.append({"term": t_code, "label": t_lbl, "error": str(exc)})
                print(f"[ERR] {t_code} ({t_lbl}): {exc}", file=sys.stderr, flush=True)

    summaries.sort(key=lambda r: r["term"], reverse=True)
    manifest = {
        "fetchedAt": datetime.now().isoformat(),
        "source": f"https://{BANNER_HOST}{TERM_LIST_PATH}",
        "totalTermsDiscovered": len(terms),
        "succeededTerms": len(summaries),
        "nonEmptyTerms": sum(1 for r in summaries if r["sections"] > 0),
        "totalCoursesAcrossTerms": sum(r["courses"] for r in summaries),
        "totalSectionsAcrossTerms": sum(r["sections"] for r in summaries),
        "elapsedSeconds": round(time.monotonic() - started, 2),
        "errors": errors,
        "terms": summaries,
    }
    (out_dir / "index.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


if __name__ == "__main__":
    default_out = Path(__file__).resolve().parent.parent / "local-imports" / "past-semesters"
    args = sys.argv[1:]
    if args and args[0] not in ("--all", "--resume"):
        if len(args) == 1 and args[0].isdigit():
            out_file = default_out / "suchedule" / f"{args[0]}.json"
            s = SUcheduleCourseScraper(term=int(args[0]), output_path=str(out_file))
            res = s.run()
            print(f"Saved {len(res['courses'])} courses to {out_file}")
        else:
            scrape_all_terms(default_out, only_terms=[a for a in args if a.isdigit()])
    else:
        resume = bool(args and args[0] == "--resume")
        manifest = scrape_all_terms(
            default_out, max_workers=3, export_defterdar=True, skip_existing_non_empty=resume
        )
        print(
            f"\nDone: {manifest['succeededTerms']}/{manifest['totalTermsDiscovered']} terms fetched "
            f"({manifest['nonEmptyTerms']} non-empty, {manifest['totalSectionsAcrossTerms']} total sections) "
            f"in {manifest['elapsedSeconds']}s -> {default_out}"
        )
