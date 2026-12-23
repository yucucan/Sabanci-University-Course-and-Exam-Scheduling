# Defterdar: the pages

React 19 and strict TypeScript, built by Vite into one script (`build/react-app.iife.js`) that `index.html` loads. `npm start` builds and serves it with the server; `npm run dev:frontend` rebuilds on every change. Opened from disk, `index.html` shows the example semester and saves in the browser; loading Excel files and making a timetable need the server.

## Files

- `index.html`, `defterdar.svg`: the shell with the header, the record dialog and the confirm dialog.
- `sabanci.js`, `catalog.js`, `fall2026-data.js`: the example semester. `data.js`: a small one for the tests.
- `workspace-schema.js`: the checks of a saved semester, shared with the server.
- `src/site/`: one file for each page (`Overview.tsx`, `Timetable.tsx` …), and
  - `App.tsx`: the header, the tabs and which page is shown;
  - `model.ts`: what the pages say about the semester (conflicts, free places, names, hours);
  - `run.ts`: the settings of a timetable run; `week.tsx`: the week and the "how full" grid; `ui.tsx`: buttons, menus, the side panel;
  - `book.ts`, `xlsx.ts`: the Excel files that go out; `ebru.ts`: the marbled covers, drawn from the semester's id.
- `src/timetable/model.ts`: whose week is shown, and moving a class.
- `src/records/`, `src/RecordFields.tsx`: the Add and Edit dialog. `MAIN` in `src/core/records.ts` lists the fields it shows first; the others are under More details.
- `src/core/`: the open semester (`data`), its checks, saving, Undo (`workspace.ts`), semesters and runs on the server (`shared.ts`).

A page reads the semester through `useModel(() => …, [])`, which recalculates after each `render()`. A change calls `checkpoint()`, changes `data`, then `persist()` and `render()`.

## Look

Everything is in `src/site/site.css`. The colours are tokens, with one block for each theme: Light, Dark, İznik, Erguvan, Lacivert and High contrast. **Settings, Language and colours** chooses one, for every page, dialog, print preview and the password page; paper is always light. `src/core/themes.test.ts` checks that every theme has every token and that text is readable. To add a theme, copy a block in `site.css`, then add its name to `THEMES` in `src/core/themes.ts`, to the list in `index.html` and to `Look` in `src/site/Settings.tsx`; the tests fail until all of them agree. Outside the theme blocks, use tokens only. The typeface is Mona Sans at its normal width, bundled, so it works offline. The password page (`server/app-gate.ts`) reads its colours from the same file.

## Translation

The site is in English for now. In `src/site`, `T('English text')` and `N(n, '{n} class', '{n} classes')` mark each text; the older parts use keys, `t('field.seats')`, from `src/i18n/en.ts` with their Turkish in `tr.ts`. `setLang('tr')` switches the language.

The server and the Python worker write and store English: error messages, run status, findings, evidence and the rest of a run report. `src/serverText.ts` translates that text when a page draws it, so runs made earlier read in Turkish too: `tServer(text)` for a sentence and `tLabel(name)` for a column or measure. The Turkish is in `src/i18n/server.tr.json`, keyed by the English text, with `{name}` where a value goes. Text that is not in the catalogue shows as written. To add or reword a message in `server/`, `scripts/worker.ts`, `workspace-schema.js` or a module the worker uses in `prototype/`, change its line in the catalogue too: `src/serverText.test.ts` and `prototype/test_translations.py` read the sources and fail when one is missing. The solver notes that `model/comet_sighted.py` writes itself are Turkish in both languages.

## Tests

`npm test` runs the component tests (Vitest, jsdom); they need no build. Each file starts the app as delivered with `boot()` (`src/test/boot.ts`). `src/site/pages.test.tsx` covers the pages, the dialogs and the Excel files; `src/core/*.test.ts` the models. `npm run test:browser` runs these in Chrome, each with its own database in memory and the real Python solver (about six minutes):

| File in `tests/` | What it checks |
| --- | --- |
| `site.browser.ts` | From the example Excel file to a finished semester and back; every page at three widths. |
| `workflow.browser.ts` | A term as large as Fall 2026 (1,010 meetings, 320 exams): import, solve, a class that fits nowhere, a class moved and locked by hand, solve again, export, and read the export back. |
| `recovery.browser.ts` | Files that cannot be used, runs that fail, wait or are stopped, and a connection lost while saving, opening or reading. |
| `keyboard.browser.ts` | Tab reaches every control and shows where it is; what opens takes the focus and gives it back. |
| `themes.browser.ts` | Every page, menu, panel, dialog and message in every theme, on a phone and in Turkish: readable text, named controls, nothing cut off. `THEME_PICTURES=<folder>` keeps a picture of each. |
| `print.browser.ts` | Printing at once gives every week, on white paper. |
| `speed.browser.ts` | How long the large term holds the page up on a processor slowed down four times. |

A new page or dialog goes into `tests/helpers/scenes.ts`; the keyboard and theme checks then cover it.
