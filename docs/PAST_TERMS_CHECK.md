# Past-term check (December 13, 2026)

Every BannerWeb term in `local-imports/past-semesters/` (83 terms, Fall 1999 to Spring 2027) was run through both course schedulers. Each run re-plans the term's own published timetable: the published times are the starting point and may move, and sections without a published time must be placed.

**How it was run**

* Room capacities for rooms that are not on the university's list come from `prototype/enrich_classroom_capacities.py` (offline; `--fetch` looks up missing CRN quotas on BannerWeb). After the audit fixes the capacities were corrected (Fall 2026 CRN quotas are now matched to term 202601, so SL classrooms are about 20 seats instead of 314, and ENS 491 project groups are no longer estimated at 207 students each). The built-in column was rerun on the corrected data; the team model was rerun on 202601 and 202502 and gave the same results as before.
* Workspaces were rebuilt with `prototype/rebuild_past_semesters.py` (official room capacities from `university-classrooms.json`, joint and cross-listed CRNs merged, TBA rooms imported as unplaced).
* Built-in search: default rules, 30 seconds per term (`BENCHMARK_SECONDS=30 python prototype/benchmark_past_semesters.py` writes `benchmark-report.json`, which the website shows).
* Team model: 150 seconds per term, without a Gurobi licence (HiGHS), on the 70 terms with at least 50 sections. After the CIP 101 import fix (below) the built-in column was rerun on all terms and the team model on 202601 and 202501; the team column of the other CIP 101 terms (2013–2024) still shows the earlier run, so its total is a lower bound. With the CIP 101 sections back in, those two team runs took about 12 minutes each instead of 2.5.
* "Conflicts" are the website's independent checker (`verify_courses`) on the result.

**Results**

| | Built-in search | Team model (HiGHS) |
|---|---|---|
| Terms run | 83 | 70 |
| Terms with conflicts | 0 | 0 |
| Sections placed, all terms except the 3 online terms | 42,776 / 43,556 (98.2%) | 42,073 / 43,413 (96.9%) on 67 terms |
| Online terms 2020–21 (202001–202003) | 749 / 2,334 (32.1%) | stops at the precheck: too few rooms |

Why sections stay unplaced:

* **Online terms.** In Fall 2020, Spring 2021 and Summer 2021 only 17 of about 1,100 sections had a room, so those workspaces hold 1 to 11 classrooms. No scheduler can place a full term there. The team model's precheck says so in under 4 seconds.
* **One coordinator listed on many sections (fixed).** BannerWeb lists, for example, the CIP 101 coordinator on 40+ three-hour project groups with no published time; a Monday–Friday week holds at most 15 such meetings for one person. The importer (`suchedule_to_defterdar_workspace`) now marks a person as "Coordinator Only" on a course's sections (or labs) when they are listed on more meetings of that course than one person could teach in a week, so those sections no longer block each other. This affected CIP 101 in 22 terms (2013–2026) and no other course.
* **Weekend and evening programmes.** The team model plans Monday to Friday on its 11-slot grid. Executive programmes that BannerWeb lists on Saturdays, or after 19:30, must move into the weekday grid, and some do not fit. Without a Gurobi licence the team model leaves these out ("No time found next to the rest of the timetable within Monday to Friday"); with a licence Gurobi searches for them.
* Published timetables themselves contain real clashes (for example, an instructor listed in two rooms at once). The team model's starting timetable drops those meetings and the solver places them again.

Without a Gurobi licence, a team model run can take up to about twice the time set when sections have to be left out, because the model is rebuilt (once or twice) without them.

**Per term** (built-in placed/total, built-in conflicts, team model placed/total with conflicts in brackets; "—" means not run, under 50 sections):

| Term | Label | Built-in | Conflicts | Team model |
|---|---|---|---|---|
| 202602 | Spring 2026-2027 | 862/862 | 0 | 862/862 (0) |
| 202601 | Fall 2026-2027 | 975/975 | 0 | 971/975 (0) |
| 202503 | Summer 2025-2026 | 85/85 | 0 | 85/85 (0) |
| 202502 | Spring 2025-2026 | 922/922 | 0 | 916/922 (0) |
| 202501 | Fall 2025-2026 | 938/938 | 0 | 935/938 (0) |
| 202403 | Summer 2024-2025 | 95/95 | 0 | 95/95 (0) |
| 202402 | Spring 2024-2025 | 914/914 | 0 | 910/914 (0) |
| 202401 | Fall 2024-2025 | 966/966 | 0 | 932/966 (0) |
| 202303 | Summer 2023-2024 | 104/104 | 0 | 104/104 (0) |
| 202302 | Spring 2023-2024 | 961/961 | 0 | 947/961 (0) |
| 202301 | Fall 2023-2024 | 1001/1001 | 0 | 964/1001 (0) |
| 202203 | Summer 2022-2023 | 111/111 | 0 | 111/111 (0) |
| 202202 | Spring 2022-2023 | 976/976 | 0 | 976/976 (0) |
| 202201 | Fall 2022-2023 | 1021/1021 | 0 | 982/1021 (0) |
| 202103 | Summer 2021-2022 | 101/101 | 0 | 101/101 (0) |
| 202102 | Spring 2021-2022 | 1050/1050 | 0 | 1008/1050 (0) |
| 202101 | Fall 2021-2022 | 1055/1056 | 0 | 1041/1056 (0) |
| 202003 | Summer 2020-2021 | 21/127 | 0 | failed: Team model: Program kurulamaz (1 sorun): Derslik saati yetmi |
| 202002 | Spring 2020-2021 | 366/1101 | 0 | failed: Team model: Program kurulamaz (7 sorun): Derslik saati yetmi |
| 202001 | Fall 2020-2021 | 362/1106 | 0 | failed: Team model: Program kurulamaz (8 sorun): Derslik saati yetmi |
| 201903 | Summer 2019-2020 | 130/130 | 0 | 130/130 (0) |
| 201902 | Spring 2019-2020 | 1034/1034 | 0 | 1012/1034 (0) |
| 201901 | Fall 2019-2020 | 1072/1072 | 0 | 1057/1072 (0) |
| 201803 | Summer 2018-2019 | 139/139 | 0 | 139/139 (0) |
| 201802 | Spring 2018-2019 | 977/977 | 0 | 954/977 (0) |
| 201801 | Fall 2018-2019 | 1037/1037 | 0 | 1018/1037 (0) |
| 201703 | Summer 2017-2018 | 148/148 | 0 | 148/148 (0) |
| 201702 | Spring 2017-2018 | 969/969 | 0 | 944/969 (0) |
| 201701 | Fall 2017-2018 | 1005/1005 | 0 | 984/1005 (0) |
| 201603 | Summer 2016-2017 | 140/140 | 0 | 140/140 (0) |
| 201602 | Spring 2016-2017 | 919/919 | 0 | 899/919 (0) |
| 201601 | Fall 2016-2017 | 965/965 | 0 | 945/965 (0) |
| 201503 | Summer 2015-2016 | 148/148 | 0 | 148/148 (0) |
| 201502 | Spring 2015-2016 | 868/868 | 0 | 850/868 (0) |
| 201501 | Fall 2015-2016 | 900/900 | 0 | 883/900 (0) |
| 201403 | Summer 2014-2015 | 145/145 | 0 | 145/145 (0) |
| 201402 | Spring 2014-2015 | 832/832 | 0 | 817/832 (0) |
| 201401 | Fall 2014-2015 | 901/901 | 0 | 888/901 (0) |
| 201303 | Summer 2013-2014 | 145/145 | 0 | 143/145 (0) |
| 201302 | Spring 2013-2014 | 859/859 | 0 | 859/859 (0) |
| 201301 | Fall 2013-2014 | 987/1022 | 0 | 955/1022 (0) |
| 201203 | Summer 2012-2013 | 149/163 | 0 | 149/163 (0) |
| 201202 | Spring 2012-2013 | 890/938 | 0 | 885/938 (0) |
| 201201 | Fall 2012-2013 | 973/1004 | 0 | 960/1004 (0) |
| 201103 | Summer 2011-2012 | 155/167 | 0 | 155/167 (0) |
| 201102 | Spring 2011-2012 | 821/862 | 0 | 820/862 (0) |
| 201101 | Fall 2011-2012 | 944/973 | 0 | 931/973 (0) |
| 201003 | Summer 2010-2011 | 154/166 | 0 | 153/166 (0) |
| 201002 | Spring 2010-2011 | 854/900 | 0 | 847/900 (0) |
| 201001 | Fall 2010-2011 | 909/940 | 0 | 907/940 (0) |
| 200903 | Summer 2009-2010 | 125/137 | 0 | 123/137 (0) |
| 200902 | Spring 2009-2010 | 818/860 | 0 | 818/860 (0) |
| 200901 | Fall 2009-2010 | 869/898 | 0 | 869/898 (0) |
| 200803 | Summer 2008-2009 | 113/126 | 0 | 112/126 (0) |
| 200802 | Spring 2008-2009 | 803/842 | 0 | 803/842 (0) |
| 200801 | Fall 2008-2009 | 809/837 | 0 | 809/837 (0) |
| 200703 | Summer 2007-2008 | 78/90 | 0 | 78/90 (0) |
| 200702 | Spring 2007-2008 | 751/789 | 0 | 751/789 (0) |
| 200701 | Fall 2007-2008 | 809/838 | 0 | 809/838 (0) |
| 200603 | Summer 2006-2007 | 67/68 | 0 | 66/68 (0) |
| 200602 | Spring 2006-2007 | 718/759 | 0 | 718/759 (0) |
| 200601 | Fall 2006-2007 | 740/770 | 0 | 740/770 (0) |
| 200503 | Summer 2005-2006 | 75/82 | 0 | 75/82 (0) |
| 200502 | Spring 2005-2006 | 644/679 | 0 | 644/679 (0) |
| 200501 | Fall 2005-2006 | 660/686 | 0 | 656/686 (0) |
| 200403 | Summer 2004-2005 | 65/69 | 0 | 64/69 (0) |
| 200402 | Spring 2004-2005 | 574/601 | 0 | 574/601 (0) |
| 200401 | Fall 2004-2005 | 609/629 | 0 | 609/629 (0) |
| 200303 | Summer 2003-2004 | 43/44 | 0 | — |
| 200302 | Spring 2003-2004 | 505/530 | 0 | 504/530 (0) |
| 200301 | Fall 2003-2004 | 497/517 | 0 | 497/517 (0) |
| 200203 | Summer 2002-2003 | 0/0 | 0 | — |
| 200202 | Spring 2002-2003 | 0/0 | 0 | — |
| 200201 | Fall 2002-2003 | 2/2 | 0 | — |
| 200103 | Summer 2001-2002 | 0/0 | 0 | — |
| 200102 | Spring 2001-2002 | 4/4 | 0 | — |
| 200101 | Fall 2001-2002 | 29/29 | 0 | — |
| 200003 | Summer 2000-2001 | 0/0 | 0 | — |
| 200002 | Spring 2000-2001 | 21/21 | 0 | — |
| 200001 | Fall 2000-2001 | 8/8 | 0 | — |
| 199903 | Summer 1999-2000 | 3/3 | 0 | — |
| 199902 | Spring 1999-2000 | 9/9 | 0 | — |
| 199901 | Fall 1999-2000 | 22/23 | 0 | — |
