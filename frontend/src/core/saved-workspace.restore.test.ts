// A reload keeps this version's save, offers the earliest version's save, and restores it with today's
// defaults, without touching the old storage; Undo goes back to the save.
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { click } from '../test/dom.ts';
import { earliestSave, recentSave } from '../test/saved-workspaces.ts';

let core: typeof import('./app.ts');
let saved: string;
let legacy: string;
let opened: string;
beforeAll(async () => {
  await boot('sabanci', (example) => {
    saved = JSON.stringify(recentSave(example));
    legacy = JSON.stringify(earliestSave(JSON.parse(saved)));
    return { 'defterdar-proposal-v2': saved, 'kitai-static-demo-v1': legacy };
  });
  core = await import('./app.ts');
  opened = JSON.stringify(core.data);
});

test('the save from this version is what opens, with defaults for what it leaves out', () => {
  expect(core.data).toMatchObject(JSON.parse(saved));
  expect(core.data.courses.find((c) => c.code === 'CS202')!.scheduleStatus).toBe('Off');
});

test('the earliest save restores with its edits and today’s rules, switches and importance', () => {
  click('#restore-earlier-demo');
  expect(core.data.courses[0].notes).toBe('Earlier browser data');
  expect(core.data.hardConstraints).toHaveLength(window.EXAMPLE_DATA.hardConstraints.length);
  expect(core.data.standardRules[0].importance).toBe(50);
  expect(core.data.courses.every((c) => c.scheduleStatus === 'On')).toBe(true);
  expect(localStorage.getItem('kitai-static-demo-v1')).toBe(legacy);
  click('#undo');
  expect(JSON.stringify(core.data)).toBe(opened);
});
