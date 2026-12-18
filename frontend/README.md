# Defterdar · Sabancı University course scheduling

Open `index.html` directly for the browser-only demonstration. To use saved semester revisions, workbook imports, feedback and scheduling jobs, start the local application from the repository root. [Local application guide](../docs/LOCAL_IMPLEMENTATION.md)

> **Documentation**:
> - [Design Decisions & Behavior (`DESIGN-NOTES.md`)](./DESIGN-NOTES.md)
> - [Legacy Dynamic Website Documentation (`../docs/DYNAMIC_WEBSITE_DOCUMENTATION.md`)](../docs/DYNAMIC_WEBSITE_DOCUMENTATION.md)

Defterdar provides a workspace for faculty intake, teaching teams, classroom capacity, timetables, and scheduling restrictions. Overview shows the current workspace and links to scheduling tools. Guide explains how to use them.

## Data and source files

- `catalog.js`: 40 introductory and foundational courses selected from the supplied catalogue PDF. The selection emphasizes first-/second-year foundations and explicitly introductory discipline courses, including Calculus, Introduction to Computing, Science of Nature, Introduction to Data Science, and Operations Research I. Codes, titles, subjects, and post-2013 ECTS are historical reference data, not a current list of offerings. Upper-level electives and the ambiguous ME480/ME481 entries are excluded.
- `sabanci.js`: starting workspace using that catalogue. People, rooms, capacities, structures, and assignments are illustrative. DEMO room codes and example.com staff accounts distinguish samples from official university data. ECTS is separate from SU credit; teaching hours are not inferred from ECTS.
- `index.html`, `defterdar.svg`: shell, branding, navigation, and editor.
- `app.js`: shared CRUD, fields, availability, and local saving.
- `workspace.js`: validation/import, reference propagation, schedule checks (`scheduleIssues`, and `scheduleChecksModel` for the page), the record table model the React list tables share (`recordTableModel`), the General model (`generalModel`), and Undo.
- `occupancy.js`, `staff.js`: resource availability, the occupancy and classroom-timetable models (`occupancyModel`, `slotInspectorModel`, `roomTimetableModel`), the classroom finder model (`classroomFinderModel`), room ranking (`roomCandidates`, `applyRoomCandidate`), staff roles, and the teaching-staff models (`staffFinderBase` and `staffFinderModel`, `staffSlotInspectorModel`, `staffHeatmapModel`, `staffScheduleModel`).
- `planning.js`: intake schema, the intake register model (`intakeRegisterModel`), constraints and the Rules page's models and changes (`constraintGroupModel`, `blockPolicyModel`, `relationshipTableModel`, `moveConstraint`, `setConstraintImportance`, `setBlockPolicy`, `setCourseStaffPolicies`, `toggleRelationshipStrength`), normalization, and planning workflow.
- `proposal.js`: the Overview model (`overviewModel`), the timetable studio state and checks (`studioCommit`), the weekly calendar model (`calendarModel`, which the React room and staff pages also draw), and the Courses list model (`courseListModel`, for the page's filters and order).
- `exams.js`: exam allocation search, findings and proctor workload, and the exam pages' models and changes (`examListModel`, `proctorBoardModel`, `examAllocationModel`, `setBookingProctor`, `generateExamReview`, `fitAllExams`, `addFallFinalPeriods`, `downloadExamAllocationsCsv`).
- `schedule-review.js`: candidate placements, review and apply, and the capacity measures (`computeScheduleMetrics`, `roomTypeCapacity`).
- `spreadsheet-io.js`: CSV export, import validation, and import review.
- `styles.css`, `occupancy.css`, `planning.css`, `proposal.css`: styles. The blue palette is defined in occupancy.css.
- `shared.js`: shared semester session (PostgreSQL revisions, saving, run polling); its page is drawn by React (see below).
- `data.js`: earlier synthetic fixtures, retained for compatibility tests. The delivered page replaces these defaults with sabanci.js.

## React

Every page and the record dialog are drawn by React. They live in `frontend/src` and are built with Vite into `frontend/build` (not committed): `npm run build`, or `npm run dev:frontend` to rebuild on every change. `npm start` and `npm run setup:local` build them first. The classic scripts listed in `index.html` still hold the workspace data, the models and the scheduling logic; they load first, then `build/react-app.js`. One React root fills `#main`: `src/App.jsx` picks the page from the route, and `react-shell.js` (the last classic script, so the outermost part of `render()`) hands it the route after every render and names the tab after the page heading. The classic scripts no longer draw pages. Every page calls the classic models itself through `src/classic.js`: `classic` reads a classic global (`classic-exports.js` exposes the `let`/`const` bindings that are not on `window`, such as `data`) and can replace one, and `useModel` works a model out again after each `render()`. A page's actions are ES module code in `src/<page>/model.js`. There are no bridge scripts left. Search, sorting and filters are React state: a page's tables keep theirs while the page is open (`useTables`), and the list pages' filters and orders (Courses, Room occupancy and Classrooms, Teaching staff, the Rules order) stay for the whole visit, so going to a record and back keeps them (`src/viewState.js`). The page's sidebar link clears them: `resetViewFilters` (proposal.js) announces it with a `defterdar-reset-view` event. The classic models take these filters as arguments (`courseListModel(view)`, `roomsInScope(view)`, `staffInScope(view)` and the models built on them). `npm test` builds first too: the DOM checks load `build/react-app.iife.js`, the same bundle as a classic script.

- `src/main.jsx`: entry point; mounts `App` on `#main` and takes over the record dialog (`installRecordDialog`), and exposes `window.DefterdarReact.flush`, which `react-shell.js` calls so a render draws at once.
- `src/App.jsx`: the router. `pageFor(route)` maps a route to its page and a key that changes with the page or record, so each page starts afresh; any other route shows Page not found.
- `src/overview/`: the **Overview** (`#dashboard`: the headline numbers and weekday room load, the KPI cards, the first five schedule findings with the ways to fit everything button, quick actions, the planning cycle, and earlier workspaces kept in this browser with their restore and backup buttons). The page calls `overviewModel` (proposal.js) itself.
- `src/feedback/`: **Improvements and bugs** (`#feedback`: the report form with its saved draft, the recent reports, the JSON download, and the import of reports kept in a browser). The board's requests and browser storage stay in `feedback.js`; `src/feedback/model.js` calls them.
- `src/records/`: the **record pages** (`#courses/edit/N` with the course's sections, labs and term distributions; `#instructors/edit/N` and `#classrooms/edit/N` with weekly availability, assignments and, for staff, linked constraints). Their models are in `records.js` (`recordPageModel`, `recordFieldsModel`, `availabilityModel`); The page works the model out itself and keeps each list's search and order while the record is open. The details form is saved by the submit handler in `app.js`.
- `src/records/RecordDialog.jsx`: the **Add / Edit dialog** of every record (`#editor`), with the extra weekly meetings of sections and labs, the extra rooms and proctors of an exam, and the staff picker of a constraint. Its model is `recordDialogModel` (records.js); `src/records/dialogState.js` replaces the classic `edit()` so that it opens this dialog, and shows the save errors `notify` reports while it is open. It is saved by the submit handler in `app.js`.
- `src/RecordFields.jsx`: the fields of a record form, with Building and Department limited to the chosen campus and faculty.
- `src/general/`: **General** (`#general`: record counts, the campuses, buildings, faculties, departments, room and course types and time structure, and the minimum travel times, each with search, column sorting and the record dialogs). Its model is `generalModel` (workspace.js), which the page works out itself.
- `src/pages/`: the pages with no model of their own: the **Guide** (`#help`), the welcome page (`#login`) and **Page not found**. The app draws them again after each render (a language change, for one).
- `src/planning/`: **Schedule review** (`#planning`: settings, candidate review and Apply, disruption scorecard, current placements and time locks) and the **ways to fit everything** panel, which Schedule checks also shows. The scheduling engine stays in `schedule-review.js`; `src/planning/model.js` works out the views of it and holds its actions. With a shared semester open, Generate, Repair and Fit all queue a run on the server. **Capacity comparison** (`#planning/counterfactual`) and **Room comparison** (`#planning/session`) are React pages too, over the same module (`capacityView`, `roomsView`, `applyRoom`). `common.jsx` holds the parts the three pages share, including `useField`, which commits a field on its native `change` event so the jsdom checks can drive it.
- `src/timetable/`: **Weekly timetable** (`#timetable`: focus modes, building and department filters, steppers, Paint Availability, the calendar, the Edit Placement and Assign panels, and sessions awaiting a time). `src/timetable/model.js` works out the studio view (`timetablePageModel`) and holds its actions (`studio`). When you pick another day in Edit Placement, the time-slot list now shows that day's blocks.
- `src/occupancy/`: **Room occupancy** (`#occupancy`: scope filters, the heatmap, the block inspector, and the sorted room list) and **classroom timetables** (`#occupancy/room/CODE`). It also covers the **classroom finder** (`#classrooms`: time window, room status, scope, search and sorting, with Add, Edit and Delete through the workspace's record dialogs). The filters, orders, inspected block and weekends are in `src/occupancy/view.js`; `src/occupancy/model.js` works each view out from them. React pages disable their own record buttons for viewers of a shared semester.
- `src/staff/`: **Teaching staff** finder (`#instructors`: time window and status, scope, roles, search and sorting, with Add, Edit and Delete through the record dialogs), **weekly staff availability** (`#instructors/occupancy`: heatmap and block inspector) and each person's **schedule** (`#instructors/schedule/EMAIL`: calendar with their role on each class, assigned classes, and Edit in Timetable Studio). The filters, order, inspected block and weekends are in `src/staff/view.js`; `src/staff/model.js` works each view out from them; the finder keeps its rows while you type, so search only filters them.
- `src/courses/`: **Courses** (`#courses`: search, subject, open status, In schedule and capacity filters, sorting from the Sort list or any column heading, each course's In schedule switch, Add, Edit and Delete through the record dialogs, and the faculty intake register for the same courses). The filters and order are in `src/courses/view.js`; the page works `courseListModel` out itself.
- `src/rules/`: **Scheduling rules** (`#rules`: hard and soft constraint cards with their type, priority and linked staff, the Sort list, academic block overlap policies with their cohort checks, batch staff conflict policies, and the course relationship tables with search, column sorting and Make hard/soft). `src/rules/model.js` calls the models in planning.js.
- `src/checks/`: **Schedule checks** (`#issues`: counts per category, the ways to fit everything panel, and every finding with an All / Hard conflicts / Advisories filter). The page works `scheduleChecksModel` out itself and keeps the filter while it is open.
- `src/exams/`: **Exam scheduling** (`#exams`: the exam list with its checks, search and column sorting, the CSV download, allowed exam windows with the Fall 2026 final periods, and the proctor coverage board) and **Allocate rooms and times** (`#exam-allocation`: search options and relaxations, Generate and Fit all, the preview to apply, or the exams that cannot fit). With a shared semester open, Generate and Fit all queue an exam run on the server. `src/exams/model.js` calls the models in exams.js.
- `react-shell.js`: the last classic script. It provides `window.DefterdarShell` (the route, and a notice to React after each render).
- `classic-exports.js` and `src/classic.js`: the seam between the classic scripts and React (`classic`, `useModel`, `useTables`, `now`).
- `src/ViewControls.jsx`: the Filters and Sort bar of list pages, with the same ids as the classic one.
- `src/Heatmap.jsx`: the heatmap table and legend of the room and staff availability pages.
- `src/IssueCard.jsx`: one schedule finding, shared by the Overview and Schedule checks.
- `src/RecordTable.jsx`: a list of records with search, column sorting and the record dialogs (Rules' relationship tables, exams and exam windows).
- `src/classic.js`, `src/viewState.js`: the way to the classic models, and the page state described above.
- `src/Calendar.jsx`, `src/ui.jsx`, `src/fields.js`: shared by the pages. They hold the week calendar, the page heading and stat cards, and the field hooks (`useCommit`, `useField`).
- `src/i18n.js`: Turkish labels for React pages, from the table in `ui-enhancements.js`.
- `src/semesters/`: **Shared semesters** (sign-in, semester access, imports, run settings, run list, run review, revision history). `shared.js` still owns the semester session (opening, saving, polling, actions) and hands React a snapshot through `window.DefterdarShared` (`snapshot`, `subscribe`, `handle`).

The run form follows the two course engines in `prototype/run_job.py`: with the team model (`model/comet_sighted.py`) the budget goes up to 900 seconds, and Fit all, Repair, the academic block setting and the relaxations the team model does not read are switched off. The run review shows the team model's solver and gap, how many sections it placed, which left-out sections keep the built-in search's placement (`teamModel.keptFromBuiltin`) and which stay unplaced with the reason (`teamModel.leftOut`), and the model's own checks. "Best scenario" on a team run starts the built-in search's relaxation ladder.

## Finding and ordering records

All records appear initially. Filters and Sort reveal their controls. Hiding filters retains selections and an active count; Clear filters or the page's sidebar link returns to all records. General and nested tables have independent filter/sort buttons. Sorting only reorders the view, preserving original record indices for edits.

Staff can be sorted alphabetically or by scheduled teaching hours. Hours are weekly with All days selected, or daily when a day is selected; overlapping intervals count once. Courses have code/title search, subject, open status, and unrestricted numeric capacity ranges. Rooms support type, location, capacity, and day/time availability. Default finder settings are All days and 08:40–19:30. All-days availability aggregates daily states separately, avoiding false overlaps between different days.

Capacities are editable whole numbers, not fixed example selections. Classroom capacity must be positive; course capacities may remain unknown. Course capacity, section capacity, actual session demand, planned section counts, and created sections remain distinct. Catalogue courses without sections are not unassigned teaching sessions; empty distributions do not create warnings.

Each course has an **In schedule** On/Off switch for the current semester's plan, separate from the faculty's Open status. Off courses remain in the catalogue and keep every section, lab, staff, room, and time assignment. Their sessions are excluded from timetables, room occupancy, staff hours/availability, schedule checks, and Planning lab. Switching back On restores their contribution to the plan. The detail form has the same setting, and course filters can show On or Off records. Changes support Undo and JSON/browser persistence. Older saves and new courses default to On to preserve their previous behavior; the setting belongs to this workspace rather than an inferred automatic Fall/Spring calendar.

## Time and occupancy

Weekly timetable shows every slot from 08:40 through 19:30, with hourly starts at :40, retaining the detailed class cards and empty time. Filters are Courses, teaching staff, and classroom. Show weekends reveals empty weekend columns; weekend sessions appear automatically. Time Structure and session forms support Saturday/Sunday. Room and staff schedules use the same complete grid.

Room and staff heatmaps use configured teaching blocks. Sabancı blocks run from :40 to :30, with ten-minute breaks between them. The room heatmap starts with weekdays. Use Show weekends to add Saturday and Sunday. Select a cell to inspect rooms, open a room timetable, or carry the interval to Classrooms. Occupancy counts rooms using time. Seat fill measures student demand against capacity.

Personal availability follows the teaching blocks in Sabancı workspaces. Older workspaces with clock-hour availability retain that interpretation. All scheduled sessions are treated as weekly.

On the Exams page, add each midterm or final with its course, duration, expected student count, and optional invigilator. Below the exam list, add allowed windows by exam type and date. Open Allocate rooms and times from the sidebar and select Generate allocations. The search tries times every 15 minutes from the start of each window and respects room capacity, room and invigilator availability, and overlapping exam bookings. The weekly-class conflict check is enabled by default and can be switched off when teaching is suspended. Review the results and apply the allocations. Existing assignments are preserved, and the preview explains which exams need more windows or room capacity. Exam records and windows support Undo and JSON backup.

## Rules and planning

Use the Constraint type selector to switch between Hard and Soft. Soft priority ranges from 0 to 100 and sorts highest first by default. Conversion remembers prior priority, including 0. Schedule checks evaluate the four Standard relationships and ordering rules. Same Time means the same day and start time. Free-text policy priorities are available for faculty review.

Select any instructors, teaching assistants, or learning assistants in the Teaching staff field when adding or editing a Hard or Soft constraint. Links appear on the constraint and under Linked constraints in each staff record. The links identify who the free-text policy applies to during review. Use the staff availability calendar for time blocks the scheduler can check.

Schedule review searches individual meeting moves across one to three consecutive teaching blocks. Edit a section or lab to add separate meetings for split patterns such as 2 + 1 or 2 + 2. Each meeting has its own day, time, room, and time lock. The search preserves existing meeting lengths and uses the first part of a valid pattern for an unplaced meeting. It defaults to two blocks when no valid pattern is available. Post-registration review preserves all meeting times. The review lists placement changes, reasons, and remaining findings. Applying supports Undo. Practice records can be loaded from the collapsed Practice scenario panel.

Capacity comparison keeps measured before and after results from the last applied review alongside the current schedule. Filter room capacity by day and configured block. The demand slider estimates extra seats needed in the rooms already assigned.

Use Spreadsheets to download inventory and intake CSVs, edit them, and review rows before applying the import. Inventory covers all configured time blocks. CSV import adds or updates matching records while retaining existing sections and labs. Export workspace JSON for a full backup.

## Saving and earlier data

In Improvements and bugs, **Download all feedback (JSON)** exports both kinds of report. When opened as a file or on a static host without the feedback API, reports are saved in the current browser for manual sharing. A shared host can provide the complete archive at `GET /api/feedback?all=1` by returning `{ "entries": [...], "complete": true }`.

The proposal saves under defterdar-proposal-v2. Earlier kitai-static-demo-v1 storage is retained untouched; Overview offers restoration when it exists. Older JSON backups gain missing roles, intake fields, strength, and importance. Supplied values are validated before replacing records. Empty rule groups remain empty.

The earlier full-catalogue example is trimmed once on upgrade when its catalogue signature matches. The 40 retained courses keep their saved fields, On/Off choices, and assignments. Relationship rules involving removed courses are removed as well, avoiding dangling references. The complete earlier workspace is backed up under defterdar-proposal-v2-before-intro-catalogue; Overview offers a download. A revision marker prevents later deliberate imports from being trimmed again. New example assignments use retained introductory courses such as CS202, EE200, ENS208, and IF100.

Export data makes a JSON backup. Undo restores up to 20 changes in the current visit, including assignments, weights, conversions, imports, and loading examples. History clears on reload. Restore default data replaces the workspace after confirmation and supports Undo. Storage-error messages explain when changes are only in memory.

## Verification

Run from the repository root:

    npm test
    # or individually:
    node frontend/verify.cjs
    node frontend/verify-proposal.cjs

The two DOM suites exercise the static demo and delivered script order. `npm run test:api` covers the local API, database recovery and worker. `npm run test:browser` exercises desktop and phone-sized Chrome sessions, including shared editing and feedback.
