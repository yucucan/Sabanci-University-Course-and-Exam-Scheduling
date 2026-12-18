// A save of the earlier full catalogue is cut to the 40 foundational courses once, keeping faculty edits
// and a backup that can be downloaded.
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { fullCatalogueSave } from '../test/saved-workspaces.ts';

let core: typeof import('./app.ts');
let earlier: string;
beforeAll(async () => {
  await boot('sabanci', (example) => {
    earlier = JSON.stringify(fullCatalogueSave(example));
    return { 'defterdar-proposal-v2': earlier };
  });
  core = await import('./app.ts');
});

test('keeps the 40 courses and their edits, and drops rules on archived courses', async () => {
  const { validateImport } = await import('./workspace.ts');
  expect(core.data.courses).toHaveLength(40);
  const cs201 = core.data.courses.find((c) => c.code === 'CS201')!;
  expect(cs201.scheduleStatus).toBe('Off');
  expect(cs201.notes).toBe('Retained faculty edits');
  expect(core.data.orderRules.some((r) => r.name === 'Archived course relationship')).toBe(false);
  expect(validateImport(core.clone(core.data)).courses).toHaveLength(40);
});

test('keeps the earlier save as a backup to download', () => {
  expect(localStorage.getItem('defterdar-proposal-v2-before-intro-catalogue')).toBe(earlier);
  expect(document.querySelector('#download-catalogue-backup')).not.toBeNull();
});
