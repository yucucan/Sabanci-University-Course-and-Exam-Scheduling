import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, one } from '../test/dom.ts';
import { at, small } from '../test/small.ts';

// The pages in weeks that differ from Sabancı's, and the edit window's question before a new conflict.
let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let staff: typeof import('../core/staff.ts');
let book: typeof import('./book.ts');
let settings: typeof import('../core/university.ts');
beforeAll(async () => {
  app = await boot();
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; };
  core = await import('../core/app.ts');
  staff = await import('../core/staff.ts');
  book = await import('./book.ts');
  settings = await import('../core/university.ts');
});
const asked = () => one<HTMLDialogElement>('#confirm-dialog').open;
afterEach(() => { if (asked()) act(() => one('#confirm-no').click()); });
const errors = () => staff.scheduleIssues().filter((i) => i.severity === 'error').map((i) => i.title);
const table = (sheets: import('./xlsx.ts').Sheet[], name: string) => {
  const [head, ...rows] = sheets.find((s) => s.name === name)!.rows;
  return rows.map((row) => Object.fromEntries(head.map((key, i) => [key, row[i]])));
};

describe('the edit window', () => {
  const day = (to: string) => {
    act(() => app.route('courses/1'));
    act(() => { fireEvent.click(one('[data-action=edit][data-key=sections]')); });
    const form = one<HTMLFormElement>('#edit-form');
    fireEvent.change(form.elements.namedItem('day') as HTMLSelectElement, { target: { value: to } });
    act(() => { fireEvent.submit(form); });
  };
  const pair = () => small({ courses: [{ code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '08:40', '09:30') }] }, { code: 'CS 2', sections: [{ name: 'B', ...at('TUESDAY', '08:40', '09:30') }] }] });
  test('asks before it saves a new conflict', async () => {
    const { session } = await pair();
    day('MONDAY');
    expect(asked()).toBe(true);
    expect(session('B').day).toBe('TUESDAY');
    act(() => one('#confirm-no').click());
    expect(session('B').day).toBe('TUESDAY');
    expect(one<HTMLDialogElement>('#editor').open).toBe(true); // still there, to choose another day
    act(() => { fireEvent.submit(one<HTMLFormElement>('#edit-form')); });
    act(() => one('#confirm-yes').click());
    expect(session('B').day).toBe('MONDAY');
    expect(errors().sort()).toEqual(['Classroom overlap', 'Instructor overlap']);
  });
  test('saves a change that harms nothing at once', async () => {
    const { session } = await pair();
    day('FRIDAY');
    expect([asked(), session('B').day]).toEqual([false, 'FRIDAY']);
  });
});

describe('hours away where a lesson is not an hour long', () => {
  // 08:00-09:15, 09:30-10:45, 11:00-12:15, 12:30-13:45: the calendar has whole hours.
  const lessons = { slots: [[480, 555], [570, 645], [660, 735], [750, 825]] as [number, number][], rules: { block_minutes: 90, max_break_minutes: 15 } };
  const hour = (label: string) => all<HTMLButtonElement>('.slot').find((b) => b.getAttribute('aria-label')!.includes(label))!;
  test('are drawn, marked and opened lesson by lesson', async () => {
    await small({ ...lessons, people: [{ availability: { '0-10': 'Unavailable' } }], courses: [{ code: 'CS 1', sections: [{ name: 'A', instructor: 'Bob M', ...at('MONDAY', '08:00', '09:15') }] }] });
    act(() => app.route('staff/0'));
    expect(all('.week .shut')).toHaveLength(1);
    fireEvent.click(all('button').find((b) => b.textContent === 'Mark unavailable hours')!);
    act(() => { fireEvent.click(hour('Monday 09:30')); });
    expect(core.data.instructors[0].availability).toEqual({});
    act(() => { fireEvent.click(hour('Monday 09:30')); });
    expect(core.data.instructors[0].availability).toEqual({ '0-10': 'Unavailable' }); // 09:00 would close 08:00-09:15 too
    expect(one('.notice').textContent).toContain('1 hour is marked');
    act(() => { fireEvent.click(hour('Tuesday 08:00')); });
    expect(core.data.instructors[0].availability).toEqual({ '0-10': 'Unavailable', '1-8': 'Unavailable' });
    expect(all('.week .shut')).toHaveLength(2);
  });
  test('are in the Excel file, as an import reads them', async () => {
    await small({ ...lessons, people: [{ availability: { '0-10': 'Unavailable', '1-8': 'Unavailable' } }, { availability: { '0-9': 'Unavailable' } }], courses: [] });
    expect(table(book.courseBook(), 'instructor_unavailability')).toEqual([
      { instructor: 'Ada L', day: 'Mon', slot: 1 }, { instructor: 'Ada L', day: 'Tue', slot: 0 },
      { instructor: 'Bob M', day: 'Mon', slot: 1 }]); // 09:00 touches two lessons, and 09:30 more of it
  });
});

test('a new meeting begins and ends with the first lesson', async () => {
  const usual = { ...settings.university };
  Object.assign(settings.university, { slots: { first: '16:30', count: 14, minutes: 25 }, rules: { block_minutes: 30, max_break_minutes: 5 } });
  await small({ slots: [[990, 1015], [1020, 1045]], rules: { block_minutes: 30, max_break_minutes: 5 }, courses: [{ code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '16:30', '16:55') }] }] });
  act(() => app.route('courses/0'));
  act(() => { fireEvent.click(one('[data-action=edit][data-key=sections]')); });
  act(() => { fireEvent.click(all('#edit-form button').find((b) => /Add.*meeting/.test(b.textContent || ''))!); });
  const last = (field: string) => all<HTMLInputElement>(`#edit-form [data-meeting-field=${field}]`).at(-1)!.value;
  expect([last('start'), last('end')]).toEqual(['16:30', '16:55']);
  Object.assign(settings.university, usual);
});

describe('the sample file', () => {
  const week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  test.each([
    ['Sabancı', {}],
    ['six long lessons', { days: week, slots: { first: '08:00', count: 6, minutes: 75 }, protected: [], rules: { block_minutes: 90, max_break_minutes: 15 } }],
    ['Sunday to Thursday', { days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'], slots: { first: '08:00', count: 8, minutes: 60 }, protected: [], rules: { max_break_minutes: 0 } }],
    ['no Friday', { days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Saturday'], slots: { first: '16:30', count: 14, minutes: 25 }, protected: [], rules: { block_minutes: 30, max_break_minutes: 5 } }],
    ['five lessons a day', { days: week, slots: { first: '09:00', count: 5, minutes: 100 }, protected: [{ day: 'Wednesday', start: '16:00', end: '18:00' }], rules: { block_minutes: 115, max_break_minutes: 15 } }],
  ])('%s: every meeting is in an open lesson, and nobody is in two places', async (_name, own) => {
    const usual = { ...settings.university };
    Object.assign(settings.university, own);
    core.data.modelInputs = {};
    const sheets = book.sampleBook();
    Object.assign(settings.university, usual);
    const grid = new Set(table(sheets, 'time_grid').map((r) => `${r.day} ${r.slot}`)), shut = new Set(table(sheets, 'common_hours').map((r) => `${r.day} ${r.slot}`));
    const sections = new Map(table(sheets, 'sections').map((s) => [s.section, s])), rooms = new Map(table(sheets, 'rooms').map((r) => [r.room, r]));
    const parts = [...sections.values()].flatMap((s) => String(s.dist_of_hours).split('+').map((hours, part) => `${s.section} ${part} ${hours}`));
    const meetings = table(sheets, 'published_meetings');
    expect(meetings.map((m) => `${m.section} ${m.part} ${m.length}`).sort()).toEqual(parts.sort());
    const taken = new Set<string>(table(sheets, 'instructor_unavailability').map((r) => `${r.instructor} ${r.day} ${r.slot}`));
    expect([...taken].every((key) => grid.has(key.split(' ').slice(-2).join(' ')))).toBe(true);
    for (const m of meetings) for (let i = 0; i < Number(m.length); i++) {
      const cell = `${m.day} ${Number(m.start_slot) + i}`, s = sections.get(m.section)!;
      expect(grid.has(cell) && !shut.has(cell)).toBe(true);
      for (const who of [m.room, s.instructor, ...(['MATH 101', 'CS 201'].includes(String(s.course)) && s.type === 'lecture' ? ['PLAN'] : []), 'one a day ' + s.section]) {
        const key = `${who} ${String(who).startsWith('one a day') ? m.day + ' ' + i : cell}`;
        expect(taken.has(key)).toBe(false);
        taken.add(key);
      }
      expect(Number(rooms.get(m.room)!.capacity)).toBeGreaterThanOrEqual(Number(s.expected_enrollment));
    }
  });
});
