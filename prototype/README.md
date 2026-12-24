# Scheduling worker

The site runs its imports, course runs and exam runs through `run_job.py`: one JSON job on stdin, one JSON result on stdout. The [local guide](../docs/LOCAL_IMPLEMENTATION.md) describes the workflows, [MODEL_SPEC.md](../docs/MODEL_SPEC.md) the rules.

| File | What it does |
| --- | --- |
| `run_job.py` | Entry point of the worker |
| `workbooks.py` | Reads the course, exam and room workbooks |
| `team_model.py` | Turns a semester into the tables of `model/comet_sighted.py`, solves it and writes the places back |
| `semester.py` | The built-in search for courses, and the exam planner |
| `room_stage.py` | Chooses rooms together (HiGHS) once the times are known |
| `keep_places.py` | Runs that keep the timetable: "fill in what is missing" and "fix the conflicts" |
| `relaxations.py` | The settings that make a rule softer |
| `semester_check.py` | Checks every result before it can be applied |
| `scenario_report.py`, `section_evidence.py` | What the review shows: why a class has no place, what would help |
| `check_merge.py` | Conflicts of a result with edits made meanwhile |
| `solver_status.py` | Whether the solver is installed |
| `scrape_bannerweb.py`, `rebuild_past_semesters.py`, `enrich_classroom_capacities.py`, `benchmark_past_semesters.py` | The archive of past terms ([PAST_TERMS_CHECK.md](../docs/PAST_TERMS_CHECK.md)) |

```
pip install -r requirements.txt
python -m unittest discover
```
