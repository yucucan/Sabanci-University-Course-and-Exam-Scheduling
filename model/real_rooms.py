"""Üniversitenin derslik listesini (sınıf kapasiteleri.xlsx) modelin 'rooms' sayfasına çevirir.

Kullanım:
    python real_rooms.py "sınıf kapasiteleri.xlsx" veri_s1.0.xlsx veri_s1.0_gercek.xlsx

Girdi sütunları: BUILDING CODE, ROOM CODE, CATEGORY, CAPACITY.
Çıktı: veri dosyasının kopyası; yalnızca 'rooms' sayfası gerçek listeyle değişir.
Kategori -> equipment: Laboratory -> lab, TEAL Classroom -> teal, Auditorium -> auditorium,
Studio Room -> studio, Classroom -> none. Model şimdilik yalnızca 'lab' şartını
uygular; diğer kategoriler ayrı derslik sınıfları olarak kalır.
"""

import sys

import pandas as pd

CATEGORY = {"laboratory": "lab", "teal classroom": "teal", "auditorium": "auditorium",
            "studio room": "studio", "classroom": "none"}


def real_rooms(path):
    raw = pd.read_excel(path)
    raw.columns = [str(c).strip().upper() for c in raw.columns]
    need = ["BUILDING CODE", "ROOM CODE", "CATEGORY", "CAPACITY"]
    missing = [c for c in need if c not in raw.columns]
    if missing:
        raise ValueError(f"Derslik listesinde eksik sütun(lar): {missing}")
    raw = raw.dropna(how="all")
    rows, problems = [], []
    for i, r in enumerate(raw.itertuples(index=False), 2):
        b, code = str(r[raw.columns.get_loc("BUILDING CODE")]).strip(), str(r[raw.columns.get_loc("ROOM CODE")]).strip()
        cat = str(r[raw.columns.get_loc("CATEGORY")]).strip()
        cap = r[raw.columns.get_loc("CAPACITY")]
        if not b or not code or b == "nan" or code == "nan":
            problems.append(f"satır {i}: bina ya da derslik kodu boş")
            continue
        if cat.lower() not in CATEGORY:
            problems.append(f"satır {i}: kategori '{cat}' tanınmıyor")
            continue
        try:
            cap_f = float(cap)
        except (TypeError, ValueError):
            cap_f = float("nan")
        if not cap_f == cap_f or not cap_f.is_integer() or cap_f < 1:
            problems.append(f"satır {i}: kapasite '{cap}' geçersiz")
            continue
        rows.append({"room": f"{b} {code}", "capacity": int(cap_f), "equipment": CATEGORY[cat.lower()],
                     "building": b, "category": cat})
    df = pd.DataFrame(rows)
    dup = sorted(df["room"][df["room"].duplicated()].unique()) if len(df) else []
    if dup:
        problems.append(f"aynı derslik birden fazla kez: {dup}")
    if problems:
        raise ValueError("Derslik listesi hatalı:\n  - " + "\n  - ".join(problems))
    return df


def main(rooms_file, data_file, out_file):
    xl = pd.read_excel(data_file, sheet_name=None)
    xl["rooms"] = real_rooms(rooms_file)
    with pd.ExcelWriter(out_file) as xw:
        for name, df in xl.items():
            df.to_excel(xw, sheet_name=name, index=False)
    print(f"{len(xl['rooms'])} gerçek derslik yazıldı: {out_file}")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
