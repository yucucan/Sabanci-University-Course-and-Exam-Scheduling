import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

export interface ViewStore<S> {
  get(): S;
  set(patch: Partial<S> | ((state: S) => Partial<S>)): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
}

// The filters and order of a list page. They are React's, but kept for the whole visit to the
// workspace, not only while the page is open: going to a record and back keeps them. The page's
// sidebar link clears them: the workspace nav handler calls resetViewFilters(page) (proposal.ts),
// which announces it with a "defterdar-reset-view" event. `clear(state)` gives the cleared state
// (by default the initial one).
export function viewState<S extends object>(pages: string[], initial: () => S, clear: (state: S) => S = () => initial()): ViewStore<S> {
  let state = initial();
  const listeners = new Set<() => void>();
  // Drawn at once: a change is on the page when it returns, for the code (and tests) after it.
  const notify = () => flushSync(() => listeners.forEach((listener) => listener()));
  const store: ViewStore<S> = {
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
    if (pages.includes((event as CustomEvent<string>).detail)) store.clear();
  });
  return store;
}

export const useViewState = <S,>(store: ViewStore<S>): S => useSyncExternalStore(store.subscribe, store.get);
