'use strict';
// React draws every page in #main: frontend/src/App.jsx picks the page from the route. The classic
// scripts keep the workspace and call render() after each change. This script loads after the
// bridges, so it is the outermost part of render(): it tells the React app (window.DefterdarShell),
// which draws at once, then names the tab after the page's heading.
(() => {
  const channel = reactChannel();
  let state = { route: currentRoute(), tick: 0 };

  window.DefterdarShell = {
    subscribe: channel.subscribe,
    // A new object after each render, so every page draws again (a language change, for one).
    view: () => state,
  };

  const renderBeforeShell = render;
  render = function () {
    renderBeforeShell();
    state = { route: currentRoute(), tick: state.tick + 1 };
    channel.notify();
    document.title = 'Defterdar · ' + (main.querySelector('h1')?.textContent || 'Sabancı University');
  };

  // The React bundle loads after the classic scripts; draw the page once it is there.
  window.addEventListener('defterdar-react-ready', () => render());
})();
