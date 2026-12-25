"""Every message of the course model's reading of its tables, its own final check rule by rule, and its command line."""

import contextlib
import io
import os
import sys
import tempfile
import unittest
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "model")]

import comet_sighted as M  # noqa: E402
import pandas as pd  # noqa: E402
from synthetic import room, sec  # noqa: E402


def good():
    """CS 1 with a lecture of 2+1 hours and a lab, MA 1 with one lecture; one block; three hours a day."""
    return dict(
        time_grid=[dict(slot=h, start=f"{8 + h:02d}:40") for h in range(3)],
        rooms=[room("R1", 40), room("R2", 40), dict(room("L1", 40), equipment="lab")],
        sections=[sec("CS 1-0", "CS 1", staff="T1", size=20, dist="2+1"), sec("CS 1-L", "CS 1", "lab", staff="T2", size=20, need="lab"), sec("MA 1-0", "MA 1", staff="T3", size=30)],
        academic_blocks=[dict(block="B", course="CS 1"), dict(block="B", course="MA 1")],
    )


def frames(tables):
    return {k: v if isinstance(v, pd.DataFrame) or k == "site_rules" else pd.DataFrame(v) for k, v in tables.items() if v is not None and len(v)}


def read(tables):
    M.DAYS, M.VERBOSE, M.WEIGHT_OVERRIDES, M.MAX_ROOM_CLASSES = ["Mon", "Tue", "Wed", "Thu", "Fri"], False, {}, None
    with contextlib.redirect_stdout(io.StringIO()) as said:
        D = M.prepare_data(frames(tables))
    return D, said.getvalue()


class Input(unittest.TestCase):
    def refused(self, part, **changes):
        """part: a piece of the message; changes: table -> rows, or a function that edits the good ones."""
        t = good()
        for name, new in changes.items():
            if callable(new):
                new(t[name])
            else:
                t[name] = new
        with self.subTest(part), self.assertRaises(ValueError) as caught:
            read(t)
        self.assertIn(part, str(getattr(caught, "exception", part)))  # nothing was raised: the subtest has failed already

    def test_every_fault_of_a_table_has_its_message(self):
        put = lambda i, **k: lambda rows: rows[i].update(k)
        self.refused("'rooms' sayfası yok", rooms=None)
        self.refused("eksik sütun(lar): ['equipment']", rooms=[dict(room="R1", capacity=4)])
        self.refused("sayı bekleniyordu, 'many'", rooms=put(0, capacity="many"))
        self.refused("tam sayı bekleniyordu, '40.5'", rooms=put(0, capacity=40.5))
        self.refused("sayı bekleniyordu, 'nan'", rooms=put(0, capacity=None))
        self.refused("ardışık olmalı", time_grid=put(0, slot=5))
        self.refused("derslik adları boş olamaz ve tek olmalı: ['R2']", rooms=put(0, room="R2"))
        self.refused("derslik adları boş", rooms=put(0, room=""))
        self.refused("aynı adla birden fazla şube", sections=put(0, section="MA 1-0"))
        self.refused("aynı adla birden fazla şube var ya da şube adı boş", sections=put(0, section=None))
        self.refused("distribution '2-1' anlaşılamadı", sections=put(0, distribution="2-1"))
        self.refused("en az 1 slot", sections=put(0, distribution="2+0"))
        self.refused("course boş", sections=put(0, course=" "))
        self.refused("tür 'seminar' tanınmıyor", sections=put(0, type="seminar"))
        self.refused("hoca yazılmamış", sections=put(0, instructor=" ; "))
        self.refused("enrollment negatif", sections=put(0, enrollment=-1))
        for table, extra in (("common_hours", {}), ("instructor_unavailability", dict(instructor="T1")), ("instructor_preferences", dict(instructor="T1", penalty=1)),
                             ("faculty_hours", dict(faculty="F")), ("fixed_times", dict(section="MA 1-0", meeting=1))):
            self.refused(f"{table} satır 2: gün 'Monday' tanınmıyor", **{table: [dict(extra, day="Monday", slot=0)]})
            self.refused(f"{table} satır 2: slot 3 time_grid'de yok", **{table: [dict(extra, day="Mon", slot=3)]})
            self.refused(f"{table} satır 2 slot: sayı bekleniyordu", **{table: [dict(extra, day="Mon", slot="first")]})
        self.refused("şube 'X' sections sayfasında yok", fixed_times=[dict(section="X", meeting=1, day="Mon", slot=0)])
        self.refused("CS 1-0 şubesinin 3. toplantısı yok (distribution 2+1)", fixed_times=[dict(section="CS 1-0", meeting=3, day="Mon", slot=0)])
        self.refused("blok 'B' iki kez", soft_blocks=[dict(block="B", weight=5), dict(block="B", weight=5)])
        self.refused("blok 'C' academic_blocks sayfasında yok", soft_blocks=[dict(block="C", weight=5)])
        self.refused("0 ile 100 arasında olmalı (101)", soft_blocks=[dict(block="B", weight=101)])
        self.refused("block_enrollment satır 2: şube 'X'", block_enrollment=[dict(block="B", section="X", students=3)])
        self.refused("negatif olmayan sayılar", weights=[dict(name="moved", weight=-1)])
        self.refused("weights moved: sayı bekleniyordu", weights=[dict(name="moved", weight="high")])

    def test_a_wish_without_a_usable_number_is_refused(self):
        for value in (float("nan"), None, "much", float("inf")):
            self.refused("instructor_preferences satır 2 penalty", instructor_preferences=[dict(instructor="T1", day="Mon", slot=0, penalty=value)])

    def test_long_lists_of_faults_are_cut(self):
        self.refused("12 hata: ", sections=[sec(f"X {i}", "X 1", "seminar") for i in range(12)])
        self.refused("(+2 daha)", sections=[sec(f"X {i}", "X 1", "seminar") for i in range(12)])

    def test_what_only_deserves_a_warning(self):
        t = good()
        t["sections"].append(sec("CS 1-R", "CS 1", "recitation", staff="T4", size=20))
        t["academic_blocks"].append(dict(block="B", course="PH 9"))
        t["prerequisites"] = [dict(course="MA 1", prerequisite="PH 1"), dict(course="PH 1", prerequisite="CS 1")]
        t["weights"] = [dict(name="colour", weight=1), dict(name="empty", weight=0.5)]
        t["published_meetings"] = [dict(section=s, meeting=1, day="Mon", slot=0, room="R1") for s in ("CS 1-0", "MA 1-0", "gone")]
        t["sections"][2]["instructor"] = "T1;T3;T1"
        D, said = read(t)
        self.assertEqual((D["instrs"]["MA 1-0"], D["w"]["empty"]), (["T1", "T3"], 0.5))
        for part in ("'colour' ağırlığı modelde kullanılmıyor", "['PH 9'] derslerinin lecture şubesi yok", "hem recitation'ı hem lab'ı", "CS 1 ile MA 1 birbirinin ön koşulu", "T1"):
            self.assertIn(part, said)

    def test_the_command_line(self):
        with tempfile.TemporaryDirectory() as folder:
            book, out = os.path.join(folder, "in.xlsx"), os.path.join(folder, "out.xlsx")
            with pd.ExcelWriter(book) as xw:
                for name, df in frames(good()).items():
                    df.to_excel(xw, sheet_name=name, index=False)
            M.DAYS, M.VERBOSE, M.WEIGHT_OVERRIDES, M.MAX_ROOM_CLASSES, M.LEAVE_OUT, M.MAY_LEAVE_OUT, M.WARM_START, M.DEADLINE, M.KEEP_PUBLISHED, M.TIME_LIMIT = ["Mon", "Tue", "Wed", "Thu", "Fri"], True, {}, None, False, False, None, None, False, 30
            with contextlib.redirect_stdout(io.StringIO()) as said:  # HiGHS itself writes past this
                M.main(book, out)
            M.VERBOSE = False
            self.assertEqual(len(pd.read_excel(out, sheet_name="timetable")), 4)
            self.assertIn("tüm sert kurallar sağlandı", said.getvalue())


class FinalCheck(unittest.TestCase):
    """model/comet_sighted.py check(): each rule broken alone gives its message, and only its own."""

    PLAN = {("CS 1-0", 0): ("Mon", 0, "R1"), ("CS 1-0", 1): ("Tue", 0, "R1"), ("CS 1-L", 0): ("Wed", 0, "L1"), ("MA 1-0", 0): ("Thu", 0, "R2")}

    def errors(self, tables=(), **places):
        t, plan = dict(deepcopy(good()), **dict(tables)), dict(self.PLAN)
        for key, where in places.items():
            plan[{"cs": ("CS 1-0", 0), "cs2": ("CS 1-0", 1), "lab": ("CS 1-L", 0), "ma": ("MA 1-0", 0)}[key]] = where
        D, _ = read(t)
        plan = {k: v for k, v in plan.items() if v}
        with contextlib.redirect_stdout(io.StringIO()):
            return M.check(D, M.build_result(D, {k: v[:2] for k, v in plan.items()}, {k: v[2] for k, v in plan.items()}))

    def test_each_rule(self):
        M.DIFF_DAYS = True
        self.assertEqual(self.errors(), [])
        same_person = good()["sections"]
        same_person[2]["instructor"] = "T1"
        cases = [
            ("MA 1-0 1. toplantı 0 kez", dict(ma=None)),
            ("sabit saat ('Fri', 0) yerine Thu 0", dict(tables=dict(fixed_times=[dict(section="MA 1-0", meeting=1, day="Fri", slot=0)]))),
            ("ortak etkinlik saatinde (Thu 0)", dict(tables=dict(common_hours=[dict(day="Thu", slot=0)]))),
            ("hoca müsait değil (Thu 0)", dict(tables=dict(instructor_unavailability=[dict(instructor="T3", day="Thu", slot=0)]))),
            ("derslik yok ya da küçük", dict(tables=dict(rooms=[room("R1", 40), room("R2", 29), dict(room("L1", 40), equipment="lab")]))),
            ("lab dersliği değil", dict(lab=("Wed", 0, "R1"))),
            ("R1 dersliğinde iki ders", dict(tables=dict(academic_blocks=[]), ma=("Mon", 0, "R1"))),
            ("T1 aynı anda iki derste", dict(tables=dict(academic_blocks=[], sections=same_person), ma=("Mon", 1, "R2"))),
            ("B bloğunda çakışma", dict(ma=("Mon", 0, "R2"))),
            ("CS 1-L: kendi dersinin lecture'ı CS 1-0 ile çakışıyor", dict(tables=dict(academic_blocks=[]), lab=("Tue", 0, "L1"))),
            ("CS 1-L: hocanın şart koştuğu sıra bozuk", dict(tables=dict(order_required=[dict(course="CS 1")]), lab=("Mon", 2, "L1"), cs=("Wed", 0, "R1"))),
            ("CS 1-0: iki toplantı aynı günde", dict(cs2=("Mon", 2, "R1"))),
        ]
        for part, change in cases:
            with self.subTest(part):
                found = self.errors(**change)
                self.assertTrue(found and all(part in e for e in found), found)
        self.assertTrue(any("programın dışında (Mon 2)" in e for e in self.errors(cs=("Mon", 2, "R1"), cs2=("Tue", 0, "R1"))))
        self.assertTrue(any("CS 1-0 şubesinin iki toplantısı üst üste" in e for e in self.errors(cs2=("Mon", 1, "R2"))))


if __name__ == "__main__":
    unittest.main()
