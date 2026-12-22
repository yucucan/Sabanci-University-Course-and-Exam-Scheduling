# Defterdar engineering handoff

Defterdar plans Sabancı University course meetings, midterms and finals both locally (embedded PGlite on `127.0.0.1`) and in the cloud (Railway Docker container with PostgreSQL and `APP_PASSWORD` gate). Start here when taking over development. The [operator guide](./LOCAL_IMPLEMENTATION.md) covers installation, rule coverage, recovery and benchmarks. The [feedback guide](./SHARED_FEEDBACK.md) covers the improvements and bugs board. The [implementation plan](./IMPLEMENTATION_PLAN.md) covers architecture and Railway deployment.

## Starting revision and source of truth

Develop on `main` in `yucucan/Sabanci-University-Course-and-Exam-Scheduling`. Production Railway deployments build from `DatartApps/Course-Scheduling`, updated via pull requests from `main`.

## First hour on a new computer

1. Install Node.js 24, Python 3.11 or newer with venv, and Google Chrome for the browser suite. Run the following from the checkout root. Setup installs the npm packages from the lockfile and the Python dependencies into a project-local virtual environment. The prepare command turns the two November workbooks into one semester file under `local-imports/`. Run it before the first start.

   ```powershell
   npm run setup:local
   npm run semester:prepare -- "25 november new models data codes/Course_Data_Fall2026.xlsx" "25 november new models data codes/Exam_Data_Fall2026.xlsx"
   npm start
   ```

2. Open [Shared semesters](http://127.0.0.1:3000/#semesters). A fresh browser opens as **Local planner**. An empty database is filled on the first start: with the prepared semester as **Fall 2026 · Sabancı University**, or with the BannerWeb timetable of Fall 2026-2027 when the prepare command was not run. Select it and choose **Open semester**. To add another one, enter a name and attach a workspace JSON under **Or choose workspace JSON**, or choose a term under **Historical BannerWeb archive** and **Load historical semester into database**. A workbook goes into an open semester through **Preview workbook**, **Review** and **Apply reviewed result**. It can be a course, exam or team model (`veri_s*.xlsx`) workbook, or the university's classroom list.
3. Open **Courses** to inspect sections and linked labs or recitations. **Teaching staff** covers instructors, TAs and LAs. Rules can apply independently of staff. **Exams** holds demand, preferred classroom type and allowed windows. **Allocate rooms and times** is the separate exam scheduling view. Open **Shared semesters** to generate a worker preview, inspect room assignments and findings, then apply or discard it. **Course scheduler** chooses between the built-in search and the team model. The **EN/TR** switch in the header changes the language of every page, including server errors and run reports.
4. To work on an older private semester, select **Use a planner account** and use that account's email and terminal code. A new browser using the default Local planner shares the other unsigned browsers’ semesters on that installation. Owners can invite named viewers or editors. An operator can require named sign-in with `PLANNER_REQUIRE_SIGN_IN=1` in the launching environment. [Account and invitation instructions](./LOCAL_IMPLEMENTATION.md#optional-planner-sign-in)
5. Leave the server terminal open. The database survives restarts. A second computer gets its own database. To move a particular semester, export its workspace JSON. To move a complete embedded installation, stop the app and use `npm run db:backup` and `npm run db:restore` into a new folder. The Git handoff carries source and reference data. [Backup and restore commands](./LOCAL_IMPLEMENTATION.md#full-database-backup-and-restore)

## Follow one change through the system

| When working on… | Start here | Behavior to preserve |
| --- | --- | --- |
| React UI pages & state | `frontend/src/App.tsx`, page modules (`planning/`, `rules/`, `exams/`, `courses/`, `semesters/`, `timetable/`), and `frontend/src/core/` (`app.ts`, `planning.ts`, `exams.ts`, `workspace.ts`, `spreadsheet-io.ts`) | Validate existing exports and older inputs. Keep course sections, linked activities, room type preferences, and teaching staff associations when updating a record. |
| A database-backed edit | `frontend/src/core/shared.ts` → `server/planner.ts` → `server/workspace-state.ts` | Stable IDs, an operation ID and a base revision let retries and independent edits coexist. A conflicting edit keeps a recoverable draft. Review and Undo record revisions. |
| Identity, cloud gate & permissions | `scripts/dev.ts`, `scripts/site.ts`, `server/app-gate.ts`, `server/planner-auth.ts`, `db/migrations/002_planning.sql` | Local planner is a persistent database identity offline. In cloud mode (`RAILWAY_ENVIRONMENT`, `APP_PASSWORD`, `ALLOWED_HOST`, or `DATABASE_URL`), `server/app-gate.ts` enforces `/login` and fails closed (`503`) if `APP_PASSWORD` is missing. |
| Scheduling or workbook interpretation | `scripts/worker.ts` → `prototype/run_job.py` → `workbooks.py`, `semester.py`, `team_model.py`, `room_stage.py`, `semester_check.py`, `scenario_report.py` under `prototype/` | The worker reads a saved revision, stages a result, checks placements, then waits for explicit Apply. A newer revision requires a fresh preview. Keep provenance and original reference measurements available. |
| Database changes | `scripts/migrations.ts`, `scripts/local-database.ts`, `server/database.ts`, `db/migrations/`, `scripts/backup.ts` | Embedded PGlite offline by default; native PostgreSQL when `DATABASE_URL` (cloud) or `LOCAL_POSTGRES_URL` is set. Applied SQL files have checksums. Add a new numbered migration for schema changes. |
| Text in Turkish | `frontend/src/i18n/en.ts` and `tr.ts` for the pages, `frontend/src/i18n/server.tr.json` for server errors and run reports ([how it works](../frontend/README.md#translation)) | The server and the worker write English and store it. The browser translates it when it is shown, so older runs read in Turkish too. A new message without Turkish fails `serverText.test.ts` or `test_translations.py`. |
| User reports | `frontend/src/core/feedback.ts`, `server/feedback.ts`, `db/migrations/001_feedback.sql` | Shared improvements and bugs, retry-safe submissions and full visible JSON export. |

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

The JSON filename above is derived from the two shipped workbook contents in course-then-exam order. Regenerating it with different inputs prints a different path. On Linux or macOS, use `.venv/bin/python` and export the corresponding environment variables in the shell. GitHub Actions runs all of these suites on every pull request, without the three workbook variables.

The course and exam runs below were measured on December 22, 2026 on the prepared Fall 2026 semester, on a 4-core Linux machine with HiGHS 1.16.0. The search has a time budget, so counts can differ by a few sections between computers.

| Run | Result |
| --- | --- |
| Imports | 786 sections, 1,006 meeting parts, 82 rooms, 15 published meetings with unknown rooms. The exam import finds 296 exams, 40 periods and 296 reference placements. Reimporting either workbook changes zero records. |
| Courses, built-in search, default rules, 30-second budget | **749/786 sections and 969 meetings placed**, zero hard violations, in 6 seconds. Weighted cost 40,581.14, 233 moved meetings, 70 room changes, 51.66% seat utilization. The run itself proves that no more than 751 can be placed under these rules. |
| Same run with **TA-staffed labs, recitations & discussions** | **786/786 sections and 1,006 meetings placed**, zero hard violations, weighted cost 3,215.17, 197 moved meetings, 60 room changes. |
| Courses with **Stricter** academic blocks | 701/786 sections and 918 meetings placed. This is the rule used before December 13, when the result was 704. At most 704 can be placed under it. |
| Exams, 10-second budget, **Avoid teaching during exams** cleared | All 296 exams placed in 305 room bookings, including eight multi-room exams. Zero hard violations and unseated students. All 305 room bookings still need proctor names. |
| Real BannerWeb terms, built-in search | Fall 2026 975/975 and Fall 2025 938/938 sections, no conflicts. All 83 terms: [PAST_TERMS_CHECK.md](./PAST_TERMS_CHECK.md). |
| Courses, team model on the prepared semester | Without a Gurobi licence (HiGHS), 60 seconds ends with “no timetable found” and 300 seconds places 565/786 with zero hard violations. Use the built-in search for this semester. On the BannerWeb Fall 2026 term the team model places 975/975. |

The full time-assignment problem uses a bounded search. Solver optimality and the reported gap apply to the restricted room-assignment stage. Actual student-level daily counts require confirmed enrollment or cohort membership. The [operator guide](./LOCAL_IMPLEMENTATION.md#fall-2026-course-placement-limit) explains the 37 unplaced sections and keeps the older measurements.

## What the November reference models contribute

The top-level November folder contains the authoritative copies for reproducing this handoff. The four Word files describe scope and requirements. The two Excel workbooks are the app's import inputs. The extracted `model v1/timetabling_v1/` and `model v1/exam_scheduling_v1/` directories include standalone research models, CSV inputs, notebooks, historical comparisons and their already-generated output. Their README files describe their independent Python/SciPy environments. The local app runs the worker in `prototype/`. The small PuLP model at `prototype/model.py` is a third, synthetic control. The team's current course model is newer than these files: it is `model/comet_sighted.py` ([model/README.md](../model/README.md)), and the website runs it through `prototype/team_model.py`. There is no team exam model in the app, so exams always use the built-in search.

From the project root these read-only checks validate the uploaded results with their authors' scripts. Inspect printed FAIL and info counts as the scripts print findings without setting a failing exit code for each rule.

```powershell
.venv\Scripts\python.exe '25 november new models data codes/model v1/timetabling_v1/validate.py'
.venv\Scripts\python.exe '25 november new models data codes/model v1/exam_scheduling_v1/validate_exam.py'
```

The uploaded course timetable (`timetable_base.csv`) covers **786 sections and 1,006 meetings**, matching the imported Fall 2026 workspace one-for-one with zero unmatched sections, meeting parts or block lengths. Its validator reported zero failures in its listed checks and **two informational instructor overlaps** (`INS182` on Thursday slot 8 `16:40–17:30`, where three `NS 101` lectures `NS101-LEC-H`, `NS101-LEC-B` and `NS101-LEC-D` overlap, and Thursday slot 9 `17:40–18:30`, where `NS101-LEC-B` and `NS101-LEC-D` overlap; the reference model exempted `INS182`, `INS183` and `INS198` from lecture clash checks because BannerWeb's team-taught lecture pairs were collapsed to a single primary instructor). Its R2 academic-block check applies only to lectures and skips pairs of multi-section courses (`PLAN_ALL_S1` is unconstrained), and its R3/R4 instructor checks skip recitations, discussions and labs. Evaluating the mapped 1,006 reference placements in `semester_check.verify_courses` under the stricter block rule produced **936 findings** (932 pairwise overlap conflicts across academic blocks and coded recitation/discussion instructors, plus 4 non-lecture staff unavailability violations on `BAN601-REC-0`, `CIP101-OTH-C`, `MATH204-REC-B2` and `MATH204-REC-C3`). See the [placement limits and policy questions](./LOCAL_IMPLEMENTATION.md#fall-2026-course-placement-limit).

## Open work

1. **Policy answers from the planning team.** (a) Who teaches the recitations and discussions that BannerWeb lists under one coordinator? The 37 sections left out of the Fall 2026 workbook run are all of this kind: 27 `SPS 101` discussions under `INS218` and 10 `MATH 101` recitations under `INS155`. (b) How do academic blocks apply to recitations, discussions, labs and pairs of multi-section courses? The default follows the team model. (c) How should team-taught simultaneous lectures (`NS 101` under `INS182`, `NS 102` under `INS183`, `PHYS 113` under `INS198`) be recorded?
2. **Laboratory shortage in `veri_s1.0.xlsx`.** With the 79 real classrooms, 70 lab sections have more than 24 students and need 140 hours a week, and the two labs that are large enough offer 108.
3. **Exam data.** Verified proctor assignments, exam seating capacities and student or cohort membership are needed to check the daily limit for real students.
4. **Team model.** It plans Monday to Friday only and does not combine rooms. A full Gurobi licence is needed to improve large terms. Its own solver notes are written in Turkish and appear in Turkish in both languages.

Keep the evidence for any policy decision alongside the benchmark. Update this page and the operator guide when behavior or verified numbers change.

## Copy into the next coding agent

```text
Continue the Defterdar course and exam scheduling project from the latest main branch. Read docs/TEAM_HANDOFF.md, docs/LOCAL_IMPLEMENTATION.md, frontend/README.md and model/README.md first. Preserve local edits, the November reference files and the local database. Run the documented setup and acceptance commands using the workbooks in the repository. Keep both ways of running the app (local, and the Railway container behind APP_PASSWORD), code-free Local planner access, optional named accounts, revisioned saves, independent validation and explicit Apply.

model/comet_sighted.py is the team's course model and is authoritative for the scheduling rules. The built-in search follows the same academic block rule by default. Check a scheduling change against the Fall 2026 workbook (749 of 786 sections with the default rules, 786 of 786 with TA-staffed labs, recitations & discussions, no hard violations) and against the BannerWeb terms (975/975 for Fall 2026, 938/938 for Fall 2025). Every text a user can see needs English and Turkish.
```
