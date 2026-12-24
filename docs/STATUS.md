# Status

Work plan: baseline, independent checker, synthetic instances, HiGHS port, simplification, tests, website tests, quality, review, evidence. One stacked pull request per phase.

| Phase | Branch | State |
| --- | --- | --- |
| 0 Baseline | `claude/zen-clarke-4mppoj` | done |
| 1 Independent checker | `claude/zen-clarke-4mppoj-p1` | done |
| 2 Synthetic instances | `claude/zen-clarke-4mppoj-p2` | done |
| 3 Gurobi to HiGHS | `claude/zen-clarke-4mppoj-p3` | done |
| 4 Simplify and generalize | `claude/zen-clarke-4mppoj-p4` | done |
| 5 Tests of model and backend | `claude/zen-clarke-4mppoj-p5` | first pass done |
| 6 Tests of the website | `claude/zen-clarke-4mppoj-p6` | first pass done |
| Exam planner: finals and midterms | `claude/zen-clarke-4mppoj-exams` | done |
| 4 again | `claude/zen-clarke-4mppoj-r4` | done |
| 5 again | `claude/zen-clarke-4mppoj-r5` | done |
| 6 again | `claude/zen-clarke-4mppoj-r6` | done |
| 7 Quality and performance | `claude/zen-clarke-4mppoj-r7` | done, measured again on r9 |
| 8 Review | `claude/zen-clarke-4mppoj-r8` | three passes, nothing blocking left |
| 9 Evidence | `claude/zen-clarke-4mppoj-r9` | results in; planted faults and coverage running |

The pull requests 18 to 29 were merged into each other's branches, not into `main`, which has only #17 and still runs on Gurobi. Pull request 30 (`claude/zen-clarke-4mppoj-r9`) brings everything to `main`.

## Baseline (commit e3eef54)

* All tests pass: 64 + 123 Python, 185 Vitest, 23 API, 12 browser, type check.
* No full Gurobi licence on this computer. With the size-limited one, 447 of 472 synthetic instances run without a disagreement and 25 are too large. Where both have an objective, it equals the one committed earlier with a full licence.
* Every number: [baseline-gurobi.json](evidence/results/baseline-gurobi.json).

## Known failures

* None in the tests.
* On medium terms (instances 101 to 112, 50 to 110 classes) HiGHS finds a worse timetable in 8 to 10 seconds than Gurobi did in 11 on another computer; on the larger ones (113 to 119) a better one. More time helps; see [SCORING_REPORT.md](SCORING_REPORT.md).

## Independent checker

* `independent/` was written by an agent that saw `MODEL_SPEC.md`, `EXPORT_FORMAT.md` and three example files, never the planner or `verification/`. Its readings of unclear rules: [NOTES.md](../independent/NOTES.md).
* It judges the 472 synthetic instances next to the older checker (`verification/run_synthetic.py`). They first disagreed on one rule, C18 after a class was left out: the specification did not say how to estimate then. It does now.

## Synthetic instances

* 472 small and middle ones were there already (`verification/synthetic.py`), and terms of Fall 2026 size (`verification/scale.py`).
* New: seven invented universities (`verification/universities.py`), any seed and size, in the kinds feasible, tight, infeasible, empty and singleton. `kiyose` and `brannoch` are held out: no solver runs on them before Phase 4.
* The planted timetables pass the independent checker. Impossible instances are proved by exhaustive search (`exact_oracle.py`) or by a counting argument that a test repeats.

## HiGHS

* `model/highs_mip.py` replaces gurobipy; nothing in the repository needs Gurobi. Commit `e3eef54` is the last version with it.
* All 472 synthetic instances pass both checkers ([synthetic.json](../verification/results/synthetic.json)).
* Against the results Gurobi left: 140 instances proved and equal, none proved worse, none with another outcome, 19 not proved by HiGHS in the time ([highs-vs-gurobi.json](evidence/results/highs-vs-gurobi.json), `verification/compare_solvers.py`).
* Found on the way: HiGHS 1.16.0 can report a wrong objective after a start; HiGHS refuses a second thread count in one process; the search looped for ever when a step wanted more classes than there are; the "one combination stays free" rule was not in the model. Each has a test in `verification/test_highs.py` or `test_verification.py`.

## Simplify and generalize

* Every number of a university is in [`config/university.json`](CONFIGURATION.md), checked when it is read. A semester carries its own copy.
* The course model has 15% (Sabancı terms) to 92% (terms with many lectures of one subject) fewer variables, and the file is 111 lines shorter. Same meaning: of 400 random instances the same 219 have no timetable, and the other 181 have the same proven optimum and the same number of classes left out ([before](evidence/results/optimum-before.json), [after](evidence/results/optimum-after.json)). Sizes: [before](evidence/results/model-size-before.json), [after](evidence/results/model-size-after.json).
* It is not a better planner for that: on 20 medium terms with 3 seeds each, 10 seconds, the score is 0.7% higher with a 95% interval from 4.0% lower to 5.6% higher ([ab-simplified.json](evidence/results/ab-simplified.json)), so no difference can be shown. The model is built 1.2 to 11 times faster.
* The five open universities: [50 of 50 terms](evidence/results/universities-open.json) as they should be. The two held out, first run after the model was final and nothing tuned: [20 of 20](evidence/results/universities-held-out.json) at a third of the size, [6 of 6](evidence/results/universities-held-out-full.json) at full size. Courses and exams, judged by the independent checker.
* All 83 past terms with HiGHS: no broken rule, 43,534 of 45,890 classes placed, exactly as many as with Gurobi ([PAST_TERMS_CHECK.md](PAST_TERMS_CHECK.md)).
* Found on the way, each with a test: travel time between campuses was checked but not planned; a rule for labs was applied to discussions; a backup with impossible university numbers was accepted.

## Tests of the model and backend (first pass)

* New: `test_metamorphic.py`, `test_rules.py`, `test_model_input.py`, `test_backend_paths.py`, `tests/api-fuzz.test.ts`; how to run them: [verification/README.md](../verification/README.md).
* Planted faults in the model and its input: 386 of 458 noticed ([mutations.json](evidence/results/mutations.json)). 72 are not. Some of those mean the same (an extra row that changes nothing); most were not looked at one by one yet. Tests added after that run (commit 35a0002) are not in the number.
* Branch coverage: not measured again after the new tests.

## Tests of the website (first pass)

* New: the whole workflow at Fall 2026 size, judged by the independent checker (`tests/workflow.browser.ts`), failed runs and lost connections (`tests/recovery.browser.ts`), moves by hand with random semesters (`edits.test.ts`). `tests/speed.browser.ts` measures the pages with 1,000+ meetings and 320 exams.
* An independent review of the website found 16 faults, and one of the backend 12. The backend's are fixed in the second pass below, the website's on the branch for Phase 6.

## Exam planner

* Asked for by the owner: Sabancı has a finals period of about 10 days and no midterm week; midterms are held through the term. Before, each exam period was added for both kinds, and the cost of late grading pulled every midterm to the first days.
* Finals and midterms are planned by separate runs. Midterms are spread over the weeks, at least 21 days apart within a course, outside the classes of their own course, rooms and proctors ([MODEL_SPEC.md](MODEL_SPEC.md), section "The two kinds of exam"; decisions D16 to D18 wait for the owner).
* The checkers were extended by an agent that read the specification and not the planner.

## Simplify and generalize, second pass (with the exam planner)

* 1,980 lines fewer in `model/` and `prototype/` (9,863 to 7,883, without tests and scrapers). Gone are settings that no page has sent since the redesign and the reports made for them (D19), and the room model of the exam planner uses the HiGHS layer of the course model instead of its own.
* No rule changed its meaning; what a caller of the API could still notice is in D19 and D20.
* Ten faults that the review of the backend found are fixed, each with a test that failed before (`test_import.py`, `test_backend_paths.py`, `tests/concurrent.test.ts`).
* The invented universities have midterms through the term now. The five open ones: [50 of 50 terms](evidence/results/universities-open.json) as they should be. The two held out, nothing tuned for them: [20 of 20](evidence/results/universities-held-out.json) at a third of the size, [6 of 6](evidence/results/universities-held-out-full.json) at full size with 60 seconds.
* All synthetic instances again: 472 of 472 clean for both checkers ([synthetic.json](../verification/results/synthetic.json)).
* 600 random exam semesters, before and after: as many exams without a place (433 of 3,882), total cost 438,184 before and 438,181 after; lower in 18 semesters, higher in 5 (the two result files were deleted from the tree and stay in commit 476f061: [before](https://github.com/yucucan/Sabanci-University-Course-and-Exam-Scheduling/blob/476f061fb9934c09f15a5d53523ea2edac796a7a/docs/evidence/results/exams-before-simplification.json), [after](https://github.com/yucucan/Sabanci-University-Course-and-Exam-Scheduling/blob/476f061fb9934c09f15a5d53523ea2edac796a7a/docs/evidence/results/exams-after-simplification.json); `verification/same_exams.py`).

## Tests of the model and backend, second pass

* Planted faults of the exam planner and the room model: 207 of 241 noticed; the other 34 change nothing that a plan or its score could show, each with its reason ([mutations-exams.json](evidence/results/mutations-exams.json)).
* Planted faults of the course model and its input: the first run is still the one in `mutations.json`. The review of Phase 8 changes this model, so the run after the new tests is made there.
* `verification/test_gate.py`: the site's last check of a plan agrees with the independent checker on 400 randomly damaged plans of the open universities in every test run, and on 3,000 when this was written (`GATE_SEEDS=0-299`).
* The independent checker judges the midterm sheets of a download (X24 to X33). The older checker had four gaps, which are closed.
* Found on the way: one open question about "Same Day" rules (D23) and one clarified sentence (D24). Branch coverage is measured with the final model too.

## Tests of the website, second pass

* The 16 faults that the review of the website found are fixed; `general-pages.test.tsx` has 15 tests of the pages in weeks that are not Sabancı's, with answers counted by hand.
* Free places, problems, the calendar of a person and the sample file follow the university's own days and hours. The edit window asks before it saves a new conflict, and leaving with unsaved work asks too.
* `tests/downloads.browser.ts`: the Excel files that each of the five open universities downloads are judged by the independent checker.
* Speed with 1,000+ meetings and 320 exams: the longest hold is 0.55 s (saving a change) on a processor slowed down four times, and 0.23 s for every page; before the second pass 0.28 s and 0.24 s ([website-speed.json](evidence/results/website-speed.json)). Saving costs more because the edit window now checks every rule. On the way the test found a slow check of a person's day (choosing a class held the page for 2.3 s), which is fixed.

## Review (Phase 8)

Three agents that had written none of the code tried to prove the solver, the backend and the website wrong. Fixed, each with a test that fails on the code before:

* Solver (`verification/test_solver_review.py`): it said "impossible" for semesters that have a timetable, when classes of two halves of the term could share a room, an hour of a person or a day's limit, when the hours of the grid differ in length, or when a small room was allowed; it did not keep a lab from a linked class outside its course, or a group from a course that belongs to it only by a cross-listed code; it reported a gap for a timetable that was changed afterwards. The exam planner lost time between exams that do not last whole hours.
* Backend (`tests/backend-regressions.test.ts`, `prototype/test_import_review.py`) and website (`frontend/src/site/review.test.tsx`): in the commit "Fix what the second review of the backend and the website found".
* `verification/small_semesters.py` is new because of it: every timetable of tiny random semesters is tried, and the planner must find one exactly when there is one, and the cheapest.
* Planted violations (`independent/test_planted.py`): 99 valid plans damaged in one way each, at least one for every rule C1 to C26 and E1 to E15. The checker missed one at first (a rule with a blank `enforcement`); now it names all 99. A hundredth, a field that the input did not have, is allowed by the specification.
* The universities `kiyose` and `brannoch` were unseen only until the first run after Phase 4. Later fixes were not made for them, but they are no longer held out in the strict sense.

A second review looked only at those fixes. It found two serious faults and eight smaller ones, all fixed with tests: a semester with classes of different dates was called impossible when no rooms fitted one timetable, and with `teamLectures` two half-term lectures at one hour allowed a person two real ones. Its generator is now `verification/varied_semesters.py`: every timetable of semesters with two meetings a class, travel, equipment, breaks and classes that must be left out.

A third pass found nothing blocking. The last faults were found by wider random semesters and fixed with tests (commit `4c4adef`): too many classes left out where classes of different dates fit no common rooms, seats asked for groups of the Rules page (D30), a linked practice class that counted as a choice, and a clash weight that missed cross-listed lectures.

Known and left: merged cells of a workbook are reported only through the classes that then have no instructor; D23, D29, D30 and D31 wait for the owner; where one class follows another in the middle of a week, the model asks for lecture before lab although they may share no week; a cost can be reported too low in one rare case ([evidence, Limitations](evidence/README.md)).

## Next step

All results are in `docs/evidence/README.md` except three, which are being made: the planted faults of the course model, branch coverage, and the past terms once more with the independent checker as a second judge (until now the older checker judged them). Then all suites and the browser tests, and pull request 30 is ready to merge.
