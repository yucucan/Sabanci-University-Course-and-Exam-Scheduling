// Starts the whole app in a test file's jsdom page, as index.html does in a browser: the page's
// markup, the classic data scripts, then the bundle's entry (src/main.tsx), which loads the
// workspace modules and draws the current route. Call it once per file, before using the app:
//
//   const app = await boot();           // the Sabancı starting workspace (every data script)
//   const app = await boot('small');    // the small example of data.js alone
//   app.route('courses');               // go to #courses and draw it
//   await boot('sabanci', (example) => ({ 'defterdar-proposal-v2': JSON.stringify(example) }));
//                                       // a browser that saved a workspace earlier: the saved items
//                                       // are worked out from the example data, before the app starts
//
// Each test file runs in its own page, so every file starts from a fresh workspace. The workspace
// modules (src/core) run as they load and need the page, so a test imports them after boot():
//   const { scheduleIssues } = await import('../core/staff.ts');
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Workspace } from '../../../shared/workspace';

const FRONTEND = join(__dirname, '..', '..');
const html = readFileSync(join(FRONTEND, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);

export type Fixture = 'sabanci' | 'small';

type Storage = Record<string, string> | ((example: Workspace) => Record<string, string>);

export async function boot(fixture: Fixture = 'sabanci', storage: Storage = {}) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  document.head.innerHTML = page.head.innerHTML;
  document.body.innerHTML = page.body.innerHTML;
  // The data scripts set window.EXAMPLE_DATA and the rest, as classic scripts do.
  for (const script of fixture === 'small' ? ['data.js'] : scripts) (0, eval)(readFileSync(join(FRONTEND, script), 'utf8'));
  localStorage.clear();
  localStorage.setItem('defterdar-lang', 'en');
  const saved = typeof storage === 'function' ? storage(JSON.parse(JSON.stringify(window.EXAMPLE_DATA))) : storage;
  for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
  await import('../main.tsx');
  const core = await import('../core/app.ts');
  return {
    ...core,
    /** Goes to #hash and draws it, as a click on a link would. */
    route(hash: string) {
      location.hash = hash;
      core.render();
    },
    main: document.querySelector<HTMLElement>('#main')!,
  };
}
