// What the second review of the website found: each of these showed something wrong before.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, one } from '../test/dom.ts';
import { at, small } from '../test/small.ts';

let core: typeof import('../core/app.ts');
let model: typeof import('./model.ts');
beforeAll(async () => {
  await boot();
  core = await import('../core/app.ts');
  model = await import('./model.ts');
});
const problems = () => model.findings().problems;
const about = () => problems().map((p) => p.sessions.map((s) => `${s.name} ${s.day}`).sort().join(' + '));

test('a problem names the meeting that has it, not the first of its class', async () => {
  await small({ rooms: [{ equipment: 'projector' }, {}], courses: [
    { code: 'A 1', sections: [{ name: 'A 1.1', equipment: 'projector', ...at('MONDAY', '08:40', '09:30', 'R0'), additionalMeetings: [at('WEDNESDAY', '08:40', '09:30', 'R1')] }] }] });
  expect(about()).toEqual(['A 1.1 WEDNESDAY']);
  await small({ rooms: [{ gap: 30 }], courses: [
    { code: 'A 1', sections: [{ name: 'A 1.1', ...at('TUESDAY', '08:40', '09:30', 'R1'), additionalMeetings: [at('MONDAY', '08:40', '09:30', 'R0')] }] },
    { code: 'B 1', sections: [{ name: 'B 1.1', instructor: 'Bob M', ...at('FRIDAY', '08:40', '09:30', 'R1'), additionalMeetings: [at('MONDAY', '09:40', '10:30', 'R0')] }] }] });
  expect(about()).toEqual(['A 1.1 MONDAY + B 1.1 MONDAY']);
  const lab = (name: string, more: object) => ({ name, teachingAssistant: '2@x.edu', ...at('MONDAY', '08:40', '09:30'), additionalMeetings: [at('WEDNESDAY', '08:40', '09:30')], ...more });
  await small({ people: [{}, {}, { role: 'Teaching Assistant', availability: { '2-8': 'Unavailable' } }], courses: [{ code: 'A 1', labs: [lab('A 1.L1', {})] }] });
  expect(about()).toEqual(['A 1.L1 WEDNESDAY']);
});

test('a person with two classes at once on two days has two problems', async () => {
  const lab = (name: string, room: string) => ({ name, teachingAssistant: '2@x.edu', ...at('MONDAY', '08:40', '09:30', room), additionalMeetings: [at('WEDNESDAY', '08:40', '09:30', room)] });
  await small({ people: [{}, {}, { role: 'Teaching Assistant' }], courses: [{ code: 'A 1', labs: [lab('A 1.L1', 'R0')] }, { code: 'B 1', labs: [{ ...lab('B 1.L1', 'R1'), instructor: 'Bob M' }] }] });
  expect(about().sort()).toEqual(['A 1.L1 MONDAY + B 1.L1 MONDAY', 'A 1.L1 WEDNESDAY + B 1.L1 WEDNESDAY']);
});

test('classes that never meet in one week do not clash: dates of the course, and alternate weeks', async () => {
  const half = (code: string, fromDate: string, toDate: string) => ({ code, fromDate, toDate, sections: [{ name: code + '.1', ...at('MONDAY', '08:40', '09:30') }] });
  await small({ courses: [half('A 1', '2026-09-07', '2026-10-25'), half('B 1', '2026-10-26', '2026-12-18')] });
  expect(about()).toEqual([]);
  await small({ courses: [half('A 1', '2026-09-07', '2026-10-26'), half('B 1', '2026-10-26', '2026-12-18')] });
  expect(about()).toHaveLength(2); // the room and the teacher
  const fortnightly = (code: string, weekAnchor: string, day: string, person: string) => ({ code, labs: [{ name: code + '.L1', instructor: person, scheduleType: 'Biweekly', weekAnchor, ...at(day, '08:40', '09:30') }] });
  for (const [anchor, broken] of [['2026-09-14', 0], ['2026-09-21', 1]] as const) {
    await small({ courses: [fortnightly('A 1', '2026-09-07', 'MONDAY', 'Ada L'), fortnightly('B 1', anchor, 'TUESDAY', 'Bob M')], order: [{ before: 'B 1', after: 'A 1' }] });
    expect(problems()).toHaveLength(broken);
  }
});

test('the hours of a person are counted like those of a classroom', async () => {
  const slots = [480, 570, 660, 750].map((m): [number, number] => [m, m + 75]);
  const lesson = (day: string) => at(day, '08:00', '09:15');
  const { session } = await small({ slots, rules: { block_minutes: 90, max_break_minutes: 15 }, courses: [{ code: 'A 1', sections: [{ name: 'A 1.1', ...lesson('MONDAY'), additionalMeetings: ['TUESDAY', 'WEDNESDAY', 'THURSDAY'].map(lesson) }] }] });
  const week = [0, 1, 2, 3].map((n) => session('A 1.1', n));
  expect([model.busyHours(week), model.weekHours(week), model.busyHours([...week, week[0]])]).toEqual([6, 6, 6]);
});

test('a class at a time that is no teaching hour is named when the file is downloaded', async () => {
  const { exportSemester } = await import('./book.ts');
  URL.createObjectURL ??= () => 'blob:x';
  URL.revokeObjectURL ??= () => {};
  await small({ courses: [{ code: 'A 1', sections: [{ name: 'A 1.1', ...at('TUESDAY', '18:00', '18:50') }, { name: 'A 1.2', instructor: 'Bob M', ...at('TUESDAY', '08:40', '09:30') }] }] });
  await exportSemester('Fall');
  expect(document.body.textContent).toMatch(/without a time: A 1\.1(?!, A 1\.2)/);
});

const exam = (more: object) => ({ course: 'A 1', type: 'Midterm', demand: 20, duration: 90, taCount: 0, date: '2026-11-03', start: '09:00', end: '10:30', classroom: 'R1', extraRooms: [], invigilator: '', roomDetails: [], ...more });
async function examPage(exams: object[]) {
  await small({ courses: [{ code: 'A 1', sections: [{ name: 'A 1.1', ...at('TUESDAY', '08:40', '09:30', 'R0') }] }, { code: 'B 1' }] });
  core.data.exams = exams as never;
  location.hash = '#exams/midterms';
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  core.render();
}

test('exams that break a rule are on the overview', async () => {
  await examPage([exam({ type: 'Final' }), exam({ type: 'Final', course: 'B 1' })]);
  location.hash = '#overview';
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  core.render();
  expect(one('#main').textContent).toContain('Exams that break a rule2');
  expect(one('#main h1').textContent).not.toContain('There are no conflicts');
});

test('an exam that ends after midnight or lasts a day is refused in its form', async () => {
  for (const [change, message] of [[{ start: '23:00', end: '23:30', duration: 30 }, 'The exam must end on the same day.'], [{ date: '', start: '', end: '', classroom: '' }, 'Enter the length in minutes.']] as const) {
    await examPage([exam(change)]);
    location.hash = '#exams/list';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    core.render();
    fireEvent.click([...all('#main button, #main tr.go')].find((b) => b.textContent!.includes('A 1') && !b.textContent!.includes('Combo'))!);
    const length = [...all('label.f')].find((l) => l.textContent!.startsWith('Length in minutes'))!.querySelector('input')!;
    fireEvent.change(length, { target: { value: message.startsWith('The exam') ? '90' : '1500' } });
    fireEvent.submit(length.closest('form')!);
    expect(all('.dialog-error').map((e) => e.textContent)).toEqual([message]);
    expect(core.data.exams[0].duration).toBe(change.start ? 30 : 90);
  }
});

test('what is open goes along with its record when another planner removes one before it', async () => {
  const { timetable, selectedSession } = await import('../timetable/model.ts');
  await small({ courses: ['A 1', 'B 1', 'C 1'].map((code) => ({ code, _id: code, sections: [{ _id: code + 's', name: code + '.1', ...at('TUESDAY', '08:40', '09:30') }] })) });
  timetable.select('1:Section:0');
  location.hash = '#courses/1';
  core.edit('courses', 1);
  const next = core.clone(core.data);
  next.courses.shift();
  core.followData(next);
  expect([location.hash, selectedSession()?.name]).toEqual(['#courses/0', 'B 1.1']);
  const form = one<HTMLFormElement>('#edit-form');
  (form.elements.namedItem('code') as HTMLInputElement).value = 'B 2';
  fireEvent.submit(form);
  expect(core.data.courses.map((c) => c.code)).toEqual(['B 2', 'C 1']);
  core.edit('courses', 0);
  core.followData({ ...next, courses: next.courses.slice(1) });
  fireEvent.submit(one('#edit-form'));
  expect(core.data.courses.map((c) => c.code)).toEqual(['C 1']);
  expect(location.hash).toBe('#courses');
  (document.querySelector('#editor') as HTMLDialogElement).close();
});

test('who asks for a new timetable sees it, although a class was open', async () => {
  const { timetable, selectedSession } = await import('../timetable/model.ts');
  const { Timetable } = await import('./Timetable.tsx');
  await small({ courses: [{ code: 'A 1', sections: [{ name: 'A 1.1', ...at('TUESDAY', '08:40', '09:30') }] }] });
  render(<Timetable />);
  act(() => timetable.select('0:Section:0'));
  expect(selectedSession()?.name).toBe('A 1.1');
  fireEvent.click(screen.getByRole('button', { name: 'Create timetable' }));
  expect(selectedSession()).toBeFalsy(); // it would keep the result back
  cleanup();
});

test('"one combination stays free" of single classes: a class named itself is that class', async () => {
  const { checkBlockCohortFeasibility } = await import('../core/planning.ts');
  const c = (x: string, start: string, end: string) => ({ name: x, ...at('MONDAY', start, end) });
  await small({ courses: [{ code: 'A 1', sections: [c('A 1.1', '08:40', '09:30'), c('A 1.2', '10:40', '11:30')] }, { code: 'B 1', sections: [c('B 1.1', '08:40', '09:30')] }] });
  const free = (...names: string[]) => checkBlockCohortFeasibility(core.data, names).feasible;
  expect([free('A 1', 'B 1'), free('A 1.1', 'B 1.1'), free('A 1.2', 'B 1.1'), free('A 1', 'A 1.1')]).toEqual([true, false, true, true]);
});
