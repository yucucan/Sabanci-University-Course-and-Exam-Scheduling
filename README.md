# Defterdar · Sabancı University course scheduling

Defterdar turns a semester's Excel file into a timetable of courses and exams, for one planner. Run `npm run setup:local` once, then `npm start` from the repository root and open http://127.0.0.1:3000. Drop the course file (and the exam file, if there is one) on the first page, or try the sample file offered there. [Installation, recovery and roadmap](./docs/LOCAL_IMPLEMENTATION.md)

> **Team documentation**
> - [Teammate handoff, verification commands, and continuation prompt](./docs/TEAM_HANDOFF.md)
> - [Local installation, data, scheduling, and recovery](./docs/LOCAL_IMPLEMENTATION.md)
> - [Frontend Design Decisions & Behavior (`frontend/DESIGN-NOTES.md`)](./frontend/DESIGN-NOTES.md)

## The site

| Page | What it is for |
| --- | --- |
| Overview | What still needs work, and how full the week is |
| Timetable | The week of a classroom, a person or a course; Create timetable |
| Problems | Each conflict and each class without a time, with places that fit |
| Exams | Finals (one period of about 10 days, fixed sittings) and midterms (any teaching day of the term, beside the classes): periods, exams, classrooms and proctors; Place exams |
| Courses, Classrooms, Teaching staff | The records, and the hours someone or somewhere is unavailable |
| Rules | What the timetable must follow and what it prefers |
| Settings, Help | Teaching hours, buildings, backup; how to do each task |

The Excel files are described in the Help page and in `prototype/workbooks.py`. **Export** gives the semester back in the same sheets and columns. The exam file holds the midterms in sheets of their own. The import does not read the times and proctors of placed exams back: the exam list and the backup (Settings) hold them.

The code of the pages is described in [frontend/README.md](./frontend/README.md). The November workbooks and the first models are no longer in the repository; [docs/LOCAL_IMPLEMENTATION.md](./docs/LOCAL_IMPLEMENTATION.md#start-with-the-supplied-fall-2026-data) says how to get them from its history. The scheduling worker and its tests are in `prototype/`.

## Verification

`npm test` runs the component tests (Vitest and Testing Library, on Node 22.12 or later; see `frontend/README.md`): they start the app as delivered, with its data scripts, drive its pages and check the workspace models. `npm run test:api` covers the local API, database recovery and worker. `npm run test:browser` goes from an Excel file to a finished semester and back in Chrome, checks that every page fits a phone, a small laptop and a desktop, and goes through the keyboard, the themes, errors and speed with a term as large as Fall 2026 (`frontend/README.md` lists the files). `python -m unittest discover -s prototype` (in `.venv`) covers the scheduling worker. GitHub Actions runs all four on every pull request.
