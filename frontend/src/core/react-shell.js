import { afterRender, main } from './app.js';
import { currentRoute } from './proposal.js';

// React draws every page in #main: src/App.jsx picks the page from the route, and the pages call
// the workspace models themselves. The workspace calls render() after each change; after each one
// this tells the React app, which draws at once (shellHooks.flush, set by src/main.jsx) so code
// that runs right after render() sees the new page, then names the tab after the page's heading.
const listeners = new Set();
let state = { route: currentRoute(), tick: 0 };
const shellHooks = { flush: (update) => update() };

const shell = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  // A new object after each render, so every page works its models out again.
  view: () => state,
};

afterRender(function () {
  state = { route: currentRoute(), tick: state.tick + 1 };
  shellHooks.flush(() => listeners.forEach((listener) => listener()));
  document.title = 'Defterdar · ' + (main.querySelector('h1')?.textContent || 'Sabancı University');
});

export { shell, shellHooks };
