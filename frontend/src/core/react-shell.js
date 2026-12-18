import { afterRender, main, render } from './app.js';
import { currentRoute } from './proposal.js';

// React draws every page in #main: src/App.jsx picks the page from the route, and the pages call
// the workspace models themselves (src/classic.js). The workspace calls render() after each change;
// after each one this tells the React app (window.DefterdarShell), which draws at once so code that
// runs right after render() sees the new page, then names the tab after the page's heading.
(() => {
  const listeners = new Set();
  let state = { route: currentRoute(), tick: 0 };

  window.DefterdarShell = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A new object after each render, so every page works its models out again.
    view: () => state,
  };

  afterRender(function () {
    state = { route: currentRoute(), tick: state.tick + 1 };
    const notify = () => listeners.forEach((listener) => listener());
    if (window.DefterdarReact) window.DefterdarReact.flush(notify);
    else notify();
    document.title = 'Defterdar · ' + (main.querySelector('h1')?.textContent || 'Sabancı University');
  });

  // The workspace modules run before React mounts (src/main.jsx); draw the page once it has.
  window.addEventListener('defterdar-react-ready', () => render());
})();

