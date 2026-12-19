// The React side of the workspace (src/core): models that follow render(), the shared semester's
// viewer state, synchronous drawing and per-page table state.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { shell } from './core/react-shell.ts';
import { sharedSemester } from './core/shared.ts';

// src/core/react-shell.ts counts the workspace render() calls: after each one the workspace may have
// changed, so models are worked out again.
const subscribe = (notify: () => void) => shell.subscribe(notify);
const tick = () => shell.view().tick;

// A workspace model (src/core), worked out again after each render() or when one of `deps` changes.
export function useModel<T>(compute: () => T, deps: readonly unknown[]): T {
  const version = useSyncExternalStore(subscribe, tick);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(compute, [version, ...deps]);
}

// A viewer of a shared semester cannot change it (src/core/shared.ts).
export function sharedViewer(): boolean {
  const s = sharedSemester.snapshot?.();
  return Boolean(s?.term && s.role === 'viewer');
}

// Drawn at once: a click or a change is on the page when it returns, for the code (and tests) after it.
export const now = (update: () => void): void => flushSync(update);

// The search and column order of each list on a page (by key), kept while the page is open. A list
// not searched or sorted yet has no entry.
export interface TableState {
  query: string;
  /** A column, with "-desc" for descending; '' for the list's own order. */
  sort: string;
}
export type Tables = Record<string, Partial<TableState> | undefined>;

export function useTables(): [Tables, (key: string, query: string) => void, (key: string, column: string) => void] {
  const [tables, setTables] = useState<Tables>({});
  const table = (all: Tables, key: string): TableState => ({ query: '', sort: '', ...all[key] });
  const setQuery = (key: string, query: string) => now(() => setTables((all) => ({ ...all, [key]: { ...table(all, key), query } })));
  // A column heading: ascending first, then descending.
  const sortColumn = (key: string, column: string) =>
    now(() => setTables((all) => {
      const { sort } = table(all, key);
      return { ...all, [key]: { ...table(all, key), sort: sort === column ? column + '-desc' : column } };
    }));
  return [tables, setQuery, sortColumn];
}
