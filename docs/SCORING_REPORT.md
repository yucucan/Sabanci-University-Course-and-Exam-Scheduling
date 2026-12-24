# How good the timetables are: audit of the scores

Measured on December 23, 2026. The rules say what a timetable may not do; the **score** says which of the allowed ones is better. This page describes what the score counted, what was wrong with it, what each weight buys and costs, and which weights to use.

The numbers come from `verification/quality.py`, which reads the finished plan and shares no code with the planners. `verification/sweep.py` repeats the tables. In all runs below no rule was broken.

## Recommended weights

| Exams | Before | Now | What it counts |
| --- | ---: | ---: | --- |
| `unplaced` | 1000 | 1000 | an exam without a place |
| `same_day` | 5 | 5 | per 100 shared students with two exams on one day |
| `next_day` | 1 | 1 | per 100 shared students with exams on consecutive days |
| `back_to_back` | not counted | **3** | per 100 shared students with less than an hour between two exams |
| `grading` | 0.5 | **0.25** | per 40 papers for one assistant and day of waiting |
| `room` | 1 | 1 | a room used, which needs a proctor |
| `empty_seats` | not counted | **0.01** | an empty seat |
| `crowding` | not counted | **1** | rooms used at the same time |

They are the defaults in `prototype/semester.py`. **A workbook's own `weights` sheet goes before them.** The Fall 2026 exam workbook sets `grading` to 0.5; change it to 0.25 there to get the whole effect.

What they do, on the real Fall 2026 exams (296 exams, 40 periods, 82 rooms; the workbook's grading weight 0.5 kept) and on two invented terms of the same size in which every student is known:

| | Fall 2026, before | Fall 2026, now | Invented, before | Invented, now |
| --- | ---: | ---: | ---: | ---: |
| Exams placed | 296 | 296 | 296 | 296 |
| Most exams on one day | 238 | 136 | | |
| Rooms used at the same time, at most | 82 | 35 | 22 | 17 |
| Empty seats | 7,751 | 2,206 | 3,948 | 1,568 |
| Seats used | 73% | 90% | 85% | 93% |
| Rooms used, so proctors needed | 305 | 306 | 306 | 307 |
| Students with less than an hour between two exams | not known | not known | 1,015 | 656 |
| Student-days with three exams or more | not known | not known | 65 | 23 |
| Shared students with exams on consecutive days | 1,300 | 1,136 | 1,004 | 603 |
| Waiting for grades, in units of the score | 84 | 119 | 507 | 626 |
| Time of the run | 4 s | 22 s | 7 s | 14 s |

**The price** is grading: it waits 23% to 43% longer. The deadline for grades and the most papers for one assistant a day stay hard rules. Who wants the earliest grades sets `grading` back to 0.5 in the workbook.

## Audit of every course cost

Each cost was checked by hand on two to five classes (`verification/test_rules.py`, `Costs`), and the independent evaluator counts the same amount from the finished timetable (`verification/small_semesters.py`, `run_universities.py`).

| Cost | Sign | Unit | Can one thing be paid twice? |
| --- | --- | --- | --- |
| `moved` | cost of leaving the time in the input; a class without one pays nothing | meeting | with `room_change`, when the room changes too: two separate changes for students, meant so |
| `room_change` | cost of leaving the room in the input; a meeting without a room pays nothing (it paid before the review) | meeting | see above |
| `faculty_hour` | cost of a class in the faculty's meeting hour | slot | no |
| `morning_rec` | cost of a practice class before `morning_until` | meeting | no; it pulls the same way as `order` (practice later in the week) |
| `instructor_pref` | cost of a point of the teacher's requests | point and slot | once for each person of the class who is on the list |
| `empty_seats` | cost of a seat nobody uses | seat and slot | no |
| `order` | cost of practice before the lecture; not for courses where it is a rule | pair of classes | no; a course with many lectures and labs pays for every pair, so large courses weigh more |
| `samecode` | cost of two courses of one subject at once | slot and pair | with `soft_block`, when both are in a soft group: the group is the stronger statement |
| `spread` | cost of parallel classes of one course, from the second on | slot | no |
| `soft_block` | cost of single classes of a soft group at once, from the second on | slot | see `samecode` |

Two units meet here: a two-hour class pays per slot twice what a one-hour class pays, and per meeting the same. A university with a slot every 30 minutes (`delsol`) therefore pays twice as much per hour for `empty_seats`, `samecode` and `spread` as one with hours. **Weights cannot be carried over between universities with different slots without that factor.**

## What was wrong

1. **Exams piled up on the first day.** Only grading and shared students counted, so an exam without known shared students always went to the first free period: 238 of 296 exams of Fall 2026 on one day, in all 82 rooms at once. The room count looked fair, but no pool of proctors can be in 82 rooms.
2. **Back-to-back exams were free.** Two exams on one day cost the same whether 20 minutes or 6 hours lay between them.
3. **Empty seats were free** in exam plans. An exam of 30 took a room for 200 when both were free.
4. **Weights worked in steps, not in proportion.** A weight ten times higher could make its own aim worse, because exams were placed one by one and not reconsidered: `grading` 3 graded later than 0.5 on one term. The planner now moves groups of exams together until the score stops falling.
5. **Avoiding consecutive days could put both exams on one day**, when `next_day` was high. A day with two exams now always costs at least twice as much as two consecutive days.
6. **With all shared students known, some exams found no place**, although a plan for all 296 exists. Exams without a place now clear a period for themselves. All ten cases place 296 of 296.
7. **The team model's room stage left a published room for free** when the score of the first stage had kept it. It now pays the same `room_change` in both stages.

`verification/test_quality.py` has a test for each of these.

## What each exam weight does

One weight changed at a time from the old settings; averages of the two invented terms with every student known. Lower is better in every column.

| Setting | Under an hour between exams | 3+ exams a day | Consecutive days | Grading waits | Empty seats | Rooms at once |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| old weights | 1,015 | 65 | 1,004 | 507 | 3,948 | 22 |
| `back_to_back` 3 | 735 | 56 | 701 | 496 | 1,883 | 26 |
| `back_to_back` 10 | 578 | 39 | 1,234 | 552 | 1,776 | 21 |
| `grading` 0.1 | 663 | 15 | 579 | 679 | 1,956 | 18 |
| `grading` 0.25 | 817 | 38 | 743 | 550 | 1,938 | 22 |
| `grading` 3 | 1,519 | 206 | 2,344 | 479 | 3,538 | 26 |
| `same_day` 20 | 673 | 21 | 2,109 | 684 | 1,738 | 20 |
| `next_day` 3 | 903 | 51 | 510 | 540 | 2,076 | 23 |
| `empty_seats` 0.01 | 907 | 62 | 784 | 524 | 1,528 | 22 |
| `empty_seats` 0.2 | 906 | 65 | 431 | 486 | 1,131 | 21 |
| `crowding` 1 | 977 | 61 | 1,047 | 578 | 1,841 | 21 |
| `crowding` 5 | 1,013 | 51 | 1,002 | 608 | 1,821 | 17 |

And together: 389 plans, 108 to 115 settings for each kind of term. A setting is on the **front** when no other is at least as good in everything and better in something.

* The front is wide (60 of 115 settings when every student is known, 95 of 108 on the real term), so the choice is a judgment, not a calculation.
* With every student known, the old weights were **not** on the front: four settings were at least as good in every respect and better in some. Measured by the distance to the best value of each aim, they came 111th of 115, and 100th of 108 on the real term.
* The recommended setting is 12th of 115 and 5th of 108. Nearly all of those before it use `empty_seats` 0.05, which needs about 15 more proctors on the real term, or `crowding` 5, which makes grading there wait much longer (194 instead of 112 with `crowding` 1).

### Trade-offs to know about

* **`grading` above 1 costs students a lot and gains nothing.** From 1 to 3 the waiting stays at 479, while the days with three exams go from 93 to 206.
* **`same_day` 20 moves the problem to the next morning:** consecutive days double.
* **`empty_seats` above 0.05 costs people.** At 0.2 the planner splits exams over small rooms: on terms like the real one 329 proctors instead of 305.
* **What is not known cannot be avoided.** The Fall 2026 workbook names shared students for the course plans only. On an invented term with the same gaps the plan looks perfect to the planner, and 3,570 pairs of exams of one student overlap (1,767 with the new weights, because the exams are spread). With every pair of exams in the `shared_students` sheet there are none. This matters more than any weight.

## Proctors

The site suggests the free person with the fewest duties, then the fewest hours. That is fair by itself: in every case nobody has more than one duty more than anybody else (Jain index 0.89 when 305 duties are shared by 238 people, which is the best possible, and above 0.98 for smaller groups). What was not fair was the plan before it, which needed everybody at once:

| People who can be proctors, Fall 2026 | Duties with nobody, before | Now | Duties right after another, before | Now |
| ---: | ---: | ---: | ---: | ---: |
| 238 | 0 | 0 | 0 | 0 |
| 80 | 4 | 0 | 152 | 0 |
| 60 | 56 | 0 | 125 | 28 |
| 40 | 116 | 0 | 85 | 88 |

With 40 people the last column does not fall because 116 more duties have somebody.

## Course timetables

The course weights come from the workbook (its `weights` sheet has every one of them), and **they stay as they are**. A course run starts from a published timetable that people already know, and the weights say so: moving a class costs 10. One change is worth deciding on:

| Course weight | Workbook | Recommended | Why |
| --- | ---: | ---: | --- |
| `instructor_pref` | 0.1 | **3**, if requests of teachers should count | At 0.1 a request costs 0.3 an hour and moving the class 10, so a request practically never moves a class |
| `moved`, `room_change` | 10, 5 | 10, 5 | Below 2 and 1 the timetable starts to shuffle; at 0 rooms change for nothing |
| the others | | as they are | |

`instructor_pref` can be set in the workbook. On the Rules page, "High" makes it 0.5, which is still too little.

What it does, on an invented term (786 classes, 21 teachers whose requests are not met) with 120 seconds a run:

| `instructor_pref` | Teachers with an unmet request | Points of unmet requests | Classes moved | Rooms changed |
| ---: | ---: | ---: | ---: | ---: |
| 0.1 (now) | 21 | 75 | 1 | 4 |
| 0.5 | 20 | 72 | 2 | 4 |
| 1 | 20 | 72 | 2 | 4 |
| **3** | **9** | **30** | **16** | **11** |
| 10 | 0 | 0 | 26 | 24 |

On the real Fall 2026 term only one request is unmet after a run (0.1), and none from weight 1 on, with 3 classes moved instead of 4.

The other weights, one at a time at a fifth and at five times their value (rows that changed nothing are left out):

| Setting | Classes moved | Rooms changed | Labs and recitations before 12:40 | Empty seat-hours | Seats used |
| --- | ---: | ---: | ---: | ---: | ---: |
| usual weights | 1 | 4 | 154 | 39,657 | 53% |
| `morning_rec` × 5 | 78 | 47 | 77 | 39,657 | 53% |
| `room_change` ÷ 5, or `empty_seats` × 5 | 2 | 40 | 154 | 34,432 | 57% |
| `moved` and `room_change` 0 | 0 | 685 | 154 | 42,392 | 52% |

* **Rooms are the cheap gain:** 40 changed rooms save 5,200 empty seat-hours a week without moving a class to another hour.
* **`morning_rec` × 5 moves 78 classes** to halve the early labs. That is a choice for a new timetable, not for a published one.
* **Never set both `moved` and `room_change` to 0.** Nothing gets better in two minutes, and 685 classes change rooms for no gain.
* **Half of the score is one thing.** Sections of one course at the same hour make up 47% of it, empty seats 23%, early labs 17%, labs before the lecture 11%, and requests of teachers 0.4%.
* **`faculty_hour` counts nothing** in the terms at hand: no workbook lists faculty hours.

### What the time allows

The score of a large term is not proven to be the best. Where the published timetable is cheap to keep, the solver finishes (13 of 25 runs on the invented term, in 64 to 105 seconds). When the usual cost of moving is taken away, or the weights for order, same course or spreading change, it does not finish in 120 seconds and gives back the timetable it started from. On the real term only runs with `instructor_pref` of 1 or more finished. So **a weight whose row is missing above may still matter with more time**; the 120-second sweep cannot tell.

One run showed a fault, which is fixed: when the time ended during the step that decides which classes to leave out, the solver could return a crude answer in place of its good start. On the real term with 95 seconds, 942 classes moved and 18 had no place; now 5 move and 11 have no place. Longer runs place all 786.

## Search settings that were tried

Ten terms of the five open universities, 20 seconds and one thread each; two or three seeds. Each row is one change against the model as it is.

| Change | Cost against now (95% interval) | Better, worse | Runs proven best (now, then) | Kept |
| --- | ---: | ---: | ---: | --- |
| 95% of the time for the search, 5% for the proof (now 60%) | ×0.974 (0.961 to 0.988) | 14, 1 of 20 | 3, 0 | no |
| 80% for the search | ×0.984 (0.973 to 0.995) | 15, 5 of 30 | 5, 0 | no |
| equal classes in a fixed order (breaks symmetry) | ×0.995 (0.989 to 1.001) | 6, 3 of 20 | 3, 3 | no: no clear gain |
| fewer steps with related classes (30% instead of 60%) | ×1.003 (0.983 to 1.023) | 8, 9 of 20 | 3, 0 | no |
| larger first step (24 classes instead of 12) | ×1.015 (0.982 to 1.049) | 6, 11 of 20 | 3, 2 | no |

More time for the search gives timetables that are about 2% cheaper, but no run can say any more that its timetable is the best one, so nothing was changed. Results: [first four](evidence/results/ab-search-settings.json), [80%](evidence/results/ab-search-share-80.json); the settings themselves are in [a patch](evidence/results/ab-search-variants.patch). A warm start (a greedy plan), a decomposition (some classes free at a time) and a tighter form of the clash rows are part of the model since the change to HiGHS.

## How the time grows

| What | Size | Time |
| --- | --- | --- |
| Exam plan, course plans known | 296 exams | 20 to 46 s |
| Exam plan, every shared student known | 296 exams, two terms | 8 to 20 s |
| The slowest of all 389 exam plans | 296 exams | 49 s |
| Measuring a finished plan | 296 exams, 4,700 students | under 1 s |

How course runs with the team model grow (8 threads; the gap is how far the score may still be from the best possible):

| Sections | Time set | Score | Gap | Memory |
| ---: | ---: | ---: | ---: | ---: |
| 22 to 54, invented | 60 s | proven best in under 1 s | 0% | 0.2 GB |
| 102 and 113, invented | 60 s | | 18% | 1.3 GB |
| 192 and 206, invented | 60 s | | 73% | 1.1 GB |
| 395 and 402, invented | 60 s | | 93 to 95% | 4.1 GB |
| 788 and 809, invented, no timetable to start from | 60 s | no timetable found | | |
| 975, BannerWeb Fall 2026 | 60 s | 3,762 | not known | 4.9 GB |
| 975, BannerWeb Fall 2026 | 150 s | 1,407 | 2.4% | |
| 975, BannerWeb Fall 2026 | 300 s | 1,392 | 1.7% | |

* **Give a full term 150 seconds or more.** In 60 seconds the solver only hands back its starting timetable.
* **A published timetable matters more than size.** 975 sections with one come within 2.4% in 150 seconds. 400 sections without one are far from settled after 60, and 800 find nothing.
* **Memory is the limit on size:** about 5 GB for a full term.

Exam plans end by themselves when 200 attempts in a row find nothing better, well inside the two minutes a run may take. The new weights take longer than the old ones because there is more to improve. The course table comes from `verification/benchmark.py`; all 83 past terms are in [PAST_TERMS_CHECK.md](./PAST_TERMS_CHECK.md).

## What these numbers do not say

* The invented terms have the size, the rooms and the gaps of Fall 2026, but their students are invented. Real enrolments would settle the choice between the weights near the recommended one.
* The course sweep used one invented and one real term, 120 seconds each.
* Overlaps of groups set to "soft" on the Rules page and the clash weights of course pairs are counted by the planners, but not by `quality.py`.

## Repeat it

```powershell
$env:PYTHONUTF8 = 1
.venv\Scripts\python verification\sweep.py exams --jobs 6
.venv\Scripts\python verification\sweep.py courses --jobs 1
```

The results are in `verification/results/sweep-exams.json` and `sweep-courses.json`.
