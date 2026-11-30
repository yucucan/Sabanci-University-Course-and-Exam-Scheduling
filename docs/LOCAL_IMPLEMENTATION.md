# Running and maintaining Defterdar locally

## Current implementation

The local application serves the website and the API from the same Node.js process. A PostgreSQL-compatible PGlite database stores feedback, users, semester memberships, invitations, revision snapshots, and scheduling jobs on disk. A worker started by the same application polls the database and runs Python for each workbook import or scheduling request. The browser can still open the static demonstration separately.

The supported installation is one application instance per database folder on one computer. The server binds to the IPv4 loopback interface. Separate browser profiles on that computer can use different planner identities. Each computer running its own installation has its own database. Transferring a semester between computers uses a workspace export. Transferring the complete installation uses a database backup.

### What is implemented

| Area | Implementation |
| --- | --- |
| Website | The existing course, classroom, teaching staff, rule, timetable, exam and feedback screens share the same navigation. Shared semesters supplies sign-in, invitations, imports, run review and revision history. |
| Access | The app opens directly as **Local planner**. Browser profiles on this installation share semesters created under that identity. Optional named accounts have separate memberships. The API checks the active planner’s role for each semester operation. |
| Storage | SQL tables hold access controls, job leases and revision metadata. Each revision contains a complete workspace in JSONB. Stable IDs identify editable records when concurrent changes are merged. |
| Collaboration | The server merges edits to different records and reports conflicts on overlapping edits. A browser draft can be retried or exported. Undo records a new revision and retains unrelated changes when possible. |
| Workbooks | Both supplied Fall 2026 layouts produce a private staged preview. Reimport of identical content preserves the current revision. The source checksum, comparison tables, capacity sources and anonymous instructor identifiers accompany the semester. |
| Scheduling | Background jobs read one immutable revision. The time search constructs feasible course or exam placements. HiGHS then optimizes competing room assignments jointly at the selected times. The worker checks the resulting candidate before enabling Apply. |
| Existing prototype | The PuLP and HiGHS course model remains available for small exact-model experiments. The semester worker reports time-search attempts, room-model status and bounds, and the number left unplaced. |
| Feedback | Visitors to the local installation can submit improvements and bugs and download its complete visible archive. |
| Hosting | Local execution is the delivery target. The cloud release phase in the earlier implementation plan is superseded. |

## Install and start

Use Node.js 24 and Python 3.11 or newer. Open a terminal in the repository root. The first command downloads the dependencies listed in the lockfile and Python requirements, builds a virtual environment under `.venv`, and uses the same interpreter on subsequent starts.

```powershell
npm run setup:local
npm start
```

Open [Shared semesters](http://127.0.0.1:3000/#semesters). Keep the terminal open. Once the dependencies are installed, ordinary use, workbook imports, scheduling and sign-in all run offline. Stop the application with Ctrl+C before closing the terminal. On later visits use `npm start`.

1. Open **Shared semesters**. On a fresh browser, **Local planner** is ready to use immediately. A browser already signed in to a named account keeps that account until sign-out or session expiry.
2. Create a semester. Leave **Copy current workspace** unchecked for a clean Fall 2026 import. Select it to migrate the open demo or an existing browser workspace.
3. To share a semester with a named account, the owner creates a single-use editor or viewer invitation. In another profile, choose **Use a planner account**, sign in, paste the code under **Invitation code**, and click **Join semester**. The same invitation flow lets a named owner grant **Local planner** access to an older semester. Invitations expire after seven days.
4. Open **Courses**, **Teaching staff**, **Classrooms**, **Rules** or **Exams** to edit records. The header identifies the active semester and saved revision. **Refresh semester** loads changes made by another profile. **Return to local workspace** reopens the personal browser demo.
5. If a save conflicts, download the draft before choosing **Discard draft and reload**. For a temporary connection failure, keep the tab open and retry. A pending draft is retained in that tab's session storage when the browser permits it.

## Start with the supplied Fall 2026 data

A private starter workspace was prepared from `Course_Data_Fall2026.xlsx` and `Exam_Data_Fall2026.xlsx`. On this computer it is under `local-imports/semester-874cb788d0b0.json`. In **Shared semesters**, type a semester name, choose this file under **Or choose workspace JSON**, then select **Create semester**. The database records the current planner as its owner. The starter preserves published course placements and unassigned exams. Candidate schedules still require review and Apply.

The generated starter is excluded from Git. The source workbooks are included in the November reference directory. From the repository root, run the following in PowerShell to prepare the starter on another installation. The command prints the path to select in the browser.

```powershell
npm run semester:prepare -- "25 november new models data codes/Course_Data_Fall2026.xlsx" "25 november new models data codes/Exam_Data_Fall2026.xlsx"
```

## Import, schedule, compare and recover a revision

1. In **Shared semesters**, choose a Fall course or exam workbook and select **Preview workbook**. The import limits are 2 MB compressed and 32 MB expanded. The workbook and its data stay on this computer.
2. Open **Review** when the worker finishes. Examine source row counts, changed records and findings. **Apply reviewed result** creates a revision. An invalid workbook leaves the prior revision intact. Reimport of identical source bytes reports zero changes.
3. Course runs read the enabled sections and connected activities. In **Schedule planning**, generate a shared candidate. In **Shared semesters** you can set the time budget, freeze course times, provide a seat margin, and override scheduling weights. The course report includes placement counts, moved times and rooms, unused seat-blocks and the input baseline.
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

### Room coverage and preferences

Edit an assigned exam to choose extra rooms. The primary room uses the exam invigilator. Additional rooms can have individual proctors, and planners can enter surname ranges where they know the roster. **Download exam allocations (CSV)** exports one row per room, with the date, time, exam seats, students, proctor and surname range. Unassigned sittings are included in the file.

The course worker supports an accessibility room-type request on a teaching staff record, exact room-code preferences in course intake, preferred calendar blocks, and weighted soft relationships between courses or sections. Binding availability and hard relationships still constrain placements. Imported estimates and comparison schedules remain accessible in the reviewed run.

## What is on disk

The default database is `.feedback-data/` in the repository root. The directory name preserves earlier feedback installations and now includes all semester data. One adjacent SQLite lock file provides a crash-released operating-system lock. PostgreSQL stores the application records. The server, backup utility and moderation utility all acquire the lock before opening PGlite. Keep the data folder, lock files and backups out of Git.

Set optional variables in the terminal that starts the app. `LOCAL_DB_DIR` selects the embedded data folder, `PORT` selects the loopback port and `PYTHON_BIN` selects a worker interpreter. For example, set `$env:PORT = "3001"` before starting if another application owns port 3000. Use the same browser address and port on later visits to retain browser-local data.

For an existing PostgreSQL installation on this computer, create a dedicated database owned by a local application role and set `LOCAL_POSTGRES_URL` to its connection string. The app accepts a loopback hostname and applies the same versioned migrations when it starts. Store the password in the launching environment. Embedded PGlite is the tested default. The standalone worker command, `npm run worker`, is available for a second worker using this local PostgreSQL connection.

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
| `frontend/shared.js`, `frontend/feedback.js` | Profile and semester selection, save state and recovery, staging, run comparisons, revisions, and the feedback board. |
| `scripts/dev.ts`, `scripts/site.ts` | Loopback server, same-origin static assets and JSON API, local sign-in delivery, integrated scheduling worker, startup and shutdown. |
| `server/planner-auth.ts`, `server/planner.ts` | Code verification, session cookies, role checks, invitations, revision and job transactions. |
| `server/workspace-state.ts` | Shared import validation, record identifiers and concurrent-change detection. Courses and their nested activities are merged as one record when detecting a conflict. |
| `db/migrations/` | Checksummed PostgreSQL migrations for feedback, memberships, revisions, jobs and leases. |
| `scripts/worker.ts`, `prototype/run_job.py` | Queue claiming, lease renewal, bounded execution, cancellation, retry and result staging. |
| `prototype/workbooks.py`, `prototype/semester.py`, `prototype/room_stage.py`, `prototype/semester_check.py`, `prototype/scenario_report.py` | Workbook mappings, time search, fixed-time room optimization, independent placement checks, measured comparisons and per-room allocations. |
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

## Verification on November 29, 2026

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

Run the checks from the repository root. Browser tests use an installed Google Chrome. To repeat the acceptance run with the original data, set `WORKBOOK_DIR` to the directory containing the two named source workbooks for both the API and browser suites. Set `WORKSPACE_JSON` to the absolute path of the prepared semester JSON for the browser suite. The browser checks verified both import routes, including opening the new semester and finding all 296 exams. The tests use a separate database.

```powershell
npm run typecheck
npm test
npm run test:api
npm run test:browser
.venv\Scripts\python.exe -m unittest discover -s prototype
.venv\Scripts\python.exe prototype/benchmark_semester.py prototype/scenario_full --seconds 120
```

## Fall 2026 course placement limit

On November 30 the 30-second course scenario placed **704 of 786 sections and 921 meetings**, an improvement of 11 sections over the earlier 693-section candidate. The independent checker found zero hard violations. With the workbook weights, the measured total cost fell from 96,046.84 to 85,817.32. The new candidate moved 260 meetings away from their published times, compared with 198 before. Generate a fresh course preview from the original Fall inputs and expand **Course placement limit** in **Review** to inspect the calculation.

The search now tries scheduling independent teams of the same course in parallel. It protects contiguous time for longer meetings, places fixed and long meeting parts early in this search pass, and writes split meetings back in their original part order. It compares candidates using the planner's configured weights. Rooms, individual availability, time locks and academic-block conflicts still go through the independent checker.

| Academic block | Why some sections cannot fit under the supplied inputs |
| --- | --- |
| `PLAN_ALL_S1` | Choose the most frequently assigned instructor in each of six courses. They account for 103 sections: 3 HIST 191, 21 IF 100, 24 MATH 101, 16 NS 101, 34 SPS 101 and 5 TLL 101. Each needs a two-block meeting. Same-instructor meetings cannot overlap, and different courses in this block cannot overlap. The grid fits 5 such windows on each day Monday through Thursday and 4 on Friday. At least **103 − 24 = 79** of these sections must be left out. |
| `PLAN_EE_S3` | Each of its five courses assigns all its sections to one instructor per course. Their meeting patterns require **61** distinct blocks across **53** weekly slots. Dropping two sections frees at most six blocks, so at least **3** sections must be left out. |

The two sets of sections are disjoint. This establishes an upper bound of **786 − 79 − 3 = 704**, attained by the new candidate. It establishes the maximum section count for this workbook under the current rules. Different rosters, teaching slots, or academic-block rules can change the number. Other schedules with 704 sections may have lower disruption or cost. The report recalculates its bounds for each run and excludes dated and biweekly sections from this weekly calculation.

## Follow-up work and policy decisions

Production rollout now means installing the app on its intended computer and restoring or importing its academic data. Confirm the actual term dates, teaching closures, exam seating capacities and proctor rosters with the planning team before approving a final timetable. The workbook's shared-enrollment estimates and synthetic assistant counts have limited coverage. The shared worker checks structured rules. A policy typed as free text requires planner review.

| Next planning task | Evidence or input needed | Acceptance criterion |
| --- | --- | --- |
| Review the inputs behind the 82 unplaced sections | Confirm the actual lead instructors for recitations and discussions, and the scope of the two academic blocks. | Preserve the original scenario, document approved changes and re-run the placement bound and independent check. |
| Improve placement quality | Run alternative orderings, a time-assignment optimization, and bounded room-repair passes on the same saved inputs and weights. Use small exact instances as controls. | Compare placed sections, weighted cost, changed rooms, hard findings, runtime and peak memory. Keep the time limit explicit for each run. |
| Validate finals against individual student limits | Supply authorized student or cohort membership, approved exam capacities, and proctor and surname-range information. | Re-run the two-exams-per-day check for each covered student, resolve the outstanding room coverage, and compare the reviewed result with the workbook reference. |
| Accept the installation on its intended computer | A planning operator signs in, imports the intended term, invites a second profile, runs one scenario and restores a backup to a fresh folder. | The operator can reopen the same semester after restart, reproduce its inputs, and export its approved course and exam placements. |

Any earlier public deployment remains under its hosting account. The account owner can archive needed data, retire the deployment, and verify the old address from a signed-out browser. This installation does not contact the hosting account.
