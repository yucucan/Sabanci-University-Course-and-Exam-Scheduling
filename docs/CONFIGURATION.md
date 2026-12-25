# Use it at another university

Everything that differs from one university to the next is in [config/university.json](../config/university.json). Change that file, or keep your own and name it in the environment variable `UNIVERSITY_CONFIG`, for the build of the site and for the server. No code changes.

Check the file, then build and start:

```bash
python prototype/university.py config/university.json
```

```bash
npm start
```

| Setting | Meaning | If missing |
| --- | --- | --- |
| `name`, `campus` | shown in room lists; campus of rooms whose file names none | "University" |
| `days` | teaching days in order; the week begins with the first | Monday to Friday |
| `slots`: `first`, `count`, `minutes` | the usual teaching hours of a day, `block_minutes` apart; the Settings page and the sample file offer them | 08:40, 11, 50 |
| `protected`: `day`, `start`, `end` | hours without classes that the Rules page can switch on | none |
| `rules.block_minutes` | from the start of one teaching hour to the next | 60 |
| `rules.max_break_minutes` | a class may go on over a break of this length, not over a longer one | 10 |
| `rules.morning_until` | labs and recitations before this time cost points | 12:40 |
| `rules.short_break_minutes` | two exams with a shorter break are "back to back" | 60 |
| `rules.exams_per_group_per_day` | exams of one student group on one date | 2 |
| `rules.finals_days` | length of the finals period that the site proposes, in days | 10 |
| `rules.midterm_gap_days` | fewest days between two midterms of one course | 21 |
| `weights.courses`, `weights.exams` | default weights, by the names in [MODEL_SPEC.md](MODEL_SPEC.md) | the built-in ones |
| `faculties` | subject codes of each faculty; the first four have a colour of their own | none |

Rooms, campuses, travel times, room types, exam periods, courses and people are data of a semester: they come from the Excel files and the site's pages, not from this file.

An import writes `name`, `campus`, `days` and `rules` into the semester, and those win from then on: a change of the file does not alter an old semester.

## What is not general yet

* The demo semester on the first page and its course catalogue are Sabancı's.
* The hours of an availability calendar are whole hours of the clock (or start at :40 when the teaching hours do). A teaching hour of 25 minutes shares its cell with the next one.
* The site is in Turkish and English only.

## How it was tried

Seven invented universities (`verification/universities.py`) differ in the days of the week, the length of an hour, breaks, campuses, room types, half terms and scripts. Five were used while the model was made configurable. Two, `kiyose` and `brannoch`, were first run after that, with nothing tuned for them: all 26 terms came out as they should ([results](evidence/results/universities-held-out.json), [at full size](evidence/results/universities-held-out-full.json)). They are invented, so a real university can still need something that no one thought of here.
