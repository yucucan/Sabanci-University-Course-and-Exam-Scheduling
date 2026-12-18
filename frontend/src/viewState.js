import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

// The filters and order of a list page. They are React's, but kept for the whole visit to the
// workspace, not only while the page is open: going to a record and back keeps them. The page's
// sidebar link clears them: the workspace nav handler calls resetViewFilters(page) (proposal.js),
// which announces it with a "defterdar-reset-view" event. `clear(state)` gives the cleared state
// (by default the initial one).
export function viewState(pages, initial, clear = () => initial()) {
  let state = initial();
  const listeners = new Set();
  // Drawn at once: the DOM checks read the list right after a change.
  const notify = () => flushSync(() => listeners.forEach((listener) => listener()));
  const store = {
    get: () => state,
    set(patch) {
      state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
      notify();
    },
    clear() {
      state = clear(state);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  window.addEventListener('defterdar-reset-view', (event) => {
    if (pages.includes(event.detail)) store.clear();
  });
  return store;
}

export const useViewState = (store) => useSyncExternalStore(store.subscribe, store.get);
