# Defterdar engineering handoff · November 30, 2026

Defterdar plans Sabancı University course meetings, midterms and finals on one computer. Start here when taking over development. The [operator guide](./LOCAL_IMPLEMENTATION.md) covers installation, rule coverage, recovery and the November 29 benchmarks. The [feedback guide](./SHARED_FEEDBACK.md) covers the improvements and bugs board. The Next.js/MySQL document is historical.

## Starting revision and source of truth

The handoff branch is `codex/local-planner-handoff`. It descends from GitHub `main` at `4cf64b6b56aa934015de7e6b1d8f4b3b1409771c`. Three upstream commits arrived after `f5d6e26`. Their final tree added 78 files under `25 november new models data codes/`. The pending local implementation occupied different paths, so Git integrated the upstream history by fast-forward. The reference folder retains the uploaded Markdown, Python, inputs, outputs, notebooks and archives. All four top-level Word documents and both workbooks matched the previously used files by SHA-256.

In a checkout containing the handoff, run `git status --short --branch`, `git log -3 --oneline --decorate` and `git merge-base --is-ancestor 4cf64b6 HEAD`. A successful ancestry check exits with status 0. A checkout containing only the upstream upload will lack this guide and the local application backend. Create a working branch from the handoff commit before making the next change.

**Receiving a Git bundle.** Save the supplied bundle as `defterdar.bundle` in a folder you can write to, then run the following commands there. The clone option enables long filenames for this checkout on Windows. A deep Windows temporary folder exceeded Git's default path limit in handoff testing; a short destination such as `C:\src\defterdar` is convenient. The bundle contains the branch's complete Git history.

```powershell
git clone -c core.longpaths=true --branch codex/local-planner-handoff ./defterdar.bundle defterdar
cd defterdar
git remote set-url origin https://github.com/yucucan/Sabanci-University-Course-and-Exam-Scheduling.git
git switch -c course-placement-investigation
```

If the handoff branch is available on GitHub, substitute the repository URL for `./defterdar.bundle` in the clone command and skip the remote URL change.

## First hour on a new computer

1. Install Node.js 24, Python 3.11 or newer with venv, and Google Chrome for the browser suite. The Windows acceptance run used Node 24.15.0 and Python 3.14.4. Run the following from the checkout root. Setup installs npm packages from the lockfile and Python dependencies into a project-local virtual environment.

   ```powershell
   npm run setup:local
   npm run semester:prepare -- "25 november new models data codes/Course_Data_Fall2026.xlsx" "25 november new models data codes/Exam_Data_Fall2026.xlsx"
   npm start
   ```

2. Open [Shared semesters](http://127.0.0.1:3000/#semesters). A fresh browser opens as **Local planner**. Enter a name, attach the JSON printed by the prepare command under **Or choose workspace JSON**, then choose **Create semester**. The starter contains published course placements and exam demand. The two workbooks can also be imported individually into an empty semester through **Preview workbook**, **Review** and **Apply reviewed result**.
3. Open **Courses** to inspect sections and linked labs or recitations. **Teaching staff** covers instructors, TAs and LAs. Rules can apply independently of staff. **Exams** holds demand, preferred classroom type and allowed windows. **Allocate rooms and times** is the separate exam scheduling view. Open **Shared semesters** to generate a worker preview, inspect room assignments and findings, then apply or discard it. Generate a finals-only run with **Avoid teaching during exams** cleared to reproduce the benchmark below.
4. To work on an older private semester, select **Use a planner account** and use that account's email and terminal code. A new browser using the default Local planner shares the other unsigned browsers’ semesters on that installation. Owners can invite named viewers or editors. An operator can require named sign-in with `PLANNER_REQUIRE_SIGN_IN=1` in the launching environment. [Account and invitation instructions](./LOCAL_IMPLEMENTATION.md#optional-planner-sign-in)
5. Leave the server terminal open. The database survives restarts. A second computer gets its own database. To move a particular semester, export its workspace JSON. To move a complete embedded installation, stop the app and use `npm run db:backup` and `npm run db:restore` into a new folder. The Git handoff carries source and reference data. [Backup and restore commands](./LOCAL_IMPLEMENTATION.md#full-database-backup-and-restore)

## Follow one change through the system

| When working on… | Start here | Behavior to preserve |
| --- | --- | --- |
| Form fields, relationships and spreadsheet round trips | `frontend/src/core/app.ts`, `planning.js`, `proposal.js`, `exams.js`, `workspace.js` and `spreadsheet-io.js` under `frontend/src/core/` | Validate existing exports and older inputs. Keep course sections, linked activities, room type preferences, and teaching staff associations when updating a record. |
| A database-backed edit | `frontend/src/core/shared.js` → `server/planner.ts` → `server/workspace-state.ts` | Stable IDs, an operation ID and a base revision let retries and independent edits coexist. A conflicting edit keeps a recoverable draft. Review and Undo record revisions. |
| Identity or permissions | `scripts/dev.ts`, `scripts/site.ts`, `server/planner-auth.ts`, `db/migrations/002_planning.sql` | Local planner is a persistent database identity. Named accounts see their own memberships. Check permissions in the API as well as the UI. |
| Scheduling or workbook interpretation | `scripts/worker.ts` → `prototype/run_job.py` → `workbooks.py`, `semester.py`, `room_stage.py`, `semester_check.py`, `scenario_report.py` under `prototype/` | The worker reads a saved revision, stages a result, checks placements, then waits for explicit Apply. A newer revision requires a fresh preview. Keep provenance and original reference measurements available. |
| Database changes | `scripts/migrations.ts`, `scripts/local-database.ts`, `db/migrations/`, `scripts/backup.ts` | Embedded PGlite by default, optional loopback PostgreSQL. Applied SQL files have checksums. Add a new numbered migration for schema changes. Restore tests use an empty destination. |
| User reports | `frontend/src/core/feedback.js`, `server/feedback.ts`, `db/migrations/001_feedback.sql` | Shared improvements and bugs, retry-safe submissions and full visible JSON export on the local installation. |

The static demo can run without the server and keeps its workspace in browser storage. A semester opened in the running app saves into the database. The data folder is `.feedback-data/`. Generated starter JSON, operator credentials, virtual environments and backup archives are machine-local and excluded from version control.

## Reproduce the acceptance run

Use a second terminal at the repository root. The API and browser suites use isolated databases. To test against native PostgreSQL, point `TEST_DATABASE_URL` at a dedicated disposable database. Use the embedded default for the commands below. Close any previous test suite using the same external test database first.

```powershell
npm run typecheck
npm test
.venv\Scripts\python.exe -m unittest discover -s prototype
$env:WORKBOOK_DIR = (Resolve-Path '25 november new models data codes').Path
$env:WORKSPACE_JSON = (Resolve-Path 'local-imports/semester-874cb788d0b0.json').Path
$env:COURSE_SECONDS = '30'
npm run test:api
npm run test:browser
```

The JSON filename above is derived from the two shipped workbook contents in course-then-exam order. Regenerating it with different inputs prints a different path. On Linux or macOS, use `.venv/bin/python` and export the corresponding environment variables in the shell.

| Verified on the combined tree, November 30 | Observed |
| --- | --- |
| TypeScript, static UI and Python | Typecheck and both DOM verification scripts passed. All 15 Python unit tests passed, covering contiguous two-block packing, parallel multi-instructor wave alignment, split-part ordering, workbook `fixed_times`, weekday- and biweekly-aware teaching-date overlaps, starting-settings vs. strict-baseline reporting, shared two-room duplicate-proctor validation, 10 zero-false-claim section-evidence oracle cases, and the Fall 2026 `79 + 3 = 82` bound certificate. |
| API and browser | All three API suites and both Chrome tests passed. Coverage included default code-free access, account switching, membership isolation, desktop and phone layouts, both workbook imports, prepared JSON import, review, apply, undo, database restart and restore. The running default server also returned a local planner to a request without cookies. |
| Imports | 786 sections, 1,006 meeting parts, 82 rooms, 15 published meetings with unknown rooms. Exam import found 296 exams, 40 periods and 296 reference placements. Reimporting either workbook changed zero records. |
| Active course worker | 30-second budget (12.4 s elapsed across 8 search attempts). **704/786 sections and 921 meetings placed**, 82 sections unplaced, zero checked hard violations among placements (up from 693 sections and 908 meetings). Weighted cost dropped from 96,046.84 to **85,273.60**, with 212 moved meetings (vs. 198 at 693 placed), 68 room changes and 50.91% seat utilization. Fixed-time room optimization reached optimality, reducing modeled room cost from 1,139.40 to 1,031.60. Two disjoint academic blocks (`PLAN_ALL_S1` and `PLAN_EE_S3`) prove that at least 82 sections must remain unplaced under the shipped inputs and hard rules. |
| Active exam worker | 10-second budget, teaching conflict option cleared. All 296 exams placed in 305 room bookings, including eight multi-room exams. Zero reported hard violations and unseated students. All 305 room bookings still need proctor names. |

The older 1,599-section synthetic benchmark and peak memory figures are in the operator guide. The full time-assignment problem uses a bounded search. Solver optimality and the reported gap apply to the restricted room-assignment stage. Actual student-level daily counts require confirmed enrollment or cohort membership.

## What the new GitHub models contribute

The top-level November folder contains the authoritative copies for reproducing this handoff. The four Word files describe scope and requirements. The two Excel workbooks are the app's import inputs. The extracted `model v1/timetabling_v1/` and `model v1/exam_scheduling_v1/` directories include standalone research models, CSV inputs, notebooks, historical comparisons and their already-generated output. Their README files describe their independent Python/SciPy environments. The local app runs the worker in `prototype/`. The small PuLP model at `prototype/model.py` is a third, synthetic control. Use the saved reference results before deciding whether to integrate an upstream routine.

From the project root these read-only checks validate the uploaded results with their authors' scripts. Inspect printed FAIL and info counts as the scripts print findings without setting a failing exit code for each rule.

```powershell
.venv\Scripts\python.exe '25 november new models data codes/model v1/timetabling_v1/validate.py'
.venv\Scripts\python.exe '25 november new models data codes/model v1/exam_scheduling_v1/validate_exam.py'
```

The uploaded course timetable (`timetable_base.csv`) covers **786 sections and 1,006 meetings**, matching the imported Fall 2026 workspace one-for-one with zero unmatched sections, meeting parts or block lengths. Its validator reported zero failures in its listed checks and **two informational instructor overlaps** (`INS182` on Thursday slot 8 `16:40–17:30`, where three `NS 101` lectures `NS101-LEC-H`, `NS101-LEC-B` and `NS101-LEC-D` overlap, and Thursday slot 9 `17:40–18:30`, where `NS101-LEC-B` and `NS101-LEC-D` overlap; the reference model exempted `INS182`, `INS183` and `INS198` from lecture clash checks because BannerWeb's team-taught lecture pairs were collapsed to a single primary instructor). Its R2 academic-block check applies only to lectures and skips pairs of multi-section courses (`PLAN_ALL_S1` is unconstrained), and its R3/R4 instructor checks skip recitations, discussions and labs. Evaluating the mapped 1,006 reference placements in `semester_check.verify_courses` produced **936 findings** (932 pairwise overlap conflicts across academic blocks and coded recitation/discussion instructors, plus 4 non-lecture staff unavailability violations on `BAN601-REC-0`, `CIP101-OTH-C`, `MATH204-REC-B2` and `MATH204-REC-C3`). See the [proof of the app's 704-section limit and policy questions](./LOCAL_IMPLEMENTATION.md#fall-2026-course-placement-limit).

## Recommended first contribution

1. Reproduce the **704-section / 921-meeting** Fall 2026 candidate (`weightedCost = 85,273.60`, 212 moved meetings, 68 room changes, zero hard violations). The placement count matches the proven 704-section upper bound (`786 − 79 − 3`) under the current hard rules.
2. Confirm three university policies with the planning team before changing default strict enforcement: (a) how academic blocks (`R2`) apply to recitations/discussions/labs and pairs of multi-section courses such as `PLAN_ALL_S1`; (b) who actually teaches recitations and discussions currently attributed to a single coded course coordinator (e.g., `INS218` across 34 `SPS 101` and 15 `SPS 102` discussions); and (c) how team-taught simultaneous lectures (`NS 101` under `INS182`, `NS 102` under `INS183`, `PHYS 113` under `INS198`) should be represented. Planners can now select any unplaced section in `#semesters`, `#issues` or `#planning` using **Why wasn’t this section placed?** to inspect its imported instructor role, academic block arithmetic (`79 + 3 = 82` without claiming any specific discussion is individually inevitable), eligible rooms, candidate time windows and eliminating rules, input-hash provenance, and hypothetical relaxation previews (**Best scenario found within 30 seconds**, placing **786/786** Fall 2026 sections and **1,006/1,006** meetings with `367` audited exceptions and `0` physical violations before explicit **Apply**).
3. If the inputs and hard rules stay unchanged, target lower schedule disruption among 704-section candidates (comparing against 212 moved meetings, 68 room changes and a weighted cost of 85,273.60). The upper-bound proof fixes the maximum section count only.
4. For exams, request verified proctor assignments, seating capacities and membership data from the planning team. Keep evidence for any policy decision alongside the benchmark. Update the operator guide when behavior or verified numbers change.

## Copy into the next coding agent

```text
Continue the Defterdar local course and exam scheduling project from the provided branch. Read docs/TEAM_HANDOFF.md and docs/LOCAL_IMPLEMENTATION.md first. Check the branch, working tree and ancestry of upstream commit 4cf64b6. Preserve local edits, the November reference files and the local database. Run the documented setup and acceptance commands using the workbooks in the repository. Keep local-first operation, code-free Local planner access, optional named accounts, revisioned saves, independent validation and explicit Apply.

Reproduce the Fall 2026 course result of 704 placed sections, 921 meetings, 212 moved meetings, weighted cost 85,273.60 and zero hard findings. Under the shipped weekly grid, academic blocks and coded instructor assignments, two disjoint bounds (79 in PLAN_ALL_S1 and 3 in PLAN_EE_S3) certify that at least 82 sections must remain unplaced. Investigate reducing moved meetings and weighted cost while keeping 704 placed, or evaluate faculty-confirmed academic-block and teaching-staff rules in a separate scenario with provenance.
```
