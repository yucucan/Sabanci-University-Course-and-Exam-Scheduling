// React entry point. React draws every page: App (App.jsx) fills #main, picking the page from the
// route that frontend/react-shell.js hands over after each render() of the classic scripts. The
// record dialog has its own root in <dialog id="editor"> (dialog-bridge.js mounts it).
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import App from './App.jsx';
import RecordDialog from './records/RecordDialog.jsx';
import './semesters/semesters.css';
import './planning/planning.css';
import './occupancy/occupancy.css';

const roots = {
  'record-dialog': RecordDialog,
};

function show(element, Component) {
  const root = createRoot(element);
  element.dataset.reactRoot = '';
  // Drawn at once: classic code reads or focuses the page right after it asks for it.
  flushSync(() => root.render(<Component />));
  return root;
}

window.DefterdarReact = {
  mount(name, element) {
    show(element, roots[name]);
  },
  flush(update) {
    flushSync(update);
  },
};

// Without react-shell.js (a test page that loads only some classic scripts) there is no app to draw.
const main = document.getElementById('main');
if (window.DefterdarShell && main) show(main, App);

// This bundle loads after the classic scripts: draw the current page again now that React is here.
window.dispatchEvent(new Event('defterdar-react-ready'));
