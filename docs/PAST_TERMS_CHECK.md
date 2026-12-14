# Past-term check (December 13, 2026; team model rerun December 14, 2026)

Every BannerWeb term in `local-imports/past-semesters/` (83 terms, Fall 1999 to Spring 2027) was run through both course schedulers. Each run re-plans the term's own published timetable: the published times are the starting point and may move, and sections without a published time must be placed.

**How it was run**

* Room capacities for rooms that are not on the university's list come from `prototype/enrich_classroom_capacities.py` (offline; `--fetch` looks up missing CRN quotas on BannerWeb). After the audit fixes the capacities were corrected (Fall 2026 CRN quotas are now matched to term 202601, so SL classrooms are about 20 seats instead of 314, and ENS 491 project groups are no longer estimated at 207 students each). The built-in column was rerun on the corrected data; the team model was rerun on 202601 and 202502 and gave the same results as before.
* Workspaces were rebuilt with `prototype/rebuild_past_semesters.py` (official room capacities from `university-classrooms.json`, joint and cross-listed CRNs merged, TBA rooms imported as unplaced).
* Built-in search: default rules, 30 seconds per term (`BENCHMARK_SECONDS=30 python prototype/benchmark_past_semesters.py` writes `benchmark-report.json`, which the website shows).
* Team model: 150 seconds per term, without a Gurobi licence (HiGHS), on the 70 terms with at least 50 sections, two terms at a time on a 4-core machine. Rerun on all 70 terms on December 14, 2026 after the changes below; "Team time" is the wall-clock time of each run.
* "Conflicts" are the website's independent checker (`verify_courses`) on the result.

**Results**

| | Built-in search | Team model (HiGHS) |
|---|---|---|
| Terms run | 83 | 70 |
| Terms with conflicts | 0 | 0 |
| Sections placed, all terms except the 3 online terms | 42,776 / 43,556 (98.2%) | 42,608 / 43,413 (98.1%) on 67 terms |
| Same 67 terms | 42,635 / 43,413 | 42,608 / 43,413 (27 fewer, in 19 terms; equal in the other 48) |
| Online terms 2020–21 (202001–202003) | 749 / 2,334 (32.1%) | 732 / 2,334 (31.4%) |
| Team run time at the 150 s setting | | median 129 s, longest 239 s (before: up to 19 minutes) |

**Team model changes (December 14, 2026)**

* *Slow runs.* On a full term the Stage 1 model has about 13 million nonzeros. HiGHS spent up to 280 seconds in presolve of the whole model without checking its time limit, then returned the starting timetable unchanged; Fall and Spring 2023 took 19 minutes at the 150 s setting. With a complete starting timetable, HiGHS now improves it with short neighbourhood solves (a few subjects free, the rest fixed) on one in-memory model, so runs stay near the time set and the Stage 1 score can still improve (Fall 2023: 1750 → 1712). Gurobi with a full licence still solves the whole model.
* *Sections the team model leaves out* (it plans Monday to Friday; the built-in search also uses weekend blocks) keep the quick built-in search's time and room when the website's checker finds no new clash. If that clashes, the built-in search runs once more around the team timetable, with its times frozen. Fall 2026 and Fall 2025 went from 971/975 and 935/938 to 975/975 and 938/938.
* *Too few room hours.* When the sections that fit only in some rooms need more weekday hours than those rooms have, the model was infeasible and the run failed (Fall 2021 after the CIP 101 fix, and the online terms). Only the sections that do not fit are left out now, and the step above may still place them.
* *Not done: symmetry breaking* for interchangeable sections such as the CIP 101 groups. HiGHS never finished the root LP of a full term (the gap is always "unknown"), so there is no branching for symmetry constraints to cut.

Why sections stay unplaced:

* **Online terms.** In Fall 2020, Spring 2021 and Summer 2021 only 17 of about 1,100 sections had a room, so those workspaces hold 1 to 11 classrooms. No scheduler can place a full term there. The team model now schedules what fits (732 of 2,334 sections) instead of stopping at its room-hours check.
* **One coordinator listed on many sections (fixed).** BannerWeb lists, for example, the CIP 101 coordinator on 40+ three-hour project groups with no published time; a Monday–Friday week holds at most 15 such meetings for one person. The importer (`suchedule_to_defterdar_workspace`) now marks a person as "Coordinator Only" on a course's sections (or labs) when they are listed on more meetings of that course than one person could teach in a week, so those sections no longer block each other. This affected CIP 101 in 22 terms (2013–2026) and no other course.
* **Weekend and evening programmes.** The team model plans Monday to Friday on its 11-slot grid. Executive programmes that BannerWeb lists on Saturdays, or after 19:30, must move into the weekday grid, and some do not fit. Without a Gurobi licence the team model leaves these out ("No time found next to the rest of the timetable within Monday to Friday"); the built-in search's placement (often on a weekend) is then used when it adds no clash.
* **Terms below 100% with the built-in search (36 terms).** Outside the online terms, every section the built-in search leaves out (2003–2013 and Fall 2021) is a prep-school English section (ENG 001–005, ENG 0001–0005), or in a few terms an executive MGMT/GSM section, with 8 to 13 meetings a week. The rule that a section's meetings fall on different days cannot hold with 7 teaching days, so they are impossible by rule, not missed by the search; the Fit-All run (meetings may share a day) places 100% of these terms. The other unplaced sections are the 3 online terms and Fall 1999 (rooms too small).
* Published timetables themselves contain real clashes (for example, an instructor listed in two rooms at once). The team model's starting timetable drops those meetings and the solver places them again.

Without a Gurobi licence, a team model run can take longer than the time set (up to about 1.6 times in this run) when sections have to be left out, because the model is rebuilt without them.

**Per term** (built-in placed/total, built-in conflicts, team model placed/total with conflicts in brackets; "—" means not run, under 50 sections):

| Term | Label | Built-in | Conflicts | Team model | Team time |
|---|---|---|---|---|---|
| 202602 | Spring 2026-2027 | 862/862 | 0 | 862/862 (0) | 114 s |
| 202601 | Fall 2026-2027 | 975/975 | 0 | 975/975 (0) | 136 s |
| 202503 | Summer 2025-2026 | 85/85 | 0 | 85/85 (0) | 25 s |
| 202502 | Spring 2025-2026 | 922/922 | 0 | 922/922 (0) | 113 s |
| 202501 | Fall 2025-2026 | 938/938 | 0 | 938/938 (0) | 148 s |
| 202403 | Summer 2024-2025 | 95/95 | 0 | 95/95 (0) | 39 s |
| 202402 | Spring 2024-2025 | 914/914 | 0 | 914/914 (0) | 120 s |
| 202401 | Fall 2024-2025 | 966/966 | 0 | 966/966 (0) | 177 s |
| 202303 | Summer 2023-2024 | 104/104 | 0 | 104/104 (0) | 72 s |
| 202302 | Spring 2023-2024 | 961/961 | 0 | 961/961 (0) | 125 s |
| 202301 | Fall 2023-2024 | 1001/1001 | 0 | 1001/1001 (0) | 114 s |
| 202203 | Summer 2022-2023 | 111/111 | 0 | 111/111 (0) | 39 s |
| 202202 | Spring 2022-2023 | 976/976 | 0 | 976/976 (0) | 129 s |
| 202201 | Fall 2022-2023 | 1021/1021 | 0 | 1021/1021 (0) | 125 s |
| 202103 | Summer 2021-2022 | 101/101 | 0 | 101/101 (0) | 44 s |
| 202102 | Spring 2021-2022 | 1050/1050 | 0 | 1050/1050 (0) | 132 s |
| 202101 | Fall 2021-2022 | 1055/1056 | 0 | 1054/1056 (0) | 219 s |
| 202003 | Summer 2020-2021 | 21/127 | 0 | 17/127 (0) | 1 s |
| 202002 | Spring 2020-2021 | 366/1101 | 0 | 359/1101 (0) | 148 s |
| 202001 | Fall 2020-2021 | 362/1106 | 0 | 356/1106 (0) | 142 s |
| 201903 | Summer 2019-2020 | 130/130 | 0 | 130/130 (0) | 55 s |
| 201902 | Spring 2019-2020 | 1034/1034 | 0 | 1034/1034 (0) | 122 s |
| 201901 | Fall 2019-2020 | 1072/1072 | 0 | 1072/1072 (0) | 144 s |
| 201803 | Summer 2018-2019 | 139/139 | 0 | 139/139 (0) | 100 s |
| 201802 | Spring 2018-2019 | 977/977 | 0 | 977/977 (0) | 125 s |
| 201801 | Fall 2018-2019 | 1037/1037 | 0 | 1037/1037 (0) | 137 s |
| 201703 | Summer 2017-2018 | 148/148 | 0 | 148/148 (0) | 94 s |
| 201702 | Spring 2017-2018 | 969/969 | 0 | 969/969 (0) | 132 s |
| 201701 | Fall 2017-2018 | 1005/1005 | 0 | 1005/1005 (0) | 138 s |
| 201603 | Summer 2016-2017 | 140/140 | 0 | 140/140 (0) | 96 s |
| 201602 | Spring 2016-2017 | 919/919 | 0 | 919/919 (0) | 112 s |
| 201601 | Fall 2016-2017 | 965/965 | 0 | 965/965 (0) | 125 s |
| 201503 | Summer 2015-2016 | 148/148 | 0 | 148/148 (0) | 97 s |
| 201502 | Spring 2015-2016 | 868/868 | 0 | 868/868 (0) | 106 s |
| 201501 | Fall 2015-2016 | 900/900 | 0 | 900/900 (0) | 107 s |
| 201403 | Summer 2014-2015 | 145/145 | 0 | 145/145 (0) | 113 s |
| 201402 | Spring 2014-2015 | 832/832 | 0 | 832/832 (0) | 107 s |
| 201401 | Fall 2014-2015 | 901/901 | 0 | 901/901 (0) | 147 s |
| 201303 | Summer 2013-2014 | 145/145 | 0 | 144/145 (0) | 112 s |
| 201302 | Spring 2013-2014 | 859/859 | 0 | 859/859 (0) | 125 s |
| 201301 | Fall 2013-2014 | 987/1022 | 0 | 984/1022 (0) | 212 s |
| 201203 | Summer 2012-2013 | 149/163 | 0 | 149/163 (0) | 119 s |
| 201202 | Spring 2012-2013 | 890/938 | 0 | 889/938 (0) | 239 s |
| 201201 | Fall 2012-2013 | 973/1004 | 0 | 971/1004 (0) | 218 s |
| 201103 | Summer 2011-2012 | 155/167 | 0 | 155/167 (0) | 122 s |
| 201102 | Spring 2011-2012 | 821/862 | 0 | 820/862 (0) | 211 s |
| 201101 | Fall 2011-2012 | 944/973 | 0 | 944/973 (0) | 191 s |
| 201003 | Summer 2010-2011 | 154/166 | 0 | 153/166 (0) | 119 s |
| 201002 | Spring 2010-2011 | 854/900 | 0 | 853/900 (0) | 220 s |
| 201001 | Fall 2010-2011 | 909/940 | 0 | 907/940 (0) | 181 s |
| 200903 | Summer 2009-2010 | 125/137 | 0 | 124/137 (0) | 114 s |
| 200902 | Spring 2009-2010 | 818/860 | 0 | 817/860 (0) | 229 s |
| 200901 | Fall 2009-2010 | 869/898 | 0 | 869/898 (0) | 187 s |
| 200803 | Summer 2008-2009 | 113/126 | 0 | 112/126 (0) | 111 s |
| 200802 | Spring 2008-2009 | 803/842 | 0 | 799/842 (0) | 226 s |
| 200801 | Fall 2008-2009 | 809/837 | 0 | 809/837 (0) | 175 s |
| 200703 | Summer 2007-2008 | 78/90 | 0 | 78/90 (0) | 49 s |
| 200702 | Spring 2007-2008 | 751/789 | 0 | 750/789 (0) | 210 s |
| 200701 | Fall 2007-2008 | 809/838 | 0 | 808/838 (0) | 206 s |
| 200603 | Summer 2006-2007 | 67/68 | 0 | 66/68 (0) | 23 s |
| 200602 | Spring 2006-2007 | 718/759 | 0 | 716/759 (0) | 210 s |
| 200601 | Fall 2006-2007 | 740/770 | 0 | 740/770 (0) | 174 s |
| 200503 | Summer 2005-2006 | 75/82 | 0 | 75/82 (0) | 35 s |
| 200502 | Spring 2005-2006 | 644/679 | 0 | 644/679 (0) | 174 s |
| 200501 | Fall 2005-2006 | 660/686 | 0 | 660/686 (0) | 137 s |
| 200403 | Summer 2004-2005 | 65/69 | 0 | 64/69 (0) | 129 s |
| 200402 | Spring 2004-2005 | 574/601 | 0 | 574/601 (0) | 137 s |
| 200401 | Fall 2004-2005 | 609/629 | 0 | 609/629 (0) | 140 s |
| 200303 | Summer 2003-2004 | 43/44 | 0 | — | — |
| 200302 | Spring 2003-2004 | 505/530 | 0 | 504/530 (0) | 138 s |
| 200301 | Fall 2003-2004 | 497/517 | 0 | 497/517 (0) | 133 s |
| 200203 | Summer 2002-2003 | 0/0 | 0 | — | — |
| 200202 | Spring 2002-2003 | 0/0 | 0 | — | — |
| 200201 | Fall 2002-2003 | 2/2 | 0 | — | — |
| 200103 | Summer 2001-2002 | 0/0 | 0 | — | — |
| 200102 | Spring 2001-2002 | 4/4 | 0 | — | — |
| 200101 | Fall 2001-2002 | 29/29 | 0 | — | — |
| 200003 | Summer 2000-2001 | 0/0 | 0 | — | — |
| 200002 | Spring 2000-2001 | 21/21 | 0 | — | — |
| 200001 | Fall 2000-2001 | 8/8 | 0 | — | — |
| 199903 | Summer 1999-2000 | 3/3 | 0 | — | — |
| 199902 | Spring 1999-2000 | 9/9 | 0 | — | — |
| 199901 | Fall 1999-2000 | 22/23 | 0 | — | — |
