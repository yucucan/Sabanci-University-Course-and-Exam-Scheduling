# Evidence

What was claimed, how it was tested, and what came out. Every number is in a result file with its command, seed, commit, solver version, computer and date. One command repeats the main results on your computer and says what differs (about 25 minutes on 4 cores):

```bash
python verification/reproduce.py
```

`--long` adds the past terms, baselines, weights and scaling (several hours). None of this runs in the normal CI.

## Result in short

* **The app runs on HiGHS and needs no Gurobi licence.** Nothing in the repository imports Gurobi.
* **No timetable broke a hard rule** for the independent checker: 472 synthetic instances, 2,700 small semesters, 76 terms of seven invented universities, 83 past terms, 47 baseline runs of the planners and 229 runs with other weights.
* **"Impossible" was never said wrongly:** of 1,500 tiny semesters the planner found a timetable in all 600 that have one, and none in the other 900.
* **It is much better than simple planning:** 60 to 78% less cost than a greedy plan and 20 to 55% less than the older built-in search, on ten terms.
* **For large terms nobody knows how good "best" is.** Up to about 50 classes the best timetable is proven in a minute; from about 200 on the solver cannot say how far away it is, and more time still helps.

## Method

* **Rules first.** [MODEL_SPEC.md](../MODEL_SPEC.md) gives every rule and cost a number. It was written before anything was changed.
* **A checker that shares nothing.** `independent/` was written from the specification by an agent that never read the planner. It judges every timetable below. An older checker (`verification/feasibility_checker.py`) judges the synthetic instances too.
* **Semesters with a known answer.** A timetable is planted first and the semester built around it, so one exists. Impossible semesters are proved by trying everything (`exact_oracle.py`) or by counting.
* **Every timetable of tiny semesters** (`verification/small_semesters.py`): the planner must find one exactly when there is one, and the cheapest.
* **Seven invented universities** (`verification/universities.py`) with other weeks, hours, campuses and alphabets. Two of them, `kiyose` and `brannoch`, were run only after the model was final in Phase 4. The review changed the model once more; nothing was tuned for them, but they are no longer unseen in the strict sense.
* **Planted faults and violations.** Faults in the code show what the tests miss; violations in valid plans show what the checker misses.
* **Reviews** by agents that had written none of the code.

## Correctness

Made with the final code. The comparisons under "Quality", the weights and the speed were measured one fix earlier (two faults that need a class left out or a strict run; neither happens there).

| Test | Result | File |
| --- | --- | --- |
| Synthetic instances with a known answer (275 possible, 186 impossible, 11 with invalid input) | 472 of 472 as expected, for both checkers | [synthetic.json](../../verification/results/synthetic.json) |
| 1,500 tiny semesters, every timetable tried | 0 wrong; the cheapest was found wherever the planner said so | [small-semesters.json](results/small-semesters.json) |
| 600 semesters with two meetings a class, travel, equipment and breaks | 0 wrong; 35 had too many timetables to try them all | [varied-semesters.json](results/varied-semesters.json) |
| 600 of them in which classes may have to stay out | 1 wrong: a cost reported 0.2 too low ("Limitations"); 51 had too many timetables | [varied-semesters-left-out.json](results/varied-semesters-left-out.json) |
| 400 instances, model before and after the simplification | the same optimum or the same number left out in all 400 | [before](results/optimum-before.json), [after](results/optimum-after.json) |
| Five open universities, 50 terms of courses and exams, 10 s | 50 of 50 as they should be | [universities-open.json](results/universities-open.json) |
| Two held-out universities, 20 terms, by configuration alone | 20 of 20 | [universities-held-out.json](results/universities-held-out.json) |
| The same at full size, 60 s | 6 of 6 | [universities-held-out-full.json](results/universities-held-out-full.json) |
| All 83 past terms of Sabancı, 60 s | no rule broken for any of three checkers; 43,534 of 45,890 classes placed, 98.2% without the three online terms | [past-semesters.json](../../verification/results/past-semesters.json), [per term](../PAST_TERMS_CHECK.md) |
| Against what Gurobi had left in the repository | 140 instances proved and equal, none different, 19 not proved by HiGHS | [highs-vs-gurobi.json](results/highs-vs-gurobi.json) |
| 99 valid plans damaged in one way each | the independent checker names all 99 | `independent/test_planted.py` |
| 762 faults planted in the course model, its input, the exam planner and the room model | the tests notice 691; the other 71 change nothing that a plan or its score could show, each with its reason in `verification/mutate.py` | [mutations.json](results/mutations.json) |
| Branch coverage of `model/` and `prototype/` | 96% without the four scripts that collect old data (three of them have no tests), 88% with them | [coverage.json](results/coverage.json) |

The website is tested in a real browser: the whole way from an empty semester to the download at Fall 2026 size, failed runs and lost connections, every page with 1,000 meetings ([website-speed.json](results/website-speed.json)), and the files that five universities download (`tests/*.browser.ts`).

## Quality

Every planner got the term without any times. The optimization model had 60 seconds and one thread, three runs each ([baselines.json](../../verification/results/baselines.json)); the picture shows the mean.

![Cost per class of course timetables: the optimization model is lowest in all ten terms](figures/baselines-courses.svg)

| Term | Greedy | Left out | Built-in search | Optimization model, three runs |
| --- | ---: | ---: | ---: | ---: |
| Sabancı, Fall 2026 (975 classes) | 3,291 | 0 | 2,224 | 1,033 to 1,300 |
| Sabancı, Fall 2025 (938) | 2,926 | 0 | 2,148 | 745 to 1,132 |
| Sabancı, Fall 2024 (966) | 3,149 | 0 | 2,356 | 899 to 1,485 |
| Invented term 1 (786) | 3,924 | 0 | 1,573 | 731 to 1,007 |
| Invented term 2 (780) | 3,880 | 0 | 1,717 | 808 to 933 |
| Anadolu (331) | 1,669 | 17 | 1,025 | 576 to 620 |
| Lakeside (188) | 589 | 27 | 264 | 198 to 199 |
| Alnoor (204) | 946 | 3 | 543 | 301 to 309 |
| Nordhavn (287) | 872 | 105 | 739 | 329 to 337 |
| Delsol (254) | 1,174 | 3 | 591 | 462 to 479 |

![Cost per exam of exam plans: the exam planner is lower in all seven terms](figures/baselines-exams.svg)

* **Runs differ.** On the large terms one run of 60 seconds can cost 65% more than another (Fall 2024). Several runs, or more time, are worth it.
* **The timetable that was really held** cannot be compared by its cost: 125 to 181 of its classes have no usable time or room in the published data, and the checker finds 30 to 52 broken rules in each of the three terms. Some may be meant, such as one room for two joined courses. Its cost (1,263 to 1,344) counts only the other classes.
* **Bounds.** Of the 70 runs at small universities, 29 were proven best, 5 have a bound that says nothing (99% or more) and 36 have none. None of the 6 full-size runs has one. Of the 79 past terms with classes, 10 were proven best in the first stage, 3 have a gap of 5 to 14%, and 66 have none.

## Speed and size

Table and advice: [SCORING_REPORT.md](../SCORING_REPORT.md), "How the time grows"; numbers: [benchmark.json](../../verification/results/benchmark.json).

* Proven best: up to about 50 classes, in 1 to 45 seconds. A gap of 20% at 100 classes, 97% at 200, none from 400 on.
* Fall 2026 (975 classes): 680,000 variables, 0.9 GB, a score of 2,222 after 60 seconds, 1,695 after 150 and 1,439 after 300. Give a full term five minutes.
* 86 to 99% of a run is the solver's search. Exam plans take 2 to 10 seconds.

## Recommended weights

* **Exams:** keep the weights the app has ([SCORING_REPORT.md](../SCORING_REPORT.md)). At five universities 12 of 22 changed weights gave exactly the same scores.
* **Courses:** keep them too, with two choices for the owner. `samecode` 0.2 instead of 1 for a new timetable: 5% fewer empty seats, 86% fewer parallel lectures, for 4% more same-code clashes over 15 invented terms (7% and 17% more on two real ones). `instructor_pref` 3 instead of 0.1, if requests of teachers should count.
* **Weights cannot be carried over** to a university whose slots have another length without a factor: several costs are paid per slot.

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
| Classes of different dates that fit no common rooms: the semester was called impossible, or too many classes were left out | `ed0f5ca`, `4c4adef` | `test_solver_review.py` |
| With shared teaching allowed, two half-term lectures let a person teach two real ones at one hour | `ed0f5ca` | `test_solver_review.py` |
| Groups of the Rules page also asked for seats, and classes with a place were left out (D30) | `4c4adef` | `test_solver_review.py` |
| The only lab of a course was no longer kept apart in its group when the lecture was left out, so one class too many stayed out; a strict run counted seats in groups with "Multi-Section Choice", which the specification does not ask | the commit "Two faults behind planted faults" | `test_solver_review.py` |
| Choosing a class in a large term froze the page for 2.3 s | `f92bf25` | `speed.browser.ts` |

## Limitations

* **No optimization model chooses exam times.** Exams are placed by a search; only their rooms are optimized exactly.
* **Large terms are not proven best.** See "Quality".
* **Students are invented** in every test semester. The workbooks of Sabancı name shared students only for the course plans, so real overlaps of exams cannot be counted.
* **Classes that follow one another in the middle of a week** (one ends on Tuesday, the next begins on Wednesday) are planned more carefully than needed.
* A clash weight on a course that has no class that can be placed at all is dropped by the model, while the evaluator still counts it when the lab and the recitation of the other course overlap. The timetable is valid; its cost is reported too low.
* In a few very small, tight semesters with students counted in groups, more classes are left out than needed; `varied_semesters.py` counts such runs apart, and there was none in the 600 above.
* Merged cells of an imported workbook are reported only through the classes that then have no instructor.
* Last term's real timetable knows no students and no wishes of teachers, so the comparison with it counts only what it can show.
* The comparison with Gurobi uses the results that it left in the repository; there was no licence to run it again.

## Next steps

1. Confirm the open decisions in [DECISIONS.md](../DECISIONS.md): D16 to D18 (midterms), D23, D25, D29 and D30 (what some rules mean), D31 (a weight).
2. Import the real students of one term. That settles the exam weights better than any invented term.
3. Find a better bound for large terms: without one nobody knows whether more computing time is worth it.
4. Decide about the instructor names in `local-imports/past-semesters` (D4): the repository is public.
