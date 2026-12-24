"""Print whether this computer can run the team model: {"ready": bool, "reason": "..."}."""

import json


def status():
    try:
        import highspy

        h = highspy.Highs()
        h.setOptionValue("output_flag", False)
        h.addVar(1.0, 2.0)
        h.changeColCost(0, 1.0)
        h.run()
        works = h.getModelStatus() == highspy.HighsModelStatus.kOptimal and h.getInfo().objective_function_value == 1.0
    except Exception:  # not installed, or a file of it that does not load on this computer
        works = False
    return {"ready": works, "reason": "" if works else "missing"}


if __name__ == "__main__":
    print(json.dumps(status()))
