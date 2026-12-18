// Teaching staff models on the small example (data.js): roles, windows, a person's schedule, the staff
// heatmap and finder, assistant assignments and their checks in the record dialog, rename and delete guards,
// cross-role conflicts, assistant availability, older exports, and the assistant examples.
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { click, one } from '../test/dom.ts';
import type { Workspace } from '../../../shared/workspace';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('./app.ts');
let staff: typeof import('./staff.ts');
let workspace: typeof import('./workspace.ts');
beforeAll(async () => {
  app = await boot('small');
  core = await import('./app.ts');
  staff = await import('./staff.ts');
  workspace = await import('./workspace.ts');
});
beforeEach(() => core.setData(core.clone(window.EXAMPLE_DATA)));

const DENIZ = 'deniz.kaya@example.com';
const person = (email: string) => core.data.instructors.find((p) => p.email === email)!;
const view = (changes: Record<string, unknown> = {}) =>
  Object.assign(staff.staffViewDefaults(), { day: 'MONDAY', start: '09:30', end: '10:30' }, changes);
const issues = (title: string) => staff.scheduleIssues().some((i) => i.title === title);

describe('roles and schedules', () => {
  test('the example has two teaching and two learning assistants; Deniz assists on Monday morning', () => {
    const count = (role: string) => core.data.instructors.filter((p) => staff.staffRole(p) === role).length;
    expect(count('Teaching Assistant')).toBe(2);
    expect(count('Learning Assistant')).toBe(2);
    expect(staff.staffWindow(person(DENIZ), 'MONDAY', '09:30', '10:30').busy).toBe(true);
    expect(staff.staffWindow(person(DENIZ), 'MONDAY', '11:20', '12:20').free).toBe(true);
  });

  test("a person's schedule includes what they assist; an unknown address has none", () => {
    const schedule = staff.staffScheduleModel(DENIZ)!;
    expect(staff.staffName(schedule.person)).toBe('Deniz Kaya');
    expect(schedule.assigned.some((s) => s.assignment === 'Teaching Assistant' && s.classroom === 'TH-101')).toBe(true);
    expect(staff.staffScheduleModel('not-found')).toBeNull();
    expect(workspace.allSessions().some((s) => s.name === 'CS101.01' && staff.sessionStaff(s).some((p) => staff.staffName(p) === 'Deniz Kaya'))).toBe(true);
  });

  test('the heatmap inspector lists everyone; the finder filters by role and status, and refuses a backwards window', () => {
    const inspector = staff.staffHeatmapModel(view({ slot: { day: 'MONDAY', start: '09:30', end: '10:30' } })).inspector!;
    expect(inspector.people).toHaveLength(13);
    expect(inspector.people.filter((p) => p.style === 'occupied')).toHaveLength(3);
    expect(staff.staffFinderModel(view()).rows[0].href.startsWith('#instructors/schedule/')).toBe(true);
    const assistants = { roles: ['Teaching Assistant', 'Learning Assistant'] };
    expect(staff.staffFinderModel(view(assistants)).rows).toHaveLength(4);
    expect(staff.staffFinderModel(view({ ...assistants, status: 'busy' })).rows).toHaveLength(2);
    expect(staff.staffFinderModel(view({ ...assistants, start: '10:30', end: '09:30' })).valid).toBe(false);
  });
});

describe('assistant assignments', () => {
  test('are optional and limited to assistants of that role', () => {
    app.route('courses/edit/0');
    core.edit('sections', 0, 0);
    const assistant = (one<HTMLFormElement>('#edit-form').elements.namedItem('teachingAssistant')) as HTMLSelectElement;
    expect(assistant.required).toBe(false);
    expect(assistant.textContent).toContain('Deniz Kaya');
    expect(assistant.options).toHaveLength(3);
    click('#cancel');
    const section = core.data.courses[0].sections[0];
    expect(core.validate({ ...section, teachingAssistant: '', learningAssistant: '' }, 'sections')).toBe('');
    expect(core.validate({ ...section, teachingAssistant: 'mert.demir@example.com' }, 'sections')).toBeTruthy();
    expect(core.validate({ ...section, instructor: 'Deniz Kaya' }, 'sections')).toContain('one assignment');
  });

  test('keep an assistant from being deleted, follow a new address, and block a change of role', () => {
    const index = core.data.instructors.findIndex((p) => p.email === DENIZ);
    expect(workspace.deletionBlock('instructors', index)).toContain('used');
    core.edit('instructors', index);
    (one<HTMLFormElement>('#edit-form').elements.namedItem('email') as HTMLInputElement).value = 'deniz.new@example.com';
    fireEvent.submit(one('#edit-form'));
    expect(core.data.courses[0].sections[0].teachingAssistant).toBe('deniz.new@example.com');
    expect(core.validate({ ...core.data.instructors[index], role: 'Instructor' }, 'instructors', index)).toContain('Remove');
    click('#undo');
    expect(core.data.courses[0].sections[0].teachingAssistant).toBe(DENIZ);
  });

  test('an assistant teaching twice at once is a conflict, and rules out every room for the class', () => {
    Object.assign(core.data.courses[1].sections[0], { day: 'MONDAY', start: '09:30', end: '11:20', teachingAssistant: DENIZ });
    expect(staff.staffWindow(person(DENIZ), 'MONDAY', '09:30', '10:30').collision).toBe(true);
    expect(issues('Teaching staff overlap')).toBe(true);
    const cs101 = workspace.allSessions().find((s) => s.name === 'CS101.01')!;
    expect(staff.roomCandidates(cs101, '', 70).filter((c) => !c.reasons.length)).toHaveLength(0);
  });

  test("an assistant's unavailable hours are a finding", () => {
    person('mert.demir@example.com').availability = { '0-9': 'Unavailable' };
    expect(staff.staffWindow(person('mert.demir@example.com'), 'MONDAY', '09:30', '10:30').blocked).toBe(true);
    expect(issues('Assistant unavailable')).toBe(true);
  });
});

describe('older exports and the assistant examples', () => {
  test('an export without roles or assistants imports as instructors, and leaves the workspace alone', () => {
    const before = JSON.stringify(staff.normalizeStaffData(core.clone(core.data)));
    const legacy = core.clone(core.data) as unknown as Record<string, any>;
    legacy.instructors.forEach((p: Record<string, unknown>) => delete p.role);
    for (const course of legacy.courses) {
      for (const s of [...course.sections, ...course.labs]) {
        delete s.teachingAssistant;
        delete s.learningAssistant;
      }
    }
    const upgraded = workspace.validateImport(legacy as Workspace);
    expect(upgraded.instructors.every((p) => p.role === 'Instructor')).toBe(true);
    expect(upgraded.courses[0].sections[0].teachingAssistant).toBe('');
    expect(JSON.stringify(core.data)).toBe(before);
  });

  test('the assistant examples can be added to a workspace without them, and undone', () => {
    core.data.instructors = core.data.instructors.filter((p) => staff.staffRole(p) === 'Instructor');
    for (const course of core.data.courses) {
      for (const s of [...course.sections, ...course.labs]) Object.assign(s, { teachingAssistant: '', learningAssistant: '' });
    }
    staff.addAssistantExamples();
    expect(core.data.instructors).toHaveLength(13);
    click('#undo');
    expect(core.data.instructors).toHaveLength(9);
    expect(workspace.validateImport(core.clone(window.EXAMPLE_DATA)).instructors).toHaveLength(13);
  });
});
