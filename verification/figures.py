"""Draws the figures of docs/evidence/ from the saved result files: python verification/figures.py

Plain SVG, so nothing has to be installed. Every number comes from a file in verification/results/ or docs/evidence/results/;
the tables beside the figures in docs/evidence/README.md show the same values."""

import json
import os
from collections import defaultdict
from html import escape
from statistics import mean

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS, OUT = os.path.join(HERE, "results"), os.path.join(HERE, "..", "docs", "evidence", "figures")
INK, SOFT, GRID, SERIES = "#191919", "#666666", "#e4e4e4", ("#257de0", "#f47230", "#00b894")  # validated categorical slots 1 to 3


def read(name):
    with open(os.path.join(RESULTS, name), encoding="utf-8") as f:
        return json.load(f)


def text(x, y, s, size=12, fill=SOFT, anchor="start", weight="normal"):
    return f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" fill="{fill}" text-anchor="{anchor}" font-weight="{weight}">{escape(str(s))}</text>'


def picture(name, width, height, title, note, body):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{escape(title)}" '
                f'font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/>'
                + text(20, 28, title, 16, INK, weight="600") + text(20, 47, note) + "".join(body) + "</svg>\n")


def legend(names, x, y):
    out = []
    for name, color in zip(names, SERIES):
        out += [f'<rect x="{x}" y="{y - 9}" width="10" height="10" rx="2" fill="{color}"/>', text(x + 15, y, name, 12, INK)]
        x += 30 + 7 * len(name)
    return out


def bar(x, y, w, h, color):
    """Square at the baseline, round at the end."""
    r = min(4, w / 2)
    return f'<path d="M{x:.1f} {y}h{max(0, w - r):.1f}q{r} 0 {r} {r}v{h - 2 * r}q0 {r} -{r} {r}h-{max(0, w - r):.1f}z" fill="{color}"/>'


def label(term):
    who = term.split(":")[0]
    return {"202601": "Sabancı, Fall 2026", "202501": "Sabancı, Fall 2025", "202401": "Sabancı, Fall 2024"}.get(who, who.replace("invented-", "invented term ").replace("exams-", "invented term ").capitalize())


def baselines(kind, name, title, planners):
    """Cost of a class or exam: one bar a planner. Terms where a planner left something out are marked."""
    rows = [r for r in read("baselines.json")["rows"] if r["kind"] == kind and not r.get("error")]
    terms = [t for t in dict.fromkeys(r["term"] for r in rows)]
    value = {}
    for t in terms:
        for p in planners:
            mine = [r for r in rows if r["term"] == t and r["planner"] == p]
            if mine:
                value[t, p] = (mean(r["score"]["total"] / r["total"] for r in mine), mean(r["unplaced"] for r in mine))
    top, left, right, thick = max(v for v, _ in value.values()), 170, 700, 12
    step = len(planners) * (thick + 2) + 14
    body, y = legend(planners.values(), 20, 70), 90
    height = y + step * len(terms) + 14
    for t in terms:
        body.append(text(left - 10, y + step / 2 - 4, label(t), 12, INK, "end"))
        for i, p in enumerate(planners):
            if (t, p) in value:
                v, out = value[t, p]
                w = (right - left) * v / top * 0.9
                body += [bar(left, y + i * (thick + 2), w, thick, SERIES[i]), text(left + w + 6, y + i * (thick + 2) + 10, f"{v:.2f}" + (f"  ({out:.0f} left out)" if out else ""), 11)]
        y += step
    picture(name, 760, height, title, "Cost per " + ("class" if kind == "courses" else "exam") + ", lower is better. What was left out is not in the cost.", body)


def trade_offs():
    """What each weight buys: change of its own term against the change of all the others, at the usual prices."""
    data = read("sweep-universities.json")
    usual = defaultdict(dict)
    for r in data["rows"]:
        usual[r["name"]][r["source"]] = r
    price, alias = data["usual"], {"room": "room_change", "fac": "faculty_hour", "morning": "morning_rec", "pref": "instructor_pref", "empty": "empty_seats"}
    points = []
    for name, by in usual.items():
        if not name.endswith(" high"):
            continue
        weight = name.rsplit(" ", 1)[0]
        own = next((k for k in by[next(iter(by))]["terms"] if alias.get(k, k) == weight), None)
        less, more = [], []
        for source, r in by.items():
            base = usual["usual"][source]["terms"]
            cost = lambda terms, keys: sum((terms[k] or 0) * price.get(alias.get(k, k), 0) for k in keys)
            others = [k for k in base if k != own]
            less.append(cost(base, [own]) - cost(r["terms"], [own]))
            more.append(cost(r["terms"], others) - cost(base, others))
        points.append((weight, mean(less), mean(more)))
    lo_x, hi_x, lo_y, hi_y = min(0, *(p[1] for p in points)), max(p[1] for p in points) * 1.15, min(0, *(p[2] for p in points)), max(p[2] for p in points) * 1.1
    X, Y = lambda v: 70 + 600 * (v - lo_x) / (hi_x - lo_x), lambda v: 380 - 290 * (v - lo_y) / (hi_y - lo_y)
    body = [f'<line x1="{X(0):.1f}" x2="{X(0):.1f}" y1="90" y2="380" stroke="{GRID}"/>', f'<line x1="70" x2="670" y1="{Y(0):.1f}" y2="{Y(0):.1f}" stroke="{GRID}"/>',
            f'<line x1="{X(max(lo_x, lo_y)):.1f}" y1="{Y(max(lo_x, lo_y)):.1f}" x2="{X(min(hi_x, hi_y)):.1f}" y2="{Y(min(hi_x, hi_y)):.1f}" stroke="{SOFT}" stroke-width="1.5" stroke-dasharray="6 4"/>',
            text(670, 405, "saved on the aim itself", 12, SOFT, "end"), text(20, 80, "paid on all other aims")]
    for weight, a, b in points:
        body += [f'<circle cx="{X(a):.1f}" cy="{Y(b):.1f}" r="5" fill="{SERIES[0]}" stroke="#fff" stroke-width="2"/>', text(X(a) + 9, Y(b) + 4, weight, 11, INK)]
    picture("weights.svg", 760, 420, "What a weight five times higher buys and costs", "Mean of five invented universities, both at the usual prices. Above the dashed line it costs more than it saves.", body)


def main():
    baselines("courses", "baselines-courses.svg", "Course timetables planned from nothing", dict(greedy="Greedy", builtin="Built-in search", team="Optimization model"))
    baselines("exams", "baselines-exams.svg", "Exam plans", dict(greedy="Greedy", search="Exam planner"))
    trade_offs()


if __name__ == "__main__":
    main()
