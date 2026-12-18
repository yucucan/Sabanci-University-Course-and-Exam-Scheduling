'use strict';
// React draws every page in #main: frontend/src/App.jsx picks the page from the route, and the
// pages call the classic models themselves (frontend/src/classic.js). The classic scripts keep the
// workspace and call render() after each change. This script loads last, so it is the outermost
// part of render(): it tells the React app (window.DefterdarShell), which draws at once so code
// that runs right after render() sees the new page, then names the tab after the page's heading.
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

  const renderBeforeShell = render;
  render = function () {
    renderBeforeShell();
    state = { route: currentRoute(), tick: state.tick + 1 };
    const notify = () => listeners.forEach((listener) => listener());
    if (window.DefterdarReact) window.DefterdarReact.flush(notify);
    else notify();
    document.title = 'Defterdar · ' + (main.querySelector('h1')?.textContent || 'Sabancı University');
  };

  // The React bundle loads after the classic scripts; draw the page once it is there.
  window.addEventListener('defterdar-react-ready', () => render());
})();
