// Classrooms: the finder's defaults, sort, filters, search, heatmap link and Delete with Undo.
import { beforeAll, beforeEach, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, change, click, one, type } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let reset: (page: string) => void;
beforeAll(async () => {
  app = await boot();
  ({ resetViewFilters: reset } = await import('../core/proposal.ts'));
});
beforeEach(() => {
  reset('classrooms');
  app.route('classrooms');
});

const rooms = () => all('.room-result');

test('lists every room for the whole teaching day, with its filters closed', () => {
  expect(rooms()).toHaveLength(8);
  expect(one('#view-filter-panel').hidden).toBe(true);
  expect(one('#view-sort-panel').hidden).toBe(true);
  expect(one<HTMLSelectElement>('#finder-day').value).toBe('');
  expect(one<HTMLInputElement>('#finder-start').value).toBe('08:40');
  expect(one<HTMLInputElement>('#finder-end').value).toBe('19:30');
});

test('sorts by capacity and filters by seats and status; the sidebar link clears them', () => {
  change('#view-sort', 'capacity-desc');
  expect(rooms()[0].textContent).toContain('DEMO-201');
  change('#room-min-seats', '82');
  expect(rooms()).toHaveLength(2);
  reset('classrooms');
  app.route('classrooms');
  change('#finder-status', 'free');
  expect(rooms().length).toBeLessThan(8);
  click('nav a[href="#classrooms"]');
  app.render();
  expect(rooms()).toHaveLength(8);
});

test('search applies as you type', () => {
  type('#finder-search', 'DEMO-201');
  expect(rooms()).toHaveLength(1);
  expect(one('#finder-count').textContent).toBe('1 rooms shown');
  type('#finder-search', '');
  expect(rooms()).toHaveLength(8);
});

test('"Show this slot in heatmap" opens the chosen block', () => {
  change('#finder-day', 'TUESDAY');
  change('#finder-start', '09:40');
  change('#finder-end', '10:30');
  click('#show-finder-heatmap');
  expect(location.hash).toBe('#occupancy');
  app.render();
  expect(one('#slot-heading').textContent!.replace(/\s/g, '')).toBe('TUESDAY·09:40–10:30');
});

test('Delete removes a room nothing uses, and Undo brings it back', async () => {
  const core = await import('../core/app.ts');
  const { deletionBlock } = await import('../core/workspace.ts');
  const spare = core.data.classrooms.findIndex((_, i) => !deletionBlock('classrooms', i));
  expect(spare).toBeGreaterThanOrEqual(0);
  const code = core.data.classrooms[spare].code;
  click(`[data-action="delete"][data-index="${spare}"]`);
  expect(core.data.classrooms.some((r) => r.code === code)).toBe(false);
  expect(rooms()).toHaveLength(7);
  click('#undo');
  expect(rooms()).toHaveLength(8);
  expect(one('#view-filter-panel').hidden).toBe(true);
});
