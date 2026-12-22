# Running and maintaining Defterdar locally

## Current implementation

The local application serves the website and the API from the same Node.js process. A PostgreSQL-compatible PGlite database stores feedback, users, semester memberships, invitations, revision snapshots, and scheduling jobs on disk. A worker started by the same application polls the database and runs Python for each workbook import or scheduling request. The browser can still open the static demonstration separately.

A local installation is one application instance per database folder on one computer. The server binds to the IPv4 loopback interface. The same application also runs in the cloud, see [Run it on Railway](#run-it-on-railway). Separate browser profiles on that computer can use different planner identities. Each computer running its own installation has its own database. Transferring a semester between computers uses a workspace export. Transferring the complete installation uses a database backup.

### What is implemented

| Area | Implementation |
| --- | --- |
| Website | React and TypeScript pages in English and Turkish. The course, classroom, teaching staff, rule, timetable, exam and feedback screens share the same navigation. Shared semesters supplies sign-in, invitations, imports, run review and revision history. |
| Access | The app opens directly as **Local planner**. Browser profiles on this installation share semesters created under that identity. Optional named accounts have separate memberships. The API checks the active planner’s role for each semester operation. |
| Storage | SQL tables hold access controls, job leases and revision metadata. Each revision contains a complete workspace in JSONB. Stable IDs identify editable records when concurrent changes are merged. |
| Collaboration | The server merges edits to different records and reports conflicts on overlapping edits. A browser draft can be retried or exported. Undo records a new revision and retains unrelated changes when possible. |
| Workbooks | Both supplied Fall 2026 layouts produce a private staged preview. Reimport of identical content preserves the current revision. The source checksum, comparison tables, capacity sources and anonymous instructor identifiers accompany the semester. |
| Scheduling | Background jobs read one immutable revision. The time search constructs feasible course or exam placements. HiGHS then optimizes competing room assignments jointly at the selected times. The worker checks the resulting candidate before enabling Apply. A course run can use the team model instead of the built-in search. |
| Existing prototype | The PuLP and HiGHS course model remains available for small exact-model experiments. The semester worker reports time-search attempts, room-model status and bounds, and the number left unplaced. |
| Feedback | Visitors to the local installation can submit improvements and bugs and download its complete visible archive. |
| Language | The **EN/TR** switch in the header changes every page. Server errors and run reports are stored in English and translated when they are shown, so older runs read in Turkish too. Names, codes and a few solver notes that the team model writes in Turkish stay as they are. |
| Hosting | Local, or one Railway container behind a shared password. |

## Install and start

Use Node.js 24 and Python 3.11 or newer. Open a terminal in the repository root. The first command downloads the dependencies listed in the lockfile and Python requirements, builds a virtual environment under `.venv`, and uses the same interpreter on subsequent starts.

```powershell
npm run setup:local
npm start
```

Open [Shared semesters](http://127.0.0.1:3000/#semesters). Keep the terminal open. Once the dependencies are installed, ordinary use, workbook imports, scheduling and sign-in all run offline. Stop the application with Ctrl+C before closing the terminal. On later visits use `npm start`.

1. Open **Shared semesters**. On a fresh browser, **Local planner** is ready to use immediately. On the first start an empty database is filled with a Fall 2026 semester: the prepared workbook semester when it exists (see the next section), otherwise the BannerWeb timetable of Fall 2026-2027. Choose it and select **Open semester**. A browser already signed in to a named account keeps that account until sign-out or session expiry.
2. To start another one, create a semester. Leave **Copy current workspace** unchecked for a clean import. **Historical BannerWeb archive** loads any past term. Select it to migrate the open demo or an existing browser workspace.
3. To share a semester with a named account, the owner creates a single-use editor or viewer invitation. In another profile, choose **Use a planner account**, sign in, paste the code under **Invitation code**, and click **Join semester**. The same invitation flow lets a named owner grant **Local planner** access to an older semester. Invitations expire after seven days.
4. Open **Courses**, **Teaching staff**, **Classrooms**, **Rules** or **Exams** to edit records. The header identifies the active semester and saved revision. **Refresh semester** loads changes made by another profile. **Return to local workspace** reopens the personal browser demo.
5. If a save conflicts, download the draft before choosing **Discard draft and reload**. For a temporary connection failure, keep the tab open and retry. A pending draft is retained in that tab's session storage when the browser permits it.

## Start with the supplied Fall 2026 data

The two November workbooks, `Course_Data_Fall2026.xlsx` and `Exam_Data_Fall2026.xlsx`, can be turned into one starter workspace with the command below. It writes `local-imports/semester-874cb788d0b0.json`. When this file exists before the first start, the app opens it as **Fall 2026 · Sabancı University**. Otherwise, in **Shared semesters**, type a semester name, choose this file under **Or choose workspace JSON**, then select **Create semester**. The database records the current planner as its owner. The starter preserves published course placements and unassigned exams. Candidate schedules still require review and Apply.

The generated starter is excluded from Git. The source workbooks are included in the November reference directory. From the repository root, run the following in PowerShell. The command prints the path to select in the browser.

```powershell
npm run semester:prepare -- "25 november new models data codes/Course_Data_Fall2026.xlsx" "25 november new models data codes/Exam_Data_Fall2026.xlsx"
```

## Import, schedule, compare and recover a revision

1. In **Shared semesters**, choose a workbook (course, exam, team model or the university's room list) and select **Preview workbook**. The import limits are 2 MB compressed and 32 MB expanded. The workbook and its data stay on this computer.
2. Open **Review** when the worker finishes. Examine source row counts, changed records and findings. **Apply reviewed result** creates a revision. An invalid workbook leaves the prior revision intact. Reimport of identical source bytes reports zero changes.
3. Course runs read the enabled sections and connected activities. In **Schedule planning**, generate a shared candidate. In **Shared semesters** you can choose the scheduler, set the time budget, freeze course times, provide a seat margin, and override scheduling weights. The course report includes placement counts, moved times and rooms, unused seat-blocks and the input baseline.
4. Add midterms and finals under **Exams**. Enter demand, duration, room preference and any confirmed cohort identifiers. Allowed exam windows are under the exam list. The Fall 2026 preset adds four final periods per day from January 4 through January 13, 2027.
5. Use **Allocate rooms and times** for exam placement. Weekly teaching conflict checks are on by default. For a finals-only period after teaching has ended, clear this option. The report shows per-room seats, student counts and uncovered proctor assignments. Pairwise enrollment estimates support spacing decisions. Confirmed group membership enables daily-limit checks for the covered groups.
6. Two runs of the same kind against the same revision can be compared. Review the first, then select **Compare** on the other. A later edit invalidates the earlier preview for Apply. Generation, cancellation, comparison and review do not change the semester.
7. **Revision history** records the actor and timestamp. **Download revision** exports a specific state with its schema version, revision and time zone. **Undo change** reverses a revision where later edits allow it. Whole-workspace JSON imports and existing inventory and intake CSV workflows remain available.

### Optional planner sign-in

Choose **Use a planner account** to open semesters belonging to an email address. Select **Get sign-in code** and enter the six-digit code printed in the server terminal. It expires after ten minutes. **Sign out** returns to the shared local planner in the default setup.

To require a separate account for every planner, stop the app and run these commands in PowerShell. To restore the default, stop the app, run `Remove-Item Env:PLANNER_REQUIRE_SIGN_IN` in that terminal, and restart it. To keep working on a local semester in required-sign-in mode, use an invitation to grant your named account access before switching modes.

```powershell
$env:PLANNER_REQUIRE_SIGN_IN = '1'
npm start
```

If the server is already running in another terminal, enter your email on the sign-in screen first. In a terminal in the same repository, run `npm run local:code -- your-email@example.com`. Enter the newly printed code in the browser. This replaces the previous code. The command uses a per-start operator credential stored in the private `.local-runtime/` folder. The website serves only approved frontend assets. A local planner email does not need an external mailbox.

### What a solver result means

The course time stage attempts several orderings within its budget, including fixed meetings first, room scarcity, and reconsidering previously unplaced sections. It keeps the candidate with the lowest measured weighted cost. The exam time stage accounts for eligible windows, conflicts and grading delay while reserving enough seats for each sitting.

The second stage uses binary PuLP variables and HiGHS to assign rooms jointly at the selected times. Each course meeting gets one room. Each exam gets enough combined exam seats. Room exclusivity applies over overlapping intervals. Existing named exam coverage is preserved. The model includes the first-stage rooms and a shortlist of eligible alternatives. A better result goes through the independent checker before Apply. If optimization exhausts its budget, the valid first-stage placement remains available.

Expand **Room optimization** in the run review to see the model size, solver version and status, room cost, finite lower bound and relative gap when available. An optimal room result applies to the selected times and candidate rooms. The semester time search does not establish whole-schedule optimality.

### Team model engine and team workbooks

A course run can use one of two schedulers. Choose it under **Course scheduler** in **Shared semesters**.

* **Built-in search (fast)** is the time search and HiGHS room stage described above. Its default rules now match the team model (**Team model rule**). Within an academic block, the sections every block student must attend never overlap: the only lecture of a single-section course, and a course's only recitation, lab or discussion of its type. For multi-section courses, block students must find seats in lecture sections that do not clash with each other. A recitation, lab or discussion never overlaps a lecture of its own course. **Stricter** keeps the earlier rule that covered every section and every pair. **Soft** turns block overlaps into penalties. Single blocks can be set to **Soft (Weighted)** or **Off** under **Rules**, and both schedulers follow that.
* **Team model** runs `model/comet_sighted.py` (see [model/README.md](../model/README.md)) through `prototype/team_model.py`. It uses Gurobi when a full licence is available (the `GRB_WLSACCESSID`, `GRB_WLSSECRET` and `GRB_LICENSEID` environment variables, or `gurobi.lic`). Without a licence, or when the licence has expired or cannot be read, it uses HiGHS, and the run review says why. The time limit is up to 900 seconds, and choosing the team model suggests 300. A quick built-in search runs first and gives the solver a starting timetable, so even a short run returns a usable timetable. More time lowers the objective. The review shows a **Team model** panel with the solver, objective, gap, the model's own check, block feasibility and soft-rule counts. The website's independent checker still runs before **Apply**. `TEAM_MODEL_ROOM_CLASSES` (default 8) limits each section to its smallest fitting room classes, and `TEAM_MODEL_SOLVER` forces `gurobi` or `highs`.

**Preview workbook** also accepts the team model's workbook (`veri_s*.xlsx`: `time_grid` with `slot`/`start`, `sections` with `distribution`/`enrollment`/`room_req`, `meeting` numbered from 1). It also accepts the university classroom list (`BUILDING CODE`, `ROOM CODE`, `CATEGORY`, `CAPACITY`). A team workbook creates unplaced sections. The team model engine reads its `prerequisites`, `block_enrollment`, `order_required`, `order_exceptions` and `faculty_hours` sheets. The room list updates or adds rooms as `BUILDING CODE` (for example `FENS G032`), with the official capacity and category. Laboratories get the `lab` equipment. Rooms already used in the semester but missing from the list are kept and reported.

Verified on December 13, 2026: `veri_s0.4.xlsx` with the 79 real classrooms placed 348/348 sections with the built-in search (0 violations). The team model placed 348/348 with HiGHS in about 9 minutes (0 website violations, model check passed, all blocks feasible). `veri_s1.0.xlsx` (632 sections) placed 632/632 with both engines. With HiGHS and 600 seconds, the team model kept the built-in start, because HiGHS did not finish the root LP. A full Gurobi licence is needed to improve the start. With the 79 real classrooms, `veri_s1.0` cannot be scheduled at all. The precheck shows this in about a second: 70 lab sections have more than 24 students, need 140 lab hours, and fit only in the two large labs (FENS 1033 and FENS G049/G050), which offer 2 × 54 = 108 hours. The built-in search places 612/632 sections.

### Room coverage and preferences

Edit an assigned exam to choose extra rooms. The primary room uses the exam invigilator. Additional rooms can have individual proctors, and planners can enter surname ranges where they know the roster. **Download exam allocations (CSV)** exports one row per room, with the date, time, exam seats, students, proctor and surname range. Unassigned sittings are included in the file.

The course worker supports an accessibility room-type request on a teaching staff record, exact room-code preferences in course intake, preferred calendar blocks, and weighted soft relationships between courses or sections. Binding availability and hard relationships still constrain placements. Imported estimates and comparison schedules remain accessible in the reviewed run.

### Section evidence inspector, unplaced diagnostics and hypothetical relaxations

Every shared course or exam run (`#semesters`) and browser workspace check (`#issues` and `#planning`) includes:

1. **Three-tier section & policy evidence ("Why wasn’t this section placed?"):** Selecting any unplaced section displays its activity type, linked lecture/lab relationship, imported instructor and role provenance (flagging coded coordinators assigned across >5 non-lecture sections), academic blocks, eligible classrooms, and a full candidate time-window table showing which rule and placed assignment eliminates each option. Each card records a deterministic SHA-256 `inputHash` (invalidating stale cards when inputs or rules change) and classifies the section without false impossibility claims into **Tier 1** (either *individually impossible* on an empty timetable, or belonging to a *certified combinatorial group bound* such as `PLAN_ALL_S1` while noting the count bound never forces omitting that specific named section), **Tier 2** (*blocked while current placements stay fixed — could replace another placed section*), or **Tier 3** (*open placement exists / search budget stopped — impossibility not proven*).
2. **Traceable run provenance & honest baseline labels:** Every worker preview (`schedulerVersion: "semester-2"`) records `provenance` (`inputHash`, `stateHash`, `startingSettings`, `effectiveSettings`, `startingWasStrict`, `unplacedWithStartingSettings`, `strictBaselineUnplaced`, `configuredBudgetSeconds`, `elapsedSeconds`, `stopReason`, and Python/PuLP/HiGHS versions). A `strictBaselineUnplaced` figure is reported only when the initial pass actually ran under strict rules; otherwise the report labels the count **unplaced with your starting settings**.
3. **Hypothetical constraint-relaxation previews (`Fit all sessions`):** Planners can toggle individual constraint relaxations, launch a scoped hypothetical preview directly from a section's evidence card, or run **Fit all sessions**, labeled **Best scenario found within N seconds (hypothetical relaxation preview — not approved university policy)**. Physical room exclusivity, configured teaching blocks and required lab equipment remain enforced, and every preview stays read-only with an explicit exception audit table until **Apply** (reversible via **Undo**). On the prepared Fall 2026 semester (December 22, 2026), the default rules place **749/786** sections with 0 exceptions, while **Fit all sessions** previews **786/786** sections (`1,006` meetings, `weightedCost = 3,196.32`, `196` moved meetings, `57` room changes, `0` physical or unrelaxed violations) with `377` audited hypothetical exceptions (`319` block/cohort overlaps, `50` TA-staffed non-lecture coordinator overlaps, and `8` published parallel lecture overlaps).

## What is on disk

The default database is `.feedback-data/` in the repository root. The directory name preserves earlier feedback installations and now includes all semester data. One adjacent SQLite lock file provides a crash-released operating-system lock. PostgreSQL stores the application records. The server, backup utility and moderation utility all acquire the lock before opening PGlite. Keep the data folder, lock files and backups out of Git.

Set optional variables in the terminal that starts the app. `LOCAL_DB_DIR` selects the embedded data folder, `PORT` selects the loopback port and `PYTHON_BIN` selects a worker interpreter. For example, set `$env:PORT = "3001"` before starting if another application owns port 3000. Use the same browser address and port on later visits to retain browser-local data.

For an existing PostgreSQL installation on this computer, create a dedicated database owned by a local application role and set `LOCAL_POSTGRES_URL` to its connection string. The app accepts a loopback hostname and applies the same versioned migrations when it starts. Store the password in the launching environment. Embedded PGlite is the tested default. The standalone worker command, `npm run worker`, is available for a second worker using this local PostgreSQL connection.

## Run it on Railway

The `Dockerfile` builds one container with Node, Python and the solvers. Set these variables on the service:

| Variable | Purpose |
| --- | --- |
| `APP_PASSWORD` | The shared password of the `/login` page. Without it, a cloud deployment answers every request with `503`. |
| `SECRET_KEY` | Signs the login cookie. Without it, everyone signs in again after each restart. |
| `DATABASE_URL` | The PostgreSQL connection string. Without it, data is lost on each deployment unless `LOCAL_DB_DIR` points at a persistent volume. |
| `ALLOWED_HOST` | The public host name the app accepts. |

The health check address is `/health`. The app counts as a cloud deployment when any of `APP_PASSWORD`, `DATABASE_URL`, `ALLOWED_HOST` or Railway's own variables is set. For a Gurobi licence in the cloud, add the three `GRB_…` variables. Never commit any of these values. The repository only has the empty template in `.env.example`.

## Full database backup and restore

Stop the app with Ctrl+C. Run the following from the repository root. The default backup command creates a timestamped gzip archive under `local-backups/`. You can also choose an explicit filename. Existing archives and restore destinations are protected against overwrite.

```powershell
npm run db:backup -- local-backups/before-replanning.tar.gz
npm run db:restore -- local-backups/before-replanning.tar.gz local-restored-fall
$env:LOCAL_DB_DIR = "local-restored-fall"
npm start
```

Sign in again, open the semester and verify its revision and board entries. Restore preserves memberships, records, revision history, feedback and completed runs. It clears sign-in codes, sessions and outstanding invitation codes. Interrupted jobs become queued again. To return to the original installation, stop the app, remove the override with `Remove-Item Env:LOCAL_DB_DIR` and start it again. A backup contains private academic data and should be stored with the same access restrictions as the source computer. For standalone PostgreSQL use its native `pg_dump` and restore to a separate database with `pg_restore`.

## Implementation map

| Location | What it owns |
| --- | --- |
| `frontend/src/core/shared.ts`, `frontend/src/core/schedule-review.ts`, `frontend/src/core/exams.ts`, `frontend/src/core/feedback.ts` | Profile and semester selection, save state and recovery, staging, run comparisons, unplaced diagnostics, multi-strategy ways-to-fit comparison, section splitting, course and exam constraint-relaxation previews (`Fit all`), revisions, and the feedback board. |
| `frontend/src/serverText.ts`, `frontend/src/i18n/server.tr.json` | Turkish text of server errors and run reports. |
| `server/app-gate.ts` | The shared password page of a cloud deployment. |
| `prototype/team_model.py`, `model/comet_sighted.py` | The team model engine: turns a semester into the model's tables, solves it with Gurobi or HiGHS, and returns a candidate for the same review. |
| `scripts/dev.ts`, `scripts/site.ts` | Local and cloud server, same-origin static assets and JSON API, local sign-in delivery, integrated scheduling worker, startup and shutdown. |
| `server/planner-auth.ts`, `server/planner.ts` | Code verification, session cookies, role checks, invitations, revision and job transactions. |
| `server/workspace-state.ts` | Shared import validation, record identifiers and concurrent-change detection. Courses and their nested activities are merged as one record when detecting a conflict. |
| `db/migrations/` | Checksummed PostgreSQL migrations for feedback, memberships, revisions, jobs and leases. |
| `scripts/worker.ts`, `prototype/run_job.py` | Queue claiming, lease renewal, bounded execution, cancellation, retry and result staging. |
| `prototype/workbooks.py`, `prototype/semester.py`, `prototype/section_evidence.py`, `prototype/relaxations.py`, `prototype/room_stage.py`, `prototype/semester_check.py`, `prototype/scenario_report.py` | Workbook mappings, weekday- and biweekly-aware date-overlap time search, recheckable combinatorial bounds and 3-tier per-section infeasibility evidence, hypothetical constraint relaxations and exception auditing, fixed-time room optimization, independent course and per-room proctor checks, input-hash provenance, measured comparisons and per-room allocations. |
| `prototype/model.py`, `prototype/validate.py` | Small-instance mathematical model and CSV checker. |
| `scripts/local-database.ts`, `scripts/backup.ts` | Exclusive local database access, migrations, physical backup, restore and session invalidation. |

## How the supplied project documents map to the implementation

The proposal and problem scope establish the planning unit as one semester and the need to review proposed changes. The business requirements identify the course rules (R1–R21) and exam rules (X1–X7). The data requirements identify the corresponding inputs (D1–D21). Source labels and data gaps matter when interpreting the results.

| Requirements and inputs | Where to review them |
| --- | --- |
| R1, R15–R17, R19–R21 and D13, D16, D21 | Scenario weights, preference costs, resource calendars, accessibility room requests, change summaries, and comparisons against the same input revision. The exact small prototype can report solver status. The shared worker reports heuristic results. |
| R2–R8, R11 and D1–D6, D11, D12, D14 | Course identity, anonymous teaching staff, academic blocks, approved periodic grid, closures, split meetings, locked times and original cross-listed codes. Each imported cross-listed section is one booking. |
| R9, R10, R18 and D7–D10 | Room inventory, equipment, enrollment, capacity provenance, adjustable course seat margin, room occupancy and unused seats. |
| R12–R14 and D2, D15 | Linked labs and recitations, afternoon preference, explicit ordering rules, teaching date ranges and optional biweekly anchors. A constrained-first scheduling attempt includes singleton sections in its priority. |
| X1–X5, X7 and D17–D19, D21 | Dated exam windows, durations and grading loads, shared-enrollment estimates, confirmed student or cohort IDs, daily-limit checks and weighted spacing. Confirmed membership is needed to certify an individual student's daily count. |
| X6 and D7, D8, D10 | Separate exam capacity, multi-room bookings, per-room student allocation, optional proctors and planner-entered surname ranges. |
| D3, D20 | The published course assignments are the input baseline. The exam workbook supplies named model and historical comparison schedules. Reports distinguish workbook figures from measurements on the generated candidate. |

## Run the checks

Run them from the repository root. Browser tests use an installed Google Chrome. GitHub Actions runs the same suites on every pull request.

```powershell
npm run typecheck
npm test
npm run test:api
npm run test:browser
.venv\Scripts\python.exe -m unittest discover -s prototype
.venv\Scripts\python.exe prototype/benchmark_semester.py prototype/scenario_full --seconds 120
```

To repeat the acceptance run with the original data, set `WORKBOOK_DIR` to the directory containing the two named source workbooks for both the API and browser suites. Set `WORKSPACE_JSON` to the absolute path of the prepared semester JSON for the browser suite. The browser checks then verify both import routes, including opening the new semester and finding all 296 exams. The tests use a separate database. The current results are in the [handoff](./TEAM_HANDOFF.md#reproduce-the-acceptance-run).

## First verification, November 29, 2026

This is the record of the first full check. The course numbers were measured with the older scheduler and block rule.

The ordinary installation command completed on Windows using Node.js 24. The local health endpoint responded and the sign-in page rendered at 390 px and 1440 px without document-level horizontal overflow.

| Check | Observed result |
| --- | --- |
| Supplied course workbook | Imported 786 sections, 1,006 meeting parts and 82 rooms. The 15 published meetings with an unknown room retained their time. |
| Supplied exam workbook | Imported 296 exams, 40 final periods, 82 exam rooms and 296 reference allocations. Reimporting each workbook produced zero changes. |
| Full course candidate | With a 30-second search budget, the worker placed 693 sections and 908 meetings. All 93 remaining sections had no compatible complete placement in the selected run. Five had multiple parts. None had a fixed-time part. The room stage reduced its weighted room cost from 997.44 to 928.84. The independent checker reported zero hard violations across the placements. |
| Full exam candidate | With weekly teaching avoidance disabled for finals, all 296 exams received seats. Eight used multiple rooms. There were 305 room bookings, zero seat shortfall and zero hard findings. All 305 coverage slots needed named proctors in the supplied data. |
| Scale benchmark | With a 120-second search budget, the worker placed all 1,599 synthetic sections and 3,136 meetings. The fixed-time room model had 25,037 binary variables and 8,266 constraints and closed its room-cost gap. Generation and independent checking took 67.5 seconds. Peak Python memory was 238.3 MiB, excluding the browser, Node and database. The checker found zero hard violations. |
| Multi-user browser flows | Separate desktop and phone-sized Chrome contexts signed in, joined a semester, edited a record, reviewed a worker preview, applied it, and undid a revision. A failed save survived a tab reload and was successfully retried. Feedback submitted in one profile appeared in the other. |
| Failure and recovery | An invalid workbook left the revision intact. A stale Apply was rejected. A cancelled run stayed cancelled. A worker reclaimed an expired lease. An already open embedded database rejected a second opener. A backup restored into a fresh directory with its records and left the original intact. |
| Backend compatibility | The feedback and planner integration suites also passed against an isolated native PostgreSQL 17.12 instance bound to loopback. The embedded database was used for both private workbooks and the backup rehearsal. |
| Model regression | HiGHS reported optimal solutions for the two 22-section synthetic CSV fixtures. It placed 22 in the standard case and 16 in the constrained case. The independent CSV checker accepted both and timetable plots rendered. Seven Python regression tests covered combined exam capacity, daily limits, fixed times, missing slots, solver status, deliberate conflicts and a simultaneous room swap. |

## Historical BannerWeb schedule archive (`prototype/scrape_bannerweb.py`)

To fetch public historical Sabancı University BannerWeb schedules across all available terms (`199901` through `202602`) into `local-imports/past-semesters/`:

```powershell
.venv\Scripts\python.exe prototype/scrape_bannerweb.py --all
# Or resume/update only missing or empty terms:
.venv\Scripts\python.exe prototype/scrape_bannerweb.py --resume
```

Each run writes:
- `local-imports/past-semesters/suchedule/<term>.json` — original `SUcheduleCourseScraper` schema (`courses`, `instructors`, `places`).
- `local-imports/past-semesters/defterdar/semester-<term>.json` — anonymized (`INS001 (imported)`) Defterdar workspace JSON files ready to load via **Semesters → Create semester → Or choose workspace JSON** or **Import JSON**.
- `local-imports/past-semesters/index.json` — manifest of all 83 terms with course, section, instructor, and classroom counts.

To rebuild the workspaces from the saved SUchedule files without contacting BannerWeb, run `.venv\Scripts\python.exe prototype/rebuild_past_semesters.py` (optionally with term codes). Room capacities come from the university's official classroom list (`university-classrooms.json`, 79 rooms); other rooms are sized to the largest section that met there. Joint and cross-listed CRNs that met together (same person, time and room) become one booking whose **Codes** field lists every course. Sections with a TBA or building-only place are imported unplaced. One person listed on parallel sections of a course is marked **Coordinator Only**.

Both schedulers were run on every term on December 13, 2026. With the fixes made since then, the built-in search places 98.2% of sections and the team model 98.1%, with no conflicts in any term. This leaves out three online terms of 2020–21 that have almost no rooms. Fall 2026 is complete with both (975/975). See [PAST_TERMS_CHECK.md](./PAST_TERMS_CHECK.md) for the method, causes and per-term table.

## Fall 2026 course placement limit

This section is about the November workbook semester (786 sections). With the default rules, the 30-second run places **749/786** sections and 969 meetings with 0 violations (measured December 22, 2026). All 37 sections left out belong to two people the workbook lists on every group of a course: 27 `SPS 101` discussions under `INS218` and 10 `MATH 101` recitations under `INS155`. They would need 100 and 69 teaching hours, and the week has 53. The run itself reports that at most 751 sections can fit.

* If assistants teach these groups, turn on **TA-staffed labs, recitations & discussions**. The run then places **786/786**.
* The team model needs a full Gurobi licence here. With HiGHS, 60 seconds is too short to find a timetable, and 300 seconds placed 565/786.
* The BannerWeb timetable of the same term does not have this problem, because its import marks such people **Coordinator Only**. Both schedulers place 975/975 there.

### Limit under the Stricter block rule

Until December 13, 2026, the default rule kept every section of an academic block apart, including recitations, discussions and labs. That rule is now the **Stricter** setting. Under it, at most 704 of 786 sections can be placed. A run on December 22 placed 701. The rest of this section records how the November work reached 704 and why it cannot go higher.

On November 30, adding contiguous two-block pair-loss protection, parallel multi-instructor wave alignment and fixed/longer-part-first split-meeting ordering raised the 30-second Fall 2026 candidate from **693 to 704 of 786 placed sections** (921 vs. 908 placed meetings, 12.4 s total elapsed across 8 search attempts, zero hard violations in `verify_courses`). With the workbook weights, total weighted cost dropped from **96,046.84 to 85,273.60**, with **212 moved meetings** (vs. 198 when placing 693), **68 room changes**, **61 morning recitations/labs** (vs. 69) and **50.91% seat utilization** (vs. 48.33%). HiGHS solved the fixed-time room model (`7,126` binary variables, `2,999` constraints) to optimality in 1.4 s, reducing room cost from 1,139.40 to 1,031.60. Re-running the 1,599-section synthetic benchmark (`prototype/scenario_full`, 120 s budget) placed all 1,599 sections and 3,136 meetings with zero hard violations in 65.4 s (`184.2 MiB` peak Python memory).

Earlier, odd-offset one-block and two-block placements (for example after fixed `HIST191-LEC-A` at `Monday 09:40–11:30` or `SPS500` one-block lectures on `INS218`), placing the `1`-block part before the `2`-block part in `1+2` sections, and scattering multi-instructor courses across distinct academic-block windows lost 11 placeable sections (`SPS 102`, `IF 100`, `PLAN_ALL_S1` waves and one `PLAN_EE_S3` section). With those defects fixed, the remaining **82 unplaced sections** match two disjoint combinatorial bounds implied by the stricter rules:

| Disjoint subset | Why these sections cannot fit under the stricter rules |
| --- | --- |
| `PLAN_ALL_S1` (at least **79** unplaced) | Selecting one instructor per course across its six courses (`HIST 191` `INS093`: 3, `IF 100` `INS117`: 21, `MATH 101` `INS155`: 24, `NS 101` `INS182`: 16, `SPS 101` `INS218`: 34, `TLL 101` `INS221`: 5) yields **103** sections that each require a two-block meeting. Same-course pairs share an instructor and cross-course pairs share `PLAN_ALL_S1`, so none of the 103 two-block meetings can overlap. The 53-slot weekly grid admits at most **24** pairwise-disjoint two-block windows (5 per day Monday–Thursday and 4 on Friday around the 12:40–14:30 closure), leaving at least **103 − 24 = 79** unplaced. |
| `PLAN_EE_S3` (at least **3** unplaced) | Each of its five courses (`CS 201`, `ENS 203`, `ENS 211`, `MATH 201`, `MATH 204`) assigns all lectures and recitations to a single coded instructor per course, totaling **61** weekly blocks across 37 sections (`CS 201`: 24, `MATH 204`: 11, `MATH 201`: 10, `ENS 211`: 9, `ENS 203`: 7). No two sections can overlap (same instructor within a course, shared block across courses), and only **53** weekly slots exist. Because every section in `PLAN_EE_S3` uses at most 3 blocks, dropping two sections frees at most 6 blocks (`61 − 6 = 55 > 53`), so at least **⌈(61 − 53) / 3⌉ = 3** sections must remain unplaced. |

Because `PLAN_ALL_S1` and `PLAN_EE_S3` share zero sections, at most **786 − 79 − 3 = 704** sections can be placed without changing the inputs or relaxing the stricter rules. By contrast, the uploaded standalone timetable (`timetable_base.csv`) places all 786 sections because its model and validator (1) skip `R2` academic-block checks on recitations/discussions/labs and between pairs of multi-section courses, (2) skip `R3`/`R4` instructor clashes and unavailability on non-lecture activities where BannerWeb lists the course coordinator instead of TAs, and (3) exempt primary instructors with simultaneous team-taught lectures in the published schedule (`INS182`, `INS183`, `INS198`), producing two informational Thursday lecture overlaps for `INS182` (`NS101-LEC-H`, `NS101-LEC-B` and `NS101-LEC-D` at `16:40–17:30`, and `NS101-LEC-B` with `NS101-LEC-D` at `17:40–18:30`) and **936 findings** in `verify_courses`.

## Follow-up work and policy decisions

Before approving a final timetable, confirm the actual term dates, teaching closures, exam seating capacities and proctor rosters with the planning team. The workbook's shared-enrollment estimates and synthetic assistant counts have limited coverage. The shared worker checks structured rules. A policy typed as free text requires planner review.

| Next planning task | Evidence or input needed | Acceptance criterion |
| --- | --- | --- |
| Resolve policy and roster inputs for the 37 unplaced sections of the Fall 2026 workbook | Confirm with the planning team: (1) whether `R2` academic blocks constrain recitations/discussions/labs and pairs of multi-section courses (`PLAN_ALL_S1`); (2) actual TA/discussion-leader assignments for recitations and discussions coded under one lead instructor (`SPS 101`, `MATH 101`, `IF 100`, `CS 201`); and (3) co-instructor records or parallel-section rules for team-taught lectures (`NS 101`, `NS 102`, `PHYS 113`). | Preserve the original Fall 2026 baseline, model approved roster or rule changes in a separate scenario with provenance, and re-run the independent checker. |
| Validate finals against individual student limits | Supply authorized student or cohort membership, approved exam capacities, and proctor and surname-range information. | Re-run the two-exams-per-day check for each covered student, resolve the outstanding room coverage, and compare the reviewed result with the workbook reference. |
| Improve large terms with the team model | A full Gurobi licence. HiGHS keeps close to the starting timetable on terms of 600 sections or more. | Compare placed sections, objective, moved meetings and runtime with the built-in search on the same revision. |
| Accept the installation where it will be used | A planning operator signs in, imports the intended term, invites a second profile, runs one scenario and restores a backup to a fresh folder. | The operator can reopen the same semester after restart, reproduce its inputs, and export its approved course and exam placements. |
