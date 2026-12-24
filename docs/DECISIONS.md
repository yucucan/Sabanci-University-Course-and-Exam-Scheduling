# Decisions

Choices made while moving to HiGHS and generalizing the model. Newest last. "Meaning" says whether the choice changes what a timetable must or should be.

| # | Decision | Why | Meaning |
| --- | --- | --- | --- |
| D1 | One pull request per phase, stacked. CI now runs on every pull request, not only those against `main`. | Stacked pull requests would otherwise have no CI. | no |
| D2 | `verification/` (checker, evaluator, generator, fuzzing) stays and is extended. A second checker is written in `independent/` from `MODEL_SPEC.md` only. | The existing checker imports no solver code, but nothing shows that its author had not read the solver. Two checkers also test each other. | no |
| D3 | The exam planner keeps its heuristic. It never used Gurobi, so there is nothing to port. | The plan speaks of one optimization model for courses and exams; only courses have one. | no |
| D4 | The archived SUchedule files with instructor names are left alone. | They were in the public repository before this work, and removing them properly means rewriting history, which cannot be undone. **Needs the owner's decision.** | no |
| D5 | Gurobi is removed completely, not kept as an optional development dependency. HiGHS is compared with the results Gurobi left in `docs/evidence/results/`. The last Gurobi version is commit `e3eef54`. | Asked for by the owner during the work; replaces the plan's "optional development dependency". | no |
| D6 | Files that nothing uses are deleted, each after a search for references. | Asked for by the owner. | no |
| D7 | When a class is left out, the students of a group are estimated into the lectures that are placed (C18). | The specification was silent; this is what the model always did, and students cannot sit in a lecture that is not held. | clarified, not changed |
| D8 | The objective is recomputed from every solution; when it differs from what HiGHS says, the model is solved again without the start, and without a bound if it still differs. | HiGHS 1.16.0 reported 0.1 for a solution that costs 0.2 (`verification/test_highs.py`). | no |
| D9 | The model now plans the rule C20 ("Multi-Section Choice" groups of the Rules page). | The website promised it, but only the final check knew it, so a class could be taken out although a complete timetable exists (instance 467). | no: the rule was already there |
| D10 | "Before" and "after" within a week (order rules, lab after lecture) count from the first of the university's teaching days, not always from Monday. | In a week from Sunday to Thursday, Sunday is before Monday. | only for weeks that do not begin on Monday |
| D11 | A semester carries its own numbers (`modelInputs.university`), written at import; the installation's file fills in what is missing. | An old semester must not change when the file does. | no |
| D12 | The model now plans the travel time between campuses and buildings (C14). | Classes that broke it were taken out afterwards, although they often had another place (`verification/test_configuration.py`). | no: the rule was already there |
| D13 | Alternate weeks are still counted from Monday. | Only the week of the anchor matters, and an anchor is a teaching date. It differs only for a biweekly class that meets on a Sunday in a week that begins on Sunday. | no |
| D14 | Eight switches of the course model that every caller set to the same value are gone (`COREQ`, `INSTR_ALL_TYPES`, `PREREQ`, `ORDER`, `SAME_CODE`, `BLOCK_PRACTICE`, `SPREAD_SECTIONS`, `MAX_GAP`), and so is the built-in Sabancı sample data. | The rules are always on, as the website had them. "At most G days between the meetings of a class" (`MAX_GAP`) was never on and had no setting on the website. | no |
| D15 | Rows that another row already implies are left to HiGHS, which removes them itself. | Finding them in our code would add more lines than it saves. | no |
