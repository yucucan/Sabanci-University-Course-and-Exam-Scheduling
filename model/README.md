# Team model (`comet_sighted.py`)

The team's two-stage course timetabling model. Stage 1 chooses a day, a start slot and a
room class (same capacity and equipment) for every meeting. Stage 2 picks the actual room
inside that class, one day at a time. The constraint numbers in the code, such as (4b-c)
and (5c), follow the team's model document. Where the code and the PDF differ, the code
is authoritative: the PDF describes an older version.

| File | What it is |
| --- | --- |
| `comet_sighted.py` | The model. It runs as a script, in Colab, or from the website. |
| `Comet_Sighted.ipynb` | The same code as a Colab notebook. It reads the Gurobi licence from Colab Secrets. |
| `real_rooms.py` | Converts the university classroom list (`BUILDING CODE`, `ROOM CODE`, `CATEGORY`, `CAPACITY`) into the model's `rooms` sheet. |

## Run it

```bash
pip install gurobipy pandas openpyxl highspy
python comet_sighted.py                      # DATA_FILE in the settings block; None = small example
python real_rooms.py "sınıf kapasiteleri.xlsx" veri_s1.0.xlsx veri_s1.0_real_rooms.xlsx
```

The licence is never written in the code. The model looks in this order for a licence: a
`gp.Env` opened in the notebook, the `GUROBI_WLS` / `GUROBI_LICENSE_FILE` settings, the
`GRB_WLSACCESSID` + `GRB_WLSSECRET` + `GRB_LICENSEID` environment variables, and then
Gurobi's own `gurobi.lic` search. Without a full licence, the size-limited pip licence can
still build the model. With `SOLVER = "auto"`, the model is then written out and solved
with the free HiGHS solver. HiGHS is slower and gives no IIS report when the model is
infeasible.

## Changes from the version the team shared

* The Colab `!pip` lines and unused imports (statsmodels, simpy, random, matplotlib, scipy)
  are removed. The hard-coded WLS licence is removed. **Rotate that licence key**,
  because it was shared inside the notebook.
* `prepare_data` checks the whole workbook before solving and lists every problem it finds.
  It checks for missing sheets or columns, duplicate or empty names, bad distributions and
  unknown types, missing instructors, and days or slots outside the grid. It also checks
  `fixed_times` and `block_enrollment` rows that point at unknown sections, and negative
  weights.
* `precheck` also reports instructors who must teach more hours than they are available.
* `check` also verifies that every meeting is placed exactly once, inside the grid, at its
  fixed time, with no self-overlap, and in a room with the required equipment.
* The lecture-before-practice rule (5c) used to sum every lecture option again for every
  recitation or lab option. On `veri_s1.0` with the real rooms, that built 192 million
  coefficients and needed more than 13 GB of memory. A cumulative "lectures finished by
  time T" chain gives the same model with 14 million coefficients.
* `BLOCK_PRACTICE` (new, on by default) extends rule (4a). If a course has only one
  recitation, lab or discussion of a type, every block student must attend it, so it is
  kept apart from the block's other required sections, like a single-section lecture.
  Without this rule, the website's browser check found the only recitation of ECON 301 at
  the same time as the only OPIM 390 lecture, in a block that contains both courses.
  Set it to `False` for the earlier behaviour.
* `soft_blocks` sheet (optional, columns `block` and `weight` from 0 to 100): the listed
  academic blocks leave rules (4a) and (4b-c). Each extra required section of the block in
  the same slot costs `weight / 100 × soft_block` in the objective instead. The website
  writes this sheet for blocks set to **Soft (Weighted)**, with the block weight (default 50);
  blocks set to **Off** are left out of `academic_blocks`.
* An expired or broken licence (for example an old `gurobi.lic` in the home folder) stops
  Gurobi from starting. With `SOLVER = "auto"` the model is then built with the size-limited
  licence that comes with `gurobipy` and solved with HiGHS; `LICENCE_PROBLEM` holds the
  error and the website shows it in the run findings.
* `MAX_ROOM_CLASSES` (optional) lets each section try only its N smallest fitting room
  classes. The real room list has about 40 classes, so this shrinks the model. The
  Stage 2 guarantee still holds.
* `WARM_START` (optional) gives the solver a starting timetable as
  `{(section, meeting_from_0): (day, slot, room)}`. In re-plan mode the published timetable
  is used. Start meetings that break a hard rule (same instructor, block, lecture and its
  own recitation or lab, same section twice a day, hard order rule, room-class capacity) are
  dropped, and the solver fills in the rest. Published timetables do contain such clashes.
  The website passes the result of its fast built-in search here. Without a start, HiGHS
  found no timetable for `veri_s1.0` (632 sections, real rooms) within 20 minutes.
* If the start has no place for some meetings, a small repair model first frees only those
  sections, then their courses, then the sections that share their staff or blocks (and,
  for small cases, room classes). It completes the start before the main solve. If the
  main solve runs out of time, the completed start is returned as the solution.
* `DROP_UNSTARTED` (website, HiGHS only): when the first repair fails, the model raises
  `UnstartedSections` with the sections that had no place. The website leaves them unplaced
  and rebuilds the model, so a run without a Gurobi licence always ends with a timetable.
  `highs_needed()` tells whether the models will be solved with HiGHS.
  The website then gives those sections the built-in search's time and room (often a
  weekend block, which this model does not plan) when its checker finds no new clash.
* Neighbourhood search (HiGHS with a time limit only, `LNS_MIN_NONZEROS`, `LNS_ROUND`,
  `LNS_FREE`): on a full term the Stage 1 model has about 13 million nonzeros, and HiGHS
  spent up to 280 seconds in presolve of the whole model without checking its time limit,
  then returned the start unchanged. When the start covers every meeting, the model is
  instead loaded into HiGHS once; each round frees the sections of a few subjects (about
  4% of sections), fixes the rest to the current timetable and keeps any better result.
  Rounds stop at the time limit or after one pass over all subjects without a gain.
  Gurobi with a full licence still solves the whole model.
* `precheck` also compares room hours. The sections that fit only in a set of rooms must
  fit into that set's weekly slots. This proves at once that `veri_s1.0` cannot be
  scheduled with the real classrooms: 70 lab sections with more than 24 students need 140
  hours, but the two large labs offer 108.
* When time runs out before the solver has a lower bound, the gap is reported as unknown
  instead of 0%.
* `run_model(D)` returns the timetable, objective, gap, check results and soft-rule
  summary, so the website can call the model directly.

## In the website

Choose **Course scheduler → Team model** in a course run. `prototype/team_model.py` turns
the semester into the model's sheets, runs `run_model`, and writes the times and rooms
back. The website's own independent checker then verifies the result before **Apply**.
The website can import the team's workbook format (`veri_s*.xlsx`) and the university
classroom list directly.

Environment variables: `TEAM_MODEL_SOLVER` (`auto`, `gurobi` or `highs`),
`TEAM_MODEL_ROOM_CLASSES` (default 8), and the Gurobi licence variables above.
