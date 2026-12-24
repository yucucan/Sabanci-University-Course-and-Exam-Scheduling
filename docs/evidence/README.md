# Evidence

**Draft: the final measurements are still running.**

What was claimed, how it was tested, and what came out. Every number is in a result file with its command, seed, commit, solver version, computer and date. One command repeats the main results on your computer and says what differs (about 25 minutes on 4 cores):

```bash
python verification/reproduce.py
```

`--long` adds the past terms, baselines, weights and scaling (several hours). None of this runs in the normal CI.

## Result in short

*Being measured; the numbers follow.*

## Method

* **Rules first.** [MODEL_SPEC.md](../MODEL_SPEC.md) gives every rule and cost a number. It was written before anything was changed.
* **A checker that shares nothing.** `independent/` was written from the specification by an agent that never read the planner. It judges every timetable below. An older checker (`verification/feasibility_checker.py`) judges the synthetic instances too.
* **Semesters with a known answer.** A timetable is planted first and the semester built around it, so one exists. Impossible semesters are proved by trying everything (`exact_oracle.py`) or by counting.
* **Every timetable of tiny semesters** (`verification/small_semesters.py`): the planner must find one exactly when there is one, and the cheapest.
* **Seven invented universities** (`verification/universities.py`) with other weeks, hours, campuses and alphabets. Two of them, `kiyose` and `brannoch`, were run only after the model was final in Phase 4. The review changed the model once more; nothing was tuned for them, but they are no longer unseen in the strict sense.
* **Planted faults and violations.** Faults in the code show what the tests miss; violations in valid plans show what the checker misses.
* **Reviews** by agents that had written none of the code.

## Correctness

*Being measured; the numbers follow.*

## Quality

*Being measured; the numbers follow.*

## Speed and size

*Being measured; the numbers follow.*

## Recommended weights

*Being measured; the numbers follow.*

## Bugs found and fixed

Each has a test that fails on the code before it. This table lists what a user could notice; smaller ones are in the commits.

| What went wrong | Fixed in | Test |
| --- | --- | --- |
| Travel time between campuses was checked at the end but not planned; labs' rules were applied to discussions; a backup with impossible university numbers was accepted | `c2714b3`, `91e9405` | `test_configuration.py`, `test_rules.py` |
| A run could count an objective wrongly after a start (HiGHS 1.16.0), or never end when it had to choose more classes than there are | `a0c3265` | `test_highs.py` |
| "One combination of lectures stays free" was only checked, not planned | `a0c3265` | `test_verification.py` |
| Midterms were pulled into the first days, and each exam period was added for both kinds of exam | `02a8374` | `test_midterms.py` |
| Ten faults of imports, configuration and simultaneous runs | `f82ba6b` | `test_import.py`, `test_backend_paths.py`, `concurrent.test.ts` |
| Sixteen faults of the website, most of them in weeks that are not Sabancı's | `01abcc2`, `0c11316` | `general-pages.test.tsx` |
| Two midterm periods on one day were taken for one | `451cb8c` | `test_midterms.py` |
| Semesters with a timetable were called impossible: halves of the term, hours of different length, small rooms that are allowed | `83660ce` | `test_solver_review.py` |
| A lab could meet at the hour of its linked class in another course; a group missed courses that belong to it by a cross-listed code | `83660ce` | `test_solver_review.py` |
| A gap was shown for a timetable that was changed afterwards | `83660ce` | `test_solver_review.py` |
| Exams that do not last whole hours lost time between them, and one was left out | `83660ce` | `test_solver_review.py` |
| Uploads, merges and edits of the second review of the backend and the website | `298bcfd` | `backend-regressions.test.ts`, `test_import_review.py`, `review.test.tsx` |
| Choosing a class in a large term froze the page for 2.3 s | `f92bf25` | `speed.browser.ts` |

## Limitations

* **No optimization model chooses exam times.** Exams are placed by a search; only their rooms are optimized exactly.
* **Large terms are not proven best.** How far they may be from the best is being measured.
* **Students are invented** in every test semester. The workbooks of Sabancı name shared students only for the course plans, so real overlaps of exams cannot be counted.
* **Classes that follow one another in the middle of a week** (one ends on Tuesday, the next begins on Wednesday) are planned more carefully than needed.
* Merged cells of an imported workbook are reported only through the classes that then have no instructor.
* Last term's real timetable knows no students and no wishes of teachers, so the comparison with it counts only what it can show.
* The comparison with Gurobi uses the results that it left in the repository; there was no licence to run it again.

## Next steps

1. Confirm the open decisions in [DECISIONS.md](../DECISIONS.md): D16 to D18 (midterms), D23, D25 and D29 (what some rules mean).
2. Import the real students of one term. That settles the exam weights better than any invented term.
3. Try a term of 700 classes or more without a published timetable for longer than two minutes; see "Speed and size".
4. Decide about the instructor names in `local-imports/past-semesters` (D4): the repository is public.
