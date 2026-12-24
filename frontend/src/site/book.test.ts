// The Excel file of a semester keeps what the site knows (read back by prototype/workbooks.py, whose
// side of the added columns is tested in prototype/test_keep_places.py).
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import type { Workspace } from '../../../shared/workspace';

let core: typeof import('../core/app.ts');
let book: typeof import('./book.ts');
beforeAll(async () => {
  await boot('small');
  core = await import('../core/app.ts');
  book = await import('./book.ts');
});

type Fields = Record<string, unknown>;
const at = (day: string, start: string, end: string, classroom = 'R1') => ({ day, start, end, classroom });
const open = at('', '', '', '');
const section = (name: string, place: Fields, more: Fields = {}) => ({ name, demand: 20, instructor: 'Ada L', teachingAssistant: '', learningAssistant: '', ...place, ...more });
const course = (code: string, sections: Fields[], labs: Fields[] = [], more: Fields = {}) => ({ code, name: code, department: 'CS', patterns: '', scheduleStatus: 'On', sections, labs, distributions: [], ...more });
const person = (name: string, surname: string, role = 'Instructor') => ({ name, surname, email: `${name}${surname}@x.edu`.toLowerCase(), role, availability: {} });
const starts = [8, 9, 10].map((h) => String(h).padStart(2, '0') + ':40');
const end = (start: string) => String(Number(start.slice(0, 2)) + 1).padStart(2, '0') + ':30';
const week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
function semester(courses: Fields[], more: Fields = {}) {
  core.setData({
    ...core.clone(window.EXAMPLE_DATA), courses, exams: [], modelInputs: undefined,
    instructors: [person('Ada', 'L'), person('Tia', 'A', 'Teaching Assistant')],
    classrooms: [{ code: 'R1', name: 'R1', capacity: 50, type: 'Classroom', building: 'B', campus: 'C', gap: 0 }],
    timeStructure: week.flatMap((day) => starts.map((start) => ({ day, start, end: end(start) }))), ...more,
  } as unknown as Workspace);
}
const sheet = (name: string) => {
  const [head, ...rows] = book.courseBook().find((s) => s.name === name)!.rows;
  return rows.map((row) => Object.fromEntries(head.map((key, i) => [key as string, row[i]])));
};

test('a class at an hour that the imported file did not have is still placed', () => {
  const grid = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].flatMap((day) => starts.map((start, slot) => ({ day, slot, label: `${start}-${end(start)}` })));
  const preferences = [{ instructor: 'Ada L', day: 'Mon', slot: 0, penalty: 3 }];
  semester([course('A1', [section('A1.A', at('SATURDAY', '08:40', '09:30')), section('A1.B', at('MONDAY', '07:40', '08:30')), section('A1.C', at('MONDAY', '09:40', '10:30'))])], {
    modelInputs: { course: { tables: { time_grid: grid, instructor_preferences: preferences } } },
  });
  core.data.timeStructure.push({ day: 'Saturday', start: '08:40', end: '09:30' }, { day: 'Monday', start: '07:40', end: '08:30' });
  const label = new Map(sheet('time_grid').map((r) => [`${r.day} ${r.slot}`, String(r.label)]));
  expect(sheet('published_meetings').map((r) => `${r.section} ${r.day} ${label.get(`${r.day} ${r.start_slot}`)}`)).toEqual([
    'A1.A Sat 08:40-09:30', 'A1.B Mon 07:40-08:30', 'A1.C Mon 09:40-10:30',
  ]);
  expect(sheet('instructor_preferences').map((r) => label.get(`${r.day} ${r.slot}`))).toEqual(['08:40-09:30']);
  // Hours open on some days only are closed on the others.
  const closed = sheet('common_hours').map((r) => `${r.day} ${label.get(`${r.day} ${r.slot}`)}`);
  expect(closed).not.toContain('Sat 08:40-09:30');
});

test('a class without a place keeps the hours of its course', () => {
  semester([course('A1', [section('A1.A', open)], [], { patterns: '2+1' })]);
  expect(sheet('sections').map((r) => r.dist_of_hours)).toEqual(['2+1']);
});

test('an assistant of a class without a lead does not become its lead', () => {
  semester([course('A1', [section('A1.A', open, { instructor: '', teachingAssistant: 'tiaa@x.edu' })])]);
  expect(sheet('sections')[0].instructor).toBe(';Tia A');
});

test('alternate weeks, linked lectures and room types have columns when they are used', () => {
  const lab = section('A1.L', at('MONDAY', '08:40', '09:30'), { activityType: 'Lab', scheduleType: 'Biweekly', weekAnchor: '2026-10-05', linkedSection: 'A1.A' });
  semester([course('A1', [section('A1.A', open)], [lab])], { classrooms: [{ code: 'R1', name: 'R1', capacity: 50, type: 'Laboratory', building: 'B', campus: 'C', gap: 0 }] });
  expect(sheet('sections')[1]).toMatchObject({ section: 'A1.L', linked_section: 'A1.A', alternate_weeks_from: '2026-10-05' });
  expect(sheet('rooms')[0].room_type).toBe('Laboratory');
  semester([course('A1', [section('A1.A', open)])]);
  expect(Object.keys(sheet('sections')[0])).not.toContain('linked_section');
  expect(Object.keys(sheet('rooms')[0])).not.toContain('room_type');
});

test('teaching dates, the staff policy and the end of an exam period are written', () => {
  semester([course('A1', [section('A1.A', open, { fromDate: '2026-09-28', toDate: '2026-11-13', staffPolicy: 'Coordinator Only' }), section('A1.B', open)])], {
    examWindows: [{ type: 'Final', date: '2027-01-04', start: '09:00', end: '10:30' }],
  });
  expect(sheet('sections')).toMatchObject([{ from_date: '2026-09-28', to_date: '2026-11-13', staff_policy: 'Coordinator Only' }, { from_date: null, to_date: null, staff_policy: null }]);
  const [head, row] = book.examBook().find((s) => s.name === 'exam_slots')!.rows;
  expect(row[head.indexOf('end')]).toBe('10:30');
  semester([course('A1', [section('A1.A', open)])]);
  expect(Object.keys(sheet('sections')[0])).not.toContain('from_date');
});

test('two courses with one section name cannot be written to a file that names sections once', async () => {
  semester([course('A1', [section('A', open)]), course('B1', [section('A', open)])]);
  await expect(book.exportSemester('Fall')).resolves.toBe(false);
  expect(document.body.textContent).toContain('A1 and B1 both have a section called A');
});

test('a link, alternate weeks or a room type taken away here is gone from the file too', () => {
  const lab = section('A1.L', at('MONDAY', '08:40', '09:30'), { activityType: 'Lab', scheduleType: 'Biweekly', weekAnchor: '2026-10-05', linkedSection: 'A1.A' });
  semester([course('A1', [section('A1.A', open)], [lab])], { classrooms: [{ code: 'R1', name: 'R1', capacity: 50, type: 'Laboratory', building: 'B', campus: 'C', gap: 0 }] });
  const tables = Object.fromEntries(book.courseBook().map((s) => [s.name, sheet(s.name)]));
  core.data.modelInputs = { course: { tables } } as never;
  Object.assign(core.data.courses[0].labs[0], { linkedSection: '', scheduleType: 'Weekly', weekAnchor: '' });
  core.data.classrooms[0].type = 'Classroom';
  expect(sheet('sections')[1]).toMatchObject({ linked_section: null, alternate_weeks_from: null });
  expect(sheet('rooms')[0].room_type).toBe('Classroom');
});

test('every sheet that names an hour follows when the hours are numbered again', () => {
  const grid = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].flatMap((day) => starts.map((start, slot) => ({ day, slot, label: `${start}-${end(start)}` })));
  semester([], { modelInputs: { course: { tables: { time_grid: grid, faculty_hours: [{ faculty: 'F', day: 'Wed', slot: 1 }], team_published_meetings: [{ section: 'X', day: 'Wed', start_slot: 1 }] } } } });
  core.data.timeStructure.push({ day: 'Monday', start: '07:40', end: '08:30' });
  const hour = (day: unknown, slot: unknown) => sheet('time_grid').find((r) => r.day === day && r.slot === slot)?.label;
  const [f] = sheet('faculty_hours'), [m] = sheet('team_published_meetings');
  expect([hour(f.day, f.slot), hour(m.day, m.start_slot)]).toEqual(['09:40-10:30', '09:40-10:30']);
});
