// The React side of the workspace (src/core): models that follow render(), the shared semester's
// viewer state, synchronous drawing and per-page table state.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { shell } from './core/react-shell.js';
import { sharedSemester } from './core/shared.js';

// src/core/react-shell.js counts the workspace render() calls: after each one the workspace may have
// changed, so models are worked out again.
const subscribe = (notify) => shell.subscribe(notify);
const tick = () => shell.view().tick;

// A workspace model (src/core), worked out again after each render() or when one of `deps` changes.
export function useModel(compute, deps) {
  const version = useSyncExternalStore(subscribe, tick);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(compute, [version, ...deps]);
}

// A viewer of a shared semester cannot change it (frontend/src/core/shared.js).
export function sharedViewer() {
  const s = sharedSemester.snapshot?.();
  return Boolean(s?.term && s.role === 'viewer');
}

// Drawn at once: the DOM checks read the page right after a click or a change.
export const now = (update) => flushSync(update);

// The search and column order of each list on a page (by key), kept while the page is open. A list
// not searched or sorted yet has no entry.
export function useTables() {
  const [tables, setTables] = useState({});
  const table = (all, key) => ({ query: '', sort: '', ...all[key] });
  const setQuery = (key, query) => now(() => setTables((all) => ({ ...all, [key]: { ...table(all, key), query } })));
  // A column heading: ascending first, then descending.
  const sortColumn = (key, column) =>
    now(() => setTables((all) => {
      const { sort } = table(all, key);
      return { ...all, [key]: { ...table(all, key), sort: sort === column ? column + '-desc' : column } };
    }));
  return [tables, setQuery, sortColumn];
}
