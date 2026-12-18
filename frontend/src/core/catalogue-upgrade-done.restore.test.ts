// Once the catalogue upgrade has run, a full catalogue saved afterwards (an import, say) is left as it is.
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { fullCatalogueSave } from '../test/saved-workspaces.ts';

let core: typeof import('./app.ts');
beforeAll(async () => {
  await boot('sabanci', (example) => ({
    'defterdar-proposal-v2': JSON.stringify(fullCatalogueSave(example)),
    'defterdar-proposal-v2-intro-catalogue-v1': 'done',
  }));
  core = await import('./app.ts');
});

test('keeps every course and its edits', () => {
  expect(core.data.courses).toHaveLength(346);
  const cs201 = core.data.courses.find((c) => c.code === 'CS201')!;
  expect(cs201.scheduleStatus).toBe('Off');
  expect(cs201.notes).toBe('Retained faculty edits');
});
