'use strict';
// Plumbing shared by the bridges that hand classic state to React pages (planning-bridge.js,
// timetable-bridge.js, occupancy-bridge.js).

// Listeners of one bridge. Each listener comes with a test of whether its component is on the page,
// so hidden pages do not recompute; notify() draws at once, so code that runs right after render()
// (focus, the DOM checks) sees the new page.
function reactChannel() {
  const listeners = new Map();
  return {
    subscribe(listener, visible = () => true) {
      listeners.set(listener, visible);
      return () => listeners.delete(listener);
    },
    notify() {
      const run = () => {
        for (const [listener, visible] of listeners) if (visible()) listener();
      };
      if (window.DefterdarReact?.flush) window.DefterdarReact.flush(run);
      else run();
    },
  };
}

// Shows React page `name` (frontend/src/main.jsx) in #main. Each page keeps one host element between
// visits; it is put back only when it is not already there, since re-inserting it would drop focus.
// Until the React bundle has loaded (it loads after the classic scripts and renders again), the
// page shows `fallback` HTML.
const reactHosts = {};
function showReactPage(name, id, fallback) {
  const react = window.DefterdarReact;
  if (!react) {
    main.innerHTML = fallback + '<p role="status">Loading…</p>';
    return;
  }
  let host = reactHosts[name];
  if (!host) {
    host = reactHosts[name] = document.createElement('div');
    host.id = id;
    host.dataset.reactRoot = '';
    react.mount(name, host);
  }
  if (main.childElementCount !== 1 || main.firstElementChild !== host) main.replaceChildren(host);
}
