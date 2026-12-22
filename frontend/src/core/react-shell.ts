import { afterRender, main } from './app.ts';

// React draws every page in #main: src/site/App.tsx picks the page from the route, and the pages call
// the workspace models themselves. The workspace calls render() after each change; after each one
// this tells the React app, which draws at once (shellHooks.flush, set by src/main.tsx) so code
// that runs right after render() sees the new page, then names the tab after the page's heading.
/** The route, and a count of render() calls (a new object after each). */
export interface ShellView {
  route: string;
  tick: number;
}

const currentRoute = () => location.hash.slice(1) || 'overview';

const listeners = new Set<() => void>();
let state: ShellView = { route: currentRoute(), tick: 0 };
const shellHooks: { flush: (update: () => void) => void } = { flush: (update) => update() };

const shell = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  // A new object after each render, so every page works its models out again.
  view: (): ShellView => state,
};

afterRender(function () {
  state = { route: currentRoute(), tick: state.tick + 1 };
  shellHooks.flush(() => listeners.forEach((listener) => listener()));
  document.title = [main.querySelector('h1')?.textContent, 'Defterdar'].filter(Boolean).join(' – ');
});

export { shell, shellHooks };
