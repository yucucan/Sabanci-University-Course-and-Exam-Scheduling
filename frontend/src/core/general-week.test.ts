import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { one } from '../test/dom.ts';
import { at, small } from '../test/small.ts';

// What the site tells and offers in weeks that differ from Sabancı's: another first day, longer breaks,
// lessons that are not an hour long. The solver follows docs/MODEL_SPEC.md there, so the site has to as well.
let staff: typeof import('./staff.ts');
let site: typeof import('../site/model.ts');
let timetable: typeof import('../timetable/model.ts')['timetable'];
beforeAll(async () => {
  await boot();
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; }; // the questions wait for an answer here
  staff = await import('./staff.ts');
  site = await import('../site/model.ts');
  timetable = (await import('../timetable/model.ts')).timetable;
});
const errors = () => staff.scheduleIssues().filter((i) => i.severity === 'error').map((i) => i.title);
const asked = () => one<HTMLDialogElement>('#confirm-dialog').open;
const say = (answer: 'yes' | 'no') => one(`#confirm-${answer}`).click();
afterEach(() => { if (asked()) say('no'); });

describe('the week begins with the first day of the university', () => {
  const week = { days: ['Sunday', 'Monday', 'Tuesday'], slots: [[480, 540], [540, 600]] as [number, number][], rules: { max_break_minutes: 0 }, order: [{ before: 'CS 1', after: 'CS 2' }] };
  const two = (a: string, b: string) => small({ ...week, courses: [
    { code: 'CS 1', sections: [{ name: 'A', ...at(a, '08:00', '09:00') }] },
    { code: 'CS 2', sections: [{ name: 'B', instructor: 'Bob M', ...at(b, '08:00', '09:00', 'R1') }] }] });

  test('Sunday comes before Monday', async () => {
    await two('SUNDAY', 'MONDAY');
    expect(errors()).toEqual([]);
    await two('MONDAY', 'SUNDAY');
    expect(errors()).toEqual(['Sequence rule violation: order 0']);
  });
  test('free places respect it too', async () => {
    const { session } = await two('MONDAY', 'TUESDAY');
    expect(site.freePlaces(session('B'), 99).filter((p) => p.day === 'SUNDAY')).toEqual([]);
    expect([...site.freeStarts(session('A')).keys()].some((key) => key.startsWith('SUNDAY'))).toBe(true);
  });
});

describe('places for a class of so many hours', () => {
  test('are found where the longest allowed break is longer than the usual one', async () => {
    const { session } = await small({ rules: { block_minutes: 60, max_break_minutes: 20 }, courses: [{ code: 'CS 1', sections: [{ name: 'A', blocks: 1 }, { name: 'B', blocks: 2 }] }] });
    expect(site.freePlaces(session('A'), 99)).toHaveLength(30);
    expect(site.freePlaces(session('B'), 99)).toHaveLength(25);
    expect(site.freePlaces(session('B'), 99)[0]).toMatchObject({ start: '08:40', end: '10:30' });
  });
  test('are found where an hour that begins later follows a longer pause', async () => {
    // 09:00-10:00, 10:00-11:00, a quarter of an hour, 11:15-12:15: two hours take 120 or 135 minutes.
    const { session } = await small({ slots: [[540, 600], [600, 660], [675, 735]], rules: { max_break_minutes: 15 }, courses: [{ code: 'CS 1', sections: [{ name: 'A', blocks: 2, ...at('MONDAY', '09:00', '11:00') }] }] });
    expect(timetable.times(session('A')).filter((p) => p.day === 'MONDAY').map((p) => p.start + '-' + p.end)).toEqual(['09:00-11:00', '10:00-12:15']);
  });
  test('of four and five hours can be saved as they are offered', async () => {
    for (const [blocks, more] of [[4, {}], [5, { sourceType: 'lab' }]] as const) {
      const { session } = await small({ courses: [{ code: 'CS 1', labs: [{ name: 'L', pattern: String(blocks), blocks, ...more }] }] });
      const place = site.freePlaces(session('L'), 99)[0];
      expect(timetable.move(session('L'), { day: place.day, start: place.start, end: place.end, room: 'R0' })).toBe(true);
      expect(session('L')).toMatchObject({ day: place.day, start: '08:40', blocks });
      expect(errors()).toEqual([]);
    }
  });
});

describe('hours that somebody is away', () => {
  test('a lesson of 45 minutes from 08:40 does not touch the hour from 09:40', async () => {
    const lessons = { slots: [[520, 565], [570, 615], [620, 665]] as [number, number][], rules: { block_minutes: 50, max_break_minutes: 5 } };
    const with_ = (cell: string) => small({ ...lessons, people: [{ availability: { [cell]: 'Unavailable' } }], courses: [{ code: 'CS 1', sections: [{ name: 'A', blocks: 1, ...at('MONDAY', '08:40', '09:25') }] }] });
    await with_('0-9');
    expect(errors()).toEqual([]);
    await with_('0-8');
    expect(errors()).toEqual(['Instructor unavailable']);
  });
});

test('a week with one lesson at :40 that is no Sabancı week keeps its own lessons', async () => {
  const slots = Array.from({ length: 8 }, (_, i): [number, number] => [530 + i * 55, 580 + i * 55]); // 08:50, 09:45, 10:40, ...
  const { session } = await small({ slots, rules: { block_minutes: 55, max_break_minutes: 5 }, courses: [{ code: 'CS 1', sections: [{ name: 'A', blocks: 1, ...at('MONDAY', '08:50', '09:40') }] }] });
  expect(staff.scheduleIssues()).toEqual([]);
  expect(site.openStarts().size).toBe(40);
  expect(timetable.move(session('A'), { day: 'MONDAY', start: '09:45', end: '10:35', room: 'R0' })).toBe(true);
});

test('a class over a pause that is too long is reported', async () => {
  await small({ slots: [[540, 600], [600, 660], [780, 840], [840, 900]], rules: { max_break_minutes: 0 }, courses: [{ code: 'CS 1', sections: [{ name: 'A', blocks: 2, ...at('MONDAY', '10:00', '14:00') }] }] });
  expect(errors()).toEqual(['Meeting outside configured teaching hours']);
});

describe('free places know every hard rule', () => {
  const pair = [{ code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '08:40', '09:30') }] },
    { code: 'CS 2', sections: [{ name: 'B1', instructor: 'Bob M', ...at('MONDAY', '08:40', '09:30', 'R1') }, { name: 'B2', instructor: 'Cem K', ...at('TUESDAY', '08:40', '09:30', 'R1') }] }];
  test('students of a group keep one lecture they can go to', async () => {
    const block = await small({ courses: pair, inputs: { course: { tables: { academic_blocks: [{ block: 'P', course: 'CS 1' }, { block: 'P', course: 'CS 2' }] } } } });
    expect(site.freeStarts(block.session('B2')).has('MONDAY-520')).toBe(false);
    expect(site.freeStarts(block.session('B2')).has('MONDAY-580')).toBe(true);
    const rule = await small({ courses: pair, groups: [{ type: 'Different Time', elements: 'CS 1, CS 2', blockPolicy: 'Multi-Section Choice' }] });
    expect(site.freeStarts(rule.session('B2')).has('MONDAY-520')).toBe(false);
    expect(site.freeStarts(rule.session('B2')).has('MONDAY-580')).toBe(true);
  });
  test('nobody teaches longer than a day allows', async () => {
    const { session } = await small({ people: [{ max: 1 }], courses: [{ code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '08:40', '09:30') }] }, { code: 'CS 2', sections: [{ name: 'B', ...at('TUESDAY', '08:40', '09:30') }] }] });
    expect(site.freePlaces(session('B'), 99).some((p) => p.day === 'MONDAY')).toBe(false);
    timetable.move(session('B'), { day: 'MONDAY', start: '09:40', room: 'R0' });
    expect(asked()).toBe(true);
    say('yes');
    expect(errors()).toEqual(['Daily teaching limit exceeded']);
  });
});

describe('a change that adds a fault asks first', () => {
  const away = { '0-8': 'Unavailable', '1-8': 'Unavailable' };
  test('also when the class has a fault of the same kind already', async () => {
    const { session } = await small({ people: [{ availability: away, role: 'Teaching Assistant' }], courses: [{ code: 'CS 1', sections: [{ name: 'A', instructor: 'Bob M', teachingAssistant: '0@x.edu', ...at('MONDAY', '08:40', '09:30'), additionalMeetings: [at('WEDNESDAY', '08:40', '09:30')] }] }] });
    timetable.move(session('A', 1), { day: 'TUESDAY', start: '08:40', room: 'R0' });
    expect(asked()).toBe(true);
  });
  test('a second meeting in a room that is too small', async () => {
    const { session } = await small({ rooms: [{ capacity: 10 }], courses: [{ code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '08:40', '09:30'), additionalMeetings: [at('WEDNESDAY', '08:40', '09:30', 'R2')] }] }] });
    timetable.setRoom(session('A', 1), 'R0');
    expect(asked()).toBe(true);
  });
  test('from one closed hour to another', async () => {
    const { session } = await small({ people: [{ availability: away }], courses: [{ code: 'CS 1', sections: [{ name: 'A', ...at('MONDAY', '08:40', '09:30') }] }] });
    timetable.move(session('A'), { day: 'TUESDAY', start: '08:40', room: 'R0' });
    expect(asked()).toBe(true);
  });
});
