// Models of the workspace (src/core) that follow render(), and drawing at once.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { shell } from './core/react-shell.ts';

const subscribe = (notify: () => void) => shell.subscribe(notify);
const tick = () => shell.view().tick;

/** A workspace model, worked out again after each render() or when one of `deps` changes. */
export function useModel<T>(compute: () => T, deps: readonly unknown[]): T {
  const version = useSyncExternalStore(subscribe, tick);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(compute, [version, ...deps]);
}

/** Whether a run's result takes the place of the page: once for each run, and not while something is being edited. */
export function useShownResult(id: string | undefined, busy: boolean): [boolean, (on: boolean) => void] {
  const [met, setMet] = useState<string>(), [hidden, setHidden] = useState<string>();
  if (id && id !== met) {
    // Before the page is drawn, so that what is open never leaves it.
    setMet(id);
    setHidden(busy ? id : undefined);
  }
  return [Boolean(id) && (id === met ? hidden !== id : !busy), (on) => setHidden(on ? undefined : id)];
}

// Drawn at once: a click or a change is on the page when it returns, for the code (and tests) after it.
export const now = (update: () => void): void => flushSync(update);
