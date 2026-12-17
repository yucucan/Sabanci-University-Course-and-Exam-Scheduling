import { useCallback, useRef, useSyncExternalStore } from 'react';

// frontend/planning-bridge.js: the scheduling engine (schedule-review.js) seen from React.
export const planning = () => window.DefterdarPlanning;

// Reads a cached view from the bridge. The bridge only notifies components that are on the page,
// so a hidden Schedule review does not recompute the schedule checks on every other page.
export function useBridge(read) {
  const ref = useRef(null);
  const subscribe = useCallback((notify) => planning().subscribe(notify, () => Boolean(ref.current?.isConnected)), []);
  const value = useSyncExternalStore(subscribe, () => read(planning()));
  return [value, ref];
}
