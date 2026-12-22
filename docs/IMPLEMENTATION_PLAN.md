# Defterdar backend and scheduling implementation plan

**This is the original plan, kept for background.** The backend, the shared semesters and the scheduling worker it describes are built. For the current state, results and open work, read the [handoff](./TEAM_HANDOFF.md).

**Railway & React update.** Defterdar runs both locally (embedded PGlite on `127.0.0.1`) and in the cloud as a single-container Railway deployment (`Dockerfile`, PostgreSQL via `DATABASE_URL`, and `APP_PASSWORD` gate). See [Local implementation](./LOCAL_IMPLEMENTATION.md) for local setup, recovery, and benchmarks.

The first release should let two friends open the same website, submit feedback from different devices, and download one complete feedback archive. The second should let invited planners edit the same semester safely. Course and exam optimization should follow once the database can reproduce exactly which inputs a planner used for a run.

## 1. Starting point and evidence

The repository contains the React 19 + TypeScript + Vite web application in `frontend/src/` (bundled into `frontend/build/react-app.iife.js`), the Node.js `node:http` server (`scripts/site.ts`, `scripts/dev.ts`, `server/`), and the Python scheduling solvers and checkers (`prototype/`). Offline runs use embedded PostgreSQL (`@electric-sql/pglite`); cloud runs on Railway use `DATABASE_URL` (PostgreSQL) and the `APP_PASSWORD` login gate.

| Source supplied for the review | How it affects implementation |
| --- | --- |
| Problem Scope | Plan one semester across faculties. Faculty-provided sections, teaching teams, and meeting patterns are inputs. Preserve the planner’s review and the distinction between initial placement and changes after publication. |
| Business Requirements | Map course features to R1–R21 and final exam features to X1–X7. Record separately which rules are enforced, measured as preferences, or awaiting a decision. The prototype uses an older numbering scheme. Map by meaning before attaching the newer IDs. |
| Data Requirements | Map the source, unit, identifier, and reliability of inputs D1–D21. Record estimated room capacity and shared enrollment explicitly. Keep unavailable information visible to the planner. |
| ENS 491 proposal | Separate time placement and room assignment at scale, preserve scenario weights, report infeasibility, and validate small instances before benchmarking the semester. Treat reported prototype results as comparison evidence. |
| Course_Data_Fall2026.xlsx | The workbook contains 786 sections, 1,006 published meetings and 82 rooms. All meeting parts were accounted for in the review. Fifteen published meetings have a blank room. Import these as meetings with a known time and an unknown room. |
| Exam_Data_Fall2026.xlsx | The workbook contains 296 exams and 40 final periods. Its reference schedule places all 296, uses multiple rooms for 20 exams, and has no room double bookings in the checked slots. Eight exams exceed the largest listed room. Reproduce these checks independently on imported data. |

The code review already produced local changes to scheduling checks, data preservation, and solver reporting. An intermediate browser build passed all 14 navigation routes at desktop and mobile widths. Both course objectives placed 22 of 22 sections in the small fixture. The constrained fixture placed 16 of 22 under its hard rules. A 15-section, 21-room pilot translated from the course workbook placed all 15 and passed independent validation. The final review edits still need a clean test run. The pilot and the workbook’s precomputed exam schedule are separate from a full-semester solve by this repository.

## 2. Architecture and ownership

| Component | Choice | Responsibility |
| --- | --- | --- |
| Website | React 19 + TypeScript + Vite (`frontend/src/`) bundled to `frontend/build/` | Retain navigation, dialogs, timetables, rules, exam allocation, and saved-file compatibility. Built once with `npm run build` and served by `scripts/site.ts`. |
| HTTP Server & API | Native Node.js `node:http` (`scripts/site.ts`, `server/`) | Authenticate requests (`/login`, `/logout`, `APP_PASSWORD` gate), validate fields, enforce permissions, perform transactional edits, expose `/health`, `/api/health`, `/api/planner`, `/api/feedback`, and deliver exports. |
| Persistent storage | Embedded PGlite (local) or Railway PostgreSQL (`DATABASE_URL`) with versioned SQL migrations (`db/migrations/`) | Store records, relationships, memberships, changes, job leases and schedule revisions. Use ordinary relational columns for editable records and JSONB for versioned inputs, weight settings and reproducibility metadata. |
| Identity | Cloud `APP_PASSWORD` gate (`server/app-gate.ts`) + optional planner accounts (`server/planner-auth.ts`) | Protect cloud deployments with an HTTP-only HMAC-signed session cookie (`SECRET_KEY`), per-IP rate limiting, and fail-closed `503` when `APP_PASSWORD` is unset in cloud mode. |
| Solver | Python worker (`scripts/worker.ts` → `prototype/run_job.py`) | Run course and exam jobs outside the browser request using `prototype/semester.py`, `prototype/team_model.py` (Gurobi/HiGHS), and `prototype/semester_check.py`. |
| Hosting | Single-container Railway Docker (`Dockerfile`) | Runs `scripts/dev.ts` with Node 22 + Python `.venv`, exposing `/health` before host allowlist checks (`ALLOWED_HOST`). |

## 3. Data model and invariants

| Area | Records and rules |
| --- | --- |
| Access | Workspaces, memberships, invitations and terms. Assign owner, editor and viewer capabilities. Enforce workspace membership on reads, writes, downloads and job results. Keep the public feedback board separate from private scheduling records. |
| Course identity | Course offerings, cross-listed codes, sections, teaching activities, individual meeting parts, lecture–lab links and teaching-team assignments. Use stable IDs. A name change must preserve assignments. Represent a double-coded meeting once so it consumes one room and one instructor booking. |
| Time and rooms | Campuses, buildings, rooms, room types, equipment, capacities, travel times, term date ranges, weekly teaching blocks, closures and room/staff availability. Store weekly teaching times and exam dates in Istanbul local time. Store event timestamps in UTC. Use half-open booking intervals so adjacent bookings can share an endpoint, subject to required turnaround time. |
| Constraints | Academic blocks, fixed meetings, staff scopes, availability, supported rule types, strength and weights. Preserve the staff-independent option. Keep free-text policies reviewable and label whether a rule has an executable check. |
| Exams | Exams, type, duration, demand, allowed periods, estimated shared enrollment, grading inputs, room preferences and invigilator assignments. Store one exam sitting with multiple room allocations and seat counts. A shared time does not duplicate the exam in the student-load calculation. |
| Scenarios | Baseline revision, source dataset, settings, objective weights, solver version, seed where supported, limits, status, candidate placements, findings and metrics. Save the revision that was applied and the person who applied it. |
| Feedback | Stable report ID, category, summary, details, creation time and moderation state. Use deterministic ordering for pages and exports. Avoid exposing sign-in information in a feedback download. |

Use foreign keys and scoped unique constraints, including course codes within a term and section identifiers within an offering. Carry workspace identity through relationships to prevent cross-workspace links. Preserve missing enrollment, room and time values distinctly from zero. On Apply, check room, staff and exam overlaps again inside the publishing transaction. Serialize changes to the same schedule revision so two valid previews cannot publish conflicting assignments concurrently.

## 4. Delivery sequence

### Phase 0 — Finish the review baseline

1. Run the final JavaScript suites, Python regression tests and desktop/mobile browser checks on the exact working tree. Exercise JSON restore, CSV import, clearing an optional field, staff-independent constraints, split meetings, generating an exam preview, applying it and undoing it.
2. Test solver timeout with and without a feasible incumbent, malformed timetables, missing sections, fixed session identity, changed room capacities and sparse teaching grids. A timeout before the first feasible solution must produce an explicit failure.
3. Record fixture sizes, software versions and results. Keep the reviewed fixes separate from the first backend migration so regressions are attributable.

**Done when** another checkout can run the documented checks and distinguish successful, partial and failed schedules.

### Phase 1 — Ship shared improvements and bugs

1. Add SQL migrations, a local database setup, environment-variable examples and a TypeScript API entry point. Keep hosted secrets outside the static files. Validate input on the server using the existing form limits.
2. Implement the current feedback contract. `POST /api/feedback` saves one report. `GET /api/feedback` reads recent reports. Preserve the existing archive call, including its completeness signal. Page large archives against a stable cutoff and download every entry once.
3. Allow testers with the site link to submit feedback. Add request throttling, duplicate-submit protection and a moderation path. Explain on the form which fields other testers can see.
4. Preserve existing local feedback. Offer a preview and explicit import for old reports, with an import key that prevents duplicates on retry. On a hosted outage, retain the user’s draft and show that submission failed. Direct-file demo mode can continue to save on the device.

**Done when** two clean browser profiles see each other’s reports after reload, export the same archive of more than 50 entries, and recover from a failed submission without losing the draft. This release can go live before the solver worker exists.

### Phase 2 — Add shared workspaces and migrate browser data

1. Add sign-in, invitation acceptance, member roles and a semester selector. Set the production and preview callback addresses explicitly. Keep a signed-out demo available.
2. Put a storage adapter between the screens and persistence. Move inventory, staff, courses, sections, linked activities, constraints, exam windows and exams to the API in that order. Each group must support create, edit, delete, reload and export before moving to the next.
3. Build a migration preview for the existing browser data and JSON backups. Resolve stable IDs in two passes so meetings and constraints can reference imported records. Flag ambiguous names. Offer a backup of the original and show counts, missing references, additions and updates before committing.
4. Send a revision with each mutation. If a second editor changed the same record, return a conflict, preserve the pending edit and show the latest data. Shared Undo writes a compensating change against the relevant revision. A retry of the same operation returns the original outcome.
5. Add a visible saved, saving, offline or conflict state. Use the database as the source of truth for a shared workspace.

**Done when** renaming a teacher preserves their lecture, assistant, invigilator and constraint links, two editors cannot silently overwrite each other, and an interrupted migration can be retried safely.

### Phase 3 — Import the Fall 2026 workbooks

1. Add dedicated parsers for the actual workbook sheet names and headers. Accept current workspace JSON and the existing inventory/intake CSVs alongside the new format.
2. Stage each file privately. Check types, units, duplicates, missing links, valid grid slots, participant counts and date ranges. Report errors with sheet and row coordinates. Show a preview before committing the whole import in one transaction.
3. For courses, map section IDs and teaching parts, published meetings, cross-listings, rooms, blocks, fixed times, instructor availability, preferences and weights. Preserve anonymous instructor codes. Use the workbook’s enrollment source and capacity estimates. Keep the 15 blank rooms unassigned.
4. For exams, map exam periods, demand, proposed grading load, shared-course estimates, room capacities and weights. Import the published comparison and model schedule as named reference scenarios. Preserve the historical comparison term.
5. Make repeated import of an identical file idempotent. A changed file opens a comparison showing what would be added or replaced. Keep the workbooks outside the public frontend bundle.

**Done when** the import reconciles the counts in section 1, a second import creates zero duplicates, and an invalid row leaves the current workspace intact.

### Phase 4 — Run course scheduling as a background job

1. Freeze the term data and weights into an immutable snapshot. The API returns a job ID promptly. The worker claims it with a lease, reports progress and writes versioned results. Handle cancellation, worker restart and retry without publishing partial results.
2. Make the existing single-stage model reproducible for small fixtures. Implement the proposal’s two-stage approach for larger data. Stage one assigns meeting times within eligible blocks. Stage two assigns rooms accounting for capacity, equipment and actual competition for rooms in each interval. Feed room failures back into the time stage with a bounded retry and explicit unplaced reasons.
3. Enforce academic blocks, instructor availability, fixed times, configured closures, contiguous meeting parts, room exclusivity, part-of-term overlap and cross-listing identity. Support section-specific lab links and requested lecture-before-lab order. Distinguish weekly and alternate-week meetings when a date anchor is known.
4. Give planners R1 weights for unplaced sections, moved meetings, unmet preferences, morning labs and empty seats. Display component values and units. Record changes from the baseline, including room-only moves. Preserve locks when re-planning.
5. Verify the result independently before exposing Apply. Compare against the published course baseline using placed sections, hard violations, changed courses, unmet preferences and seat utilization. Report model status, runtime and optimality evidence for each stage.

**Done when** both small fixtures reproduce valid results, the workbook pilot passes, and the full 786-section run finishes or returns a bounded, independently checked partial result with reasons. The separate 1,599-section synthetic case is a scale benchmark. Record its measured memory and runtime before choosing worker capacity.

### Phase 5 — Implement the exam model and multi-room allocation

1. Keep **Allowed exam windows** under **Exams** and **Allocate rooms and times** on its own page. Adding an exam collects requirements. Dates, times and room allocations appear in review and editing.
2. Offer the supplied Fall 2026 final-period preset covering January 4–13, 2027, including weekends. Use its four daily starts of 09:00, 11:50, 14:40 and 17:30. Retain separately configurable midterm windows and durations. Preserve existing assigned sittings unless a run explicitly includes them.
3. Place an exam once in an eligible period. Prevent simultaneous exams for known shared groups. Model same-day and consecutive-day penalties using shared enrollment estimates and earlier placement for heavier grading loads. Store the chosen weights and show how they contributed to the result.
4. Model X3 according to data coverage. With student-level enrollments or confirmed cohort membership, check the maximum of two exams per day for each covered student or cohort. Pairwise estimates alone cannot establish an individual student’s daily count. Label proxy checks and expose coverage in the result.
5. Allocate one or more rooms per sitting, respect exam seating capacity, avoid double booking rooms and invigilators, and honor room-type preferences where feasible. Show students, allocated seats and proctor coverage for each room. Surname ranges require suitable roster data or planner-entered ranges.
6. Compare the new output against the workbook’s reference schedule and its common historical subset. Show unplaced exams, seat shortfall, shared-student same-day and consecutive-day totals, grading timing, and rooms used. Recompute metrics from placements.

**Done when** enough combined seats can place an exam larger than any single room, each assigned room is free for the full sitting, and the independent checker flags a deliberate conflict. The reference and generated results must be distinguishable in the UI.

### Phase 6 — Review, apply and compare scenarios

Present input revision, settings, progress, findings, proposed changes and unplaced items for both types of run. Permit planners to compare two runs against the same baseline and inspect the causes of a score difference. Applying a validated candidate is an explicit transaction. If data changed during the run, show the affected records and require a fresh validation. Preserve the prior published revision for rollback and export.

**Done when** a planner can change a weight, compare its effect, apply one result and recover the prior schedule while retaining later unrelated edits.

### Phase 7 — Deploy on Railway

1. Build and deploy from `Dockerfile` (Node 22 + Python `.venv` with `prototype/requirements.txt`). Health checks hit `GET /health` before the `ALLOWED_HOST` check.
2. Configure required Railway environment variables:
   - `APP_PASSWORD` (required in cloud mode; server returns `503` if missing)
   - `SECRET_KEY` (long random string for `defterdar_gate` session cookies)
   - `DATABASE_URL` (Railway PostgreSQL) or `LOCAL_DB_DIR` pointing to a mounted persistent volume
   - Optional: `ALLOWED_HOST`, `SESSION_COOKIE_SECURE` (`1` by default)
3. Verify login (`/login`), logout (`/logout`), saving a semester, persistence across redeploys, and a solver run on the live Railway URL.

## 5. API contracts to establish before migrating screens

| Operation | Contract |
| --- | --- |
| Feedback | Site-level create, recent list, paginated archive and complete JSON download. Return a stable ID on create and a repeatable export boundary. |
| Workspace editing | Workspace-scoped reads and writes with validated inputs, membership checks, stable IDs and a record or schedule revision. Return the new revision on success. |
| Import | Create import → upload → validate → inspect row findings and counts → apply. Recheck the target revision and file checksum before committing. |
| Scheduling | Create a course or exam run → inspect status → fetch candidate and diagnostics → compare → apply or discard. Retrying a request must not enqueue a second identical job. |
| Exports and history | Workspace JSON round-trip, current CSVs, multi-room exam allocations and named scenario snapshots. Include schema version, time zone and source revision. Allow restoring a prior revision as a new change. |

## 6. Verification and outstanding policy decisions

Run unit and migration tests on every change. Add database-backed integration tests for two users, two workspaces, duplicate submissions, references, concurrent writes and stale Apply. Exercise the real browser at desktop and phone widths for sign-in, forms, keyboard navigation, reload, editing staff constraints, spreadsheet review, downloads and Undo. Use small anonymized fixtures in ordinary CI and run the supplied workbooks privately for release verification.

Keep the following assumptions visible in the scenario settings until better data is available:

- **Teaching closures.** The Fall workbook explicitly marks Friday 12:40–14:30. Tuesday seminar scope and the proposed Wednesday FENS meeting hour need confirmation for the relevant term.
- **Exam demand and seating.** Central-final eligibility, official exam seating ratios and proctor counts are open. Use labeled assumptions. Preserve separate teaching and exam capacities.
- **Grading and student load.** The workbook’s TA counts are synthetic and shared enrollments are estimates. Report those inputs alongside their metrics.
- **Publication and sharing.** The proposed default is a public tester feedback board and invitation-only academic workspaces. Publishing a schedule or including a private workbook in a public release is a separate action.

The first implementation milestone is complete shared feedback at the existing URL. The final milestone requires independently validated schedules, a documented account of unresolved data gaps, and a tested recovery path.
