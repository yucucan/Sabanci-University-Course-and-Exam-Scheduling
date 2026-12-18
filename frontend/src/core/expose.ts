// The workspace modules (this folder) were classic scripts that shared their names as globals.
// They still put them on window: the DOM checks (verify*.cjs) call them as globals, and a module
// calls a later module's functions through window (late.ts) to keep the imports in load order.
// The React pages import them. `live` names are let bindings: window reads and sets the binding.
type Live = Record<string, [get: () => unknown, set: (value: any) => void]>;

export function expose(values: Record<string, unknown>, live: Live = {}): void {
  const target = window as unknown as Record<string, unknown>;
  for (const [name, value] of Object.entries(values)) target[name] = value;
  for (const [name, [get, set]] of Object.entries(live))
    Object.defineProperty(window, name, { get, set, configurable: true, enumerable: true });
}
