// Teaching staff models on the small example (data.js): roles, windows, assistant assignments and their checks in the record dialog, rename and delete guards,
// cross-role conflicts, assistant availability, and older exports.
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { click, one } from '../test/dom.ts';
import type { Workspace } from '../../../shared/workspace';

let core: typeof import('./app.ts');
let staff: typeof import('./staff.ts');
let workspace: typeof import('./workspace.ts');
beforeAll(async () => {
  await boot('small');
  core = await import('./app.ts');
  staff = await import('./staff.ts');
  workspace = await import('./workspace.ts');
});
beforeEach(() => core.setData(core.clone(window.EXAMPLE_DATA)));

const DENIZ = 'deniz.kaya@example.com';
const person = (email: string) => core.data.instructors.find((p) => p.email === email)!;
const issues = (title: string) => staff.scheduleIssues().some((i) => i.title === title);

describe('roles and schedules', () => {
  test('the example has two teaching and two learning assistants; Deniz assists on Monday morning', () => {
    const count = (role: string) => core.data.instructors.filter((p) => staff.staffRole(p) === role).length;
    expect(count('Teaching Assistant')).toBe(2);
    expect(count('Learning Assistant')).toBe(2);
    expect(staff.staffWindow(person(DENIZ), 'MONDAY', '09:30', '10:30').busy).toBe(true);
    expect(staff.staffWindow(person(DENIZ), 'MONDAY', '11:20', '12:20').free).toBe(true);
  });
});

describe('assistant assignments', () => {
  test('are optional and limited to assistants of that role', () => {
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
    workspace.undoLocally();
    expect(core.data.courses[0].sections[0].teachingAssistant).toBe(DENIZ);
  });

  test('an assistant teaching twice at once is a conflict', () => {
    Object.assign(core.data.courses[1].sections[0], { day: 'MONDAY', start: '09:30', end: '11:20', teachingAssistant: DENIZ });
    expect(staff.staffWindow(person(DENIZ), 'MONDAY', '09:30', '10:30').collision).toBe(true);
    expect(issues('Teaching staff overlap')).toBe(true);
  });

  test("an assistant's unavailable hours are a finding", () => {
    person('mert.demir@example.com').availability = { '0-9': 'Unavailable' };
    expect(staff.staffWindow(person('mert.demir@example.com'), 'MONDAY', '09:30', '10:30').blocked).toBe(true);
    expect(issues('Assistant unavailable')).toBe(true);
  });
});

describe('older exports', () => {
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
});
