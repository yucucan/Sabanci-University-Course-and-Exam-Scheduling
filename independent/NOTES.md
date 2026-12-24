# Notes on the independent checker and evaluator

Written from `MODEL_SPEC.md`, `EXPORT_FORMAT.md` and the three example files only. Rule numbers are those of the spec.

## Ambiguities that can change a verdict

| Rule | Reading chosen |
| --- | --- |
| C1/C9/C10/C12, E8 | A lead who is not in `instructors` breaks C9. The spec has no rule for an unknown *assistant* or *exam proctor*: reported as C12 / E8 ("availability unknown"), silent with `ignoreUnavailability`. Proctors are looked up by e-mail, then by full name. |
| C2 | "Rounded" means halves up (140 minutes = 3 blocks). The number of blocks comes from the input (`before`): times, `blocks`, then as in C25 the number at its place in the pattern, else 1. Without `before` it comes from the result. A placed class with fewer meetings than its pattern alone describes breaks C1. When start and end of the input lie on no slots, `blocks` and then the length count, as for a meeting without them. Without `before` every meeting that fills slots is right, whatever its `blocks` says. An empty `timeStructure` makes every meeting break C2. |
| C6 | `classRequirements` is compared as one whole name, without regard to case. |
| C8 | Also between two meetings of one class (possible with `sameDayParts`). |
| C11 | A "Team-Taught Pool" may overlap freely (C10), so all its classes together count as one lecture. The columns of `published_meetings` are not described: `section`, `course`, `instructor`, `day`, `slot` or `start` are tried; a row whose class is unknown may meet on any date. Without `before` the cap is what `after` has, so C11 cannot fail. |
| C13 | Real clock minutes per real week: breaks inside a block of slots count (08:40-10:30 = 110), breaks between classes do not, parallel time counts once, biweekly classes in opposite weeks are not added. So `max` = 5 permits six separate 50-minute classes. |
| C14 | All pairs of a person's non-overlapping meetings on a day, not only neighbours; overlapping ones are C10/C11. `campusBuildingTravel` rows join one room's campus to the other room's building. |
| C16-C18 | A course belongs to a group when its code, or a code in `codes` of a lecture, is in it. "Single" counts all classes, placed or not. The only lecture and the only lab of one course are two single classes too: their overlap is C15, and also C16 when the course is in a group. In C17 any placed lecture of the second course counts. C17 follows the text and is checked only with `lectures_single`. |
| C18 | Both directions: students of each lecture of P against Q, and of Q against P. As clarified in the spec, rows, the "can never satisfy" test (the rows fail with nothing overlapping) and the estimate use placed lectures only; a course with none leaves the group. Rows that name only left-out lectures count as no rows. Checked only with `academicBlocks` "lectures_single". |
| C19 | Classes with several meetings: "Same Day" / "Same Time" ask that every meeting of the class with fewer meetings has a partner in the other class (all pairs would be impossible). Two classes are compared when a week from Monday to Sunday has a day in the dates (and week parity) of both, so also two that change in mid-week; "Different Day" and "Different Time" need a common date. Unknown rule types are ignored. |
| C20 | One practice class per course, not one per type. Section names in `elements` stand for that class. A listed name counts as left when at least one of its classes is placed. |
| C21, C22 | The week begins with the first readable entry of the university's `days`, else Monday; the evaluator's `order` follows it too. Only the order of days changes: whether two classes share a week, and biweekly weeks, still go by weeks from Monday ("Can meet"). "Before" allows touching ends. "Finished one meeting" is the lecture's first meeting of the week. A class is a discussion when `activityType` **or** `sourceType` says so (the large example has `activityType` "Recitation" with `sourceType` "discussion"). |
| C25, E13 | Placement fields: `day`, `start`, `end`, `classroom`; for exams also `date`, `extraRooms`, `invigilator`, `roomDetails`. Missing, blank, empty and false are equal; 0 is not blank. Added keys are tolerated unless the spec names them. A blank `blocks` may get the length of the input meeting (see C2) or stay blank. A class described by its pattern alone may stay as it was while it is unplaced; once a length is written it must have exactly the meetings of the pattern, and an added meeting brings only its place and length. Start and end without a day do not count for such a class: the pattern does. Parts that are no whole positive number are skipped; if none is left the pattern is "1". A run for exams (E13) fills in no lengths and writes no meetings out. |
| C21 | Two classes are compared only when a calendar day lies in the dates of both, whether or not a class meets on it; a missing date is open. C22 and the evaluator's `order` leave out only classes without a common week from Monday to Sunday, so two classes that change in mid-week are still compared. |
| E2 | A period need only be matched by one of the windows that contain the exam. |
| E9 | For a Midterm `avoidTeaching` is not looked at. Of a class only the course's own `code` counts as "the same course", not `codes`. |
| E11 | An unreadable `taCount` counts as 0, so as no assistants. With 0 days left any positive demand is too much. |
| E12 | Main room and set of extra rooms are compared; proctors may change. Losing the place counts as not keeping it. An exam that had a date and only `extraRooms` had a place. The setting `keep` is never explained and is ignored. |
| E14 | Every pair of placed midterms with the same `course` (not `sourceExam`) counts, also a pair on one date and a pair that was already there before the run (E12, E15). Exactly `midterm_gap_days` is allowed. `number` is not looked at, but it may not change (E13). |
| E15 | Any `examType` other than "Final" and "Midterm" (without regard to case) means both kinds. Rooms are compared as in E12; proctors may change. Without `reschedule` a moved exam of the other type breaks E12 and E15. "Need not be reported" means that both reporting it and leaving it out are fine. The other rules are still checked for exams of the other type. |
| Settings | A setting that the spec does not name (also `unlockFixedTimes`, `hardRulesToSoft`, `examSoftConflicts`, `softStudentLimits`, `examAllowOverflow`, which were relaxations once) changes nothing and is not reported, although the spec says that a run refuses it: here a plan is judged, not a request. |

`before=None` skips C23, C25, E12, E13, E15; `unplaced=None` skips C26 and the reporting half of E13. The command line cannot
know the reported names, so it never checks those; without `--only` it checks both parts, each against its own placements.
A `Violation` on two meetings gives their common time, or the break between them (C8, C14).

## Evaluator

* `moved` and `room` count only meetings that had a time or room in the input; a class that lost its place is `unplaced`, not moved.
* Slots in tables are numbered from 0 within a day, unless `time_grid` labels them. `instructor` in `instructor_preferences`
  may be an e-mail, its local part, a full name or a unique first name (the example has "T223" for "T223 X").
* `samecode` counts pairs of lectures per slot; `spread` and `soft_block` count classes beyond the first, in the fullest week.
* `soft_block` counts "Soft (Weighted)" groups and clash weights; with `academicBlocks` "soft" every group of `academic_blocks` that is not "Off", but never one that a row of `standardRules` makes.
  Only single classes count, whatever the policy was, also two of one course. A clash weight without a number counts 100 (the spec gives 50 for groups only). Soft rows of `standardRules` and `orderRules` have no cost in the optimization model and are not measured.
* `empty` uses capacity - demand x (1 + margin), not rounded and never negative.
* `same_week` and `week_load` use the university's own week, which may begin on a Sunday; whether a biweekly class meets on the
  date of a midterm (`missed_class`, E9) still goes by weeks from Monday. Overlapping midterms are in one week too.
* `week_load`: a pair of midterms on one date counts twice, whether or not they overlap; `pairs_in_one_week` is this number.
* `missed_class` counts a course once for each midterm, also when two of its meetings are held during it. "Any exam of that course"
  includes finals and exams without a place. A lecture is "placed" as in section 1. With `enrolment` the students are counted by name.
* `next_day` and `back_to_back` count both kinds of exam, `same_day` pairs of one kind, so a pair of midterms on one day
  or on two consecutive days of one week costs twice (with `same_week`).
* `finals_days` is no rule and no cost; the result only shows it beside the real length of the finals.
* An overlap is not a "break under 60 minutes". The first day of the finals is their first window, without one the first placed final. Workbook weights for
  exams are read from `modelInputs.exam.tables.weights`, since `room` and `empty_seats` mean something else for courses.
* The large example has a table `common_hours` that the spec does not mention; it is ignored.

## Where the spec disagrees with itself or says something surprising

1. Exam `same_day`: section 4 counts "two exams of one kind", section 6 says the search counts all types. Default is section 4; `same_type_only=False` gives the other.
2. C18 is symmetric. For P with one lecture p, a lecture of Q with any of the group's students may not overlap p at all, because those students have no second lecture of P. So C18 is far stricter than its summary ("enough seats") suggests, and C17 only follows from it when the group has students in p.
3. C17 is "implied by C18", but C18 leaves out groups from rules and other policies, so C17 is checked for both engines.
4. C26 and section 1 say an unplaced class breaks no rule, while section 4 calls placing every class a hard rule. The checker follows the former.
5. C24's first sentence ("on each date ... at least one weekly day must occur") does not match the explanation after the colon, which is what is checked: every meeting occurs at least once.

## Exported workbooks (`check_export`, X1..X33)

* X2-X7, X16-X20 and X24-X29 compare file and semester; X8-X15, X21-X23 and X30-X33 judge the file alone. A fault can break both kinds.
* Only the exceptions come from the semester: calendars, teams, and classes whose lead does not teach ("Coordinator Only", `nonLectureStaff`).
* X13 also wants the parts of a class on different days unless `sameDayParts` (C3). X12 uses `capacityMargin`. X9 has no counterpart among C1..C26.
* A blank room is allowed when the semester has none either.
* When no final exam has a date, `model_schedule` holds imported rows and is not looked at.
* Not compared, because the format does not say how they are written or the task did not ask: `type`, `class_req`, `equipment`, `teaching_assistants`,
  `weekday`, and whether `time_grid`, `common_hours`, `instructor_unavailability` and `exam_slots` are complete. An hour missing from
  `instructor_unavailability` therefore goes unnoticed here; C12 judges the semester itself.
* Room codes with a comma cannot be told apart in `model_schedule.rooms` and `midterm_schedule.rooms`.

Midterm sheets:

| Rule | Reading chosen |
| --- | --- |
| X24 | All three sheets are there as soon as the semester has one exam or one row of `examWindows` of type Midterm, also a sheet that then has only its first row; without both, none is there, not even an empty one. "An imported file may leave them out" is not about a downloaded one. A missing or superfluous sheet is reported once and not looked at any further. |
| X25, X28 | A midterm is known by `exam` and `number`. One without a `number` in the semester is expected with its position among the midterms of its course, in the order of `exams` (1, 2, ...); a blank `number` in the file is a fault. |
| X26 | As X17: `hours` may be rounded to a minute; `teaching_assistants` is not compared. |
| X27 | Each Midterm row of `examWindows` is one row, compared by date, start and end; a day may have several. A period that is missing and one that is new on the same date are reported together, as changed hours. The two period flags cannot be seen in the file. |
| X28 | "When no exam has a time, the imported rows stay" is said of `model_schedule` only. `midterm_schedule` has exactly the midterms with a date, so no row when none has one. |
| X30 | The whole midterm lies inside one period; two that touch are not joined. The end is `start` plus `hours` of the sheet `midterms`; when the midterm is not listed there only its start is judged. |
| X31 | Two midterms, and a midterm and a final of `model_schedule` (only when finals have dates). Two finals are X22. |
| X32 | As X23: every room is in `exam_rooms` and together they have the seats. |
| X33 | The sheets have no course: it comes from the semester, else the same `exam` means the same course. Exactly `midterm_gap_days` is allowed (E14). |
