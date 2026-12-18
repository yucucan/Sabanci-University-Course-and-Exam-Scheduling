// React entry point. React draws every page: App (App.jsx) fills #main, picking the page from the
// route that frontend/react-shell.js hands over after each render() of the classic scripts. The
// record dialog has its own root in <dialog id="editor">, drawn when it first opens.
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import App from './App.jsx';
import RecordDialog from './records/RecordDialog.jsx';
import { installRecordDialog } from './records/dialogState.js';
import './semesters/semesters.css';
import './planning/planning.css';
import './occupancy/occupancy.css';

function show(element, Component) {
  const root = createRoot(element);
  element.dataset.reactRoot = '';
  // Drawn at once: classic code reads or focuses the page right after it asks for it.
  flushSync(() => root.render(<Component />));
  return root;
}

window.DefterdarReact = {
  flush(update) {
    flushSync(update);
  },
};

// Every Add and Edit button opens the record dialog, which React draws in <dialog id="editor">.
installRecordDialog((dialog) => show(dialog, RecordDialog));

// Without react-shell.js (a test page that loads only some classic scripts) there is no app to draw.
const main = document.getElementById('main');
if (window.DefterdarShell && main) show(main, App);

// This bundle loads after the classic scripts: draw the current page again now that React is here.
window.dispatchEvent(new Event('defterdar-react-ready'));
