"""Compares the synthetic run with HiGHS (results/synthetic.json) with what Gurobi left behind
(docs/evidence/results/baseline-gurobi.json), instance by instance:
    python verification/compare_solvers.py
"""

import json
import os

from provenance import about

HERE = os.path.dirname(os.path.abspath(__file__))
EVIDENCE = os.path.join(HERE, "..", "docs", "evidence", "results")


def main():
    with open(os.path.join(HERE, "results", "synthetic.json"), encoding="utf-8") as f:
        now = json.load(f)
    with open(os.path.join(EVIDENCE, "baseline-gurobi.json"), encoding="utf-8") as f:
        before = {r["id"]: r for r in json.load(f)["instances"]}
    outcomes, equal, wrong, open_ = [], 0, [], []
    for r in now["instances"]:
        old = before[r["id"]]
        kind = "full" if old.get("fullObjective") is not None else "limited"
        gurobi, highs = old.get(kind + "Objective"), r.get("objective")
        if gurobi is None or highs is None:
            verdict = old.get("full") or old.get("limited")
            if {verdict, r.get("model")} == {"timetable", "refused"}:
                outcomes.append(dict(id=r["id"], gurobi=verdict, highs=r["model"]))
            continue
        row = dict(id=r["id"], gurobi=gurobi, gurobiSeconds=old.get(kind + "Seconds"), highs=highs, highsGap=r.get("gap"), highsSeconds=r.get("seconds"))
        if r.get("gap") is None or r["gap"] > 0.0011:
            open_.append(row)  # HiGHS ran out of time: nothing is proved, only the values can be compared
        elif abs(highs - gurobi) <= 0.002 * max(abs(highs), abs(gurobi)) + 1e-6:  # each stops at a gap of 0.1 %
            equal += 1
        elif highs < gurobi:
            open_.append(row)  # HiGHS proved a better one, so Gurobi had run out of time
        else:
            wrong.append(row)
    out = dict(about(), run={k: v for k, v in now.items() if k != "instances"}, provedAndEqual=equal, provedButWorseThanGurobi=wrong,
               differentOutcome=outcomes, notProvedByBoth=open_)
    with open(os.path.join(EVIDENCE, "highs-vs-gurobi.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"{equal} proved and equal, {len(wrong)} proved but worse than Gurobi (must be 0), {len(outcomes)} with another outcome (must be 0)")
    print(f"{len(open_)} not proved by both: HiGHS better in {sum(r['highs'] < r['gurobi'] - 1e-6 for r in open_)}, worse in {sum(r['highs'] > r['gurobi'] + 1e-6 for r in open_)}")
    for r in wrong + outcomes + open_:
        print(" ", r)


if __name__ == "__main__":
    main()
