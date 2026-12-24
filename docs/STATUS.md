# Status

Work plan: baseline, independent checker, synthetic instances, HiGHS port, simplification, tests, website tests, quality, review, evidence. One stacked pull request per phase; nothing is merged.

| Phase | Branch | State |
| --- | --- | --- |
| 0 Baseline | `claude/zen-clarke-4mppoj` | done |
| 1 Independent checker | `claude/zen-clarke-4mppoj-p1` | done |
| 2 Synthetic instances | `claude/zen-clarke-4mppoj-p2` | next |

## Baseline (commit e3eef54)

* All tests pass: 64 + 123 Python, 185 Vitest, 23 API, 12 browser, type check.
* No full Gurobi licence on this computer. With the size-limited one, 447 of 472 synthetic instances run without a disagreement and 25 are too large. Where both have an objective, it equals the one committed earlier with a full licence.
* Every number: [baseline-gurobi.json](evidence/results/baseline-gurobi.json).

## Known failures

* None in the tests. The 25 instances above need a full licence at the baseline.

## Independent checker

* `independent/` was written by an agent that saw `MODEL_SPEC.md`, `EXPORT_FORMAT.md` and three example files, never the planner or `verification/`. Its readings of unclear rules: [NOTES.md](../independent/NOTES.md).
* It judges the 472 synthetic instances next to the older checker (`verification/run_synthetic.py`). They first disagreed on one rule, C18 after a class was left out: the specification did not say how to estimate then. It does now.

## Next step

Phase 2: fictional universities with planted timetables.
