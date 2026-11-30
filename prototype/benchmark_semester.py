"""Run the deployed course scheduler against a prototype CSV scenario and measure peak RSS."""

import argparse
import json
from pathlib import Path
import model
import sys


def peak_mb():
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
                (f"value{i}", ctypes.c_size_t) for i in range(8)
            ]

        counters = Counters()
        counters.cb = ctypes.sizeof(counters)
        if not ctypes.windll.psapi.GetProcessMemoryInfo(
            ctypes.c_void_p(-1), ctypes.byref(counters), counters.cb
        ):
            raise ctypes.WinError()
        return round(counters.value0 / 1048576, 1)
    import resource

    return round(
        resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        / (1048576 if sys.platform == "darwin" else 1024),
        1,
    )


from run_job import process
from workbooks import DAYS


def workspace(directory):
    model.set_data_dir(str(Path(directory).resolve()))
    d = model.load()
    state = {
        k: []
        for k in [
            "standardRules",
            "orderRules",
            "courses",
            "classrooms",
            "classroomTypes",
            "buildingTravel",
            "instructors",
            "timeStructure",
        ]
    }
    state["timeStructure"] = [
        dict(day=DAYS[day], start=label.split("-")[0], end=label.split("-")[1])
        for (day, slot), label in d["labels"].items()
        if (day, slot) not in d["common"]
    ]
    state["classrooms"] = [
        dict(code=k, capacity=r["cap"], type="Classroom", equipment=";".join(r["equip"]), building="Site")
        for k, r in d["rooms"].items()
    ]
    teachers = {}
    courses = {}
    for name, s in d["sections"].items():
        c = courses.setdefault(s["course"], dict(code=s["course"], sections=[], labs=[], distributions=[]))
        teacher = s["instructor"]
        teachers.setdefault(
            teacher,
            dict(name=teacher, surname="(coded)", email=teacher + "@example.test", availability={}, max=24),
        )
        meetings = []
        for i, n in enumerate(s["lengths"]):
            p = dict(blocks=n, day="", start="", end="", classroom="")
            if (name, i) in d["fixed"]:
                day, h = d["fixed"][name, i]
                p.update(
                    day=DAYS[day].upper(),
                    start=d["labels"][day, h].split("-")[0],
                    end=d["labels"][day, h + n - 1].split("-")[1],
                    fixedTime=True,
                )
            meetings.append(p)
        c["sections"].append(
            dict(
                **meetings[0],
                name=name,
                demand=s["enroll"],
                equipment=";".join(s["req"]),
                instructor=teacher + " (coded)",
                additionalMeetings=meetings[1:],
            )
        )
    for t, day, h in d["unavail"]:
        if t in teachers:
            teachers[t]["availability"][
                str(list(DAYS).index(day)) + "-" + str(int(d["labels"][day, h][:2]))
            ] = "Unavailable"
    state.update(courses=list(courses.values()), instructors=list(teachers.values()))
    state["modelInputs"] = {
        "course": {
            "tables": {
                "academic_blocks": [{"block": b, "course": c} for b, cs in d["blocks"].items() for c in cs],
                "time_grid": [{"day": a, "slot": b, "label": v} for (a, b), v in d["labels"].items()],
                "instructor_preferences": [
                    {"instructor": t, "day": a, "slot": b, "penalty": v}
                    for (t, a, b), v in d["pref"].items()
                ],
            }
        }
    }
    return state


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory")
    parser.add_argument("--seconds", type=int, default=30)
    args = parser.parse_args()
    result = process(
        dict(kind="courses", state=workspace(args.directory), settings={"seconds": args.seconds})
    )
    print(
        json.dumps(
            dict(
                metrics=result['metrics'],
                roomStage=result['roomStage'],
                searchAttempts=result['searchAttempts'],
                peakMiB=peak_mb(),
                elapsedSeconds=result["elapsedSeconds"],
                violations=result["violations"][:3],
            ),
            indent=2,
        )
    )
