import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';

let core: typeof import('./app.ts');
let workspace: typeof import('./workspace.ts');
let occupancy: typeof import('./occupancy.ts');
beforeAll(async () => {
  await boot('small');
  core = await import('./app.ts');
  workspace = await import('./workspace.ts');
  occupancy = await import('./occupancy.ts');
});

test('overlapping events share the width, so none hides behind another', () => {
  const a = workspace.allSessions()[0];
  const placed = occupancy.layoutEvents([a, { ...a, start: '10:00', end: '12:00' }, { ...a, start: '12:00', end: '13:00' }]);
  expect(placed.map((p) => p.columns)).toEqual([2, 2, 1]);
});

test('a malformed import changes nothing, and a room in use cannot be deleted', () => {
  const before = JSON.stringify(core.data);
  expect(() => workspace.validateImport({})).toThrow();
  expect(JSON.stringify(core.data)).toBe(before);
  expect(workspace.deletionBlock('classrooms', 0)).toContain('used');
});
