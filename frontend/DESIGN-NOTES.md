# Defterdar: design decisions and behavior

## Purpose and provenance

One planner at Sabancı University turns the semester's Excel file into a timetable. There are no accounts to share a semester with.

The first supplied email identifies research questions; the reply supplies facts about university-wide scheduling, faculty-defined course structures, separate intake/scheduling tools, supporting Excel controls, a roughly two-week faculty review, and a 3–4 month overall process. Neither email authorizes contacting people or collecting personal circumstances. Exact academic conflict groups, event blocks, fixed periods, and registration dates remain unknown.

The original supplied PDF contained 348 rows with 346 unique codes. The current example retains exactly 40 introductory and foundational courses, favoring first-/second-year foundations and explicitly introductory discipline courses. Higher-level electives and the ambiguous repeated ME480/ME481 records are excluded. Codes, titles, and post-2013 ECTS are preserved from the supplied reference; ECTS is separate from SU credit and weekly teaching hours. The snapshot is not a current offering list. Staff, capacities, rooms, structures, and placements are illustrative. No university systems are connected.

## Decisions

- The search field finds things; filters sit apart from it and never change what the search holds.
- Lists show 25 rows at a time.
- A page says what needs doing in its headline. Words about the machinery (database, solver, workspace) stay out of the pages; Settings names the timetable maker.
- A finished run is shown as a comparison with one recommendation. Nothing changes until it is accepted, and accepting can be undone.
- Creating a timetable keeps the published places by default: only classes in a conflict or without a place move.
- The Timetable tab opens on the last classroom, person or course looked at, and at first on the first classroom with classes, Monday to Friday. The weekend appears when something is taught there.
- A change that breaks a rule is allowed after a warning, since the planner may know better.

## Resource semantics

Course schedule inclusion is a separate On/Off input for the current semester plan. Off retains all catalogue and assignment data but removes those sessions from active timetable, occupancy, staff-hours, planning, and check calculations. The central session accessor can explicitly include disabled courses for integrity guards; reference renames, deletion protections, and assistant role-change checks still inspect retained assignments. Distributions belonging to Off courses are excluded from schedule warnings. Existing backups normalize a missing flag to On, while supplied invalid values are rejected. The flag supports Undo and persistence without inventing term dates or automatic offering patterns from the catalogue.

- Intervals are endpoint-exclusive: an end at 10:30 does not overlap a start at 10:30.
- Occupied means any scheduled session overlaps the requested window. Free requires no class or unavailability throughout the window; for All days it must be free on every day.
- Room occupancy counts distinct occupied rooms, not classes. Unavailable rooms stay in the denominator and are shown separately.
- Seat fill uses peak simultaneous demand. Sequential classes are not added; All days uses the maximum daily peak. Room timetable seat fill weights demand by duration.
- Personal availability remains clock-hour based, preserving old saved restrictions. The 08:00–20:00 calendar covers the full sample teaching day; teaching grid rows start at :40.
- All teaching slots uses the union of General's configured intervals, including custom intervals. Fixed-size occupancy views start at the displayed day start and clip the last interval.
- Overlapping events occupy separate columns; empty slots remain visible. Early and late sessions extend the grid.
- Every scheduled session is treated as weekly. Date-specific substitute classes, holidays, alternating weeks, and academic-term recurrence remain future model work.
