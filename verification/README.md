# Verification

Checks the course scheduler's results with code that shares nothing with the scheduler.

| File | What it does |
|---|---|
| `feasibility_checker.py` | Judges a finished timetable against every hard rule: workbook tables (`check_tables`) and website semesters (`check_workspace`). Standard library only; a test fails if it ever imports project code. |
| `exact_oracle.py` | Decides small instances exactly by exhaustive search: is there a timetable, what is the best score, how many sections fit at most. |
| `synthetic.py` | 292 instances: random small ones, planted (known to be feasible), packed (no spare hour), impossible for one known reason, edge cases, invalid input and website semesters. |
| `run_synthetic.py` | Runs them all (about 1.5 minutes) and reports every disagreement. |
| `run_past_semesters.py` | Re-plans the 83 archived semesters (about an hour at 60 seconds each). `--resume` continues an interrupted run. |
| `benchmark.py` | Time, model size, gap and memory against the number of sections. |
| `test_verification.py` | Tests of the checker itself, and regression tests for the bugs it found. |

```powershell
$env:PYTHONUTF8 = 1
.venv\Scripts\python -m unittest discover -s verification
.venv\Scripts\python verification\run_synthetic.py --jobs 6
.venv\Scripts\python verification\run_past_semesters.py --seconds 60 --jobs 2 --threads 8
.venv\Scripts\python verification\benchmark.py
```

Results go to `verification/results/`. The runners need a full Gurobi licence, and use
the `leaveOut` run setting unless `--strict` is given. Run the benchmark on an otherwise idle computer; a full term needs about 3 GB of memory.

**Not covered:** exam runs. The independent checker judges course timetables only.
