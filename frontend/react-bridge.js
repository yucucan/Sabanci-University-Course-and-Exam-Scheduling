'use strict';
// Plumbing shared by the bridges that hand classic state to React pages (planning-bridge.js,
// timetable-bridge.js, …) and by react-shell.js.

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
