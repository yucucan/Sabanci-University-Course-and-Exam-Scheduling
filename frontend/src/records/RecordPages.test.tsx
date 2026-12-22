// Record pages: a course's sections and labs (adding them from the catalogue, linked recitations, renames,
// extra meetings), a classroom's availability and form, a course's form, Undo, and unknown records.
import { beforeAll, describe, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { all, click, one } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let workspace: typeof import('../core/workspace.ts');
let occupancy: typeof import('../core/occupancy.ts');
let inspectWorkspace: typeof import('../core/schedule-review.ts').inspectWorkspace;
let scheduleIssues: typeof import('../core/staff.ts').scheduleIssues;
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  workspace = await import('../core/workspace.ts');
  occupancy = await import('../core/occupancy.ts');
  ({ inspectWorkspace } = await import('../core/schedule-review.ts'));
  ({ scheduleIssues } = await import('../core/staff.ts'));
});

const form = (selector = '#edit-form') => one<HTMLFormElement>(selector);
const field = (name: string, selector?: string) => form(selector).elements.namedItem(name) as HTMLInputElement & HTMLSelectElement;
const save = (selector?: string) => form(selector).querySelector<HTMLButtonElement>('[type="submit"]')!.click();
const submit = (selector: string) => fireEvent.submit(one(selector));
const panels = () => all('#main details.panel > summary').map((s) => s.textContent);
const undo = (times = 1) => {
  for (let i = 0; i < times; i++) click('#undo');
};

describe("a course's sections and labs", () => {
  let index: number;
  const sections = () => core.data.courses[index].sections;
  function addSection(name: string) {
    click('[data-key="sections"] [data-action="add"]');
    field('name').value = name;
    field('demand').value = '25';
    save();
  }

  test('a course with no sections links to its page, which opens on them', () => {
    app.route('courses');
    index = core.data.courses.findIndex((course) => course.sections.length === 0);
    const link = one<HTMLAnchorElement>(`[data-key="courses"] tr[data-row-index="${index}"] a.text-link`);
    expect(link.textContent).toBe('Add sections');
    app.route(link.hash);
    const list = one('[data-key="sections"]').closest('details')!;
    expect(list.open).toBe(true);
    expect(list.nextElementSibling).toBe(one('[data-key="labs"]').closest('details'));
  });

  test('sections need unique names, and start unstaffed and unscheduled', () => {
    addSection('Section A');
    addSection('Section B');
    expect(sections()).toHaveLength(2);
    addSection('Section B');
    expect(sections()).toHaveLength(2);
    click('#cancel');
    expect(workspace.validateImport(core.clone(core.data)).courses[index].sections[0].instructor).toBe('');
    expect(workspace.allSessions().filter((s) => s.courseIndex === index && s.kind === 'Section' && !workspace.isScheduled(s))).toHaveLength(2);
  });

  test('a recitation links to a section, which then cannot be deleted; a rename follows into the link', () => {
    click('[data-key="labs"] [data-action="add"]');
    expect([...field('linkedSection').options].map((o) => o.value)).toEqual(['', 'Section A', 'Section B']);
    field('name').value = 'Recitation 1';
    field('activityType').value = 'Recitation';
    field('linkedSection').value = 'Section A';
    field('demand').value = '25';
    save();
    expect(workspace.validateImport(core.clone(core.data)).courses[index].labs[0].linkedSection).toBe('Section A');
    expect(workspace.sessionType(workspace.allSessions().find((s) => s.courseIndex === index && s.name === 'Recitation 1')!)).toBe('Recitation');
    expect(workspace.deletionBlock('sections', 0, index)).toMatch(/used/);
    expect(() => inspectWorkspace(core.clone(core.data), () => {
      core.data.courses[index].labs[0].linkedSection = 'Missing section';
      workspace.validateImport(core.clone(core.data));
    })).toThrow(/linked lecture section/i);
    click('[data-key="sections"] [data-action="edit"][data-index="0"]');
    field('name').value = 'Section A revised';
    save();
    expect(core.data.courses[index].labs[0].linkedSection).toBe('Section A revised');
  });

  test('a recitation at the time of its section is a finding; Undo takes everything back', () => {
    expect(inspectWorkspace(core.clone(core.data), () => {
      const course = core.data.courses[index];
      const time = { day: 'MONDAY' as const, start: '08:40', end: '09:30' };
      Object.assign(course.sections[0], time);
      Object.assign(course.labs[0], time);
      return scheduleIssues().some((issue) => issue.courseIndex === index && issue.title === 'Linked lecture overlap');
    })).toBe(true);
    undo(4);
    expect(sections()).toHaveLength(0);
  });

  test('a section can add a separate meeting, which shows in rooms and on the timetable', () => {
    app.route(`courses/edit/${core.data.courses.findIndex((c) => c.code === 'CS201')}`);
    click('.data-table[data-key="sections"] [data-action="edit"]');
    const section = form();
    expect(section.querySelector('.section-form-hint')!.textContent).toBe('You can assign the instructor, room, and time later.');
    click('#edit-form [data-add-meeting]');
    click('#edit-form [data-add-meeting]');
    expect(section.querySelectorAll('.meeting-fields')).toHaveLength(2);
    section.querySelector<HTMLButtonElement>('.meeting-fields:last-child button')!.click();
    expect(section.querySelectorAll('.meeting-fields')).toHaveLength(1);
    const meeting = (name: string) => section.querySelector<HTMLInputElement>(`[data-meeting-field="${name}"]`)!;
    meeting('day').value = 'TUESDAY';
    meeting('end').value = '09:10';
    submit('#edit-form');
    const cs201a = () => workspace.allSessions().filter((s) => s.name === 'CS201.A');
    expect(cs201a()).toHaveLength(1);
    meeting('end').value = '09:30';
    submit('#edit-form');
    expect(cs201a()).toHaveLength(2);
    expect(new Set(cs201a().map(occupancy.sessionKey)).size).toBe(2);
    const imported = workspace.validateImport(core.clone(core.data)).courses.find((c) => c.code === 'CS201')!;
    expect(imported.sections[0].additionalMeetings![0].end).toBe('09:30');
    const room = core.data.classrooms.find((r) => r.code === 'DEMO-101')!;
    expect(occupancy.roomWindow(room, 'TUESDAY', '08:40', '09:30').sessions.some((s) => s.name === 'CS201.A' && s.meetingIndex === 1)).toBe(true);
    app.route('timetable');
    expect(one('[data-calendar-day="TUESDAY"]').textContent).toContain('CS201.A · Meeting 2');
    undo();
  });
});

describe('an additional meeting that still waits for a time', () => {
  const edit = () => {
    const at = core.data.courses.findIndex((c) => c.code === 'CS201');
    app.route(`courses/edit/${at}`);
    click('.data-table[data-key="sections"] [data-action="edit"]');
    return () => core.data.courses[at].sections[0].additionalMeetings![0];
  };
  const input = (name: string) => form().querySelector<HTMLInputElement>(`[data-meeting-field="${name}"]`)!;

  test('stays unplaced when the section is saved, and is placed once a day is chosen', () => {
    const kept = core.clone(core.data);
    core.data.courses.find((c) => c.code === 'CS201')!.sections[0].additionalMeetings = [{ day: '', start: '', end: '', classroom: '', blocks: 1 }];
    try {
      let meeting = edit();
      expect(input('day').value).toBe('');
      submit('#edit-form');
      expect(meeting()).toMatchObject({ day: '', start: '', end: '', classroom: '', blocks: 1 });
      meeting = edit();
      input('day').value = 'TUESDAY';
      input('start').value = '08:40';
      input('end').value = '09:30';
      input('classroom').value = 'DEMO-101';
      submit('#edit-form');
      expect(meeting()).toMatchObject({ day: 'TUESDAY', start: '08:40', end: '09:30', classroom: 'DEMO-101' });
    } finally {
      core.setData(kept);
    }
  });
});

describe("a classroom's page", () => {
  test('links to its timetable, and shows availability and assignments', () => {
    app.route('classrooms/edit/0');
    expect(one('.room-detail-timetable').getAttribute('href')).toBe(occupancy.roomHref(core.data.classrooms[0].code));
    expect(panels()).toEqual(['Availability Calendar', 'Classroom Assignments']);
  });

  test('availability cycles on a click, says so to screen readers, and undoes', () => {
    const slot = () => one('.calendar button[data-slot="0-8"]');
    expect(slot().textContent).toBe('Available');
    slot().click();
    expect(core.data.classrooms[0].availability!['0-8']).toBe('Preferred');
    expect(slot().className).toBe('preferred');
    expect(slot().getAttribute('aria-label')).toMatch(/Monday .* Preferred$/);
    undo();
    expect(slot().textContent).toBe('Available');
  });

  test('the building list follows the campus, and the capacity has no upper limit', () => {
    const campus = field('campus', '#detail-form').value;
    expect([...field('building', '#detail-form').options].map((o) => o.value))
      .toEqual(core.data.buildings.filter((b) => b.campus === campus).map((b) => b.name));
    field('capacity', '#detail-form').value = '12347';
    expect(field('capacity', '#detail-form').getAttribute('max')).toBeNull();
    submit('#detail-form');
    expect(core.data.classrooms[0].capacity).toBe(12347);
    undo();
  });
});

describe("a course's page", () => {
  test('lists sections and labs before the form, and distributions after it', () => {
    app.route('courses/edit/0');
    expect(panels()).toEqual(['Sections', 'Labs and recitations', 'Percentage Distribution of the Course by the Terms']);
    expect(one('[data-key="labs"]').compareDocumentPosition(one('#detail-form')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const add = one('[data-action="add"][data-key="sections"]');
    expect(add.textContent).toBe('+ Add section');
    expect(add.dataset.parent).toBe('0');
    expect(one('.course-schedule-hint').textContent).toMatch(/In this semester’s schedule: On\./);
    const lead = document.querySelector('[data-key="sections"] tbody a.text-link');
    if (lead) expect(lead.getAttribute('href')).toMatch(/^#instructors\/schedule\//);
  });

  test('saves its form, imports the value, and Undo puts the earlier value back in the form', () => {
    field('capacity', '#detail-form').value = '11113';
    submit('#detail-form');
    expect(core.data.courses[0].capacity).toBe(11113);
    expect(workspace.validateImport(core.clone(core.data)).courses[0].capacity).toBe(11113);
    undo();
    expect(field('capacity', '#detail-form').value).toBe(String(core.data.courses[0].capacity));
  });

  test('names the tab after the course; an unknown record says so', () => {
    app.route('classrooms/edit/0');
    app.route('courses/edit/0');
    expect(document.title).toBe(`Defterdar · ${core.data.courses[0].code} · ${core.data.courses[0].name}`);
    app.route('courses/edit/99999');
    expect(one('h1').textContent).toBe('Record not found');
  });
});
