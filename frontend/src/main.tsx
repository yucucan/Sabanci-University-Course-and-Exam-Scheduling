// React entry point. React draws every page: App (site/App.tsx) fills #main, picking the page from the
// route that src/core/react-shell.ts hands over after each render() of the workspace. The
// record dialog has its own root in <dialog id="editor">, drawn when it first opens.
// The workspace modules come first: the pages read them as they load.
import './core/index.ts';
import { type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import App from './site/App.tsx';
import RecordDialog from './records/RecordDialog.tsx';
import { installRecordDialog } from './records/dialogState.ts';
import { render } from './core/app.ts';
import { followTheme } from './core/themes.ts';
import { shellHooks } from './core/react-shell.ts';
// The typeface, bundled so it loads offline and from disk too.
import '@fontsource-variable/mona-sans/wght.css';
import './site/site.css';

followTheme();

function show(element: HTMLElement, Component: ComponentType) {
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
