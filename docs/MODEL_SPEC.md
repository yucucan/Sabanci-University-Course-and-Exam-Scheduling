# Model specification

What a course timetable and an exam plan must satisfy, and which of two valid ones is better. This is the only document the independent checker (`independent/`) is written from, so it describes data and rules, not code. Where the code and this page disagree, one of them has a bug: see "Known differences" at the end.

Each rule is marked **U** (universal: true at any university), **C** (configurable: the data or a setting turns it on or changes its numbers) or **S** (specific to Sabancı; none is left).

## 1. Data

A semester is one JSON object. Only the fields below matter to the rules. Missing fields are empty.

| Table | Fields used |
| --- | --- |
| `timeStructure[]` | `day` ("Monday"), `start`, `end` ("08:40"): one teaching slot |
| `classroomTypes[]` | `name` |
| `classrooms[]` | `code`, `capacity`, `examCapacity` (integer or blank), `type`, `building`, `campus`, `equipment` ("lab;projector"), `gap` (minutes), `availability` |
| `instructors[]` | `name`, `surname`, `email` (the key), `max` (teaching hours a day, default 24), `availability`, `accessRoomType` |
| `courses[]` | `code`, `scheduleStatus` ("Off" = ignore the course), `department`, `patterns`, `classRequirements`, `roomRequest`, `fromDate`, `toDate`, `sections[]`, `labs[]` |
| `courses[].sections[]`, `labs[]` | `name`, `demand`, `instructor` ("Name Surname"), `teachingAssistant`, `learningAssistant` (e-mails), `staffPolicy`, `equipment`, `pattern`, `codes`, `fromDate`, `toDate`, `scheduleType`, `weekAnchor`, `linkedSection`, `activityType`, `sourceType`, and the first meeting: `day` ("MONDAY"), `start`, `end`, `classroom`, `fixedTime`, `blocks`; more meetings with the same fields in `additionalMeetings[]` |
| `campusTravel[]`, `buildingTravel[]`, `campusBuildingTravel[]` | `from`, `to`, `minutes` |
| `standardRules[]` | `name`, `type`, `elements` (comma separated course codes or section names), `enforcement` ("Hard"/"Soft"), `importance` (0-100), `blockPolicy` |
| `orderRules[]` | `before`, `after` (comma separated), `enforcement`, `importance` |
| `exams[]` | `course`, `sourceExam`, `type` ("Final" or "Midterm"), `number`, `duration` (minutes), `demand`, `date`, `start`, `end`, `classroom`, `extraRooms[]`, `invigilator`, `roomDetails[]` (`room`, `staff`), `confirmedGroups` (comma separated), `taCount`, `assistantCount`, `minGradingDays`, `gradingLoad`, `preferredClassroomType` |
| `examWindows[]` | `type`, `date`, `start`, `end`, `workbookPeriod`, `officialPeriod` |
| `modelInputs.course.tables` | `academic_blocks` (`block`, `course`), `block_enrollment` (`block`, `section`, `students`), `order_required`, `order_exceptions` (`course`), `prerequisites` (`course`, `prerequisite`), `faculty_hours` (`faculty`, `day`, `slot`), `instructor_preferences` (`instructor`, `day`, `slot`, `penalty`), `time_grid` (`day`, `slot`, `label`), `weights` (`name`, `weight`) |
| `modelInputs.course` | `blockPolicies` {block: policy}, `blockWeights` {block: 0-100}, `clashWeights[]` (`courseA`, `courseB`, `weight`) |
| `modelInputs.exam` | `gradingDeadline`, `maxGradingLoad`, `tables.shared_students` (`exam_a`, `exam_b`, `shared_students`), `tables.exam_rooms` |
| `modelInputs.confirmedExamGroups` | {exam: [group ids]} |

**Numbers of a university.** `modelInputs.university` holds `name`, `campus`, `days` (["Monday", ...], the week begins with the first one) and `rules`. A rule that is missing has the value in brackets: `block_minutes` (60), `max_break_minutes` (10), `morning_until` ("12:40"), `short_break_minutes` (60), `exams_per_group_per_day` (2), `finals_days` (10), `midterm_gap_days` (21). `days` that are missing are Monday to Friday. An import takes them from the installation's file ([CONFIGURATION.md](CONFIGURATION.md)).

A run has **settings**: `capacityMargin` (percent, default 0), `avoidTeaching` (default true), `examType` (default: both kinds), `reschedule`, `freezeTimes`, `gradingDeadline`, `maxGradingLoad`, `keep`, `weights`, and `relaxations`: `academicBlocks` ("lectures_single" default, "strict", "soft"), `nonLectureStaff`, `teamLectures`, `sameDayParts`, `allowOverflow`, `ignoreUnavailability` (all false by default). Any other setting is refused.

### Derived words

* **Class**: a row of `sections` (kind *lecture*) or `labs` (kind *practice*) of a course that is not "Off". The *type* of a practice class is `activityType`, else `sourceType`, else "Lab", without regard to case.
* **Meeting**: one weekly occurrence of a class. A class is **placed** when it has a meeting with a day; a class without any day is **unplaced**, which breaks no rule but must be reported.
* **Overlap**: two meetings on one weekday with `a.start < b.end` and `b.start < a.end`. Touching ends do not overlap.
* **Calendar of a class**: `fromDate`/`toDate` of the class, else of the course; a "Biweekly" class with a `weekAnchor` meets only in the weeks an even number of weeks away from the anchor's week (weeks start on Monday).
* **Can meet**: two classes can meet when their calendars have a date in common on the weekday in question; for meetings on different weekdays, when both occur in some common week, Monday to Sunday at every university (only biweekly classes and the first and last week of dated ones depend on it). Overlaps between classes that cannot meet are never violations. Without dates and anchors, two classes always can meet.
* **Listed staff** of a class: the lead (`instructor` looked up as "name surname"), the `teachingAssistant` and the `learningAssistant`.
* **Active staff**: only the two assistants when `staffPolicy` is "Coordinator Only", or when the class is practice and `nonLectureStaff` is on; otherwise the listed staff.
* **Unavailable**: `availability` holds cells "d-h" (d: 0 = Monday, h: hour 0-23). When any slot of the semester starts at minute :40, cell h covers h:40 to (h+1):30; otherwise h:00 to (h+1):00. Somebody or somewhere is unavailable for a meeting that overlaps a cell marked "Unavailable".
* **Teaching interval of n blocks**: n slots of one day where each starts 0 to `max_break_minutes` after the one before ends; it runs from the first start to the last end.
* **Single** class: the only lecture of its course, or the only practice class of its type. Every student of the course must attend it.
* **Groups of a class**: the `academic_blocks` of its course (and of every code in `codes`, separated by "/"), and every hard `standardRules` row of type "Different Time" with policy "Multi-Section Choice" whose two or more elements are all course codes.

## 2. Course timetable: hard rules

Sets: classes *s* ∈ S, meetings (s, k), allowed starts A(s,k) of (day d, slot t), rooms r, length L(s,k) in slots. Binary x(s,k,d,t,r) = 1 when the meeting starts there. occ(s,d,h) = Σ x over the choices of s that cover slot h.

| Id | Rule | In mathematics | Mark |
| --- | --- | --- | --- |
| C1 | A placed class has a complete place for **every** meeting: day, start, end and a room that exists. | Σ x(s,k,·) = 1 for all k, or = 0 for all k | U |
| C2 | Every meeting fills a teaching interval of its number of blocks (for a meeting with a start and an end, the number of slots that begin and end there; else `blocks`; else the length in hours, rounded: max(1, round((minutes + `max_break_minutes`) / `block_minutes`))). | (d,t) ∈ A(s,k) | C |
| C3 | Meetings of one class never overlap, and are on different days unless `sameDayParts`. | Σ_k,t x(s,k,d,·) ≤ 1 | C |
| C4 | The room has at least `demand` × (1 + margin) seats, unless `allowOverflow`. | variable absent | U |
| C5 | The room has all `equipment` the class asks for. | variable absent | U |
| C6 | When a lecture's course has `classRequirements` that names an existing classroom type, the room has that type. | variable absent | C |
| C7 | One room holds one meeting at a time (among classes that can meet). | Σ_s occ(s,d,h,r) ≤ 1 | U |
| C8 | After a meeting its room stays empty for `gap` minutes. | as C7, longer | C |
| C9 | A placed class has a lead who exists in `instructors`. | not modelled otherwise | U |
| C10 | A person in the active staff of two classes that can meet is not in both at once. Exceptions: both classes belong to one course and both have `staffPolicy` "Team-Taught Pool"; or `teamLectures` is on and both are lectures of one course (then C11 limits them). | Σ_s∋i occ(s,d,h) ≤ 1 | U; the exceptions are C |
| C11 | With `teamLectures`, one person teaches at most as many lectures of one course at the same time as the timetable the run started from already had (at least 1). When `published_meetings` rows exist in the input they count too. Classes that never meet on one date, such as those of two halves of the term, are not at the same time. | Σ occ ≤ cap(i, course) | C |
| C12 | Nobody in the active staff, and no room, is unavailable, unless `ignoreUnavailability`. | variable absent | U |
| C13 | A person teaches at most `max` hours a day; parallel classes count once. Off with `ignoreUnavailability`. | Σ minutes ≤ 60·max | C |
| C14 | Between two meetings of one person on a day there is time to travel: the larger of the building times (either direction) and, on different campuses, the campus and campus-building times (either direction). Checked against active staff. | pairwise | C |
| C15 | A practice class never overlaps a lecture of its own course that it can meet, nor its `linkedSection`, which may be any class: a lecture of another course or another practice class. | occ(p)+occ(l) ≤ 1 | C (a team decision) |
| C16 | **Groups.** For each group of a class, by its policy: *none chosen* or "Multi-Section Choice": two single classes of the group never overlap, also when both belong to one course (its only lab and its only recitation: all its students attend both). "All-Pairs" (or no policy and `academicBlocks` "strict"): no two classes of different courses overlap. "Lectures Only": no two lectures of different courses overlap. "Off", "Soft (Weighted)": nothing. All off when `academicBlocks` is "soft". | Σ_single occ ≤ 1 | C |
| C17 | With `academicBlocks` "lectures_single": for a course with one lecture and a course with several, both in a group that has not the policy "Off" or "Soft (Weighted)", some placed lecture of the second never overlaps the first. | implied by C18 | C |
| C18 | **Seats** (table `academic_blocks` only, group with no policy or "Multi-Section Choice"; only with `academicBlocks` "lectures_single", as C17, since "strict" keeps every two classes of the group apart; not checked for `clashWeights` or groups from rules). For courses P, Q of a group, not both with one lecture: for each placed lecture a of P, the group's students in the placed lectures of Q that do not overlap a are at least the group's students in a. Students per lecture come from `block_enrollment`; when a group has no such row, or its rows can never satisfy the rule, estimate: size = smallest total demand over the group's courses, spread over a course's lectures in proportion to demand, rounded up. All of this uses the placed lectures only: students of a lecture that was left out are estimated into the placed ones, and a course without a placed lecture leaves the group. ("One lecture" still counts the ones left out.) *Planned by the optimization model only; the built-in search guarantees C17.* | Σ_r nb(r)(1 − w(a,r)) ≥ nb(a) | C (a team decision) |
| C19 | `standardRules`, hard (`enforcement` "Hard", or missing or blank; the same for `orderRules` in C21), over pairs of classes that are both named (by class name or course code) and together match at least two names: "Same Day", "Different Day", "Same Time" (same day and start), "Different Time" (no overlap; policy "Lectures Only": lectures only; "Off"/"Soft (Weighted)": nothing). "Different Time" is off with `academicBlocks` "soft". No kind compares two classes whose calendars have no week in common, such as those of two halves of the term. | pairwise | C |
| C20 | "Different Time" with "Multi-Section Choice": there is one lecture (and, if the course has practice, one practice class that does not overlap it and is linked to it or to nothing) of each named course such that nothing overlaps; a class named itself is that class and no other. Courses and classes with nothing placed are skipped; with fewer than two left the rule asks for nothing. The model plans this rule since the HiGHS version; before, only the final check knew it. | set choice | C |
| C21 | `orderRules`, hard: every meeting of a *before* class ends before any meeting of another, *after* class starts, in the week that begins with the first of the university's `days` (Monday without them). Not for two classes whose dates (`fromDate` to `toDate`) have no day in common, also when one ends and the other begins in the same week. | pairwise | C |
| C22 | For courses in `order_required` and not in `order_exceptions`: each practice class (a recitation, a lab, or a kind of the university's own) starts after every placed lecture of the course has finished one meeting that week (the same week as in C21). Not for two classes that cannot meet in any week, such as a lab of the first half of the term and a lecture of the second. Not for a discussion: a practice class with `activityType` or `sourceType` "Discussion" (an import stores "Recitation" and `sourceType` "discussion"). *Planned by the optimization model only.* | start(p) ≤ done(l) | C |
| C23 | A meeting with `fixedTime` that had a day in the input keeps day, start and end if its class is placed; with `freezeTimes` every meeting that had a day does. | variable absent | U |
| C24 | On each date of a dated class at least one of its weekly days must occur: a meeting's weekday must fall between `fromDate` and `toDate` (and in an anchored week). | variable absent | U |
| C25 | The input is untouched apart from the placement: same courses, classes, staff, demands and rooms. Two additions are allowed. (1) A meeting whose `blocks` is blank in the input may get the length that follows from the input: from its start and end as in C2, else from the number at its place in the pattern, else 1. (2) A class whose first meeting has neither `day` nor `blocks`, and which has no `additionalMeetings`, is described by its pattern alone: "2+1" is a meeting of 2 blocks and one of 1 block, and the planner writes them out. The pattern is the class's `pattern`, else the first one (before a comma) of the course's `patterns`, else "1"; parts that are no positive number are skipped. Any other length or number of meetings breaks the rule. | n/a | U |
| C26 | Each class is either placed or reported as unplaced with a reason; counts agree. | n/a | U |

## 3. Exam plan: hard rules

An exam's **name** is `sourceExam`, else `course`. An exam is placed when it has a `date`. Its rooms are `classroom` and `extraRooms`; its **proctors** are `invigilator` and every `roomDetails[].staff`. Seats of a room: `examCapacity` when it is an integer, else `capacity`. When the workbook has a list of exam rooms (`modelInputs.exam.tables.exam_rooms`), the planner chooses only rooms with an `examCapacity` above 0; a plan that already uses another room is not a violation. Two exams overlap on one date as meetings do.

| Id | Rule | Mark |
| --- | --- | --- |
| E1 | A placed exam has at least one room; all rooms exist and differ; together they seat `demand`. | U |
| E2 | The exam lasts exactly `duration` and lies inside one window of its `type` and date; in a window with `workbookPeriod` or `officialPeriod` it starts at the window's start. | U |
| E3 | Two exams that overlap share no room. | U |
| E4 | Two exams that overlap share no proctor. | U |
| E5 | Two exams that overlap are not of the same `course`. | U |
| E6 | Two exams that overlap have no shared students (`shared_students` > 0, by name) and no common confirmed group (from `confirmedExamGroups` and `confirmedGroups`). | U |
| E7 | No confirmed group has more than `exams_per_group_per_day` exams on one date. | C |
| E8 | Rooms and proctors are available, unless `ignoreUnavailability`. | U |
| E9 | With `avoidTeaching`, and for a Midterm **whatever that setting says** (midterms are held while classes go on): an exam does not overlap a class meeting that takes place on that date when it is the same course, uses one of the exam's rooms, or has one of the proctors in its listed staff. | C |
| E10 | `roomDetails` rows name booked rooms, each at most once, none with a staff member for the main room (that is the invigilator's), and no person twice in one exam. | U |
| E11 | Finals only. With a deadline: days from exam to deadline are ≥ 0 and ≥ `minGradingDays`. If `maxGradingLoad` > 0 and there are assistants (`taCount`, else, when that is missing or blank, `assistantCount`; a `taCount` of 0 means none), demand / (assistants × days) ≤ the maximum, where days are those to the deadline, or `minGradingDays` when there is no deadline. No rule without both. | C |
| E12 | Without `reschedule`, an exam that was placed keeps its date, start and rooms. One with a date but no room yet was not placed. | C |
| E13 | Everything else in the input is untouched; each exam is placed or reported. | U |
| E14 | Two Midterms of the same `course` are at least `midterm_gap_days` days apart (difference of the dates). | C |
| E15 | With the setting `examType` ("Final" or "Midterm"), exams of the other type keep date, start, end and rooms, and one without a place stays without a place and need not be reported. | C |

### The two kinds of exam

*Finals* are held in one period after the classes, about `finals_days` days long (10 at Sabancı University), in fixed sittings: a window for each date and start, with `officialPeriod` or `workbookPeriod`. *Midterms* have no week of their own. They are held through the term beside the classes, so their windows cover every teaching date, are long (for example 08:40 to 21:00) and have neither flag: a midterm may start at any time in them. A course may have several midterms; `number` (1, 2, …) only names them and is not a rule. `finals_days` is what the site proposes and is not a rule either.

## 4. Soft rules and objective

Lower is better. There are no rewards, only costs. Weights come from the settings, then the workbook's `weights` table (`modelInputs.course.tables.weights` for courses, `modelInputs.exam.tables.weights` for exams), then the university's configuration, then the defaults.

### Courses, optimization model

minimize Σ of:

| Name | Default | Cost of | Mark |
| --- | ---: | --- | --- |
| `moved` | 10 | a meeting not at its input day and start | C |
| `room` (`room_change`) | 5 | a meeting not in its input room | C |
| `fac` (`faculty_hour`) | 3 | a slot inside the faculty's meeting hour | C |
| `morning` (`morning_rec`) | 2 | a practice meeting that starts before `morning_until` | C |
| `pref` (`instructor_pref`) | 0.1 | a penalty point of `instructor_preferences`, per slot of a lecture and listed person | C |
| `empty` (`empty_seats`) | 0.01 | an empty seat for one slot (room capacity − demand, with margin) | C |
| `order` | 1 | a (practice, lecture) pair of one course where the practice starts before the lecture has finished one meeting that week; every practice class but a discussion, not in `order_exceptions` | C |
| `samecode` | 1 | a slot shared by two lectures of different courses with one subject code (text before the space), unless one is a direct or indirect prerequisite of the other | C |
| `spread_lec`, `spread_other` | 0.5, 0.2 | at each slot, each parallel class of one course and type beyond the first, on the date with the most | C |
| `soft_block` | 1 | at each slot, each single class of a "Soft (Weighted)" group beyond the first (with the setting `academicBlocks` "soft": of every group of `academic_blocks` that is not "Off"; the rules of `standardRules` never make one), also when two are of one course, times weight/100 (`blockWeights`; 50 when the group has none); a clash weight is such a group of two courses | C |

Placing every class is a hard rule. When none exists and the planner allowed it (`leaveOut`), a first stage leaves out as few classes as possible (weight 1, +0.5 if it had a place, +1 if its time is fixed).

### Courses, built-in search

The same `moved`, `room_change`, `morning_rec`, `instructor_pref` (of the lead, all kinds of class), `empty_seats`, and: `unplaced` 1000 per class; `preferred_calendar` 1 per hour outside a person's "Preferred" cells when they have any; `room_request` 5; `accessibility` 50 per person whose `accessRoomType` differs from the room's; `soft_rule` 1 × importance/100 per broken soft rule, soft group or clash weight. It does not count `fac`, `order`, `samecode` or `spread`.

### Exams

| Name | Default | Cost of | Mark |
| --- | ---: | --- | --- |
| `unplaced` | 1000 | an exam without a place | U |
| `same_day` | 5 | 100 shared students with two exams of one kind on one day; never less than 2 × `next_day` | C |
| `next_day` | 1 | 100 shared students with exams on consecutive days | C |
| `back_to_back` | 3 | 100 shared students with a break under `short_break_minutes` | C |
| `grading` | 0.25 | Finals only: 40 of `gradingLoad` for each day after the first date of the windows for Finals. Midterms are to be spread over the term, not pulled to its beginning | C |
| `same_week` | 0.5 | Midterms only: 100 shared students with two midterms in one week (also when they are on one day). A week begins on the first of the university's `days` (Monday without them) | C |
| `week_load` | 2 | Midterms only: 100 pairs of midterms in one week. A pair on one date counts twice, so that the days of a week are filled evenly too | C |
| `missed_class` | 10 | Midterms only: 100 shared students who have a class during the exam. Counted for each other course with exactly one placed lecture class, when a meeting of that class is held on that date (its dates and weeks) and overlaps the exam; the students are the most that any exam of that course shares with this one, by exam name | C |
| `room` | 1 | a room used | C |
| `empty_seats` | 0.01 | an empty seat | C |
| `crowding` | 1 | 100 pairs of rooms used at the same time by different exams | C |
| `wrong_type` | 1 | a room that is not of the preferred type | C |

## 5. How it is solved

1. **Courses, optimization model** (`model/comet_sighted.py`, called through `prototype/team_model.py`), solved with HiGHS only. A small model is solved in one piece; a large one from a greedy complete start, by setting some classes free at a time and solving that part exactly (`model/highs_mip.py`, `Search`), so there may be no bound and the gap is then "unknown". Stage 1 chooses for each meeting a day, a start and a *room class* (rooms with equal capacity, features, closed hours and gap); a class of n rooms holds at most n meetings per slot. Because meetings are intervals and rooms of a class are interchangeable, Stage 2 can always give each meeting one room of its class for its whole length. The rules C21 and C22 and the cost `order` compare calendars, not dates: when one class ends and another begins in the middle of one week, the model still asks for the order, although on the chosen days they may not share a week. (Classes with different dates may share a room at one hour. With them the count per date is not always enough; then Stage 2 finds no rooms, the smallest set of meetings without rooms is forbidden, and the model is solved again. That cut removes no timetable that exists. After five such rounds the model is tried once with every class holding its room for the whole term.) The gap that is shown counts the cost of Stage 2 against the bound of Stage 1, so a timetable in which rooms changed inside their class never shows 0. Stage 2 does this per weekday, keeping input rooms where it can.
2. **Courses, built-in search** (`prototype/semester.py`): a greedy placement in several orders, then a room assignment MIP at fixed times (already HiGHS).
3. **Exams**: there is **no exam optimization model**. A greedy placement and a large-neighbourhood search choose the periods; a MIP (already HiGHS) improves the rooms at fixed times.

C14 (travel): rooms with the same travel times form one *site*, and a room class lies in one site. For two sites and each pair of slots with less time between the end of one and the start of the other than the way takes, one person's meetings that end in the first slot or run in it, and those in the second, are not both held, one at each site. Nothing is added when every way fits into the breaks.

## 6. Known differences

* C18 and C22 are promised by the optimization model only. A checker must be told which engine made the timetable (`engine: "team"`); a run with `leaveOut` counts seats only over placed lectures. When a group has no `block_enrollment`, its students per lecture are estimated from all lectures while the classes to leave out are chosen, and again from the placed ones for the timetable; a few classes more than needed may then be left out.
* The website's own check reads C17 per group for lectures; for a group with a policy "All-Pairs" the pair rule already implies it unless the second course has no other lecture.
* Exams: `sameDayShared` in the report counts pairs of the same exam type only; the search's objective counts all types.

* With `allowOverflow` the model pays 240 for each missing seat, as the built-in search does, so that a large enough room comes first. This cost is not in the table above.
* A clash weight whose other course has no class that can be placed at all is dropped by the model. The evaluator still counts it when the only lab and the only recitation of the remaining course overlap (`varied-semesters-left-out.json`, seed 20416).
* An imported discussion counts as a recitation when the website's check and the checkers look for the only practice class of its type; the optimization model counts it as a type of its own, which is stricter. Making both strict would change what the built-in search accepts: a decision for the owner.

## 7. Gurobi features that were in use until commit e3eef54

| Feature | Where | In HiGHS |
| --- | --- | --- |
| Binary and continuous variables, linear constraints, linear objective | both stages, the block check | the same |
| Start values (`Start`) | Stage 1 | `setSolution`, complete solutions only, and with the objective recomputed (HiGHS 1.16.0 can report a wrong one) |
| `TimeLimit`, `MIPGap`, `OutputFlag`, `Threads` | every solve | options of the same meaning |
| Bound changes (`LB`, `UB`) | leaving classes out | the same |
| `computeIIS` | why there is no timetable | written here: `computeIIS`, a deletion filter; says whether the set is minimal |
| Licence handling (`Env`, WLS, size limit) | `gurobi_env`, `solver_status.py` | not needed |

**Not used:** quadratic or general constraints, indicator constraints, SOS, callbacks, lazy constraints, solution pools, multiple objectives. The only big-M terms are the daily limit and the parallel-lecture limit of half-term classes; both take the smallest M the data allow.
