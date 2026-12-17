import { useCallback, useRef, useSyncExternalStore } from 'react';

// Reads a cached view from a classic-script bridge (planning-bridge.js, timetable-bridge.js). A
// bridge only notifies components that are on the page, so hidden pages do not recompute; the
// returned ref goes on the component's outer element so the bridge can tell.
export function useBridgeView(bridge, read) {
  const ref = useRef(null);
  const subscribe = useCallback((notify) => bridge().subscribe(notify, () => Boolean(ref.current?.isConnected)), [bridge]);
  const value = useSyncExternalStore(subscribe, () => read(bridge()));
  return [value, ref];
}
