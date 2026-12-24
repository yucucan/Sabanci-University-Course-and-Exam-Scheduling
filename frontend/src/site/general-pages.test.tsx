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

describe('numbers that can be counted by hand', () => {
  // Three rooms; Monday 08:40 has two classes in R0 and R1, Monday 09:40 one of two hours, Tuesday a class without a room.
  const semester = async () => { await small({ courses: [
    { code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '08:40', '10:30') }] },
    { code: 'CS 2', sections: [{ name: 'B', instructor: 'Bob M', ...at('MONDAY', '08:40', '09:30', 'R1') }] },
    { code: 'CS 3', sections: [{ name: 'C', instructor: 'Cem K', ...at('TUESDAY', '08:40', '09:30', 'R1') }] },
    { code: 'CS 4', sections: [{ name: 'D', instructor: 'Cem K' }] }],
  rooms: [{ capacity: 40 }, { capacity: 60 }, { capacity: 100, availability: { '0-8': 'Unavailable' } }] });  core.data.courses[2].sections[0].classroom = ''; };
  const line = (text: string) => all('.li').find((e) => e.textContent!.includes(text))?.querySelector('b')?.textContent;
  const heat = (label: string) => all('.heat [aria-label], .heat button').find((e) => (e.getAttribute('aria-label') || '').startsWith(label))!;
  const pick = (label: string, value: string) => act(() => { fireEvent.change(one<HTMLSelectElement>(`select[aria-label="${label}"]`), { target: { value } }); });
  const names = () => all('tbody .name').map((e) => e.textContent);
  test('the overview', async () => {
    await semester();
    act(() => app.route('overview'));
    expect([line('Classes with a time'), line('Classes without a classroom')]).toEqual(['3 / 4', '1']);
    expect(one('h1').textContent).toContain('1 class still needs a time.');
    const use = (await import('./Overview.tsx')).roomsInUse();
    expect([use('MONDAY', '08:40'), use('MONDAY', '09:40'), use('MONDAY', '10:40'), use('TUESDAY', '08:40')]).toEqual([2, 1, 0, 0]);
  });
  test('how full the classrooms are, and which are free, taken or closed', async () => {
    await semester();
    act(() => app.route('classrooms/use'));
    const says = () => one('.split p.muted').textContent;
    expect([one('.split h2').textContent, says()]).toEqual(['Monday 08:40 – 09:30', '2 classrooms in use, 0 free, 1 closed']);
    act(() => { fireEvent.click(heat('Monday 09:40')); });
    expect(says()).toBe('1 classrooms in use, 2 free');
    expect(all('.split .li button').map((e) => e.textContent)).toEqual(['R2', 'R1']); // the largest first
  });
  test('the list of classrooms by seats and by free hours', async () => {
    await semester();
    act(() => app.route('classrooms'));
    expect(names()).toEqual(['R0', 'R1', 'R2']);
    pick('Seats', '50');
    expect(names()).toEqual(['R1', 'R2']);
    pick('Seats', '');
    pick('Any day', 'MONDAY');
    pick('From', '09:40');
    pick('To', '10:30');
    expect(names()).toEqual(['R1', 'R2']);
    pick('From', '08:40');
    pick('To', '09:30');
    expect(names()).toEqual([]);
  });
  test('an hour is closed and opened again in Settings', async () => {
    await semester();
    act(() => app.route('settings'));
    const link = all('a').find((e) => /hours/i.test(e.textContent!) && e.getAttribute('href')!.startsWith('#settings'))!;
    act(() => app.route(link.getAttribute('href')!.slice(1)));
    const button = () => one<HTMLButtonElement>('.hours button[aria-label="Monday 08:40"]');
    act(() => button().click());
    expect(core.data.timeStructure.some((s) => s.day === 'Monday' && s.start === '08:40')).toBe(false);
    expect(errors()).toContain('Meeting outside configured teaching hours');
    act(() => button().click());
    expect(core.data.timeStructure.find((s) => s.day === 'Monday' && s.start === '08:40')).toEqual({ day: 'Monday', start: '08:40', end: '09:30' });
    act(() => one('.hours button[aria-label="Sunday 08:40"]').click());
    expect(core.data.timeStructure.at(-1)).toEqual({ day: 'Sunday', start: '08:40', end: '09:30' });
  });
  test('a rule that is switched off on the Rules page is not checked', async () => {
    await small({ courses: [{ code: 'CS 1', sections: [{ name: 'A', demand: 50, ...at('MONDAY', '08:40', '09:30') }] }], people: [{ availability: { '0-8': 'Unavailable' } }] });
    expect(errors().sort()).toEqual(['Instructor unavailable', 'Room capacity overflow']);
    act(() => app.route('rules'));
    const off = (label: string) => act(() => { one<HTMLElement>(`[aria-label="${label}"]`).click(); });
    off('No classes in unavailable hours');
    expect(errors()).toEqual(['Room capacity overflow']);
  });
});
