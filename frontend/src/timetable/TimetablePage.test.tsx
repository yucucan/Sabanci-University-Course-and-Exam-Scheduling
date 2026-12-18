// The weekly timetable studio: the teaching grid, the course filter, editing a placement (fixed time, move,
// unplace, assign to an open slot) with Undo, and weekend meetings.
import { beforeAll, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { all, change, click, one } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let workspace: typeof import('../core/workspace.ts');
let sessionKey: typeof import('../core/occupancy.ts').sessionKey;
let proposal: typeof import('../core/proposal.ts');
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  workspace = await import('../core/workspace.ts');
  ({ sessionKey } = await import('../core/occupancy.ts'));
  proposal = await import('../core/proposal.ts');
});

const cards = () => all('.session-card');
const emptySlots = () => all('.proposal-empty-slot');
const submit = (selector: string) => fireEvent.submit(one(selector));

test('the grid runs over the teaching blocks from 08:40, with empty slots, and filters by course', () => {
  app.route('timetable');
  expect(all('.proposal-day-track')).toHaveLength(5);
  expect(emptySlots()).toHaveLength(55);
  expect(one('.proposal-time-axis span').textContent!.trim().slice(0, 5)).toBe('08:40');
  expect(one('.proposal-time-axis').textContent).toContain('18:40');
  expect(cards()).toHaveLength(13);
  expect(one('#timetable-course').closest('label')!.firstChild!.textContent).toBe('Courses');
  change('#timetable-course', 'CS202');
  expect(cards()).toHaveLength(2);
  expect(emptySlots()).toHaveLength(55);
});

test('a placement can be fixed, moved to a green slot, unplaced and assigned again; Undo restores each step', () => {
  const before = JSON.stringify(core.data);
  const key = cards()[0].dataset.sessionKey!;
  const session = () => workspace.allSessions().find((s) => sessionKey(s) === key)!;
  const at = () => session().day + ' ' + session().start;
  cards()[0].click();
  expect(document.querySelector(`.session-card.is-selected[data-session-key="${key}"]`)).not.toBeNull();
  one<HTMLInputElement>('#studio-edit-form [name="fixedTime"]').checked = true;
  submit('#studio-edit-form');
  expect(session().fixedTime).toBe(true);
  const placedAt = at();

  const green = one('.slot-drop-ok');
  green.click();
  expect(at()).toBe(green.dataset.slotDay + ' ' + green.dataset.slotStart);
  expect(at()).not.toBe(placedAt);

  click('[data-studio-unplace]');
  expect(workspace.isScheduled(session())).toBe(false);
  expect(document.querySelector(`[data-studio-pick="${key}"]`)).not.toBeNull();
  expect(document.querySelector('#studio-edit-form')).toBeNull();

  const open = emptySlots().find((slot) => !slot.querySelector('small'))!;
  open.click();
  const assign = one<HTMLFormElement>('#studio-place-slot-form');
  (assign.elements.namedItem('sessionKey') as HTMLInputElement).value = key;
  submit('#studio-place-slot-form');
  expect(at()).toBe(open.dataset.slotDay + ' ' + open.dataset.slotStart);
  expect(document.querySelector('#studio-edit-form')).not.toBeNull();

  for (let i = 0; i < 4; i++) click('#undo');
  expect(JSON.stringify(core.data)).toBe(before);
  proposal.timetableStudio.selectedKey = '';
});

test('a Saturday meeting adds the weekend, and is checked against staff availability', async () => {
  const { scheduleIssues } = await import('../core/staff.ts');
  proposal.resetViewFilters('timetable');
  const cs202 = core.data.courses.find((c) => c.code === 'CS202')!;
  cs202.sections.push({ ...cs202.sections[0], name: 'CS202.makeup', day: 'SATURDAY', start: '08:40', end: '10:30' });
  app.route('timetable');
  expect(all('.proposal-day-track')).toHaveLength(7);
  expect(one('[data-calendar-day="SATURDAY"]').textContent).toContain('CS202.makeup');
  expect(workspace.isScheduled(workspace.allSessions().find((s) => s.name === 'CS202.makeup')!)).toBe(true);
  core.data.instructors[0].availability = { '5-9': 'Unavailable' };
  expect(scheduleIssues().some((i) => i.title === 'Instructor unavailable' && i.description.includes('CS202.makeup'))).toBe(true);
  expect(workspace.validateImport(core.clone(core.data)).courses).toHaveLength(40);
});
