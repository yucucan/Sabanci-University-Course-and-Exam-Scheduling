"""Rebuild local-imports/past-semesters/defterdar/semester-<term>.json from the saved
SUchedule files, without contacting BannerWeb. Official room capacities come from
university-classrooms.json (the university's classroom list)."""

import json
from pathlib import Path

from scrape_bannerweb import suchedule_to_defterdar_workspace

PAST_DIR = Path(__file__).resolve().parent.parent / "local-imports" / "past-semesters"


def university_rooms():
    path = PAST_DIR / "university-classrooms.json"
    if not path.exists():
        return {}
    return {r["room"]: int(r["capacity"]) for r in json.loads(path.read_text(encoding="utf-8"))["classrooms"]}


def rebuild(terms=None):
    labels = {
        r["term"]: r.get("label", "")
        for r in json.loads((PAST_DIR / "index.json").read_text(encoding="utf-8")).get("terms", [])
    }
    rooms = university_rooms()
    done = []
    for su_path in sorted((PAST_DIR / "suchedule").glob("*.json")):
        term = su_path.stem
        if terms and term not in terms:
            continue
        su = json.loads(su_path.read_text(encoding="utf-8"))
        if not su.get("courses"):
            continue
        ws = suchedule_to_defterdar_workspace(su, term, labels.get(term, ""), university_rooms=rooms)
        (PAST_DIR / "defterdar" / f"semester-{term}.json").write_text(json.dumps(ws, ensure_ascii=False), encoding="utf-8")
        done.append(term)
    return done


if __name__ == "__main__":
    import sys

    print(f"Rebuilt {len(rebuild(sys.argv[1:] or None))} semesters")
