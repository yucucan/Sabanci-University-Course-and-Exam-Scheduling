# Team model (`comet_sighted.py`)

The team's two-stage course timetabling model. Stage 1 chooses a day, a start slot and a
room class (same capacity and equipment) for every meeting. Stage 2 picks the actual room
inside that class, one day at a time. The constraint numbers in the code, such as (4b-c)
and (5c), follow the team's model document. Where the code and the PDF differ, the code
is authoritative: the PDF describes an older version.

| File | What it is |
| --- | --- |
| `comet_sighted.py` | The model. It runs as a script, in Colab, or from the website. |
| `highs_mip.py` | The layer between the model and HiGHS: variables, rows, a neighbourhood search for models that are too large to solve in one piece, and the search for rules in conflict. |
| `real_rooms.py` | Converts the university classroom list (`BUILDING CODE`, `ROOM CODE`, `CATEGORY`, `CAPACITY`) into the model's `rooms` sheet. |

## Run it

```bash
pip install highspy pandas openpyxl
python comet_sighted.py                      # DATA_FILE in the settings block; None = small example
python real_rooms.py "sınıf kapasiteleri.xlsx" veri_s1.0.xlsx veri_s1.0_real_rooms.xlsx
```

## How it is solved

HiGHS is the only solver; no licence is needed. (Until December 2026 the model ran on Gurobi: commit `e3eef54` has the last version.)

1. A greedy pass places every class that the starting timetable does not. If all have a place, that is the start.
2. A small model (up to 50,000 coefficients) is solved in one piece and normally to optimality.
3. A larger one is improved step by step: some classes are set free (one that has no place, those of one person, course, subject or block, those in the way), HiGHS solves that part exactly with everything else fixed, and the better timetable is kept. The seed is `SEED`.
4. Up to 400,000 coefficients, the time that is left goes to the whole model again, for a better timetable or a bound. Above that no bound is known and the gap is reported as unknown.
5. Without a complete start, the `LEAVE_OUT` model first finds the fewest classes to leave out.

HiGHS 1.16.0 sometimes reports a wrong objective when it gets a starting solution (`verification/test_highs.py` has the case), so the objective is always recomputed from the solution.

## Changes from the version the team shared

* The hard-coded WLS licence of the shared notebook is removed. **Rotate that licence key**,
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
* `MAX_ROOM_CLASSES` (optional) lets each section try only its N smallest fitting room
  classes. The real room list has about 40 classes, so this shrinks the model. The
  Stage 2 guarantee still holds.
* `WARM_START` (optional) gives the solver a starting timetable as
  `{(section, meeting_from_0): (day, slot, room)}`. In re-plan mode the published timetable
  is used. Start meetings that break a hard rule (same instructor, block, lecture and its
  own recitation or lab, same section twice a day, hard order rule, room-class capacity) are
  dropped, and the solver fills in the rest. Published timetables do contain such clashes.
  The website passes the result of its fast built-in search here (Monday to Friday only,
  like the model). The room of a start meeting is always allowed for it, also when
  `MAX_ROOM_CLASSES` would leave that room out; otherwise the start of a full term is
  incomplete, and completing it moves many other classes.
* `LEAVE_OUT` (website) finds the fewest sections to leave out. Between equally good answers
  it takes the one that moves the fewest meetings of the starting timetable.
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

Environment variables: `TEAM_MODEL_ROOM_CLASSES` (default 8).
