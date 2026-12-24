# Past-term check (December 24, 2026)

Every BannerWeb term in `local-imports/past-semesters/` (83 terms, Fall 1999 to Spring 2027) was planned again from its own published timetable: the published times are the starting point and may move, and sections without a published time must be placed.

| | Course model with HiGHS, December 24 | Course model with Gurobi, December 23 | Built-in search, December 13 |
| --- | ---: | ---: | ---: |
| Terms with broken rules, or runs that failed | 0 | 0 | 0 |
| Sections placed | **43,530 / 45,890 (94.9%)** | 43,534 (94.9%) | 43,525 (94.8%) |
| Without the three online terms of 2020–21 | **42,774 / 43,556 (98.2%)** | 42,776 (98.2%) | 42,776 (98.2%) |
| The three online terms | 756 / 2,334 (32.4%) | 758 (32.5%) | 749 (32.1%) |
| Terms placed completely, of the 79 that have sections | **43** | 43 | 43 |
| Time limit and threads | 60 s, 1 thread | 120 s, 8 threads | 30 s |
| Time per term, average | 50 s (longest 73 s) | 66 s (longest 126 s) | |
| Terms where the solver proved its first stage the best possible | 13 of 79 | 46 of 79 | does not prove this |

Every term from Spring 2022 on is placed completely, Fall 2026 with 975 of 975.

**HiGHS against Gurobi.** The runs had different computers, times and threads, so this compares what each gave, not the two solvers. In 71 terms both placed the same sections and the scores can be compared: on average they are equal (HiGHS 0.3% higher, lower is better); HiGHS is better in 15 and worse in 36. Gurobi is better on most terms up to 2015, by up to 15%, and on some later ones, by up to 38% (Spring 2027: 1,390 instead of 1,914). HiGHS is better on most of the largest recent terms, by up to 42% (Fall 2026: 2,171 instead of 3,762). HiGHS misses two sections in Fall 2021 and two in Spring 2021 that Gurobi placed. It rarely proves a result: for a term of this size it knows no bound.

## How it was run

* **HiGHS:** `verification/run_past_semesters.py --site --seconds 60 --jobs 2 --threads 1`, with the settings the website uses, at commit `51ab891`, HiGHS 1.16.0, on 4 cores of a Xeon at 2.30 GHz. The results are in `verification/results/past-semesters.json`. The model has since become smaller, without a change of meaning; the terms were not all run again.
* **Gurobi:** the same script with `--seconds 120 --threads 8` on a Windows computer. Its results are in the history of the same file (commit `e3eef54`).
* **Built-in search:** default rules, 30 seconds per term (`BENCHMARK_SECONDS=30 python prototype/benchmark_past_semesters.py`). It has not been repeated since December 13.
* **Judging:** every result was checked by the website's checker and by the independent one (`verification/feasibility_checker.py`). Neither found a broken rule.
* **Data:** `prototype/rebuild_past_semesters.py` builds the terms (official room capacities, joint and cross-listed CRNs merged, TBA rooms imported as unplaced). Capacities of rooms that are not on the university's list come from `prototype/enrich_classroom_capacities.py`.

## Why sections stay unplaced

* **Online terms (1,576 sections).** In Fall 2020, Spring 2021 and Summer 2021 only 17 of about 1,100 sections had a room, so those terms hold 1 to 11 classrooms. No scheduler can place a full term there.
* **English preparatory sections, Fall 2003 to Fall 2013.** ENG 001–005 sections meet 8 to 13 times a week, and a section's meetings fall on different days. With 5 or 7 teaching days they are impossible by rule. A few executive MGMT and GSM sections are in the same position.
* **Fall 1999 and Fall 2021** miss one section each. In Fall 1999 it needs 325 seats, and no room has them.

## Good to know

* **Coordinators.** BannerWeb lists, for example, the CIP 101 coordinator on more than 40 project groups. The importer marks a person as "Coordinator Only" on a course when they are listed on more meetings of it than one person can teach in a week, so those sections do not block each other. This concerns CIP 101 in 22 terms.
* **Weekend and evening programmes.** The team model plans Monday to Friday on its 11-slot grid. Sections that do not fit there get a place from the built-in search, often on a weekend, when that adds no clash (305 sections in these runs).
* **A known limit.** The quick search that gives the team model its start looks at Monday to Friday only since December 23. Full terms start much better that way. In two online terms a few sections fewer are placed that way, and Fall 2020 is the one term where the built-in search alone places more (362 instead of 355).
* **Published timetables contain real clashes,** for example an instructor listed in two rooms at once. Those meetings are placed again.
* **Gap** is how far the first stage's score may still be from the best possible. "Not known" means the time ended before the solver could tell. It says nothing about broken rules or unplaced sections.

## Per term

Broken rules, gap and time are those of HiGHS.

| Term | Label | Sections | Built-in search | Gurobi | HiGHS | Broken rules | Gap | Time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 202602 | Spring 2026-2027 | 862 | 862 | 862 | 862 | 0 | not known | 54 s |
| 202601 | Fall 2026-2027 | 975 | 975 | 975 | 975 | 0 | not known | 53 s |
| 202503 | Summer 2025-2026 | 85 | 85 | 85 | 85 | 0 | 0% | 35 s |
| 202502 | Spring 2025-2026 | 922 | 922 | 922 | 922 | 0 | not known | 58 s |
| 202501 | Fall 2025-2026 | 938 | 938 | 938 | 938 | 0 | not known | 53 s |
| 202403 | Summer 2024-2025 | 95 | 95 | 95 | 95 | 0 | not known | 51 s |
| 202402 | Spring 2024-2025 | 914 | 914 | 914 | 914 | 0 | not known | 54 s |
| 202401 | Fall 2024-2025 | 966 | 966 | 966 | 966 | 0 | not known | 53 s |
| 202303 | Summer 2023-2024 | 104 | 104 | 104 | 104 | 0 | not known | 51 s |
| 202302 | Spring 2023-2024 | 961 | 961 | 961 | 961 | 0 | not known | 53 s |
| 202301 | Fall 2023-2024 | 1001 | 1001 | 1001 | 1001 | 0 | not known | 55 s |
| 202203 | Summer 2022-2023 | 111 | 111 | 111 | 111 | 0 | not known | 51 s |
| 202202 | Spring 2022-2023 | 976 | 976 | 976 | 976 | 0 | not known | 53 s |
| 202201 | Fall 2022-2023 | 1021 | 1021 | 1021 | 1021 | 0 | not known | 53 s |
| 202103 | Summer 2021-2022 | 101 | 101 | 101 | 101 | 0 | not known | 52 s |
| 202102 | Spring 2021-2022 | 1050 | 1050 | 1050 | 1050 | 0 | not known | 54 s |
| 202101 | Fall 2021-2022 | 1056 | 1055 | 1055 | 1053 | 0 | not known | 65 s |
| 202003 | Summer 2020-2021 | 127 | 21 | 31 | 31 | 0 | 0% | 14 s |
| 202002 | Spring 2020-2021 | 1101 | 366 | 372 | 370 | 0 | not known | 60 s |
| 202001 | Fall 2020-2021 | 1106 | 362 | 355 | 355 | 0 | 57% | 57 s |
| 201903 | Summer 2019-2020 | 130 | 130 | 130 | 130 | 0 | not known | 52 s |
| 201902 | Spring 2019-2020 | 1034 | 1034 | 1034 | 1034 | 0 | not known | 54 s |
| 201901 | Fall 2019-2020 | 1072 | 1072 | 1072 | 1072 | 0 | not known | 54 s |
| 201803 | Summer 2018-2019 | 139 | 139 | 139 | 139 | 0 | not known | 51 s |
| 201802 | Spring 2018-2019 | 977 | 977 | 977 | 977 | 0 | not known | 54 s |
| 201801 | Fall 2018-2019 | 1037 | 1037 | 1037 | 1037 | 0 | not known | 54 s |
| 201703 | Summer 2017-2018 | 148 | 148 | 148 | 148 | 0 | not known | 52 s |
| 201702 | Spring 2017-2018 | 969 | 969 | 969 | 969 | 0 | not known | 55 s |
| 201701 | Fall 2017-2018 | 1005 | 1005 | 1005 | 1005 | 0 | not known | 55 s |
| 201603 | Summer 2016-2017 | 140 | 140 | 140 | 140 | 0 | not known | 52 s |
| 201602 | Spring 2016-2017 | 919 | 919 | 919 | 919 | 0 | not known | 54 s |
| 201601 | Fall 2016-2017 | 965 | 965 | 965 | 965 | 0 | not known | 53 s |
| 201503 | Summer 2015-2016 | 148 | 148 | 148 | 148 | 0 | not known | 51 s |
| 201502 | Spring 2015-2016 | 868 | 868 | 868 | 868 | 0 | not known | 53 s |
| 201501 | Fall 2015-2016 | 900 | 900 | 900 | 900 | 0 | not known | 54 s |
| 201403 | Summer 2014-2015 | 145 | 145 | 145 | 145 | 0 | not known | 52 s |
| 201402 | Spring 2014-2015 | 832 | 832 | 832 | 832 | 0 | not known | 53 s |
| 201401 | Fall 2014-2015 | 901 | 901 | 901 | 901 | 0 | not known | 53 s |
| 201303 | Summer 2013-2014 | 145 | 145 | 145 | 145 | 0 | not known | 52 s |
| 201302 | Spring 2013-2014 | 859 | 859 | 859 | 859 | 0 | not known | 54 s |
| 201301 | Fall 2013-2014 | 1022 | 987 | 987 | 987 | 0 | not known | 59 s |
| 201203 | Summer 2012-2013 | 163 | 149 | 149 | 149 | 0 | not known | 53 s |
| 201202 | Spring 2012-2013 | 938 | 890 | 890 | 890 | 0 | not known | 69 s |
| 201201 | Fall 2012-2013 | 1004 | 973 | 973 | 973 | 0 | not known | 63 s |
| 201103 | Summer 2011-2012 | 167 | 155 | 155 | 155 | 0 | not known | 53 s |
| 201102 | Spring 2011-2012 | 862 | 821 | 821 | 821 | 0 | not known | 73 s |
| 201101 | Fall 2011-2012 | 973 | 944 | 944 | 944 | 0 | not known | 67 s |
| 201003 | Summer 2010-2011 | 166 | 154 | 154 | 154 | 0 | not known | 53 s |
| 201002 | Spring 2010-2011 | 900 | 854 | 854 | 854 | 0 | not known | 67 s |
| 201001 | Fall 2010-2011 | 940 | 909 | 909 | 909 | 0 | not known | 64 s |
| 200903 | Summer 2009-2010 | 137 | 125 | 125 | 125 | 0 | not known | 53 s |
| 200902 | Spring 2009-2010 | 860 | 818 | 818 | 818 | 0 | not known | 64 s |
| 200901 | Fall 2009-2010 | 898 | 869 | 869 | 869 | 0 | not known | 61 s |
| 200803 | Summer 2008-2009 | 126 | 113 | 113 | 113 | 0 | not known | 53 s |
| 200802 | Spring 2008-2009 | 842 | 803 | 803 | 803 | 0 | not known | 64 s |
| 200801 | Fall 2008-2009 | 837 | 809 | 809 | 809 | 0 | not known | 60 s |
| 200703 | Summer 2007-2008 | 90 | 78 | 78 | 78 | 0 | 0% | 47 s |
| 200702 | Spring 2007-2008 | 789 | 751 | 751 | 751 | 0 | not known | 63 s |
| 200701 | Fall 2007-2008 | 838 | 809 | 809 | 809 | 0 | not known | 60 s |
| 200603 | Summer 2006-2007 | 68 | 67 | 67 | 67 | 0 | 0% | 44 s |
| 200602 | Spring 2006-2007 | 759 | 718 | 718 | 718 | 0 | not known | 73 s |
| 200601 | Fall 2006-2007 | 770 | 740 | 740 | 740 | 0 | not known | 60 s |
| 200503 | Summer 2005-2006 | 82 | 75 | 75 | 75 | 0 | 0% | 44 s |
| 200502 | Spring 2005-2006 | 679 | 644 | 644 | 644 | 0 | not known | 61 s |
| 200501 | Fall 2005-2006 | 686 | 660 | 660 | 660 | 0 | not known | 58 s |
| 200403 | Summer 2004-2005 | 69 | 65 | 65 | 65 | 0 | 3% | 51 s |
| 200402 | Spring 2004-2005 | 601 | 574 | 574 | 574 | 0 | not known | 59 s |
| 200401 | Fall 2004-2005 | 629 | 609 | 609 | 609 | 0 | not known | 57 s |
| 200303 | Summer 2003-2004 | 44 | 43 | 43 | 43 | 0 | 10% | 51 s |
| 200302 | Spring 2003-2004 | 530 | 505 | 505 | 505 | 0 | not known | 57 s |
| 200301 | Fall 2003-2004 | 517 | 497 | 497 | 497 | 0 | not known | 55 s |
| 200203 | Summer 2002-2003 | 0 | 0 | 0 | 0 | 0 | | |
| 200202 | Spring 2002-2003 | 0 | 0 | 0 | 0 | 0 | | |
| 200201 | Fall 2002-2003 | 2 | 2 | 2 | 2 | 0 | 0% | 0 s |
| 200103 | Summer 2001-2002 | 0 | 0 | 0 | 0 | 0 | | |
| 200102 | Spring 2001-2002 | 4 | 4 | 4 | 4 | 0 | 0% | 0 s |
| 200101 | Fall 2001-2002 | 29 | 29 | 29 | 29 | 0 | 0% | 31 s |
| 200003 | Summer 2000-2001 | 0 | 0 | 0 | 0 | 0 | | |
| 200002 | Spring 2000-2001 | 21 | 21 | 21 | 21 | 0 | 0% | 1 s |
| 200001 | Fall 2000-2001 | 8 | 8 | 8 | 8 | 0 | 0% | 1 s |
| 199903 | Summer 1999-2000 | 3 | 3 | 3 | 3 | 0 | 0% | 0 s |
| 199902 | Spring 1999-2000 | 9 | 9 | 9 | 9 | 0 | 0% | 1 s |
| 199901 | Fall 1999-2000 | 23 | 22 | 22 | 22 | 0 | 0% | 35 s |
