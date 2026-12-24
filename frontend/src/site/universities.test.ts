// Timetables of invented universities whose weeks differ from Sabancı's (verification/universities.py --fixture):
// the website takes them as they are, finds nothing wrong, and draws their own days and hours.
import { act } from '@testing-library/react';
import { beforeAll, describe, expect, test } from 'vitest';
import type { Workspace } from '../../../shared/workspace';
import { boot } from '../test/boot.ts';
import fixture from '../test/universities.json';

const states = fixture as unknown as Record<string, Workspace>;
let app: Awaited<ReturnType<typeof boot>>;
let workspace: typeof import('../core/workspace.ts');
let placement: typeof import('../core/placement.ts');
let model: typeof import('./model.ts');
let staff: typeof import('../core/staff.ts');
beforeAll(async () => {
  app = await boot();
  workspace = await import('../core/workspace.ts');
  placement = await import('../core/placement.ts');
  model = await import('./model.ts');
  staff = await import('../core/staff.ts');
});
const errors = () => staff.scheduleIssues().filter((i) => i.severity === 'error');

describe.each([
  ['anadolu', 'Monday Tuesday Wednesday Thursday Friday', '09:00', 9, 110],
  ['lakeside', 'Monday Tuesday Wednesday Thursday Friday', '08:00', 6, 165],
  ['alnoor', 'Sunday Monday Tuesday Wednesday Thursday', '08:00', 7, 120],
  ['nordhavn', 'Monday Tuesday Wednesday Thursday Friday Saturday', '08:15', 12, 90],
  ['delsol', 'Monday Tuesday Wednesday Thursday Saturday', '16:30', 14, 55],
])('%s', (name, week, first, rows, two) => {
  beforeAll(() => app.setData(workspace.validateImport(structuredClone(states[name]))));

  test('is accepted by the server’s check too, and has no problem', () => {
    expect(() => window.WorkspaceSchema!.validateWorkspaceImport(structuredClone(states[name]) as never)).not.toThrow();
    expect(errors()).toEqual([]);
  });

  test('shows its own days and hours', () => {
    expect(model.weekDays().join(' ')).toBe(week);
    expect(model.weekSlots()).toHaveLength(rows);
    expect(workspace.clock(model.weekSlots()[0])).toBe(first);
    expect(model.openStarts().size).toBeGreaterThan(rows);
  });

  test('a class of two hours is as long as two of its own hours, and every place offered is open', () => {
    const length = placement.unplacedMeetingDuration({ kind: 'Lab', blocks: 2 } as never);
    expect(length).toBe(two);
    const places = placement.configuredBlocks(length);
    expect(places.length).toBeGreaterThan(0);
    for (const p of places) expect(workspace.teachingBlockCount(p.start, p.end)).toBe(2);
  });

  test('a class outside its hours is a problem', () => {
    const live = app.data;
    const s = workspace.allSessions().find(workspace.isScheduled)!;
    const changed = structuredClone(states[name]);
    app.setData(changed);
    Object.assign(workspace.sessionRecord(changed, s), { start: '07:05', end: '07:45' });
    expect(errors().map((i) => i.title)).toContain('Meeting outside configured teaching hours');
    app.setData(live);
  });

  test('every page draws', () => {
    for (const page of ['overview', 'calendar', 'courses', 'exams', 'classrooms', 'staff', 'problems', 'rules', 'settings/hours']) {
      act(() => app.route(page));
      expect(app.main.querySelector('h1, h2'), page).not.toBeNull();
    }
  });
});

test('a backup with impossible numbers of a university is refused', () => {
  const wrong = [
    [], 'x', { days: [] }, { days: ['Pazartesi'] }, { days: 'Monday' }, { days: ['Monday', 'Monday'] }, { rules: 3 }, { rules: { block_minutes: 'x' } }, { rules: { block_minutes: 0 } },
    { rules: { block_minutes: 30, max_break_minutes: 30 } }, { rules: { morning_until: '25:00' } }, { rules: { exams_per_group_per_day: 1.5 } }, { rules: { unknown: 1 } }, { name: 5 },
  ];
  const check = (university: unknown) => () => {
    const state = structuredClone(states.lakeside) as unknown as { modelInputs: Record<string, unknown> };
    state.modelInputs.university = university;
    window.WorkspaceSchema!.validateWorkspaceImport(state as never);
  };
  for (const university of wrong) expect(check(university), JSON.stringify(university)).toThrow('Invalid university settings');
  for (const university of [undefined, {}, { days: ['Sunday'] }, { rules: { block_minutes: 90 } }]) expect(check(university)).not.toThrow();
});
