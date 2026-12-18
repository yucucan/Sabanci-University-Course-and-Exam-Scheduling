// The workspace modules (this folder) were classic scripts that shared their names as globals.
// They still put them on window: the DOM checks (verify*.cjs) call them as globals, and a module
// calls a later module's functions through window to keep the imports in load order. The React
// pages import them. `live` names are let bindings: window reads and sets the binding itself.
export function expose(values, live = {}) {
  for (const [name, value] of Object.entries(values)) window[name] = value;
  for (const [name, [get, set]] of Object.entries(live))
    Object.defineProperty(window, name, { get, set, configurable: true, enumerable: true });
}
