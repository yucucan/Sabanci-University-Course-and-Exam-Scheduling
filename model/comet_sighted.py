"""
Sabancı Üniversitesi - Ders Programı Modeli v1 (çekirdek sürüm)
=================================================================
Python + HiGHS (highspy; lisans gerekmez). "Course Timetabling Model — v1" belgesindeki modelin
çekirdek kuralları:

  Stage 1 (gün + saat + derslik sınıfı): kısıtlar (1), (2), (2b), (3)/(3b), (4a), (4b-c),
                                          (5), (5b muafiyet), (5c), (5d), (5e), (6')
Amaç fonksiyonunda ödül (negatif terim) yoktur; bütün soft kurallar cezadır.
Her şube MUTLAKA yerleşir (sert kural). İmkânsızsa model çözümsüz der ve sebebini
raporlar; hiçbir dersi sessizce programın dışında bırakmaz.
  Stage 2 (sınıf içinden derslik):       kısıtlar (7), (8)

Belgeden farklı olarak (seçenek B): Stage 1 her toplantıya bir "derslik sınıfı"
(aynı kapasite + aynı ekipman) seçer; (6) yerine (6') sınıf kapasitesi gelir.
Böylece Stage 2'nin her toplantıya derslik bulması garanti olur.

Bu sürümde OLMAYAN kurallar: 4d, 8b. Blok kuralları şimdilik sadece lecture'lara bakar.

Hoca kuralı için belgeden bilinçli bir fark: belgedeki I_ex muafiyeti YOK.
Bir hoca hiçbir zaman aynı anda iki derste olamaz. Birden fazla kişinin verdiği
bir şubede hocalar "I11;I12" gibi noktalı virgülle yazılır; birleşik şubeler
veride tek şube olarak girilir (çift kodlu derslerde olduğu gibi).

Kullanım: pip install highspy pandas openpyxl; DATA_FILE'ı yazıp dosyayı çalıştırın.
DATA_FILE = None iken küçük bir örnek Excel üretilir ve o kullanılır.
"""

import math
import os
import random
import time

import numpy as np
import pandas as pd
import highs_mip as gp
from highs_mip import GRB

# ---------------------------------------------------------------------------
# 0. AYARLAR  (Colab'da sadece bu bölümü değiştirmeniz yeterli)
# ---------------------------------------------------------------------------
DATA_FILE = "veri_s1.0.xlsx"         # kendi Excel dosyanız; None = örnek veri kullanılır
EXAMPLE_VERSION = 12     # örnek veri sürümü (kod geliştikçe artar)
OUTPUT_FILE = "timetable_result.xlsx"
KEEP_PUBLISHED = False   # True: "re-plan" modu, yayınlanan programdan sapma cezalı
DIFF_DAYS = True         # kısıt (2): bir şubenin toplantıları farklı günlerde [TEAM]
COREQ = True             # kısıt (5): recitation/lab kendi dersinin hiçbir lecture'ıyla çakışmaz
MAX_GAP = None           # kısıt (2b): toplantılar arası en fazla G gün; None = kapalı [TEAM]
INSTR_ALL_TYPES = True   # kısıt (3b): hoca kuralları recitation/lab/discussion için de geçerli
PREREQ = True            # kural (5b): ders ile ön koşulu (zincir dahil) çakışma cezasından muaf [EKİP]
ORDER = True             # kural (5c): recitation/lab haftanın ilk lecture'ından SONRA (soft;
                         #   order_required listesindeki derslerde SERT) [EKİP]
SAME_CODE = True         # kural (5d): aynı ön ekli farklı dersler aynı saatte olmasın (ceza) [EKİP]
BLOCK_PRACTICE = True    # kural (4a) genişletmesi [ÖNERİ]: bir dersin türündeki TEK recitation/lab/
                         #   discussion şubesine bloktaki herkes girer; bu yüzden o şube de bloğun
                         #   tek şubeli lecture'larıyla ve benzerleriyle çakışmaz. False = eski davranış
SPREAD_SECTIONS = True   # kural (5e): aynı dersin şubeleri farklı saatlerde olsun (ceza) [EKİP]
TIME_LIMIT = 300         # saniye, her aşama için
MIP_GAP = 0.001          # %0,1
THREADS = 0              # çözücünün iş parçacığı sayısı; 0 = kendisi seçer
WARM_START = None        # {(şube, toplantı_no_0dan): (gün, slot[, derslik])}: çözücüye başlangıç
                         #   önerisi (sert değil). None iken re-plan modunda yayınlanan program kullanılır
MAY_LEAVE_OUT = False    # web sitesi: planlayıcı, sığmayan şubelerin dışarıda kalmasına izin verdi
START_PROVEN = False     # WARM_START bir önceki çözümün programı mı (LeftOut.where)
BUILD_SECONDS = 0.0      # son Stage 1 modelinin kurulum süresi (LEAVE_OUT)
REPAIR_MAX_VARS = 400_000
DIRECT_FIRST = 50_000    # sıfır olmayan katsayı: buna kadar olan modeller önce tek parça çözülür
DIRECT_MAX = 400_000     # daha büyük modeller hiç tek parça çözülmez, yalnızca komşuluk aramasıyla iyileştirilir
SEED = 1                 # komşuluk aramasının rastgele seçimleri
LEAVE_OUT = False        # web sitesi: program yoksa en az şubeyi dışarıda bırakan çözüm aranır (LeftOut)
EXPLAIN = True           # çözümsüzlükte IIS hesaplanıp yazdırılsın mı?
MAX_ROOM_CLASSES = None  # örn. 8: her şube yalnızca kendisine uyan en küçük 8 derslik sınıfını
                         #   dener (gerçek derslik listesinde ~40 sınıf var; modeli çok küçültür,
                         #   Stage 2 garantisi bozulmaz). None = bütün uygun sınıflar
DEADLINE = None          # time.monotonic() cinsinden son an; None = yalnızca TIME_LIMIT
VERBOSE = True           # False: çözücü günlüğünü ve uzun tabloyu yazdırma
WEIGHT_OVERRIDES = {}    # örnek: {"empty": 0.2, "morning": 0}

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]
LECTURE = "lecture"
MORNING_LIMIT = 4        # slot 4 = 12:40; daha önce başlayan recitation/lab cezalı

DEFAULT_WEIGHTS = {      # belgedeki "Weights" tablosu
    "moved": 10,         # yayınlanan saatten kayma (re-plan)            (R19)
    "room": 5,           # yayınlanan derslikten kayma (re-plan)         (R19)
    "fac": 3,            # fakülte toplantı saatindeki her slot          (R5)
    "morning": 2,        # 12:40'tan önce başlayan recitation/lab/disc.  (R12)
    "pref": 0.1,         # hoca istek cezasının her puanı                (R15)
    "empty": 0.01,       # her boş koltuk-saat                           (R17)
    "order": 1,          # ilk lecture'dan önce başlayan her recitation/lab (5c) [EKİP]
    "samecode": 1,       # aynı ön ekli iki farklı dersin çakıştığı her slot (5d) [EKİP]
    "spread_lec": 0.5,   # aynı dersin aynı saatteki her fazla lecture şubesi (5e) [EKİP]
    "spread_other": 0.2, # aynı dersin aynı saatteki her fazla recitation/lab şubesi (5e) [EKİP]
    "soft_block": 1,     # yumuşak blokta (soft_blocks sayfası) her çakışan slot x blok ağırlığı/100
}


# ---------------------------------------------------------------------------
# 1. ÖRNEK VERİ  (tamamen uydurma; sadece modeli denemek için)
# ---------------------------------------------------------------------------
def create_example_excel(path):
    """Belgedeki veri yapısında küçük bir örnek Excel dosyası üretir."""
    time_grid = pd.DataFrame({"slot": range(10),
                              "start": [f"{8 + i:02d}:40" for i in range(10)]})

    rooms = pd.DataFrame([
        # room,     capacity, equipment, building
        ("FENS-1", 200, "none", "FENS"),
        ("FASS-1", 120, "none", "FASS"),
        ("FENS-2",  80, "none", "FENS"),
        ("FENS-3",  60, "none", "FENS"),
        ("SBS-1",   50, "none", "SBS"),
        ("FASS-2",  40, "none", "FASS"),
        ("FASS-3",  40, "none", "FASS"),
        ("LAB-1",   30, "lab",  "FENS"),
        ("LAB-2",   25, "lab",  "FENS"),
    ], columns=["room", "capacity", "equipment", "building"])

    sections = pd.DataFrame([
        # section,     course,     type,         instructor, enrollment, room_req, distribution, faculty
        ("MATH201-0", "MATH 201", "lecture",    "I01", 160, "none", "2+2", "FENS"),
        ("MATH201-R1", "MATH 201", "recitation", "TA01", 40, "none", "1",   "FENS"),
        ("MATH201-R2", "MATH 201", "recitation", "TA02", 40, "none", "1",   "FENS"),
        ("IE301-0",   "IE 301",   "lecture",    "I02",  70, "none", "2+1", "FENS"),
        ("IE301-R1",  "IE 301",   "recitation", "TA03", 70, "none", "1",   "FENS"),
        ("IE311-0",   "IE 311",   "lecture",    "I03",  60, "none", "2+1", "FENS"),
        ("IE311-L1",  "IE 311",   "lab",        "TA04", 25, "lab",  "2",   "FENS"),
        ("IE311-L2",  "IE 311",   "lab",        "TA05", 25, "lab",  "2",   "FENS"),
        ("CS201-A",   "CS 201",   "lecture",    "I04",  90, "none", "2+1", "FENS"),
        ("CS201-B",   "CS 201",   "lecture",    "I05",  90, "none", "2+1", "FENS"),
        ("CS201-R1",  "CS 201",   "recitation", "TA06", 60, "none", "1",   "FENS"),
        ("ECON201-0", "ECON 201", "lecture",    "I06", 110, "none", "2+1", "FASS"),
        ("MGMT201-0", "MGMT 201", "lecture",    "I07",  45, "none", "2+1", "SBS"),
        ("SPS101-A",  "SPS 101",  "lecture",    "I08", 100, "none", "2+1", "FASS"),
        ("SPS101-B",  "SPS 101",  "lecture",    "I08", 100, "none", "2+1", "FASS"),
        ("IE312-0",   "IE 312",   "lecture",    "I10",  55, "none", "2+1", "FENS"),
        ("NS101-0",   "NS 101",   "lecture",    "I11;I01", 150, "none", "2+1", "FENS"),
        ("IE412-0",   "IE 412",   "lecture",    "I12",  40, "none", "2+1", "FENS"),
    ], columns=["section", "course", "type", "instructor", "enrollment",
                "room_req", "distribution", "faculty"])

    common_hours = pd.DataFrame([("Thu", 4)], columns=["day", "slot"])
    unavail = pd.DataFrame([("I01", "Fri", h) for h in range(10)] +
                           [("I03", "Mon", h) for h in range(4)],
                           columns=["instructor", "day", "slot"])
    prefs = pd.DataFrame([("I02", d, 0, 10) for d in DAYS] +
                         [("I06", "Fri", h, 5) for h in range(6, 10)],
                         columns=["instructor", "day", "slot", "penalty"])
    fixed = pd.DataFrame([("ECON201-0", 1, "Tue", 2)],
                         columns=["section", "meeting", "day", "slot"])
    faculty_hours = pd.DataFrame([("FENS", "Wed", 5)], columns=["faculty", "day", "slot"])
    blocks = pd.DataFrame([("IE_Y3", "MATH 201"), ("IE_Y3", "IE 301"),
                           ("IE_Y3", "IE 311"), ("IE_Y3", "CS 201"),
                           ("ECON_Y2", "ECON 201"), ("ECON_Y2", "MGMT 201"),
                           ("ECON_Y2", "SPS 101"),
                           ("CS_Y2", "CS 201"), ("CS_Y2", "SPS 101")], columns=["block", "course"])
    # Her bloktan, her şubede kaç öğrenci var (şube kaydının bölüm/dönem dağılımı)
    block_enr = pd.DataFrame([
        ("IE_Y3", "MATH201-0", 50), ("IE_Y3", "IE301-0", 50), ("IE_Y3", "IE311-0", 50),
        ("IE_Y3", "CS201-A", 25), ("IE_Y3", "CS201-B", 25),
        ("ECON_Y2", "ECON201-0", 40), ("ECON_Y2", "MGMT201-0", 40),
        ("ECON_Y2", "SPS101-A", 20), ("ECON_Y2", "SPS101-B", 20),
        ("CS_Y2", "CS201-A", 40), ("CS_Y2", "CS201-B", 40),
        ("CS_Y2", "SPS101-A", 40), ("CS_Y2", "SPS101-B", 40),
    ], columns=["block", "section", "students"])
    published = pd.DataFrame(columns=["section", "meeting", "day", "slot", "room"])
    prerequisites = pd.DataFrame([("IE 312", "IE 311"), ("IE 412", "IE 312")],
                                 columns=["course", "prerequisite"])
    order_exceptions = pd.DataFrame(columns=["course"])   # uygulaması önce olan dersler
    order_required = pd.DataFrame([("IE 301",)], columns=["course"])  # hocası sırayı şart koşan
    weights = pd.DataFrame(list(DEFAULT_WEIGHTS.items()), columns=["name", "weight"])

    with pd.ExcelWriter(path) as xw:
        for name, df in [("time_grid", time_grid), ("rooms", rooms), ("sections", sections),
                         ("common_hours", common_hours),
                         ("instructor_unavailability", unavail),
                         ("instructor_preferences", prefs), ("fixed_times", fixed),
                         ("faculty_hours", faculty_hours), ("academic_blocks", blocks),
                         ("published_meetings", published), ("weights", weights),
                         ("prerequisites", prerequisites), ("block_enrollment", block_enr),
                         ("order_exceptions", order_exceptions),
                         ("order_required", order_required)]:
            df.to_excel(xw, sheet_name=name, index=False)
    print(f"Örnek veri oluşturuldu: {path}")


# ---------------------------------------------------------------------------
# 2. VERİYİ OKUMA
# ---------------------------------------------------------------------------
def load_data(path):
    """Excel dosyasını okur; bütün sayfalar prepare_data'ya verilir."""
    return prepare_data(pd.read_excel(path, sheet_name=None))


def _text(v):
    """Hücre değerini temiz metne çevirir (boş hücre -> "")."""
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def _int(v, where):
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"VERİ HATASI - {where}: sayı bekleniyordu, '{v}' bulundu.")
    if math.isnan(f) or not f.is_integer():
        raise ValueError(f"VERİ HATASI - {where}: tam sayı bekleniyordu, '{v}' bulundu.")
    return int(f)


def _listed(problems, limit=10):
    """Hata mesajında ilk `limit` sorunu listeler (web sitesi yalnızca mesajı gösterir)."""
    more = f" (+{len(problems) - limit} daha)" if len(problems) > limit else ""
    return "; ".join(problems[:limit]) + more


def prepare_data(xl):
    """Sayfa adı -> DataFrame sözlüğünden modelin veri yapısını (D) kurar ve
    veriyi denetler. Web sitesi de bu fonksiyonu kullanır."""
    problems = []

    def sheet(name, cols, required=False):
        df = xl.get(name)
        if df is None:
            if required:
                raise ValueError(f"VERİ HATASI - '{name}' sayfası yok.")
            return pd.DataFrame(columns=cols)
        missing = [c for c in cols if c not in df.columns]
        if missing:
            raise ValueError(f"VERİ HATASI - '{name}' sayfasında eksik sütun(lar): {missing}")
        return df.dropna(how="all")

    def day_ok(d, where):
        if d not in DAYS:
            problems.append(f"{where}: gün '{d}' tanınmıyor (kullanılabilir: {', '.join(DAYS)})")
            return False
        return True

    D = {}
    tg = sheet("time_grid", ["slot", "start"], required=True)
    slots = [_int(v, f"time_grid satır {i + 2} slot") for i, v in enumerate(tg["slot"])]
    if sorted(slots) != list(range(len(slots))):
        raise ValueError(f"VERİ HATASI - time_grid slotları 0'dan başlayıp ardışık olmalı: {slots}")
    D["n_slots"] = len(slots)
    D["start_time"] = dict(zip(slots, (_text(v) for v in tg["start"])))

    def slot_ok(h, where):
        if not 0 <= h < D["n_slots"]:
            problems.append(f"{where}: slot {h} time_grid'de yok (0-{D['n_slots'] - 1})")
            return False
        return True

    rooms = sheet("rooms", ["room", "capacity", "equipment"], required=True)
    D["rooms"] = [_text(r) for r in rooms["room"]]
    dup = sorted({r for r in D["rooms"] if D["rooms"].count(r) > 1})
    if dup or "" in D["rooms"]:
        raise ValueError(f"VERİ HATASI - derslik adları boş olamaz ve tek olmalı: {dup}")
    D["cap"] = {r: _int(c, f"rooms {r} capacity") for r, c in zip(D["rooms"], rooms["capacity"])}
    D["eq"] = {r: (_text(e).lower() or "none") for r, e in zip(D["rooms"], rooms["equipment"])}
    D["building"] = dict(zip(D["rooms"], (_text(b) for b in rooms.get("building", [""] * len(rooms)))))

    sec = sheet("sections", ["section", "course", "type", "instructor", "enrollment",
                             "room_req", "distribution", "faculty"], required=True)
    D["S"] = [_text(v) for v in sec["section"]]
    dup = sorted({s for s in D["S"] if D["S"].count(s) > 1})
    if dup or "" in D["S"]:
        raise ValueError(f"VERİ HATASI - aynı adla birden fazla şube var ya da şube adı boş: {dup}. "
                         f"Her şubenin adı tek olmalı.")
    D["course"] = dict(zip(D["S"], (_text(v) for v in sec["course"])))
    D["type"] = dict(zip(D["S"], (_text(v).lower() for v in sec["type"])))
    D["instr"] = dict(zip(D["S"], (_text(v) for v in sec["instructor"])))
    # Bir şubenin birden fazla hocası olabilir: "I11;I12" (aynı ad iki kez yazılırsa bir sayılır)
    D["instrs"] = {s: list(dict.fromkeys(i.strip() for i in v.split(";") if i.strip()))
                   for s, v in D["instr"].items()}
    D["enr"] = {s: _int(v, f"sections {s} enrollment") for s, v in zip(D["S"], sec["enrollment"])}
    D["req"] = dict(zip(D["S"], (_text(v).lower() or "none" for v in sec["room_req"])))
    D["faculty"] = dict(zip(D["S"], (_text(v) for v in sec["faculty"])))
    # "2+1" -> [2, 1]: her eleman bir toplantının uzunluğu (slot)
    D["K"] = {}
    for s, dist in zip(D["S"], sec["distribution"]):
        try:
            D["K"][s] = [int(p) for p in _text(dist).split("+")]
        except ValueError:
            problems.append(f"{s}: distribution '{_text(dist)}' anlaşılamadı (örnek: 2+1, 3, 1+1+1)")
            D["K"][s] = [1]   # yer tutucu; hata listesi sonunda yine de raise edilir
            continue
        if any(L < 1 for L in D["K"][s]):
            problems.append(f"{s}: toplantı uzunlukları en az 1 slot olmalı")
            D["K"][s] = [1]
    for s in D["S"]:
        if not D["course"][s]:
            problems.append(f"{s}: course boş")
        if D["type"][s] not in (LECTURE, "recitation", "lab", "discussion"):
            problems.append(f"{s}: tür '{D['type'][s]}' tanınmıyor (lecture/recitation/lab/discussion)")
        if not D["instrs"][s]:
            problems.append(f"{s}: hoca yazılmamış (hoca kuralları için gerekli)")
        if D["enr"][s] < 0:
            problems.append(f"{s}: enrollment negatif")
    known = set(D["S"])

    D["C"] = set()
    for i, r in enumerate(sheet("common_hours", ["day", "slot"]).itertuples(), 2):
        d, h = _text(r.day), _int(r.slot, f"common_hours satır {i} slot")
        if day_ok(d, f"common_hours satır {i}") and slot_ok(h, f"common_hours satır {i}"):
            D["C"].add((d, h))
    D["U"] = set()
    for i, r in enumerate(sheet("instructor_unavailability", ["instructor", "day", "slot"]).itertuples(), 2):
        d, h = _text(r.day), _int(r.slot, f"instructor_unavailability satır {i} slot")
        if day_ok(d, f"instructor_unavailability satır {i}") and slot_ok(h, f"instructor_unavailability satır {i}"):
            D["U"].add((_text(r.instructor), d, h))
    D["P"] = {}
    for i, r in enumerate(sheet("instructor_preferences",
                                ["instructor", "day", "slot", "penalty"]).itertuples(), 2):
        d, h = _text(r.day), _int(r.slot, f"instructor_preferences satır {i} slot")
        if day_ok(d, f"instructor_preferences satır {i}") and slot_ok(h, f"instructor_preferences satır {i}"):
            D["P"][(_text(r.instructor), d, h)] = float(r.penalty)
    # meeting Excel'de 1'den başlar, kodda 0'dan
    D["F"] = {}
    for i, r in enumerate(sheet("fixed_times", ["section", "meeting", "day", "slot"]).itertuples(), 2):
        s, k = _text(r.section), _int(r.meeting, f"fixed_times satır {i} meeting") - 1
        d, h = _text(r.day), _int(r.slot, f"fixed_times satır {i} slot")
        if s not in known:
            problems.append(f"fixed_times satır {i}: şube '{s}' sections sayfasında yok")
        elif not 0 <= k < len(D["K"][s]):
            problems.append(f"fixed_times satır {i}: {s} şubesinin {k + 1}. toplantısı yok "
                            f"(distribution {'+'.join(map(str, D['K'][s]))})")
        elif day_ok(d, f"fixed_times satır {i}") and slot_ok(h, f"fixed_times satır {i}"):
            D["F"][(s, k)] = (d, h)
    D["FH"] = {}
    for i, r in enumerate(sheet("faculty_hours", ["faculty", "day", "slot"]).itertuples(), 2):
        d, h = _text(r.day), _int(r.slot, f"faculty_hours satır {i} slot")
        if day_ok(d, f"faculty_hours satır {i}") and slot_ok(h, f"faculty_hours satır {i}"):
            D["FH"].setdefault(_text(r.faculty), set()).add((d, h))
    D["blocks"] = {}
    for r in sheet("academic_blocks", ["block", "course"]).itertuples():
        b, c = _text(r.block), _text(r.course)
        if c not in D["blocks"].setdefault(b, []):
            D["blocks"][b].append(c)
    # soft_blocks (isteğe bağlı): bu sayfadaki bloklar sert (4a, 4b-c) kurala girmez;
    # zorunlu şubelerinin çakıştığı her slot weight/100 x w["soft_block"] ile cezalanır.
    D["soft_blocks"] = {}
    for i, r in enumerate(sheet("soft_blocks", ["block", "weight"]).itertuples(), 2):
        b = _text(r.block)
        weight = _int(r.weight, f"soft_blocks satır {i} weight")
        if b in D["soft_blocks"]:
            problems.append(f"soft_blocks satır {i}: blok '{b}' iki kez yazılmış")
        elif b not in D["blocks"]:
            problems.append(f"soft_blocks satır {i}: blok '{b}' academic_blocks sayfasında yok")
        elif not 0 <= weight <= 100:
            problems.append(f"soft_blocks satır {i}: weight 0 ile 100 arasında olmalı ({weight})")
        else:
            D["soft_blocks"][b] = (D["blocks"].pop(b), weight)
    D["nb_raw"] = {}
    for i, r in enumerate(sheet("block_enrollment", ["block", "section", "students"]).itertuples(), 2):
        s = _text(r.section)
        if s not in known:
            problems.append(f"block_enrollment satır {i}: şube '{s}' sections sayfasında yok")
        D["nb_raw"][(_text(r.block), s)] = _int(r.students, f"block_enrollment satır {i} students")
    D["pub"] = {}
    for i, r in enumerate(sheet("published_meetings",
                                ["section", "meeting", "day", "slot", "room"]).itertuples(), 2):
        D["pub"][(_text(r.section), _int(r.meeting, f"published_meetings satır {i} meeting") - 1)] = (
            _text(r.day), _int(r.slot, f"published_meetings satır {i} slot"), _text(r.room))
    D["prereq_pairs"] = [(_text(r.prerequisite), _text(r.course))
                         for r in sheet("prerequisites", ["course", "prerequisite"]).itertuples()]
    D["prereq_set"] = prerequisite_closure(D["prereq_pairs"])
    D["order_exc"] = {_text(v) for v in sheet("order_exceptions", ["course"])["course"]}
    D["order_req"] = {_text(v) for v in sheet("order_required", ["course"])["course"]}
    w = dict(DEFAULT_WEIGHTS)
    wdf = sheet("weights", ["name", "weight"])
    for name, val in zip(wdf["name"], wdf["weight"]):
        name = _text(name)
        if name not in DEFAULT_WEIGHTS:
            print(f"UYARI - weights sayfasındaki '{name}' ağırlığı modelde kullanılmıyor.")
            continue
        w[name] = float(val)
    w.update(WEIGHT_OVERRIDES)
    if any(not math.isfinite(v) or v < 0 for v in w.values()):
        problems.append(f"ağırlıklar negatif olmayan sayılar olmalı: {w}")
    D["w"] = w
    if problems:
        print("\nVERİ HATASI - aşağıdaki satırlar düzeltilmeli:")
        for p in problems:
            print("  -", p)
        raise ValueError(f"Veri okunamadı: {len(problems)} hata: " + _listed(problems))

    # Türetilmiş kümeler
    D["lectures_of_course"] = {}
    for s in D["S"]:
        if D["type"][s] == LECTURE:
            D["lectures_of_course"].setdefault(D["course"][s], []).append(s)
    # Web sitesinin ek kuralları (prototype/team_model.py doldurur; Excel'de yoktur, hepsi boş kalır):
    #   breaks: bu slot ile bir önceki arasında ders yapılamayan boşluk var (toplantı aşamaz)
    #   room_closed: derslik -> kapalı (gün, slot)'lar; turnover: derslik -> her slot için, o slotta biten
    #   dersten sonra boş kalacak slot sayısı
    #   never: hiçbir hafta karşılaşmayan şube çiftleri; pooled: aynı hocayı paylaşabilen çiftler
    #   at_once: (ders, hoca) -> bu hocanın dersin aynı saatte en çok kaç lecture'ını verebileceği
    #   stay: dışarıda bırakılamayan şubeler; hold: (şube, toplantı) -> değişmeyecek derslik
    #   choices, linked: aşağıda
    #   relations: (kural, a, b): "apart", "different day", "same day", "same time", "order" (a, b'den önce)
    #   daily_max: hoca -> günlük en fazla dakika; lesson: toplantı uzunluğu (slot) -> dakika
    #   not_held: şubenin tarihleri arasında hiç olmayan (şube, gün)'ler
    #   gone: (ders, tür) -> yerleştirilemediği için modele verilmeyen şube sayısı
    site = xl.get("site_rules") or {}
    D["breaks"] = set(site.get("breaks", ()))
    D["room_closed"] = {r: frozenset(site.get("room_closed", {}).get(r, ())) for r in D["rooms"]}
    D["turnover"] = {r: site.get("turnover", {}).get(r, ()) for r in D["rooms"]}
    # sites: derslik -> yerleşke/bina grubu; near: (grup, grup) -> aralarında yol süresine yetmeyen
    # (biten slot, başlayan slot) çiftleri. Bir hoca bu iki yerde art arda ders veremez.
    D["sites"], D["near"] = dict(site.get("sites", {})), {k: frozenset(v) for k, v in site.get("near", {}).items()}
    D["never"] = set(site.get("never", ()))
    D["not_held"] = set(site.get("not_held", ()))
    D["pooled"] = set(site.get("pooled", ()))
    D["at_once"] = dict(site.get("at_once", {}))
    D["stay"], D["hold"] = set(site.get("stay", ())), dict(site.get("hold", {}))
    D["relations"] = [x for x in site.get("relations", ()) if x[1] in known and x[2] in known]
    # choices: (ad, dersler) - öğrenciler her dersten birer şubeyi (lecture + varsa uygulama) çakışmadan
    # alabilmeli; linked: uygulama -> birlikte alınması gereken lecture şubesi
    D["choices"] = [(b, [c for c in cs if c in set(D["course"].values())]) for b, cs in site.get("choices", ())]
    D["linked"] = dict(site.get("linked", {}))
    D["daily_max"], D["lesson"] = dict(site.get("daily_max", {})), dict(site.get("lesson", {}))
    D["gone"] = dict(site.get("gone", {}))
    # room_req "none" = her derslik; başka bir değer (lab, teal, auditorium, ...) = yalnızca
    # equipment'ı aynı olan derslikler ("lab;teal": ikisinden biri)
    suits = {s: None if D["req"][s] == "none" else set(D["req"][s].split(";")) for s in D["S"]}
    D["suits"] = lambda s, eq: suits[s] is None or eq in suits[s]
    D["compatible_rooms"] = {s: [r for r in D["rooms"]
                                 if D["cap"][r] >= D["enr"][s]
                                 and D["suits"](s, D["eq"][r])]
                             for s in D["S"]}
    # Derslik sınıfları: aynı kapasite + aynı ekipman = birbirinin yerine geçebilen derslikler
    # (web sitesinde kapalı saatleri ve ders arası boşluğu da aynı olmalı; dersliği değişmeyecek
    # toplantıların derslikleri tek başına bir sınıftır)
    held = set(D["hold"].values())
    D["class_of"] = {r: (D["cap"][r], D["eq"][r]) + (
        (tuple(sorted(D["room_closed"][r])), D["turnover"][r], D["sites"].get(r, 0))
        if D["room_closed"][r] or D["turnover"][r] or D["near"] or r in held else ()) + ((r,) if r in held else ())
                     for r in D["rooms"]}
    D["classes"] = sorted(set(D["class_of"].values()))
    D["class_rooms"] = {c: [r for r in D["rooms"] if D["class_of"][r] == c] for c in D["classes"]}
    D["closed_in"] = {c: set(c[2]) if len(c) > 2 else set() for c in D["classes"]}
    D["compatible_classes"] = {s: [c for c in D["classes"]
                                   if c[0] >= D["enr"][s]
                                   and D["suits"](s, c[1])][:MAX_ROOM_CLASSES]
                               for s in D["S"]}
    D["held_class"] = {(s, k): D["class_of"][r] for (s, k), r in D["hold"].items() if s in D["K"]}
    for (s, k), c in D["held_class"].items():
        if c not in D["compatible_classes"][s] and c[0] >= D["enr"][s] and D["suits"](s, c[1]):
            D["compatible_classes"][s].append(c)
    # nb[b, s]: b bloğunun s şubesindeki öğrenci sayısı (block_enrollment sayfası).
    # Bir blok için bu veri hiç yoksa TAHMİN edilir: blok büyüklüğü = bloktaki en küçük
    # dersin toplam kaydı (bütün blok öğrencileri o dersi de alıyor); bu sayı her dersin
    # şubelerine kayıtlarıyla orantılı dağıtılır. Tahmin kullanıldığında not düşülür.
    D["nb"], estimated = {}, []
    for b, courses in D["blocks"].items():
        lec = {c: D["lectures_of_course"].get(c, []) for c in courses}
        lec = {c: v for c, v in lec.items() if v}
        if any((b, s_) in D["nb_raw"] for v in lec.values() for s_ in v):
            for v in lec.values():
                for s_ in v:
                    D["nb"][(b, s_)] = D["nb_raw"].get((b, s_), 0)
        else:
            size = min(sum(D["enr"][s_] for s_ in v) for v in lec.values()) if lec else 0
            for v in lec.values():
                tot = sum(D["enr"][s_] for s_ in v)
                for s_ in v:
                    D["nb"][(b, s_)] = math.ceil(size * D["enr"][s_] / tot) if tot else 0
            estimated.append(f"{b} (~{size} öğrenci)")
        nolec = [c for c in courses if c not in lec]
        if nolec:
            print(f"UYARI - {b} bloğundaki {nolec} derslerinin lecture şubesi yok; "
                  f"blok kuralında bu dersler atlanır.")
    if estimated:
        print("NOT - block_enrollment verisi olmayan bloklar için blok büyüklüğü tahmin edildi:",
              ", ".join(estimated))
    warn_published_conflicts(D)
    warn_prereq_in_block(D)
    for c in sorted({D["course"][s_] for s_ in D["S"]}):
        types = {D["type"][s_] for s_ in D["S"] if D["course"][s_] == c}
        if "recitation" in types and "lab" in types:
            print(f"UYARI - {c} dersinin hem recitation'ı hem lab'ı var; veri kontrol edilmeli.")
    return D


def prerequisite_closure(pairs):
    """Ön koşul zincirlerini tamamlar: A->B ve B->C varsa A->C de eklenir.
    Sonuç: birbirinin (dolaylı) ön koşulu olan ders çiftleri, sırasız (frozenset)."""
    after = {}
    for pre, crs in pairs:
        after.setdefault(pre, set()).add(crs)
    closure = set()
    for start in list(after):
        stack, seen = list(after[start]), set()
        while stack:
            c = stack.pop()
            if c in seen or c == start:
                continue
            seen.add(c)
            closure.add(frozenset((start, c)))
            stack.extend(after.get(c, ()))
    return closure


def warn_prereq_in_block(D):
    """Bir ders ile ön koşulu aynı akademik blokta olamaz (aynı dönem birlikte
    alınmazlar). Böyle bir satır veri hatasıdır."""
    for b, courses in D["blocks"].items():
        cs = list(courses)
        for a in range(len(cs)):
            for c in cs[a + 1:]:
                if frozenset((cs[a], c)) in D["prereq_set"]:
                    print(f"UYARI - {b} bloğunda {cs[a]} ile {c} birbirinin ön koşulu; "
                          f"veri kontrol edilmeli.")


def instructor_rule_applies(D, s):
    """Kısıt (3) ve müsaitlik bu şubeye uygulanır mı? (3b açıksa her tür)"""
    return D["type"][s] == LECTURE or INSTR_ALL_TYPES


def warn_published_conflicts(D):
    """Yayınlanan programda aynı anda iki derste görünen hocaları listeler.
    Model bunlara izin vermez; bu satırlar veri düzeltmesi gerektirir:
    ya şubeler birleşik (tek şube yapılmalı) ya da hoca yanlış/eksik yazılmış."""
    busy, found = {}, set()
    for (s, k), (d, t, _) in D["pub"].items():
        if s not in D["type"] or k >= len(D["K"][s]) or not instructor_rule_applies(D, s):
            continue
        for i in D["instrs"][s]:
            for h in range(t, t + D["K"][s][k]):
                other = busy.get((i, d, h))
                if other is not None and other != s:
                    found.add((i, d, h, tuple(sorted((other, s)))))
                busy[(i, d, h)] = s
    if found:
        print("UYARI - yayınlanan programda aynı anda iki derste görünen hocalar "
              "(veri kontrol edilmeli; model buna izin vermez):")
        for i, d, h, pair in sorted(found):
            print(f"  {i}: {d} slot {h} -> {pair[0]} + {pair[1]}")


class Solution:
    """Çözücünün sonucu: sol.ok, sol.obj, sol.gap, sol[değişken] (değeri)."""

    def __init__(self, solver, status, values=None, obj=None, gap=None):
        self.solver, self.status = solver, status
        self.values, self.obj, self.gap = values, obj, gap

    @property
    def ok(self):
        return self.values is not None

    def __getitem__(self, var):
        return self.values(var)


class UnstartedSections(RuntimeError):
    """MAY_LEAVE_OUT açıkken: başlangıç önerisi eksik ve onarılamadı ya da model onarım için çok
    büyük; çağıran en az şubeyi dışarıda bırakan çözümü (LEAVE_OUT) arar."""


class InfeasibleProgram(ValueError, RuntimeError):
    """Sert kurallar birlikte sağlanamıyor (süre bitmesi ya da çözücü hatası değil)."""


class LeftOut(RuntimeError):
    """LEAVE_OUT açıkken: bütün şubeler yerleşemiyor; sections dışarıda kalırsa geri kalanı
    where'deki (şube, toplantı) -> (gün, slot, derslik) programıyla yerleşiyor. proven: daha
    azının dışarıda kalamayacağı kanıtlandı mı (yoksa süre bitti)."""

    def __init__(self, sections, where, proven=True):
        super().__init__(f"Dışarıda kalan şubeler: {', '.join(sections[:10])}")
        self.sections, self.where, self.proven = sections, where, proven


def solve(m, time_limit=None, start=None, pick=None, target=None):
    """Modeli HiGHS ile çözer.
    start: 1 yapılması önerilen değişken listeleri; kurallara uyan ilki kullanılır. pick verilirse (Neighbours) ve model tek parça
    çözülemeyecek kadar büyükse ya da kısa sürede çözülmezse, başlangıç programı küçük
    alt modellerle iyileştirilir (highs_mip.Search); target'a ulaşınca durur.
    Dönen Solution nesnesi: sol.ok, sol.obj, sol.gap, sol[var] (değişkenin değeri)."""
    limit = TIME_LIMIT if time_limit is None else time_limit
    if DEADLINE is not None:     # web sitesi: toplam süre sınırı (model kurma süresi dahil)
        limit = max(2.0, min(limit, DEADLINE - time.monotonic()))
    end = time.monotonic() + limit
    m.Params.MIPGap, m.Params.Threads = MIP_GAP, THREADS
    if not VERBOSE:
        m.Params.OutputFlag = 0
    small, search = m.NumNZs <= DIRECT_MAX, m.neighbourhoods() if pick else None
    tiny = m.NumNZs <= DIRECT_FIRST
    # Eksik ya da kuralları bozan bir öneri kullanılmaz (None).
    best = m.known = next((v for v in (search.complete(v.index for v in some) for some in start or []) if v is not None),
                          None) if pick else None
    if tiny or pick is None:
        m.Params.TimeLimit = limit if pick is None else max(2.0, 0.25 * limit)
        m.optimize()
        if pick is None or m.Status != GRB.TIME_LIMIT:
            return _outcome(m)
        best = m.solution if m.SolCount else best
    if best is None:
        return Solution("highs", GRB.TIME_LIMIT)
    left = end - time.monotonic()
    best = search.run(search.settle(np.array(best)), pick, 0.6 * left if small else left, target)
    obj, gap = search.value(best), None
    if small and end - time.monotonic() > 1 and (target is None or obj > target):      # kalan sürede bütün model: daha iyisi ya da kanıt
        m.known, m.Params.TimeLimit = best, end - time.monotonic()
        m.optimize()
        if m.SolCount and m.ObjVal <= obj + 1e-9:
            return _outcome(m)
    return Solution("highs", GRB.TIME_LIMIT, values=lambda v: best[v.index], obj=obj, gap=gap)


def _outcome(m):
    if m.SolCount == 0:
        return Solution("highs", m.Status)
    return Solution("highs", m.Status, values=lambda v: v.X, obj=m.ObjVal,
                    gap=_finite_gap(m.MIPGap) if m.IsMIP else 0.0)


class Neighbours:
    """Büyük modelde birlikte serbest bırakılacak şubeleri seçer: yeri olmayan şubeler ve
    onların yolunda duranlar; aynı hoca, ders, bölüm ya da blok; aynı saatte benzer derslikler."""

    def __init__(self, D, xkeys, x, out):
        self.D, self.dice = D, random.Random(SEED)
        self.xkeys, self.first = xkeys, x[xkeys[0]].index if xkeys else 0
        self.out = out if LEAVE_OUT else {}
        self.kin = {}      # hoca, ders, bölüm, blok -> şubeler
        subject = {c: str(c).split()[0] if str(c).split() else "" for c in D["course"].values()}
        for s in D["S"]:
            c = D["course"][s]
            for tag in [("i", i) for i in D["instrs"][s]] + [("c", c), ("p", subject[c])]:
                self.kin.setdefault(tag, []).append(s)
        for name, courses in [*D["blocks"].items(), *D["choices"], *((b, cs) for b, (cs, _) in D["soft_blocks"].items())]:
            self.kin[("b", name)] = [s for s in D["S"] if D["course"][s] in set(courses)]
        self.tags = {}
        for tag, members in self.kin.items():
            if len(members) > 1:
                for s in members:
                    self.tags.setdefault(s, []).append(tag)

    def __call__(self, v, size):
        D, dice = self.D, self.dice
        size = min(size, len(D["S"]))
        at = v[self.first:self.first + len(self.xkeys)]
        places, by_day = {}, {}
        for j in np.flatnonzero(at > 0.5).tolist():
            s, k, d, t, c = self.xkeys[j]
            places.setdefault(s, []).append((d, t, t + D["K"][s][k], c))
            by_day.setdefault(d, []).append((s, t, t + D["K"][s][k], c))
        gone = [s for s in self.out if v[self.out[s].index] > 0.5]
        first = dice.choice(gone) if gone and dice.random() < 0.8 else dice.choice(D["S"])
        free = {first}
        if gone:      # öteki yersiz şubelerden birkaçı da denenir
            free.update(dice.sample(gone, min(len(gone), size // 4)))
        if dice.random() < 0.6 and self.tags.get(first):
            pool = self.kin[dice.choice(self.tags[first])]
            free.update(dice.sample(pool, min(len(pool), max(2, size // 2))))
        rooms = set(D["compatible_classes"][first])
        while len(free) < size:      # bir günün birkaç saatinde uygun derslikleri kullananlar
            d, t = dice.choice(DAYS), dice.randrange(D["n_slots"])
            near = [s for s, a, b, c in by_day.get(d, ()) if a < t + 2 and t < b and c in rooms]
            if not near or dice.random() < 0.2:
                near = [dice.choice(D["S"])]
            free.update(dice.sample(near, min(len(near), size - len(free))))
        return free


def _finite_gap(gap):
    """Alt sınır yoksa (ör. süre kök LP bitmeden doldu) gap bilinmiyor: None."""
    return gap if math.isfinite(gap) and gap < 1e30 else None


# ---------------------------------------------------------------------------
# 3. STAGE 1: GÜN VE BAŞLANGIÇ SAATİ
# ---------------------------------------------------------------------------
def room_slots(c, t, length):
    """t'de başlayan toplantının c sınıfından bir dersliği tuttuğu slotlar (sonraki boşluk dahil)."""
    return range(t, t + length + (c[3][t + length - 1] if len(c) > 3 and c[3] else 0))


def open_class(D, c, d, hours):
    """c sınıfının derslikleri d günü bu saatlerin hepsinde açık mı?"""
    closed = D["closed_in"][c]
    return not closed or not any((d, h) in closed for h in hours)


def room_hours(D, rooms):
    """Dersliklerin haftalık açık slot sayısı."""
    return sum((d, h) not in D["C"] and (d, h) not in D["room_closed"][r]
               for r in rooms for d in DAYS for h in range(D["n_slots"]))


def meet(D, a, b, kind=None):
    """Bu iki şube aynı hafta yapılabiliyor mu? kind="hoca": hoca kuralı ikisine uygulanır mı?"""
    pair = frozenset((a, b))
    return pair not in D["never"] and not (kind == "hoca" and pair in D["pooled"])


def allowed_starts(D):
    """İzin verilen başlangıçlar A_sk: "olmaz" seçenekler için değişken hiç kurulmaz."""
    n, S, K = D["n_slots"], D["S"], D["K"]
    A = {}
    for s in S:
        for k, L in enumerate(K[s]):
            opts = []
            for d in DAYS:
                if (s, d) in D["not_held"]:                      # şube o gün hiç toplanmaz
                    continue
                for t in range(n - L + 1):                       # gün içine sığar (R7, R8)
                    hs = range(t, t + L)
                    if any((d, h) in D["C"] for h in hs):         # ortak etkinlik saati (R5)
                        continue
                    if any(h in D["breaks"] for h in hs[1:]):     # dersler arası boşluğu aşamaz
                        continue
                    if D["compatible_classes"][s] and not any(
                            open_class(D, c, d, hs) for c in D["compatible_classes"][s]):
                        continue                                   # uygun dersliklerin hepsi kapalı
                    if instructor_rule_applies(D, s) and any(
                            (i, d, h) in D["U"] for i in D["instrs"][s] for h in hs):
                        continue                                   # hoca müsait değil (R4, 3b)
                    if (s, k) in D["F"] and D["F"][(s, k)] != (d, t):
                        continue                                   # sabit saat (R6)
                    opts.append((d, t))
            A[(s, k)] = opts
    return A


def find_start(D):
    """Bütün şubeleri yerleştiren bir program arar: en az şubeyi dışarıda bırakan model (LEAVE_OUT)
    hiçbirini bırakmadan bitmelidir. Bulamazsa None; bulunamayacağı kanıtlanırsa InfeasibleProgram."""
    global LEAVE_OUT
    LEAVE_OUT = True
    try:
        solve_stage1(D)
    except LeftOut as best:
        if not best.sections:
            return best.where
        print(f"Başlangıç programı: {len(best.sections)} şube yerleşemedi"
              + (" ve hepsinin yerleşemeyeceği kanıtlandı." if best.proven else "."))
        if best.proven:
            raise InfeasibleProgram(str(best)) from None
    finally:
        LEAVE_OUT = False
    return None


def block_singles(D, courses):
    """Bloktaki her öğrencinin girmek zorunda olduğu şubeler: tek lecture şubeli derslerin
    lecture'ı ve (BLOCK_PRACTICE açıksa) bir dersin kendi türündeki TEK recitation/lab/
    discussion şubesi. Kural (4a) bunları birbirinden ayırır."""
    out = []
    for c in courses:
        lecs = D["lectures_of_course"].get(c, [])
        if len(lecs) == 1 and not D["gone"].get((c, LECTURE)):
            out.append(lecs[0])
        if BLOCK_PRACTICE:
            by_type = {}
            for s in D["S"]:
                if D["course"][s] == c and D["type"][s] != LECTURE:
                    by_type.setdefault(D["type"][s], []).append(s)
            out += [v[0] for t, v in by_type.items() if len(v) == 1 and not D["gone"].get((c, t))]
    return out


def choice_members(D, courses, some):
    """Seçim grubundaki dersler: her biri için lecture şubeleri ve uygulama şubeleri (some içinden)."""
    out = []
    for c in dict.fromkeys(courses):
        here = [s for s in D["S"] if s in some and D["course"][s] == c]
        both = [s for s in here if D["type"][s] == LECTURE], [s for s in here if D["type"][s] != LECTURE]
        if here:
            out.append(both)
    return out


def combination(D, courses, some, hours, budget=20_000):
    """Seçim grubunun her dersinden çakışmayan birer lecture ve uygulama şubesi; yoksa None."""
    options = []
    for lecs, labs in choice_members(D, courses, some):
        options.append([[a, b] for a in lecs for b in labs if D["linked"].get(b, a) == a] if lecs and labs else [[s] for s in lecs or labs])
    options.sort(key=len)
    clash = lambda a, b: meet(D, a, b) and hours[a] & hours[b]
    chosen, steps = [], 0

    def go(i):
        nonlocal steps
        if i == len(options):
            return True
        for bundle in options[i]:
            steps += 1
            if steps > budget:
                return False
            if len(bundle) > 1 and clash(*bundle) or any(clash(a, b) for a in chosen for b in bundle):
                continue
            chosen.extend(bundle)
            if go(i + 1):
                return True
            del chosen[-len(bundle):]
        return False

    return chosen if go(0) else None


def hours_of(D, start_of):
    hours = {}
    for (s, k), (_, _, d, t, _) in start_of.items():
        hours.setdefault(s, set()).update((d, h) for h in range(t, t + D["K"][s][k]))
    return hours


def seated(D, whole, start_of):
    """Koltuk kuralı (4b-c): bu programda blok öğrencileri öteki derste çakışmayan yeterli koltuk
    bulamayan şubeleri çıkarır (her çıkan şube başkalarının koltuğunu azaltabilir)."""
    hours, whole = hours_of(D, start_of), set(whole)
    while True:
        bad = set()
        for b, courses in D["blocks"].items():
            lec = {c: [s for s in D["lectures_of_course"].get(c, []) if s in whole] for c in courses}
            for P in courses:
                for Q in courses:
                    if P == Q or not lec[Q] or all(
                            len(D["lectures_of_course"].get(c, [])) + D["gone"].get((c, LECTURE), 0) <= 1 for c in (P, Q)):
                        continue
                    bad |= {a for a in lec[P] if sum(
                        D["nb"][(b, r)] for r in lec[Q] if not (hours[a] & hours[r] and meet(D, a, r))) < D["nb"][(b, a)]}
        if not bad:
            for b, courses in D["choices"]:      # çakışmasız seçim kalmadıysa bir ders gruptan çıkar
                if combination(D, courses, whole, hours) is None:
                    bad = set(sum(min(choice_members(D, courses, whole), key=lambda both: len(both[0] + both[1])), []))
                    whole -= bad
                    break
            else:
                return whole
            continue
        whole.discard(min(bad))


def pairs_together(m, here, counts, exempt, most, where):
    """counts içindeki çiftlerden kaçı aynı anda derste (here: şube -> derste mi, 0 ya da 1).

    Bir saatte N ders varsa çakışan çift sayısı N(N-1)/2'dir; tamsayı N'de bu sayı, k = 1, 2, ... için
    kN - k(k+1)/2 doğrularının en büyüğüdür. Böylece her çift için bir değişken yerine tek değişken yeter.
    Sayılmayacak çiftler (exempt) gerçekten birlikteyse düşülür; onlar çoksa çiftler tek tek sayılır.
    most: aynı anda en fazla kaç ders olabilir (derslik sayısı)."""
    if len(counts) <= 2 * len(exempt):
        single = []
        for i, j in counts:
            single.append(m.addVar(name=f"both[{i},{j}]{where}"))
            m.addConstr(single[-1] >= here[i] + here[j] - 1, name=f"both[{i},{j}]{where}")
        return gp.quicksum(single)
    total = gp.quicksum(here.values())
    if len(here) > 2:      # yalnızca satırları kısaltır
        hour = m.addVar(name="hour" + where)
        m.addConstr(hour >= total, name="hour" + where)
        total = hour
    pairs = m.addVar(name="pairs" + where)
    for k in range(1, min(len(here), most)):
        m.addConstr(pairs >= k * total - k * (k + 1) / 2, name="pairs" + where)
    if not exempt:
        return pairs
    apart = []      # 1: bu çift o saatte birlikte değil
    for i, j in exempt:
        apart.append(m.addVar(name=f"apart[{i},{j}]{where}"))
        m.addConstr(apart[-1] >= 1 - here[i], name="apart" + where)
        m.addConstr(apart[-1] >= 1 - here[j], name="apart" + where)
    counted = m.addVar(name="counted" + where)
    m.addConstr(counted >= pairs - len(exempt) + gp.quicksum(apart), name="counted" + where)
    return counted


def solve_stage1(D):
    n, w = D["n_slots"], D["w"]
    S, K = D["S"], D["K"]
    A = allowed_starts(D)

    def time_cost(s, k, d, t):
        L = K[s][k]
        c = 0.0
        if D["type"][s] == LECTURE:
            c += w["pref"] * sum(D["P"].get((i, d, h), 0)
                                 for i in D["instrs"][s] for h in range(t, t + L))
        elif t < MORNING_LIMIT:
            c += w["morning"]
        if KEEP_PUBLISHED and (s, k) in D["pub"] and D["pub"][(s, k)][:2] != (d, t):
            c += w["moved"]
        fh = D["FH"].get(D["faculty"][s], set())
        c += w["fac"] * sum(1 for h in range(t, t + L) if (d, h) in fh)
        return c

    def cost(s, k, d, t, c):
        # derslik sınıfı içinde kapasiteler eşit, bu yüzden boş koltuk-saat (R17)
        # artık Stage 1'de kesin olarak biliniyor; yayınlanan dersliğin sınıfından çıkmanın
        # bedeli (R19) de öyle (aynı sınıfın içinde derslik değiştirmek Stage 2'de cezalı)
        left = KEEP_PUBLISHED and (s, k) in D["pub"] and D["class_of"].get(D["pub"][(s, k)][2]) != c
        return time_cost(s, k, d, t) + w["empty"] * K[s][k] * (c[0] - D["enr"][s]) + w["room"] * left

    # Başlangıç önerisi: WARM_START ya da (re-plan modunda) yayınlanan program.
    hint = dict(WARM_START if WARM_START is not None else (D["pub"] if KEEP_PUBLISHED else {}))
    # Önerilen derslik, MAX_ROOM_CLASSES sınırı yüzünden seçenek dışı kalmasın: kalırsa öneri
    # eksik olur ve onu tamamlamak öteki şubeleri de gereksiz yere oynatır.
    for (s, k), where in [*hint.items(), *(D["pub"].items() if KEEP_PUBLISHED else ())]:
        c = D["class_of"].get(where[2]) if len(where) > 2 else None
        if s in K and c and c not in D["compatible_classes"][s] and c[0] >= D["enr"][s] and D["suits"](s, c[1]):
            D["compatible_classes"][s].append(c)

    if not LEAVE_OUT:
        precheck(D, A)

    global BUILD_SECONDS
    # x[s,k,d,t,c] = 1: şube s'nin k. toplantısı d günü t slotunda başlar ve
    # bütün süresi boyunca c derslik sınıfında yapılır (seçenek B)
    xkeys = [(s, k, d, t, c) for (s, k), opts in A.items() for (d, t) in opts
             for c in D["compatible_classes"][s]
             if D["held_class"].get((s, k), c) == c and open_class(D, c, d, range(t, t + K[s][k]))]
    by_sk = {}
    for key in xkeys:
        by_sk.setdefault(key[:2], []).append(key)

    # Model kurulmadan önce, çünkü tam dönemde kurulum uzun sürer.
    if ORDER:
        # Sert sıra kuralını (order_required) bozan öneriler atılır; o toplantıları çözücü yerleştirir.
        T_of = lambda d, t: DAYS.index(d) * n + t
        for c in D["order_req"] - D["order_exc"]:
            lecs = D["lectures_of_course"].get(c, [])
            for r in S:
                if D["course"][r] != c or D["type"][r] not in ("recitation", "lab"):
                    continue
                for k in range(len(K[r])):
                    if (r, k) in hint and not all(
                            any((l, j) in hint and T_of(*hint[(l, j)][:2]) + K[l][j] <= T_of(*hint[(r, k)][:2])
                                for j in range(len(K[l]))) for l in lecs):
                        del hint[(r, k)]
    # Öneriyi derslik sınıflarına dağıt: önce önerilen dersliğin sınıfı, sonra en küçük uygun
    # sınıf; (6') sınıf kapasitesini aşacak öneri atılır.
    # Sert kuralları (hoca, blok, ders-lab çakışması, aynı gün) bozan öneriler de atılır:
    # yayınlanan programlarda bunlar olabiliyor ve sabitlenmiş bir çakışma, başlangıç
    # programını tamamlamayı imkânsız kılar.
    single_in = {}
    for b, courses in D["blocks"].items():
        for s in block_singles(D, [c for c in courses if D["lectures_of_course"].get(c)]):
            single_in.setdefault(s, set()).add(b)
    start_of, used, busy, teaching = {}, {}, set(), {}
    at_hour, day_of = {}, {}      # (blok ya da ders, gün, slot) -> şubeler; (hoca, gün) -> [(şube, süre)]
    placed_at, related = {}, {}   # şube -> {toplantı: (gün, slot)}; şube -> sitenin kuralları
    for rule in D["relations"]:
        for s in rule[1:]:
            related.setdefault(s, []).append(rule)

    dropped = {}
    going = {}     # (hoca, gün) -> [(şube, ilk slot, son slot, yer)]: yerler arası yol süresi için

    def too_far(s, d, t, L, c):
        """Hocalarından biri bu yere, o günkü başka bir dersinden zamanında yetişemez mi?"""
        if not D["near"] or not instructor_rule_applies(D, s):
            return False
        return any(r != s and here != c[4] and meet(D, s, r) and (
                       (b, t) if b < t else (t + L - 1, a)) in D["near"].get((min(here, c[4]), max(here, c[4])), ())
                   for i in D["instrs"][s] for r, a, b, here in going.get((i, d), ()))

    def breaks_relation(s, k, d, t):
        """Sitenin adlandırılmış kuralları, yeri belli olan öteki şubelerle birlikte (model: 5w)."""
        for rule, a, b in related.get(s, ()):
            for j, (d2, t2) in placed_at.get(b if s == a else a, {}).items():
                (da, ta, la), (db, tb, lb) = (d, t, K[s][k]), (d2, t2, K[b if s == a else a][j])
                if s != a:
                    (da, ta, la), (db, tb, lb) = (db, tb, lb), (da, ta, la)
                if (rule == "apart" and da == db and ta < tb + lb and tb < ta + la
                        or rule == "different day" and da == db
                        or rule == "same day" and da != db
                        or rule == "same time" and (da, ta) != (db, tb)
                        or rule not in ("apart", "different day", "same day", "same time")
                        and DAYS.index(da) * n + ta + la > DAYS.index(db) * n + tb):
                    return True
        return False

    def too_long_a_day(s, k, d):
        for i in D["instrs"][s]:
            if i not in D["daily_max"] or not instructor_rule_applies(D, s):
                continue
            day = day_of.get((i, d), []) + [(s, D["lesson"][K[s][k]])]
            if any(sum(length for r, length in day if r == q or meet(D, r, q)) > D["daily_max"][i] for q, _ in day):
                return True
        return False

    def teacher_taken(s, i, d, h):
        others = teaching.get((i, d, h), ())
        return any(meet(D, s, r, "hoca") for r in others) or len(others) >= D["at_once"].get((D["course"][s], i), len(others) + 1)

    def taken(s, k, d, t):
        hours = range(t, t + K[s][k])
        why = None
        if any(("sec", s, d, h) in busy for h in hours) or (DIFF_DAYS and ("day", s, d) in busy):
            why = "aynı şube"
        elif instructor_rule_applies(D, s) and any(teacher_taken(s, i, d, h) for i in D["instrs"][s] for h in hours):
            why = "hoca"
        elif any(meet(D, s, r) for b in single_in.get(s, ()) for h in hours for r in at_hour.get(("blk", b, d, h), ())):
            why = "blok"
        elif COREQ and any(meet(D, s, r) for h in hours for r in at_hour.get(
                ("lec" if D["type"][s] != LECTURE else "prac", D["course"][s], d, h), ())):
            why = "lecture-lab"
        elif too_long_a_day(s, k, d):
            why = "günlük süre"
        elif breaks_relation(s, k, d, t):
            why = "site kuralı"
        if why:
            dropped[why] = dropped.get(why, 0) + 1
        return why is not None

    def take(s, k, d, t, c):
        if D["near"] and instructor_rule_applies(D, s):
            for i in D["instrs"][s]:
                going.setdefault((i, d), []).append((s, t, t + K[s][k] - 1, c[4]))
        busy.add(("day", s, d))
        placed_at.setdefault(s, {})[k] = (d, t)
        for i in D["daily_max"].keys() & set(D["instrs"][s]) if instructor_rule_applies(D, s) else ():
            day_of.setdefault((i, d), []).append((s, D["lesson"][K[s][k]]))
        for h in range(t, t + K[s][k]):
            busy.add(("sec", s, d, h))
            if instructor_rule_applies(D, s):
                for i in D["instrs"][s]:
                    teaching.setdefault((i, d, h), []).append(s)
            for b in single_in.get(s, ()):
                at_hour.setdefault(("blk", b, d, h), []).append(s)
            at_hour.setdefault(("lec" if D["type"][s] == LECTURE else "prac", D["course"][s], d, h), []).append(s)

    for (s, k), where in hint.items():
        if s not in K or k >= len(K[s]) or taken(s, k, *where[:2]):
            continue
        keys = [key for key in by_sk.get((s, k), []) if key[2:4] == tuple(where[:2])]
        room = where[2] if len(where) > 2 else None
        keys.sort(key=lambda key: key[4] != D["class_of"].get(room))
        for key in keys:
            _, _, d, t, c = key
            hours = [(c, d, h) for h in room_slots(c, t, K[s][k])]
            if all(used.get(ch, 0) < len(D["class_rooms"][c]) for ch in hours) and not too_far(s, d, t, K[s][k], c):
                for ch in hours:
                    used[ch] = used.get(ch, 0) + 1
                take(s, k, d, t, c)
                start_of[(s, k)] = key
                break
    if hint and not LEAVE_OUT:
        print(f"Başlangıç önerisi: {len(hint)} toplantıdan {len(start_of)} kullanıldı"
              + (" (kuralı bozdukları için atılanlar: "
                 + ", ".join(f"{k} {v}" for k, v in sorted(dropped.items())) + ")" if dropped else "") + ".")
    # Yeri olmayan şubeler için açgözlü bir tahmin (aynı kurallar, en az seçeneği olan önce, en ucuz
    # yer): komşuluk aramasının başladığı programda daha az şube dışarıda kalır.
    places = dict(start_of)
    if len(start_of) < len(A):
        for s in sorted(S, key=lambda s: min(len(by_sk.get((s, k), ())) for k in range(len(K[s])))):
            for k in range(len(K[s])):
                if (s, k) in places:
                    continue
                for key in sorted(by_sk.get((s, k), []), key=lambda key: cost(*key)):
                    _, _, d, t, c = key
                    hours = [(c, d, h) for h in room_slots(c, t, K[s][k])]
                    if (all(used.get(ch, 0) < len(D["class_rooms"][c]) for ch in hours)
                            and not too_far(s, d, t, K[s][k], c) and not taken(s, k, d, t)):
                        for ch in hours:
                            used[ch] = used.get(ch, 0) + 1
                        take(s, k, d, t, c)
                        places[(s, k)] = key
                        break
                else:
                    break
    if len(places) < len(A) and MAY_LEAVE_OUT and not LEAVE_OUT and not START_PROVEN and len(xkeys) >= REPAIR_MAX_VARS:
        # Tam dönemde onarım, süreyi bitirip sonuç vermiyor; doğrudan en az şube dışarıda bırakılır.
        raise UnstartedSections("Başlangıç programı eksik.")
    built_from = time.monotonic()
    m = gp.Model("stage1_times")
    x = {key: m.addVar(vtype=GRB.BINARY, name=("x", key), group=key[0]) for key in xkeys}

    # Yardımcı indeksler (her kısıtta bütün x'leri taramamak için)
    out = ({s: m.addVar(vtype=GRB.BINARY, name=("out", s), group=s) for s in S} if LEAVE_OUT
           else dict.fromkeys(S, 0))
    by_sd, occ, cls_occ = {}, {}, {}
    # z[s,k,d,t]: toplantı orada başlıyor mu (hangi sınıfta olursa olsun). Derslik dışındaki bütün
    # kurallar x'lerin toplamı yerine z'yi kullanır; matematiksel olarak aynı, ama çok daha küçük.
    in_class = {}
    for key in xkeys:
        in_class.setdefault(key[:4], []).append(x[key])
    z, by_st = {}, {}
    for key, options in in_class.items():
        z[key] = options[0]
        if len(options) > 1:
            z[key] = m.addVar(ub=1, name=("z", key), group=key[0])
            m.addConstr(z[key] == gp.quicksum(options), name=f"start[{key}]")
        s, k, d, t = key
        by_st.setdefault((s, k), []).append(key)
        by_sd.setdefault((s, d), []).append(z[key])
        for h in range(t, t + K[s][k]):
            occ.setdefault((s, d, h), []).append(z[key])
    # occ[s,d,h]: şube s, d/h'de derste mi (tek değişken; bir şubenin toplantıları üst üste binmez)
    for (s, d, h), options in occ.items():
        if len(options) > 1:
            here = m.addVar(ub=1, name=f"occ[{s},{d},{h}]", group=s)
            m.addConstr(here == gp.quicksum(options), name=f"selfoverlap[{s},{d},{h}]")
            occ[s, d, h] = [here]
    for key in xkeys:
        s, k, d, t, c = key
        # c sınıfında d/h'de kaç ders (ders arası boşluk isteyen dersliklerde boşluk dahil)
        for h in room_slots(c, t, K[s][k]):
            cls_occ.setdefault((c, d, h), []).append(x[key])

    def OCC(s, d, h):
        return gp.quicksum(occ.get((s, d, h), []))

    def keep_apart(secs, d, h, name, kind=None):
        """Bu şubelerden en fazla biri d/h'de derste (aynı hafta karşılaşmayan çiftler hariç)."""
        here = [s for s in secs if (s, d, h) in occ]
        if (D["never"] or D["pooled"]) and any(
                not meet(D, a, b, kind) for i, a in enumerate(here) for b in here[i + 1:]):
            groups = [(a, b) for i, a in enumerate(here) for b in here[i + 1:] if meet(D, a, b, kind)]
        else:
            groups = [here]
        for i, group in enumerate(groups):
            terms = [v for s in group for v in occ[(s, d, h)]]
            if len(terms) > 1:
                m.addConstr(gp.quicksum(terms) <= 1, name=name + (f"#{i}" if i else ""))

    # (1) Her toplantı tam olarak bir kez yerleşir (R1) - SERT, istisnasız
    for (s, k) in A:
        m.addConstr(gp.quicksum(z[key] for key in by_st.get((s, k), [])) == 1 - out[s],
                    name=f"place[{s},{k}]")

    # (2) Toplantılar farklı günlerde [TEAM]
    if DIFF_DAYS:
        for (s, d), terms in by_sd.items():
            if len(K[s]) > 1 and len(terms) > 1:
                m.addConstr(gp.quicksum(terms) <= 1, name=f"diffday[{s},{d}]")

    # (2b) Bir şubenin toplantıları en fazla G gün arayla [TEAM]
    if MAX_GAP is not None:
        day_idx = {d: i for i, d in enumerate(DAYS)}
        for s in S:
            if len(K[s]) < 2:
                continue
            dayexpr = {k: gp.quicksum(day_idx[key[2]] * z[key] for key in by_st.get((s, k), []))
                       for k in range(len(K[s]))}
            for k in range(len(K[s])):
                for k2 in range(k + 1, len(K[s])):
                    m.addConstr(dayexpr[k] - dayexpr[k2] <= MAX_GAP, name=f"gapA[{s},{k},{k2}]")
                    m.addConstr(dayexpr[k2] - dayexpr[k] <= MAX_GAP, name=f"gapB[{s},{k},{k2}]")

    # (3) Bir hoca aynı anda tek derste (R3) - istisnasız (belgedeki I_ex yok)
    # (3b) INSTR_ALL_TYPES açıksa recitation/lab/discussion hocaları da dahil
    lec_of = {}
    for s in S:
        if instructor_rule_applies(D, s):
            for i in D["instrs"][s]:
                lec_of.setdefault(i, []).append(s)
    by_skd = {}
    if D["daily_max"] or D["relations"]:
        for key in z:
            by_skd.setdefault(key[:3], []).append(z[key])
    for i, secs in lec_of.items():
        if len(secs) < 2 and i not in D["daily_max"]:
            continue
        for d in DAYS:
            for h in range(n):
                keep_apart(secs, d, h, f"instr[{i},{d},{h}]", "hoca")
            if i in D["daily_max"]:      # web sitesi: hocanın günlük ders süresi sınırı
                most = D["daily_max"][i]
                taught = {s: gp.quicksum(D["lesson"][K[s][k]] * v for k in range(len(K[s])) for v in by_skd.get((s, k, d), []))
                          for s in secs}
                if all(meet(D, a, b) for j, a in enumerate(secs) for b in secs[j + 1:]):
                    m.addConstr(gp.quicksum(taught.values()) <= most, name=f"daily[{i},{d}]")
                    continue
                for s in secs:      # yarım dönemlik şubeler: yalnızca s ile aynı hafta yapılanlar sayılır
                    others = [r for r in secs if r != s and meet(D, r, s)]
                    slack = sum(D["lesson"][length] for r in others for length in K[r])
                    here = gp.quicksum(v for k in range(len(K[s])) for v in by_skd.get((s, k, d), []))
                    m.addConstr(taught[s] + gp.quicksum(taught[r] for r in others) <= most + slack * (1 - here),
                                name=f"daily[{i},{d},{s}]")

    # (3c) Yerleşke ve binalar arası yol (web sitesi): bir hocanın iki dersi arasında yol süresi kadar
    # ara yoksa ikisi farklı yerde olamaz. İkisi de o günün aynı haftasında yapılan dersler için.
    if D["near"]:
        there = {}      # (hoca, gün, slot, yer) -> [(şube, x)]
        busy_staff = {i: secs for i, secs in lec_of.items() if len(secs) > 1}
        for key in xkeys:
            s, k, d, t, c = key
            for i in D["instrs"][s]:
                if s in busy_staff.get(i, ()):
                    for h in range(t, t + K[s][k]):
                        there.setdefault((i, d, h, c[4]), []).append((s, x[key]))
        for i, secs in busy_staff.items():
            alone = all(meet(D, a, b, "hoca") for j, a in enumerate(secs) for b in secs[j + 1:]) and not any(
                i == person for _, person in D["at_once"])
            for (p, q), pairs in D["near"].items():
                for d in DAYS:
                    for h1, h2 in pairs:
                        for one, two in ((p, q), (q, p)):
                            first, then = there.get((i, d, h1, one)), there.get((i, d, h2, two))
                            if not first or not then or len({s for s, _ in first + then}) < 2:
                                continue
                            name = f"travel[{i},{d},{h1},{h2},{one}]"
                            if alone:      # aynı anda tek derste olduğu için toplamlar en çok 1'dir
                                m.addConstr(gp.quicksum(v for _, v in first + then) <= 1, name=name)
                                continue
                            for a in dict.fromkeys(s for s, _ in first):
                                for b in dict.fromkeys(s for s, _ in then):
                                    if a != b and meet(D, a, b):
                                        m.addConstr(gp.quicksum([v for s, v in first if s == a] + [v for s, v in then if s == b]) <= 1,
                                                    name=name + f"[{a},{b}]")

    for (crs, i), most in D["at_once"].items():      # web sitesi: ortak verilen paralel lecture sayısı
        secs = [s for s in D["lectures_of_course"].get(crs, []) if i in D["instrs"][s]]
        for d in DAYS:
            for h in range(n):
                here = [s for s in secs if (s, d, h) in occ]
                if len(here) <= most:
                    continue
                if all(meet(D, a, b) for j, a in enumerate(here) for b in here[j + 1:]):
                    m.addConstr(gp.quicksum(OCC(s, d, h) for s in here) <= most, name=f"atonce[{crs},{i},{d},{h}]")
                    continue
                for s in here:       # yarım dönemlik şubeler: yalnızca s ile aynı hafta yapılanlar sayılır
                    m.addConstr(gp.quicksum(OCC(r, d, h) for r in here if r == s or meet(D, r, s))
                                <= most + len(here) * (1 - OCC(s, d, h)), name=f"atonce[{crs},{i},{d},{h},{s}]")

    # (4) Akademik bloklar (R2). Blok öğrencisi bloktaki her dersten bir lecture şubesi alır.
    wb = {}

    def clash_var(a, r):
        if not meet(D, a, r):
            return 0
        key = (a, r) if a < r else (r, a)
        if key not in wb:
            # Tamsayı olması gerekmez: x'ler tamsayıyken en küçük uygun değeri zaten 0 ya da 1'dir.
            wb[key] = m.addVar(ub=1, name=f"w[{key[0]},{key[1]}]")
            for d in DAYS:
                for h in range(n):
                    if (a, d, h) in occ and (r, d, h) in occ:
                        m.addConstr(OCC(a, d, h) + OCC(r, d, h) - wb[key] <= 1,
                                    name=f"clash[{key[0]},{key[1]},{d},{h}]")
        return wb[key]

    for b, courses in D["blocks"].items():
        # lecture şubesi olmayan dersler blok kuralına girmez (load_data uyarı yazar)
        courses = [c for c in courses if D["lectures_of_course"].get(c)]
        lec = {c: D["lectures_of_course"][c] for c in courses}
        single = block_singles(D, courses)
        # (4a) Bloktaki her öğrencinin girmek zorunda olduğu şubeler çakışmaz
        for d in DAYS:
            for h in range(n):
                keep_apart(single, d, h, f"block[{b},{d},{h}]")

        # (4b-c) Koltuk uyumu - SERT [EKİP KARARI; belgedeki eski (4b)'nin yerine, (4c) dahil]
        # En az biri çok şubeli olan her ders çifti (A, B) için: A'nın her şubesindeki blok
        # öğrencileri, B'nin kendileriyle ÇAKIŞMAYAN şubelerinde yeterli koltuk bulmalı.
        # w[a,r] = 1 ise a ile r bir saatte çakışıyor; nb = bloğun o şubedeki öğrenci sayısı.
        for x1 in range(len(courses)):
            for x2 in range(x1 + 1, len(courses)):
                A_, B_ = courses[x1], courses[x2]
                if len(lec[A_]) + D["gone"].get((A_, LECTURE), 0) <= 1 and \
                        len(lec[B_]) + D["gone"].get((B_, LECTURE), 0) <= 1:
                    continue                                   # (4a) zaten kapsıyor
                for (P, Q) in [(A_, B_), (B_, A_)]:
                    held = 1        # Q'nun bütün şubeleri dışarıdaysa (0) ders bloktan çıkar
                    if LEAVE_OUT:
                        held = m.addVar(lb=0, ub=1, name=f"held[{b},{P},{Q}]")
                        for r in lec[Q]:
                            m.addConstr(held >= 1 - out[r], name=f"held[{b},{P},{Q},{r}]")
                    for a in lec[P]:
                        free = {}
                        for r in lec[Q]:
                            free[r] = 1 - clash_var(a, r)
                            if LEAVE_OUT:      # dışarıda kalan şubenin koltuğu yoktur
                                lost = m.addVar(lb=0, ub=1, name=f"lost[{b},{a},{r}]")
                                m.addConstr(lost >= 1 - free[r], name=f"lostA[{b},{a},{r}]")
                                m.addConstr(lost >= 0 + out[r], name=f"lostB[{b},{a},{r}]")
                                free[r] = 1 - lost
                        m.addConstr(
                            gp.quicksum(D["nb"][(b, r)] * free[r] for r in lec[Q])
                            >= D["nb"][(b, a)] * (held - out[a]), name=f"seats[{b},{a},{Q}]")

    # (4d) Seçim grupları (web sitesi): öğrenci her dersten bir lecture ve varsa bir uygulama şubesini
    # çakışmadan alabilmeli. y[b,s] = 1: bu çakışmasız seçimdeki şube.
    y = {}
    for b, courses in D["choices"]:
        members = choice_members(D, courses, set(S))
        if len(members) < 2:
            continue
        for lecs, labs in members:
            for kind in (lecs, labs):
                for s in kind:
                    y[b, s] = m.addVar(vtype=GRB.BINARY, name=("y", (b, s)), group=s)
                for s in kind if LEAVE_OUT else kind[:1]:      # hepsi dışarıdaysa ders gruptan çıkar
                    m.addConstr(gp.quicksum(y[b, q] for q in kind) >= 1 - out[s], name=f"choice[{b},{s}]")
                for s in kind if LEAVE_OUT else ():
                    m.addConstr(y[b, s] <= 1 - out[s], name=f"choice[{b},{s},out]")
            for s in labs if lecs else ():
                if s in D["linked"]:
                    m.addConstr(y[b, s] <= y.get((b, D["linked"][s]), 0), name=f"choice[{b},{s},linked]")
        for i, one in enumerate(members):
            for two in members[i + 1:]:
                for a in one[0] + one[1]:
                    for r in two[0] + two[1]:
                        if meet(D, a, r):
                            m.addConstr(y[b, a] + y[b, r] + clash_var(a, r) <= 2, name=f"choice[{b},{a},{r}]")

    # (5) Recitation/lab/discussion kendi dersinin HİÇBİR lecture şubesiyle çakışmaz
    # [EKİP KARARI: çok lecture'lı dersler de dahil]. Böylece her lecture şubesinin
    # öğrencisi her recitation/lab şubesine gidebilir.
    if COREQ:
        for c, lecs in D["lectures_of_course"].items():
            for l in lecs:
                for r in S:
                    if D["course"][r] == c and D["type"][r] != LECTURE and meet(D, r, l):
                        for d in DAYS:
                            for h in range(n):
                                if (r, d, h) in occ and (l, d, h) in occ:
                                    m.addConstr(OCC(r, d, h) + OCC(l, d, h) <= 1,
                                                name=f"coreq[{r},{l},{d},{h}]")

    # (5w) Web sitesinin adlandırılmış kuralları ve blok politikaları; boşsa hiçbir şey eklenmez.
    for (rule, a, b) in D["relations"]:
        pairs = [(k, j) for k in range(len(K[a])) for j in range(len(K[b]))]
        name = f"{rule}[{a},{b}"
        if rule == "apart":
            for d in DAYS:
                for h in range(n):
                    if (a, d, h) in occ and (b, d, h) in occ:
                        m.addConstr(OCC(a, d, h) + OCC(b, d, h) <= 1, name=f"{name},{d},{h}]")
        elif rule in ("different day", "same day"):
            for (k, j) in pairs:
                for d in DAYS:
                    left, right = (gp.quicksum(by_skd.get(key, [])) for key in ((a, k, d), (b, j, d)))
                    if rule == "different day":
                        m.addConstr(left + right <= 1, name=f"{name},{k},{j},{d}]")
                    else:
                        m.addConstr(left <= right + out[b], name=f"{name},{k},{j},{d}]")
        else:
            at = {}      # (şube, toplantı) -> başlangıç (gün, slot) -> değişkenler
            for s in (a, b):
                for k in range(len(K[s])):
                    for key in by_st.get((s, k), []):
                        at.setdefault((s, k), {}).setdefault(key[2:4], []).append(z[key])
            for (k, j) in pairs:
                left, right = at.get((a, k), {}), at.get((b, j), {})
                if rule == "same time":
                    for where in left:
                        m.addConstr(gp.quicksum(left[where]) <= gp.quicksum(right.get(where, [])) + out[b],
                                    name=f"{name},{k},{j},{where[0]},{where[1]}]")
                else:    # "order": a'nın toplantısı b'ninki başlamadan biter
                    for (d, t) in left:
                        end = DAYS.index(d) * n + t + K[a][k]
                        early = [v for (d2, t2), vs in right.items() if DAYS.index(d2) * n + t2 < end for v in vs]
                        m.addConstr(gp.quicksum(left[d, t]) + gp.quicksum(early) <= 1, name=f"{name},{k},{j},{d},{t}]")

    extra_obj = gp.LinExpr()

    # (5b) Ders ile ön koşulu (zincir dahil) aynı saatte olabilir: ödül YOK, sadece
    # çakışma cezalarından (5d) muaf. Model onları aynı saate çekmez; aynı saatte
    # olmaları ancak başka bir faydası varsa seçilir. [EKİP KARARI]
    prereq_set = D["prereq_set"] if PREREQ else set()

    # (5d) Aynı ön ekli (aynı bölüm kodlu) farklı dersler aynı saatte olmasın (soft, ceza)
    # [EKİP KARARI]. Ön koşul çiftleri hariç (5b: muaf).
    if SAME_CODE:
        by_subject = {}
        for s in S:
            if D["type"][s] == LECTURE:
                by_subject.setdefault(str(D["course"][s]).split()[0], []).append(s)
        for subj, secs in by_subject.items():
            exempt, counts = [], []
            for a, i in enumerate(secs):
                for j in secs[a + 1:]:
                    ci, cj = D["course"][i], D["course"][j]
                    (exempt if ci == cj or frozenset((ci, cj)) in prereq_set else counts).append((i, j))
            for d in DAYS:
                for h in range(n):
                    here = {s: OCC(s, d, h) for s in secs if (s, d, h) in occ}
                    both = lambda pairs: [(i, j) for i, j in pairs if i in here and j in here]
                    extra_obj += w["samecode"] * pairs_together(m, here, both(counts), both(exempt), len(D["rooms"]), f"[{subj},{d},{h}]")

    # Yumuşak bloklar (soft_blocks): (4a) ile aynı şubeler, ama çakışma yasak değil;
    # o saatteki her FAZLA zorunlu şube weight/100 x w["soft_block"] ile cezalı.
    for b, (courses, weight) in D["soft_blocks"].items():
        if weight <= 0:
            continue
        single = block_singles(D, [c for c in courses if D["lectures_of_course"].get(c)])
        for d in DAYS:
            for h in range(n):
                terms = [v for s in single for v in occ.get((s, d, h), [])]
                if len(terms) > 1:
                    v = m.addVar(lb=0, name=f"sb[{b},{d},{h}]")
                    m.addConstr(v >= gp.quicksum(terms) - 1)
                    extra_obj += w["soft_block"] * weight / 100 * v

    # (5e) Aynı dersin şubeleri farklı saatlerde olsun (soft, ceza) [EKİP KARARI]
    # Bir şubeyi alamayan öğrencinin başka bir saatte alternatifi olsun diye.
    # Gruplar: (ders, tür) -> örn. CS 201'in lecture'ları, MATH 201'in recitation'ları.
    # e[grup,d,h] >= (o saatteki şube sayısı) - 1 : her FAZLA şube cezalı.
    e = {}
    if SPREAD_SECTIONS:
        groups = {}
        for s in S:
            groups.setdefault((D["course"][s], D["type"][s]), []).append(s)
        for (crs, typ), secs in groups.items():
            if len(secs) < 2:
                continue
            weight = w["spread_lec"] if typ == LECTURE else w["spread_other"]
            for d in DAYS:
                for h in range(n):
                    terms = [v for s in secs for v in occ.get((s, d, h), [])]
                    if len(terms) > 1:
                        v = m.addVar(lb=0, name=f"e[{crs},{typ},{d},{h}]")
                        m.addConstr(v >= gp.quicksum(terms) - 1)
                        e[(crs, typ, d, h)] = v
                        extra_obj += weight * v

    # (5c) Önce teori, sonra uygulama [EKİP KARARI]. Haftayı tek bir zaman çizgisi
    # sayıyoruz: tau(gün, slot) = gün_sırası * n + slot. Bir recitation/lab toplantısı
    # tau anında başlıyorsa, o derse ait her lecture şubesinin en az bir toplantısı
    # tau'dan ÖNCE BİTMİŞ olmalı (aynı günün ilerleyen saatleri de geçerli).
    #   bitmis[l](tau) = l'nin tau'ya kadar biten toplantı sayısı
    #   g[r,l] >= x[r başlar tau'da] - bitmis[l](tau)   ->   g = 1 ise sıra bozuk
    # Normal derslerde g cezalı (soft); order_required listesindeki derslerde g = 0 (sert).
    g = {}
    if ORDER:
        tau = lambda d, t: DAYS.index(d) * n + t
        horizon = len(DAYS) * n

        # done[l][T] = l'nin T anına kadar biten toplantı sayısı. Her T için bütün x'leri
        # yeniden toplamak yerine birikimli bir zincirle tanımlanır:
        #   done[l][T] = done[l][T-1] + (tam T anında biten seçenekler)
        # Matematiksel olarak eski "finished_by" toplamıyla aynıdır, ama her x yalnızca
        # bir kısıtta yer alır; büyük veride (ör. veri_s1.0) model yüz milyonlarca sıfır
        # olmayan katsayıdan kurtulur ve belleğe sığar.
        done = {}

        def finished(l):
            if l not in done:
                ends = {}
                for k in range(len(K[l])):
                    for key in by_st.get((l, k), []):
                        ends.setdefault(tau(key[2], key[3]) + K[l][k], []).append(z[key])
                chain = [m.addVar(name=f"done[{l}][{T}]", group=l) for T in range(horizon + 1)]
                m.addConstr(chain[0] == gp.quicksum(ends.get(0, [])), name=f"done[{l},0]")
                for T in range(1, horizon + 1):
                    m.addConstr(chain[T] == chain[T - 1] + gp.quicksum(ends.get(T, [])),
                                name=f"done[{l},{T}]")
                done[l] = chain
            return done[l]

        for c, lecs in D["lectures_of_course"].items():
            if c in D["order_exc"]:
                continue
            practice = [s for s in S if D["course"][s] == c and D["type"][s] in ("recitation", "lab")]
            hard = c in D["order_req"]
            for r in practice:
                # r'nin T anında başlayan toplantısı (en fazla bir tane: toplantılar üst üste binmez)
                starts_at = {}
                for k in range(len(K[r])):
                    for key in by_st.get((r, k), []):
                        starts_at.setdefault(tau(key[2], key[3]), []).append(z[key])
                for l in lecs:
                    if not hard:
                        g[(r, l)] = m.addVar(lb=0, name=f"g[{r},{l}]")
                    fin = finished(l)
                    for T, terms in starts_at.items():
                        if hard:
                            m.addConstr(gp.quicksum(terms) <= fin[T] + out[l], name=f"orderHard[{r},{l},{T}]")
                        else:
                            m.addConstr(g[(r, l)] >= gp.quicksum(terms) - fin[T], name=f"order[{r},{l},{T}]")
        extra_obj += w["order"] * gp.quicksum(g.values())

    # (6') Derslik sınıfı kapasitesi (R9, R10) - eski (6)'nın yerine, seçenek B.
    # Her gün, her saat, c sınıfındaki ders sayısı o sınıftaki derslik sayısını geçmez.
    # Bir sınıftaki derslikler birbirinin yerine geçebildiği ve her toplantı bütün
    # süresince aynı sınıfta kaldığı için bu koşul Stage 2'nin başarısını GARANTİ eder.
    for (c, d, h), terms in cls_occ.items():
        n_rooms = len(D["class_rooms"][c])
        if len(terms) > n_rooms:
            m.addConstr(gp.quicksum(terms) <= n_rooms, name=f"class[{c},{d},{h}]")

    # Amaç: her (başlangıç, sınıf) seçeneğinin maliyeti + soft kurallar (hepsi ceza)
    m.setObjective(gp.quicksum(cost(*key) * x[key] for key in xkeys)
                   + extra_obj, GRB.MINIMIZE)
    pick = Neighbours(D, xkeys, x, out)

    def begin(some, where):
        """Bu şubeler where'deki yerlerinde, ötekiler dışarıda: 1 olan değişkenler."""
        hours = hours_of(D, where)
        chosen = [y[b, s] for b, courses in D["choices"] for s in combination(D, courses, some, hours) or [] if (b, s) in y]
        return [x[key] for key in where.values() if key[0] in some] + [out[s] for s in S if s not in some] + chosen
    if LEAVE_OUT:
        for s in D["stay"] & set(S):
            out[s].UB = 0
        # Sabit saatli ve yayınlanmış şubeler daha değerli: önce ötekiler dışarıda kalır.
        locked, known_ = {s for s, _ in D["F"]}, {s for s, _ in D["pub"]}
        # Eşitlikte başlangıç programına en yakın olan seçilir; yoksa birkaç şube için bütün dönem
        # baştan karılır ve asıl çözüme bunu düzeltecek süre kalmaz. Yer değiştirmelerin toplamı
        # 0,4'ü geçmez, yani hiçbir şubenin dışarıda kalmasına değmez (ağırlıklar 0,5'in katı).
        near = 0.4 / max(1, len(start_of))
        m.setObjective(gp.quicksum((1 + 0.5 * (s in known_) + (s in locked)) * out[s] for s in S)
                       + near * gp.quicksum(1 - x[key] for key in start_of.values()), GRB.MINIMIZE)
        # Yarım önerilen şubeler dışarıda başlar: böylece başlangıç programı tamdır ve çözücü
        # süre yetmese de en azından onu geri verir. Asıl çözüme de süre kalmalı.
        whole = {s for s in S if all((s, k) in start_of for k in range(len(K[s])))}
        more = seated(D, {s for s in S if all((s, k) in places for k in range(len(K[s])))}, places)
        start_vars = [begin(more, places), begin(seated(D, whole, start_of), start_of)]      # ilki sert bir kuralı bozarsa ikincisi
        BUILD_SECONDS = time.monotonic() - built_from
        sol = solve(m, start=start_vars, pick=pick, target=0.4,
                    time_limit=0.5 * TIME_LIMIT if DEADLINE is None else 0.4 * (DEADLINE - time.monotonic()))
        if sol.status not in (GRB.OPTIMAL, GRB.INFEASIBLE, GRB.INF_OR_UNBD):
            # Çözücü başlangıcı okumaya bile vakit bulamadı ya da süre bitince elinde çok daha kötü bir
            # program kaldı; koltuk kuralını bozan şubeler çıkarılınca başlangıç kurallara uyan bir programdır.
            whole = seated(D, whole, start_of)
            missing = lambda some: sum(1 + 0.5 * (s in known_) + (s in locked) for s in some)
            if D["stay"] & set(S) <= whole and (
                    not sol.ok or missing(set(S) - whole) < missing(s for s in S if sol[out[s]] > 0.5)):
                chosen = {x[key].index for key in start_of.values() if key[0] in whole} | {out[s].index for s in S if s not in whole}
                sol = Solution(sol.solver, sol.status, values=lambda v: 1.0 if v.index in chosen else 0.0)
        if not sol.ok:
            explain_failure(m, "Stage 1", sol)
        raise LeftOut([s for s in S if sol[out[s]] > 0.5],
                      {key[:2]: (key[2], key[3], D["class_rooms"][key[4]][0]) for key in xkeys if sol[x[key]] > 0.5},
                      # alt sınır, bir şube eksiğinin (en az 0,5) mümkün olmadığını gösteriyorsa kanıtlıdır
                      proven=sol.gap is not None and sol.obj * sol.gap < 0.5 - 0.4)
    sol = Solution("highs", GRB.TIME_LIMIT)
    whole = len(places) == len(A)
    if whole or m.NumNZs <= DIRECT_FIRST:
        sol = solve(m, start=[begin(set(S), places)] if whole else None, pick=pick)
    if not sol.ok and sol.status == GRB.TIME_LIMIT and START_PROVEN and len(start_of) == len(A):
        # Süre, zaten kurallara uyan başlangıç programını iyileştirmeye yetmedi: o program geçerlidir.
        given = {x[key].index for key in start_of.values()}
        sol = Solution("highs", GRB.TIME_LIMIT, values=lambda v: float(v.index in given))
    if not sol.ok and sol.status == GRB.TIME_LIMIT:
        if MAY_LEAVE_OUT:
            raise UnstartedSections("Başlangıç programı tamamlanamadı.")
        found = find_start(D)
        if found:
            found = {sk: (*sk, *where[:2], D["class_of"][where[2]]) for sk, where in found.items()}
            sol = solve(m, start=[begin(set(S), found)], pick=pick)
    if not sol.ok:
        explain_failure(m, "Stage 1", sol)

    start, cls = {}, {}
    for key in xkeys:
        if sol[x[key]] > 0.5:
            s, k, d, t, c = key
            start[(s, k)] = (d, t)
            cls[(s, k)] = c
    missing = [sk for sk in A if sk not in start]
    if missing:      # (1) sağlandıysa olmaz; olursa çözücü/kod hatasıdır
        raise RuntimeError(f"Stage 1 çözümünde yerleşmeyen toplantılar var: {missing[:10]}")
    D["stage1_gap"] = sol.gap
    gap = "bilinmiyor" if sol.gap is None else f"{100 * sol.gap:.2f}%"
    obj = "bilinmiyor" if sol.obj is None else f"{sol.obj:.2f}"
    print(f"\nStage 1 amaç değeri: {obj}   (gap: {gap}, {sol.solver})")
    return start, cls, sol.obj


# ---------------------------------------------------------------------------
# 4. STAGE 2: DERSLİK (her gün ve her derslik sınıfı ayrı)
# ---------------------------------------------------------------------------
def solve_stage2(D, start, cls):
    """Stage 1 her toplantıya bir derslik sınıfı verdi. Burada o sınıfın içinden
    somut derslik seçilir. (6') sayesinde her zaman çözüm vardır."""
    w, K = D["w"], D["K"]
    room_of, total_obj = {}, 0.0

    for d in DAYS:
        M = [(s, k, t) for (s, k), (dd, t) in start.items() if dd == d]
        if not M:
            continue
        m = gp.Model(f"stage2_{d}")
        m.Params.OutputFlag = 0

        # y sadece Stage 1'in seçtiği sınıftaki derslikler için kurulur
        ykeys = [(s, k, r) for (s, k, t) in M for r in D["class_rooms"][cls[(s, k)]]]
        y = m.addVars(ykeys, vtype=GRB.BINARY, name="y")

        # (7) Her toplantıya tam olarak bir derslik - SERT
        for (s, k, t) in M:
            m.addConstr(gp.quicksum(y[s, k, r] for r in D["class_rooms"][cls[(s, k)]]) == 1,
                        name=f"room[{s},{k}]")
        # (8) Bir derslikte aynı anda tek toplantı
        for r in D["rooms"]:
            for h in range(D["n_slots"]):
                terms = [y[s, k, r] for (s, k, t) in M
                         if h in room_slots(D["class_of"][r], t, K[s][k]) and (s, k, r) in y]
                if len(terms) > 1:
                    m.addConstr(gp.quicksum(terms) <= 1)

        def rcost(s, k, r):
            # boş koltuk cezası Stage 1'e taşındı (sınıf içinde kapasiteler eşit)
            # yayınlanan derslik başka sınıftaysa bedeli Stage 1'de sayıldı
            if KEEP_PUBLISHED and (s, k) in D["pub"] and D["pub"][(s, k)][2] != r \
                    and D["class_of"].get(D["pub"][(s, k)][2]) == cls[(s, k)]:
                return w["room"]                                       # derslik değişti (R19)
            return 0.0

        m.setObjective(gp.quicksum(rcost(s, k, r) * y[s, k, r] for (s, k, r) in ykeys),
                       GRB.MINIMIZE)
        sol = solve(m)
        if not sol.ok:      # (6') sayesinde olmaması gerekir; olursa kod hatasıdır
            explain_failure(m, f"Stage 2 ({d})", sol)
        total_obj += sol.obj
        for (s, k, r) in ykeys:
            if sol[y[s, k, r]] > 0.5:
                room_of[(s, k)] = r

    print(f"Stage 2 amaç değeri (günlerin toplamı): {total_obj:.2f}")
    return room_of, total_obj


# ---------------------------------------------------------------------------
# TEŞHİS: çözmeden önce veri kontrolü ve çözümsüzlüğün sebebi
# ---------------------------------------------------------------------------
def precheck(D, A):
    """Model kurulmadan önce, tek başına imkânsız olan şubeleri bulur."""
    problems = []
    for s in D["S"]:
        if not D["compatible_classes"][s]:
            need = "derslik" if D["req"][s] == "none" else f"'{D['req'][s]}' dersliği"
            problems.append(f"{s}: {D['enr'][s]} kişi için yeterince büyük {need} yok")
    for (s, k), opts in A.items():
        if not opts:
            problems.append(f"{s} {k + 1}. toplantı ({D['K'][s][k]} saat): hiçbir gün/saate "
                            f"konamıyor (hoca müsaitliği, ortak saat veya sabit saat çelişkisi)")
    # Bir hocanın toplam ders saati, müsait olduğu saatlerden fazla olamaz (kısıt 3/3b)
    need = {}
    for s in D["S"]:
        if instructor_rule_applies(D, s):
            for i in D["instrs"][s]:
                need[i] = need.get(i, 0) + sum(D["K"][s])
    shared = {s for pair in D["never"] | D["pooled"] for s in pair}   # aynı saati paylaşabilen şubeler
    for i, total in sorted(need.items()):
        if shared and any(i in D["instrs"].get(s, ()) for s in shared):
            continue
        free = sum(1 for d in DAYS for h in range(D["n_slots"])
                   if (d, h) not in D["C"] and (i, d, h) not in D["U"])
        if total > free:
            problems.append(f"{i}: {total} saat ders verecek ama yalnızca {free} saat müsait "
                            f"(şubelerin hocası doğru mu? recitation'larda dersi veren asistan yazılmalı)")
    # Derslik saatleri: bir derslik kümesine SADECE o kümede sığabilen şubelerin toplam
    # saati, kümedeki derslik sayısı x haftalık açık slottan fazla olamaz (R9, 6').
    # Örn. veri_s1.0 + gerçek derslikler: 24 kişiden büyük 70 lab şubesi 140 saat istiyor,
    # ama onlara uyan yalnızca 2 lab var (2 x 54 = 108 saat).
    rooms_of = {sec: frozenset(r for c in D["compatible_classes"][sec] for r in D["class_rooms"][c])
                for sec in D["S"] if D["compatible_classes"][sec]}
    for R in sorted(set(rooms_of.values()), key=len):
        inside = [sec for sec, Rs in rooms_of.items() if Rs <= R]
        hours = sum(sum(D["K"][sec]) for sec in inside)
        have = room_hours(D, R)
        if hours > have:
            names = ", ".join(sorted(R)) if len(R) <= 4 else f"{len(R)} derslik"
            limit = (f" (MAX_ROOM_CLASSES = {MAX_ROOM_CLASSES} sınırı da etkili olabilir)"
                     if MAX_ROOM_CLASSES else "")
            problems.append(f"Derslik saati yetmiyor: yalnızca {names} dersliğine sığan {len(inside)} şube "
                            f"(ör. {', '.join(inside[:3])}) haftada {hours} saat istiyor, bu dersliklerde "
                            f"{have} saat var{limit}")
    for b, courses in D["blocks"].items():
        # (4b-c) ile aynı kapsam: lecture'ı olan dersler, en az biri çok şubeli çiftler
        lec = {c: D["lectures_of_course"][c] for c in courses if D["lectures_of_course"].get(c)}
        totals = {c: sum(D["nb"][(b, s)] for s in v) for c, v in lec.items()}
        biggest = {c: max(D["nb"][(b, s)] for s in v) for c, v in lec.items()}
        for P in lec:
            for Q in lec:
                if P != Q and (len(lec[P]) + D["gone"].get((P, LECTURE), 0) > 1
                               or len(lec[Q]) + D["gone"].get((Q, LECTURE), 0) > 1) and totals[Q] < biggest[P]:
                    problems.append(f"{b} bloğu: {Q} derslerinde bloğa ayrılan koltuk ({totals[Q]}) "
                                    f"{P} şubesindeki blok öğrencisinden ({biggest[P]}) az")
    if problems:
        print("\nVERİ HATASI - aşağıdaki durumlar hiçbir şekilde sağlanamaz:")
        for p in problems:
            print("  -", p)
        raise InfeasibleProgram(f"Program kurulamaz ({len(problems)} sorun): " + _listed(problems))


def explain_failure(m, stage, sol):
    """Çözüm yoksa sebebini raporlar: birbiriyle çelişen küçük bir kısıt kümesi
    (IIS) bulunur ve kısıtların adları yazdırılır."""
    out_of_time = DEADLINE is not None and time.monotonic() >= DEADLINE - 5
    impossible = sol.status in (GRB.INFEASIBLE, GRB.INF_OR_UNBD)
    if sol.status == GRB.TIME_LIMIT or out_of_time and not impossible:
        raise RuntimeError(f"{stage}: zaman sınırında ({TIME_LIMIT} sn) uygun bir program "
                           f"bulunamadı. TIME_LIMIT'i artırmayı deneyin.")
    if not impossible:
        raise RuntimeError(f"{stage}: HiGHS çözüm bulamadı (durum: {sol.status}).")
    print(f"\n{stage}: UYGUN PROGRAM YOK - bütün sert kurallar birlikte sağlanamıyor.")
    if not EXPLAIN or out_of_time:      # çözümsüzlük kanıtlandı; IIS için süre yok
        raise InfeasibleProgram(f"{stage} çözümsüz.")
    if DEADLINE is not None:     # web sitesi: IIS araması da süre sınırına uyar
        m.Params.TimeLimit = max(5.0, DEADLINE - time.monotonic())
    try:
        names = m.computeIIS()
        print("Birbiriyle çelişen kurallar (IIS):")
        for nm in names:
            print("  -", nm)
    except Exception as ex:
        print("  (IIS hesaplanamadı:", ex, ")")
    raise InfeasibleProgram(f"{stage} çözümsüz. Yukarıdaki kurallardan biri gevşetilmeli "
                       f"ya da veri düzeltilmeli.")


# ---------------------------------------------------------------------------
# 5. SONUÇ TABLOSU VE BAĞIMSIZ KONTROL
# ---------------------------------------------------------------------------
def build_result(D, start, room_of):
    rows = []
    for (s, k), (d, t) in start.items():
        L = D["K"][s][k]
        r = room_of.get((s, k))
        rows.append({"section": s, "course": D["course"][s], "type": D["type"][s],
                     "instructor": D["instr"][s], "meeting": k + 1, "day": d,
                     "start_slot": t, "length": L, "start": D["start_time"][t],
                     "room": r, "capacity": D["cap"].get(r), "enrollment": D["enr"][s]})
    df = pd.DataFrame(rows)
    if not df.empty:
        df["day_order"] = df["day"].map({d: i for i, d in enumerate(DAYS)})
        df = df.sort_values(["day_order", "start_slot", "section"]).drop(columns="day_order")
    return df


def check(D, df):
    """Sert kuralları modelden bağımsız olarak sonuç tablosu üzerinden kontrol eder."""
    errors = []
    # (1) her toplantı tam olarak bir kez yerleşti mi?
    seen = {}
    for row in df.itertuples():
        seen[(row.section, row.meeting - 1)] = seen.get((row.section, row.meeting - 1), 0) + 1
    for s in D["S"]:
        for k in range(len(D["K"][s])):
            if seen.get((s, k), 0) != 1:
                errors.append(f"{s} {k + 1}. toplantı {seen.get((s, k), 0)} kez yerleşmiş")
    occ = {}  # (gün, saat) -> o saatte derste olan satırlar
    for row in df.itertuples():
        if row.day not in DAYS or row.start_slot < 0 or row.start_slot + row.length > D["n_slots"]:
            errors.append(f"{row.section}: gün/saat programın dışında ({row.day} {row.start_slot})")
        fixed = D["F"].get((row.section, row.meeting - 1))
        if fixed is not None and fixed != (row.day, row.start_slot):
            errors.append(f"{row.section}: sabit saat {fixed} yerine {row.day} {row.start_slot}")
        for h in range(row.start_slot, row.start_slot + row.length):
            occ.setdefault((row.day, h), []).append(row)
            if (row.day, h) in D["C"]:
                errors.append(f"{row.section}: ortak etkinlik saatinde ({row.day} {h})")
            if instructor_rule_applies(D, row.section) and any(
                    (i, row.day, h) in D["U"] for i in D["instrs"][row.section]):
                errors.append(f"{row.section}: hoca müsait değil ({row.day} {h})")
        if pd.isna(row.room) or pd.isna(row.capacity) or row.capacity < row.enrollment:
            errors.append(f"{row.section}: derslik yok ya da küçük")
        if not D["suits"](row.section, D["eq"].get(row.room)):
            errors.append(f"{row.section}: {D['req'][row.section]} dersliği değil")
    for (d, h), rows in occ.items():
        rooms = [r.room for r in rows]
        for r in set(rooms):
            if rooms.count(r) > 1:
                errors.append(f"{d} {h}: {r} dersliğinde iki ders")
        secs_here = [r.section for r in rows]
        for s_ in set(secs_here):
            if secs_here.count(s_) > 1:
                errors.append(f"{d} {h}: {s_} şubesinin iki toplantısı üst üste")
        lec = {}
        for s_ in set(secs_here):
            if instructor_rule_applies(D, s_):
                for i in D["instrs"][s_]:
                    lec.setdefault(i, []).append(s_)
        for i, secs in lec.items():
            if any(meet(D, a, b, "hoca") for n_, a in enumerate(secs) for b in secs[n_ + 1:]):
                errors.append(f"{d} {h}: {i} aynı anda iki derste")
        for b, courses in D["blocks"].items():
            single = set(block_singles(D, [c for c in courses if D["lectures_of_course"].get(c)]))
            here = [r.section for r in rows if r.section in single]
            if any(meet(D, p, q) for n_, p in enumerate(here) for q in here[n_ + 1:]):
                errors.append(f"{d} {h}: {b} bloğunda çakışma {here}")
    if COREQ:
        sl = {}
        for row in df.itertuples():
            sl.setdefault(row.section, set()).update(
                (row.day, h) for h in range(row.start_slot, row.start_slot + row.length))
        for c, lecs in D["lectures_of_course"].items():
            for r in sl:
                if D["course"][r] == c and D["type"][r] != LECTURE:
                    for l in lecs:
                        if sl[r] & sl.get(l, set()) and meet(D, r, l):
                            errors.append(f"{r}: kendi dersinin lecture'ı {l} ile çakışıyor")
    if ORDER:
        for r in order_violations(D, df):
            if D["course"][r] in D["order_req"]:
                errors.append(f"{r}: hocanın şart koştuğu sıra bozuk (lecture'dan önce)")
    for s, grp in df.groupby("section"):
        if DIFF_DAYS and grp["day"].duplicated().any():
            errors.append(f"{s}: iki toplantı aynı günde")
        if MAX_GAP is not None:
            idx = [DAYS.index(d) for d in grp["day"]]
            if max(idx) - min(idx) > MAX_GAP:
                errors.append(f"{s}: toplantılar {MAX_GAP} günden fazla aralıklı")
    print("\nBağımsız kontrol:", "tüm sert kurallar sağlandı ✓" if not errors else "")
    for e in errors:
        print("  HATA:", e)
    return errors


def block_check(D, df):
    """Kesin blok kontrolü (koltuk uyumu ikili bakar; bu kontrol bütün dersleri birlikte):
    bloktaki öğrenciler, her dersten bir lecture şubesi seçerek, çakışmadan ve şube
    kapasitelerini (nb) aşmadan dağıtılabiliyor mu? Küçük bir modelle sınanır."""
    slots = {}
    for r in df.itertuples():
        slots.setdefault(r.section, set()).update(
            (r.day, h) for h in range(r.start_slot, r.start_slot + r.length))
    print("\nBlok kontrolü (öğrenciler gerçekten çakışmasız dağıtılabiliyor mu?):")
    all_ok = True
    for b, courses in D["blocks"].items():
        lec = {c: D["lectures_of_course"].get(c, []) for c in courses}
        lec = {c: v for c, v in lec.items() if v}
        totals = [sum(D["nb"][(b, s)] for s in v) for v in lec.values()]
        n_stu = min(totals) if totals else 0
        if n_stu == 0:
            continue
        m = gp.Model(f"blockcheck_{b}")
        m.Params.OutputFlag = 0
        secs = [s for v in lec.values() for s in v]
        y = m.addVars(range(n_stu), secs, vtype=GRB.BINARY, name="y")
        for p in range(n_stu):
            for c, v in lec.items():
                m.addConstr(gp.quicksum(y[p, s] for s in v) == 1)     # her dersten bir şube
        for s in secs:
            m.addConstr(gp.quicksum(y[p, s] for p in range(n_stu)) <= D["nb"][(b, s)])
        cl = [(s1, s2) for i1, s1 in enumerate(secs) for s2 in secs[i1 + 1:]
              if D["course"][s1] != D["course"][s2] and meet(D, s1, s2) and slots.get(s1, set()) & slots.get(s2, set())]
        for p in range(n_stu):
            for (s1, s2) in cl:
                m.addConstr(y[p, s1] + y[p, s2] <= 1)                 # çakışan iki şube alınmaz
        m.setObjective(0, GRB.MINIMIZE)
        sol = solve(m)
        no = sol.status in (GRB.INFEASIBLE, GRB.INF_OR_UNBD)
        all_ok &= not no            # süre bittiyse cevap bilinmiyor: "hayır" sayılmaz
        print(f"  {b}: {n_stu} öğrenci -> {'uygun ✓' if sol.ok else 'UYGUN DEĞİL ✗' if no else 'bilinmiyor (süre bitti)'}")
    if not all_ok:
        print("  UYARI: en az bir blokta öğrenciler çakışmasız program alamıyor.")
    return all_ok


def order_violations(D, df):
    """(5c) Haftanın zaman çizgisinde ilk lecture'ı bitmeden başlayan recitation/lab'lar."""
    n = D["n_slots"]
    tau = lambda d, t: DAYS.index(d) * n + t
    first_start, first_end = {}, {}
    for r in df.itertuples():
        st = tau(r.day, r.start_slot)
        first_start[r.section] = min(first_start.get(r.section, st), st)
        first_end[r.section] = min(first_end.get(r.section, st + r.length), st + r.length)
    bad = []
    for c, lecs in D["lectures_of_course"].items():
        if c in D["order_exc"]:
            continue
        for r in first_start:
            if D["course"][r] == c and D["type"][r] in ("recitation", "lab"):
                if any(first_end.get(l, 10 ** 9) > first_start[r] for l in lecs):
                    bad.append(r)
    return bad


def soft_summary(D, df):
    """Soft kuralların ne kadar sağlandığını sayar (bilgi amaçlı) ve sözlük olarak döndürür."""
    slots = {}
    for r in df.itertuples():
        slots.setdefault(r.section, set()).update(
            (r.day, h) for h in range(r.start_slot, r.start_slot + r.length))
    pref = sum(D["P"].get((i, r.day, h), 0) for r in df.itertuples() if r.type == LECTURE
               for i in D["instrs"][r.section] for h in range(r.start_slot, r.start_slot + r.length))
    morning = sum(1 for r in df.itertuples() if r.type != LECTURE and r.start_slot < MORNING_LIMIT)
    shared = sum(len(slots.get(i, set()) & slots.get(j, set()))
                 for pair in D["prereq_set"] for (pre, crs) in [tuple(pair)]
                 for i in D["lectures_of_course"].get(pre, [])
                 for j in D["lectures_of_course"].get(crs, []))
    order_bad = order_violations(D, df)
    prereq_set = D["prereq_set"] if PREREQ else set()
    lecs = [s for s in slots if D["type"][s] == LECTURE]
    samecode = sum(len(slots[i] & slots[j]) for a, i in enumerate(lecs) for j in lecs[a + 1:]
                   if str(D["course"][i]).split()[0] == str(D["course"][j]).split()[0]
                   and D["course"][i] != D["course"][j]
                   and frozenset((D["course"][i], D["course"][j])) not in prereq_set)
    empty = sum(r.length * (r.capacity - r.enrollment) for r in df.itertuples())
    spread = {}
    for r in df.itertuples():
        for h in range(r.start_slot, r.start_slot + r.length):
            key = (r.course, r.type, r.day, h)
            spread[key] = spread.get(key, 0) + 1
    spread_lec = sum(v - 1 for (c, t, d, h), v in spread.items() if v > 1 and t == LECTURE)
    spread_oth = sum(v - 1 for (c, t, d, h), v in spread.items() if v > 1 and t != LECTURE)
    soft_block = 0
    for b, (courses, weight) in D["soft_blocks"].items():
        single = block_singles(D, [c for c in courses if D["lectures_of_course"].get(c)])
        count = {}
        for s_ in single:
            for dh in slots.get(s_, ()):
                count[dh] = count.get(dh, 0) + 1
        soft_block += sum(v - 1 for v in count.values() if v > 1)
    print("\nSoft kurallar özeti:")
    print(f"  Hoca istek cezası (toplam puan):          {pref:g}")
    print(f"  12:40'tan önce başlayan recitation/lab:   {morning}")
    print(f"  Ders + ön koşulunun paylaştığı slot (5b, muaf, bilgi): {shared}")
    print(f"  İlk lecture'dan önce başlayan rec/lab (5c): {order_bad if order_bad else 'yok'}")
    print(f"  Aynı ön ekli farklı derslerin çakıştığı slot (5d): {samecode}")
    print(f"  Aynı dersin aynı saatteki fazla şubeleri (5e): lecture {spread_lec}, "
          f"recitation/lab {spread_oth}")
    print(f"  Yumuşak bloklarda çakışan fazla şube-slot:  {soft_block}")
    print(f"  Boş koltuk-saat:                          {empty}")
    return {"instructor_pref": pref, "morning": morning, "prereq_shared_slots": shared,
            "order_violations": order_bad, "samecode_slots": samecode,
            "spread_lecture": spread_lec, "spread_other": spread_oth, "empty_seat_slots": empty,
            "soft_block_slots": soft_block}


# ---------------------------------------------------------------------------
# 6. ÇALIŞTIR
# ---------------------------------------------------------------------------
def run_model(D):
    """İki aşamayı çözer, sonucu bağımsız olarak kontrol eder ve özetler.
    Web sitesi de bu fonksiyonu çağırır."""
    t0 = time.monotonic()
    print(f"{len(D['S'])} şube, {len(D['rooms'])} derslik ({len(D['classes'])} sınıf), "
          f"{D['n_slots']} slot/gün, "
          f"mod: {'re-plan' if KEEP_PUBLISHED else 'sıfırdan'}")

    ready = WARM_START if START_PROVEN and DEADLINE is not None and DEADLINE - time.monotonic() < 1.3 * BUILD_SECONDS else {}
    if ready and all((s, k) in ready for s in D["S"] for k in range(len(D["K"][s]))):
        # Modeli bir kez daha kurmaya süre kalmadı: LEAVE_OUT çözümünün programı kullanılır.
        print("UYARI: Süre bitti; en az şubeyi dışarıda bırakan çözümün programı kullanılıyor.")
        start = {(s, k): ready[s, k][:2] for s in D["S"] for k in range(len(D["K"][s]))}
        cls, obj1 = {sk: D["class_of"][ready[sk][2]] for sk in start}, None
    else:
        start, cls, obj1 = solve_stage1(D)
    room_of, obj2 = solve_stage2(D, start, cls)

    df = build_result(D, start, room_of)
    total = None if obj1 is None else obj1 + obj2
    print(f"\nWEIGHTED OBJECTIVE = {'bilinmiyor' if total is None else f'{total:.2f}'}  (Stage 1 + Stage 2)")
    print(f"Bütün şubeler yerleşti: {df['section'].nunique()} / {len(D['S'])}")
    if VERBOSE:
        print("\n", df.to_string(index=False))
    errors = check(D, df)
    blocks_ok = block_check(D, df)
    soft = soft_summary(D, df)
    return {"timetable": df, "objective": total, "stage1": obj1, "stage2": obj2,
            "gap": D.get("stage1_gap"), "errors": errors, "blocks_ok": blocks_ok, "soft": soft,
            "solver": "highs",
            "seconds": round(time.monotonic() - t0, 2)}


def main():
    path = DATA_FILE
    if path is None:
        path = f"ornek_veri_v{EXAMPLE_VERSION}.xlsx"
        if not os.path.exists(path):
            create_example_excel(path)
        print(f"Örnek veri kullanılıyor: {path}")
    elif not os.path.exists(path):
        raise FileNotFoundError(f"Veri dosyası bulunamadı: {path}")
    D = load_data(path)
    df = run_model(D)["timetable"]

    with pd.ExcelWriter(OUTPUT_FILE) as xw:
        df.to_excel(xw, sheet_name="timetable", index=False)
    print(f"\nSonuç kaydedildi: {OUTPUT_FILE}")
    return df


if __name__ == "__main__":
    result = main()

