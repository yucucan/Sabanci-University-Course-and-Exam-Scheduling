// A course's On/Off switch for this semester's schedule: what leaves the live plan and what is kept, the
// filter, the timetable and Room comparison, integrity guards, the details form, an all-off plan, and the
// CSV import picker on the Courses page.
import { beforeAll, describe, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { all, change, click, one } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let workspace: typeof import('../core/workspace.ts');
let staff: typeof import('../core/staff.ts');
let occupancy: typeof import('../core/occupancy.ts');
let proposal: typeof import('../core/proposal.ts');
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  workspace = await import('../core/workspace.ts');
  staff = await import('../core/staff.ts');
  occupancy = await import('../core/occupancy.ts');
  proposal = await import('../core/proposal.ts');
});

const snapshot = () => JSON.stringify(core.data);
const course = (code: string) => core.data.courses.find((c) => c.code === code)!;
const rows = () => all('.data-table[data-key="courses"] tbody tr').filter((row) => !row.hidden);
const toggle = (index: number) => one(`[data-course-schedule="${index}"]`);

describe('switching CS202 off', () => {
  let before: string;
  let index: number;
  let assignments: string;
  let hours: number;
  beforeAll(() => {
    before = snapshot();
    index = core.data.courses.findIndex((c) => c.code === 'CS202');
    assignments = JSON.stringify([course('CS202').sections, course('CS202').labs]);
    hours = staff.occupiedMinutes(staff.sessionsForStaff(core.data.instructors[0], true));
    proposal.resetViewFilters('courses');
    app.route('courses');
    toggle(index).click();
  });

  test('takes its classes out of the plan but keeps their assignments, and saves', () => {
    expect(course('CS202').scheduleStatus).toBe('Off');
    expect(toggle(index).getAttribute('aria-checked')).toBe('false');
    expect(rows()).toHaveLength(40);
    expect(workspace.allSessions()).toHaveLength(11);
    expect(workspace.allSessions({ includeDisabled: true })).toHaveLength(13);
    expect(JSON.stringify([course('CS202').sections, course('CS202').labs])).toBe(assignments);
    expect(staff.occupiedMinutes(staff.sessionsForStaff(core.data.instructors[0], true))).toBeLessThan(hours);
    expect(occupancy.roomWindow(core.data.classrooms.find((r) => r.code === 'DEMO-PC1')!, 'FRIDAY', '16:40', '18:30').free).toBe(true);
    expect(staff.staffWindow(core.data.instructors[6], 'FRIDAY', '16:40', '18:30').free).toBe(true);
    expect(JSON.parse(localStorage.getItem(core.STORAGE_KEY)!).courses.find((c: { code: string }) => c.code === 'CS202').scheduleStatus).toBe('Off');
    expect(workspace.validateImport(core.clone(core.data)).courses.find((c) => c.code === 'CS202')!.scheduleStatus).toBe('Off');
    const bad = core.clone(core.data);
    (bad.courses[0] as { scheduleStatus: string }).scheduleStatus = 'Maybe';
    expect(() => workspace.validateImport(bad)).toThrow();
  });

  test('the schedule filter lists the courses that are on, or off', () => {
    change('#course-schedule-status', 'Off');
    expect(rows()).toHaveLength(1);
    expect(all('[data-intake-index]').filter((el) => !el.hidden)).toHaveLength(1);
    change('#course-schedule-status', 'On');
    expect(rows()).toHaveLength(39);
  });

  test('the timetable and Room comparison leave it out', () => {
    proposal.timetableFilters.course = 'CS202';
    app.route('timetable');
    expect(proposal.timetableFilters.course).toBe('');
    expect(all('.session-card')).toHaveLength(11);
    expect(one('.proposal-calendar').textContent).not.toContain('CS202');
    expect(document.querySelector('#timetable-course option[value="CS202"]')).toBeNull();
    app.route('planning/session');
    expect([...one<HTMLSelectElement>('#planning-session').options].every((o) => !o.textContent!.includes('CS202'))).toBe(true);
  });

  test('integrity guards still see its assignments; its problems are not findings', () => {
    expect(workspace.deletionBlock('classrooms', core.data.classrooms.findIndex((r) => r.code === 'DEMO-PC1'))).toContain('used');
    course('CS201').scheduleStatus = 'Off';
    expect(core.validate({ ...core.data.instructors[6], role: 'Instructor' }, 'instructors', 6)).toContain('assignments');
    course('CS201').scheduleStatus = 'On';
    const off = course('CS202');
    off.distributions[0].percentage = 10;
    off.sections[0].demand = 99999;
    off.labs[0].day = '';
    expect(staff.scheduleIssues().some((issue) => issue.courseIndex === index)).toBe(false);
  });

  test('Undo, or switching it on again, restores the plan', () => {
    click('#undo');
    expect(snapshot()).toBe(before);
    proposal.resetViewFilters('courses');
    app.route('courses');
    toggle(index).click();
    toggle(index).click();
    expect(snapshot()).toBe(before);
    expect(workspace.allSessions()).toHaveLength(13);
  });

  test('the details form switches it too', () => {
    app.route('courses/edit/' + index);
    (one<HTMLFormElement>('#detail-form').elements.namedItem('scheduleStatus') as HTMLSelectElement).value = 'Off';
    fireEvent.submit(one('#detail-form'));
    expect(course('CS202').scheduleStatus).toBe('Off');
    click('#undo');
  });
});

test('with every course off, the plan is empty and has no findings', () => {
  const before = snapshot();
  core.data.courses.forEach((c) => (c.scheduleStatus = 'Off'));
  app.route('timetable');
  expect(all('.session-card')).toHaveLength(0);
  expect(all('.proposal-empty-slot')).toHaveLength(55);
  app.route('planning');
  expect(all('[data-apply-room]')).toHaveLength(0);
  expect(staff.scheduleIssues()).toHaveLength(0);
  core.setData(JSON.parse(before));
});

test('a course spreadsheet is checked, previewed, applied only on Apply, and undone', async () => {
  proposal.resetViewFilters('courses');
  app.route('courses');
  click('#spreadsheets-btn');
  const input = one<HTMLInputElement>('[data-csv-kind="intake"]');
  const pick = async (text: string) => {
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'intake.csv', size: text.length, text: async () => text }] });
    await (input.onchange as () => Promise<void>)();
  };
  const before = snapshot();
  await pick('Course,Course Title,Capacity\nCS201,Introduction to Computing,no');
  expect(one('#csv-preview').textContent).toMatch(/Row 2.*Capacity must be a number/);
  expect(one<HTMLButtonElement>('#apply-csv').disabled).toBe(true);
  await pick('Course,Course Title,Capacity,Course Notes\r\nCS201,Introduction to Computing,140,"Review, then publish\r\nConfirm with faculty."');
  expect(snapshot()).toBe(before);
  click('#apply-csv');
  expect(course('CS201').capacity).toBe(140);
  expect(course('CS201').notes).toBe('Review, then publish\r\nConfirm with faculty.');
  click('#undo');
  expect(snapshot()).toBe(before);
});
