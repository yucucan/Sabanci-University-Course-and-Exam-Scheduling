// A reload opens what this version saved in the browser.
import { expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { recentSave } from '../test/saved-workspaces.ts';

test('the save from this version is what opens, with defaults for what it leaves out', async () => {
  let saved = '';
  await boot('sabanci', (example) => ({ 'defterdar-proposal-v2': (saved = JSON.stringify(recentSave(example))) }));
  const core = await import('./app.ts');
  expect(core.data).toMatchObject(JSON.parse(saved));
  expect(core.data.courses.find((c) => c.code === 'CS202')!.scheduleStatus).toBe('Off');
});
