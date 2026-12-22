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

Everything is in `src/site/site.css`. The colours are tokens in `:root` and `[data-theme="dark"]`; `src/core/themes.test.ts` checks that both have every token and that text is readable. The typeface is Mona Sans at its normal width, bundled, so it works offline. The password page (`server/app-gate.ts`) reads its colours from the same file.

## Translation

The site is in English for now. In `src/site`, `T('English text')` and `N(n, '{n} class', '{n} classes')` mark each text; the older parts use keys, `t('field.seats')`, from `src/i18n/en.ts` with their Turkish in `tr.ts`. `setLang('tr')` switches the language.

The server and the Python worker write and store English: error messages, run status, findings, evidence and the rest of a run report. `src/serverText.ts` translates that text when a page draws it, so runs made earlier read in Turkish too: `tServer(text)` for a sentence and `tLabel(name)` for a column or measure. The Turkish is in `src/i18n/server.tr.json`, keyed by the English text, with `{name}` where a value goes. Text that is not in the catalogue shows as written. To add or reword a message in `server/`, `scripts/worker.ts`, `workspace-schema.js` or a module the worker uses in `prototype/`, change its line in the catalogue too: `src/serverText.test.ts` and `prototype/test_translations.py` read the sources and fail when one is missing. The solver notes that `model/comet_sighted.py` writes itself are Turkish in both languages.

## Tests

`npm test` runs the component tests (Vitest, jsdom); they need no build. Each file starts the app as delivered with `boot()` (`src/test/boot.ts`). `src/site/pages.test.tsx` covers the pages, the dialogs and the Excel files; `src/core/*.test.ts` the models. `npm run test:browser` runs the whole way through the site in Chrome.
