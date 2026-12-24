# Verification

Checks the course scheduler's results with code that shares nothing with the scheduler.

| File | What it does |
|---|---|
| `feasibility_checker.py` | Judges a finished timetable against every hard rule: workbook tables (`check_tables`) and website semesters (`check_workspace`), and recomputes the team model's score, soft blocks included. Standard library only; a test fails if it ever imports project code. |
| `exam_checker.py` | The same for exam plans (`plan_problems`, `check_exams`), with an exact search that says whether every exam of a small instance can be placed. |
| `exact_oracle.py` | Decides small instances exactly by exhaustive search: is there a timetable, what is the best score, how many sections fit at most. |
| `synthetic.py` | 472 instances: random small ones, planted (known to be feasible), packed (no spare hour), impossible for one known reason, edge cases, invalid input, website semesters, soft blocks, runs that keep the timetable, exam plans, the settings of the Create timetable button, and groups that need one free combination. |
| `run_synthetic.py` | Runs them all (about 4 minutes) and reports every disagreement. |
| `run_past_semesters.py` | Re-plans the 83 archived semesters (about two hours at 120 seconds each). `--site` uses the settings the website sends; `--resume` continues an interrupted run. |
| `quality.py` | How good a finished timetable or exam plan is, apart from the rules: exams back to back, exams a day, preferences of instructors, empty seats, fairness between proctors. Shares no code with the planner. |
| `scale.py` | Invented terms as large as Fall 2026, with students who are known one by one. `python verification/scale.py` prints one as a semester. |
| `universities.py` | Seven invented universities with other weeks, hours, campuses, terms and rules, each with a planted timetable; two are held out until the model is final. |
| `sweep.py` | Plans the same terms with many weights and keeps the settings that nothing else beats. The findings are in [SCORING_REPORT.md](../docs/SCORING_REPORT.md). |
| `benchmark.py` | Time, model size, gap and memory against the number of sections. |
| `fuzzing.py` | Random semesters, exam plans and workbooks for [Hypothesis](https://hypothesis.works): rooms and people booked twice, overlapping meetings, few proctors, the first and last hour of the day, empty and single-record tables, names in many scripts. |
| `run_universities.py` | Runs the invented universities through the website's whole course and exam run, judged by the checker in `independent/`. `--held-out` runs the two that were kept back. |
| `model_size.py` | Variables, constraints and nonzeros of the course model, by rule. |
| `same_optimum.py` | Solves 400 small random instances to the proven optimum, to compare two versions of the model. |
| `ab.py` | Compares versions or settings of the model on medium instances: same seeds, time and one thread. |
| `small_semesters.py` | Tries every timetable of tiny random semesters; the planner must find one exactly when there is one, and the cheapest. Halves of a term, linked classes, cross-listed codes, groups and rules are mixed. |
| `mutate.py` | Plants about 700 faults in the course model, the exam planner and the room model, one at a time, and lists those that no test notices. |
| `test_gate.py` | The site's own last check of a plan against the independent checker, on plans of the invented universities damaged at random. |
| `test_site_tables.py` | Every table that a semester becomes for the model. |
| `test_exam_limits.py`, `test_one_exam.py`, `test_rooms.py`, `test_midterms.py` | The exam planner: limits met exactly, the cheapest place of one exam against trying all of them, the room model, and midterms through the term. |
| `test_metamorphic.py` | How the optimum must change when an instance does: new names, one more room, one more rule, other weights. |
| `test_formulations.py` | Compares a rule of the model with its plain meaning for every occupancy of small cases. |
| `test_fuzz.py` | Properties that must hold for all of them: both checkers agree, every run gives a valid result, a run that keeps the timetable keeps it, any workbook is read or refused with a reason. |
| `test_quality.py` | Tests of the quality numbers, worked out by hand, and of what the sweep found wrong in the planners. |
| `test_rules.py` | Every rule and cost of the course model on its own, with two to five classes and an answer worked out by hand; leaving classes out; the start; running out of time. |
| `test_solver_review.py` | What the review of the solver found: small semesters whose timetable is known by hand, and 43 semesters of `small_semesters.py`. |
| `test_model_input.py` | Every message of the model for tables it cannot use, and its command line. |
| `test_backend_paths.py` | What the website's semester becomes for the model, and paths no whole run reaches: late runs, grading dates, merges, failing helpers. |
| `test_instances.py` | The small families of `synthetic.py`, judged by both checkers in every test run. |
| `test_verification.py` | Tests of the checker itself, and regression tests for the bugs it found. |

```powershell
$env:PYTHONUTF8 = 1
.venv\Scripts\python -m unittest discover -s verification
.venv\Scripts\python verification\run_synthetic.py --jobs 6
.venv\Scripts\python verification\run_past_semesters.py --site --seconds 120 --jobs 2 --threads 8
.venv\Scripts\python verification\benchmark.py
.venv\Scripts\python verification\sweep.py exams --jobs 6
.venv\Scripts\python verification\sweep.py courses --jobs 1
```

## Do the tests notice a fault?

`mutate.py` changes one row, comparison, condition or cost of the model at a time and runs the tests on each version. `--quick` uses only the five suites that take seconds; `--again FILE` tries the faults that were missed there with all of them:

```powershell
.venv\Scripts\python verification\mutate.py --quick --jobs 4 --out quick.json
.venv\Scripts\python verification\mutate.py --again quick.json --jobs 4
```

Branch coverage of `model/` and `prototype/`, runs in child processes left out:

```powershell
.venv\Scripts\python -m pip install coverage
.venv\Scripts\python -m coverage run -m unittest discover -s prototype
.venv\Scripts\python -m coverage run -m unittest discover -s verification
.venv\Scripts\python -m coverage combine
.venv\Scripts\python -m coverage report
```

## Random tests

A normal test run uses fixed examples, so it gives the same answer every time. To search with new random examples, set how many:

```powershell
$env:FUZZ_EXAMPLES = 5000
.venv\Scripts\python -m unittest discover -s verification -p test_fuzz.py
npx tsx --test tests/api-fuzz.test.ts
```

The second command does the same for the server (`tests/api-fuzz.test.ts`, with fast-check): random requests, damaged semesters, and edits, runs and undos of several planners in any order. A failure is printed as the smallest input that causes it. Add that input as a test of its own: to `FoundByFuzzing` in `test_verification.py`, or to `tests/backend-regressions.test.ts`.

## Results

Results go to `verification/results/`. The runners use
the `leaveOut` run setting unless `--strict` is given. Run the benchmark on an otherwise idle computer; a full term needs about 5 GB of memory.

**Not covered:** the wording of findings and reports. The checker counts a clash weight only where the team model uses it: between courses with one lecture each.
