# Exported Excel files

"Download" gives two workbooks, in the layout the import reads. The first row of a sheet names the columns. Column order is free, other columns may follow, empty cells are blank.

## Courses

| Sheet | One row for each | Columns |
| --- | --- | --- |
| `time_grid` | teaching hour of a day | `day` (Mon..Sun), `slot` (0 is the first of that day), `label` ("08:40-09:30") |
| `sections` | class (disabled courses are left out) | `section`, `course`, `codes`, `type`, `instructor` (full names, "lead;assistant;assistant"; ";x" means no lead yet), `dist_of_hours` ("2+1": hours of each meeting), `expected_enrollment`, `class_req`, and where a class uses them `linked_section`, `alternate_weeks_from`, `from_date` and `to_date` (first and last teaching date), `staff_policy` |
| `published_meetings` | meeting that has a time | `section`, `part` (0 is the first meeting), `day`, `start_slot`, `length` (hours), `room` (blank: none yet) |
| `fixed_times` | locked meeting | `section`, `part`, `day`, `start_slot` |
| `rooms` | room | `room`, `capacity`, `equipment`, sometimes `room_type`, `building`, `campus` |
| `common_hours` | hour of the grid without classes | `day`, `slot` |
| `instructor_unavailability` | hour when a person is away | `instructor`, `day`, `slot` |

A meeting of `length` n starts at the first minute of slot `start_slot` and ends at the last minute of slot `start_slot + n - 1`.
A meeting without a time has no row. When a file with no row at all for a class is loaded into a semester that has the class, the class keeps the time and room it has there.

## Exams

A final is named by its `sourceExam`, else its course; a second one of the same course is "CS 201 / 2". Midterms are in three sheets of their own, which are written only when the semester has midterms or days for them, and which an imported file may leave out.

| Sheet | One row for each | Columns |
| --- | --- | --- |
| `exams` | exam | `exam`, `students`, `hours` (duration), `teaching_assistants` |
| `exam_slots` | start of a period | `date` (YYYY-MM-DD), `weekday`, `start` (HH:MM), `end` (an imported file may leave it out: 150 minutes, or as long as the longest exam where there is room) |
| `exam_rooms` | room | `room`, `capacity` (exam seats) |
| `model_schedule` | exam with a time (when no exam has one, the imported rows stay) | `exam`, `date`, `start`, `rooms` ("R1, R2"), `students` |
| `midterms` | midterm | `exam` (the name that `shared_students` uses), `number` (1, 2, …), `students`, `hours`, `teaching_assistants` |
| `midterm_slots` | period in which midterms can be held, usually one a day; a day may have several, and a midterm lies inside one of them | `date`, `start` (earliest), `end` (latest end). At an import these rows replace the days there are |
| `midterm_schedule` | midterm with a time | `exam`, `number`, `date`, `start`, `rooms`, `students`. For reading; the import leaves it, like `model_schedule`, alone |
