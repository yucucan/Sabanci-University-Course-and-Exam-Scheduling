# Decisions

Choices made while moving to HiGHS and generalizing the model. Newest last. "Meaning" says whether the choice changes what a timetable must or should be.

| # | Decision | Why | Meaning |
| --- | --- | --- | --- |
| D1 | One pull request per phase, stacked. CI now runs on every pull request, not only those against `main`. | Stacked pull requests would otherwise have no CI. | no |
| D2 | `verification/` (checker, evaluator, generator, fuzzing) stays and is extended. A second checker is written in `independent/` from `MODEL_SPEC.md` only. | The existing checker imports no solver code, but nothing shows that its author had not read the solver. Two checkers also test each other. | no |
| D3 | The exam planner keeps its heuristic. It never used Gurobi, so there is nothing to port. | The plan speaks of one optimization model for courses and exams; only courses have one. | no |
| D4 | The archived SUchedule files with instructor names are left alone. | They were in the public repository before this work, and removing them properly means rewriting history, which cannot be undone. **Needs the owner's decision.** | no |
| D7 | When a class is left out, the students of a group are estimated into the lectures that are placed (C18). | The specification was silent; this is what the model always did, and students cannot sit in a lecture that is not held. | clarified, not changed |
