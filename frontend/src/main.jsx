// React entry point. React draws every page: App (App.jsx) fills #main, picking the page from the
// route that src/core/react-shell.js hands over after each render() of the workspace. The
// record dialog has its own root in <dialog id="editor">, drawn when it first opens.
// The workspace modules come first: the pages read them as they load.
import './core/index.js';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import App from './App.jsx';
import RecordDialog from './records/RecordDialog.jsx';
import { installRecordDialog } from './records/dialogState.js';
import { render } from './core/app.js';
import { shellHooks } from './core/react-shell.js';
import './semesters/semesters.css';
import './planning/planning.css';
import './occupancy/occupancy.css';

function show(element, Component) {
  const root = createRoot(element);
  element.dataset.reactRoot = '';
  // Drawn at once: workspace code reads or focuses the page right after it asks for it.
  flushSync(() => root.render(<Component />));
  return root;
}

// After each render() React draws at once, so code that runs next sees the new page.
shellHooks.flush = (update) => flushSync(update);

// Every Add and Edit button opens the record dialog, which React draws in <dialog id="editor">.
installRecordDialog((dialog) => show(dialog, RecordDialog));

const main = document.getElementById('main');
if (main) show(main, App);

// The workspace modules ran first: draw the current page again now that React is here.
render();
