// Planning models on the small example (data.js): the rule groups and their order, adding, editing and
// deleting rules through the record dialog, Hard/Soft moves and importance, the course intake fields,
// older backups, and the planning cycle.
import { beforeAll, describe, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { click, one, sortedNames } from '../test/dom.ts';
import type { Workspace } from '../../../shared/workspace';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('./app.ts');
let planning: typeof import('./planning.ts');
let workspace: typeof import('./workspace.ts');
let counts: { hard: number; soft: number };
beforeAll(async () => {
  app = await boot('small');
  core = await import('./app.ts');
  planning = await import('./planning.ts');
  workspace = await import('./workspace.ts');
  counts = { hard: planning.planningRuleExamples.hardConstraints.length, soft: planning.planningRuleExamples.softConstraints.length };
});

/** Clicks a [data-action] button like those the Rules page draws, which opens the record dialog. */
function recordAction(action: string, key: string, index?: number) {
  const button = document.createElement('button');
  Object.assign(button.dataset, { action, key, ...(index === undefined ? {} : { index: String(index) }) });
  document.body.append(button);
  button.click();
  button.remove();
}
function fill(values: Record<string, string>) {
  const form = one<HTMLFormElement>('#edit-form');
  for (const [name, value] of Object.entries(values)) (form.elements.namedItem(name) as HTMLInputElement).value = value;
  fireEvent.submit(form);
}

describe('rules', () => {
  test('start with the planning examples: hard ones by name, soft ones by importance', () => {
    app.route('rules');
    const hard = planning.constraintGroupModel('hardConstraints');
    const soft = planning.constraintGroupModel('softConstraints');
    expect(hard.count).toBe(counts.hard);
    expect(soft.rules).toHaveLength(counts.soft);
    expect(hard.rules.some((r) => r.name.includes('Registration & Add/Drop schedule freeze'))).toBe(true);
    const importance = soft.rules.map((r) => r.importance ?? 0);
    expect(importance).toEqual([...importance].sort((a, b) => b - a));
    const names = hard.rules.map((r) => r.name);
    expect(names).toEqual(sortedNames(names));
  });

  test('a rule is added, saved and undone; an edit keeps markup as text; a delete undoes', () => {
    recordAction('add', 'softConstraints');
    fill({ name: 'Example preference', scope: 'Example course', requirement: 'Use a preferred room when feasible.', importance: '50' });
    expect(core.data.softConstraints).toHaveLength(counts.soft + 1);
    expect(JSON.parse(localStorage.getItem(core.STORAGE_KEY)!).softConstraints).toHaveLength(counts.soft + 1);
    expect(planning.constraintGroupModel('softConstraints').count).toBe(counts.soft + 1);
    click('#undo');
    expect(core.data.softConstraints).toHaveLength(counts.soft);
    recordAction('edit', 'hardConstraints', 0);
    fill({ requirement: 'Test revision <script>bad</script>' });
    expect(core.data.hardConstraints[0].requirement).toBe('Test revision <script>bad</script>');
    click('#undo');
    recordAction('delete', 'softConstraints', 0);
    expect(core.data.softConstraints).toHaveLength(counts.soft - 1);
    click('#undo');
    expect(core.data.softConstraints).toHaveLength(counts.soft);
  });

  test('Hard ⇄ Soft keeps the importance, a whole number from 0 to 100, and undoes', () => {
    expect(planning.moveConstraint('hardConstraints', 0)).toBe(counts.soft);
    expect(core.data.softConstraints.at(-1)!.importance).toBe(50);
    expect(planning.setConstraintImportance(counts.soft, '101')).toBe(false);
    expect(planning.setConstraintImportance(counts.soft, '0')).toBe(true);
    expect(planning.moveConstraint('softConstraints', core.data.softConstraints.length - 1)).toBe(counts.hard - 1);
    expect((core.data.hardConstraints.at(-1) as { importance?: number }).importance).toBe(0);
    for (let i = 0; i < 3; i++) click('#undo');
    expect(core.data.hardConstraints).toHaveLength(counts.hard);
    expect(planning.relationshipTableModel('standardRules').rows).toHaveLength(core.data.standardRules.length);
  });
});

describe('course intake fields', () => {
  test('the register has 19 fields and the catalogue ECTS; a new course has no planned sections', () => {
    app.route('courses');
    expect(planning.intakeRegisterModel().columns).toHaveLength(20);
    core.edit('courses');
    expect(one<HTMLInputElement>('#edit-form [name="plannedSections"]').value).toBe('');
    click('#cancel');
  });

  test('decimal credits save and import; an unknown capacity stays blank; a negative count is refused', () => {
    core.edit('courses', 0);
    fill({ credits: '2.5', plannedSections: '2', classRequirements: 'Computer classroom', notes: 'Faculty input' });
    expect(core.data.courses[0].credits).toBe(2.5);
    expect(core.data.courses[0].capacity).toBe('');
    expect(workspace.validateImport(core.clone(core.data)).courses[0].credits).toBe(2.5);
    const bad = core.clone(core.data) as unknown as Record<string, any>;
    bad.courses[0].plannedSections = -1;
    expect(() => workspace.validateImport(bad as Workspace)).toThrow();
  });

  test('an older backup gains the rules and blank intake fields; an empty rule group stays empty', () => {
    const before = JSON.stringify(core.data);
    const upgraded = workspace.validateImport(olderBackup(core.clone(core.data)));
    expect(upgraded.hardConstraints).toHaveLength(counts.hard);
    expect(upgraded.courses[0].credits).toBe('');
    expect(JSON.stringify(core.data)).toBe(before);
    expect(workspace.validateImport({ ...core.clone(core.data), softConstraints: [] }).softConstraints).toHaveLength(0);
    expect(() => workspace.validateImport({ ...core.clone(core.data), hardConstraints: {} } as unknown as Workspace)).toThrow();
  });
});

test('the planning cycle has six stages, faculty review among them', () => {
  expect(planning.planningStages).toHaveLength(6);
  expect(planning.planningStages.some(([title]) => title === 'rules.facultyReview2Weeks')).toBe(true);
});

/** A backup from before the rule lists and the intake fields. */
function olderBackup(workspace: Workspace): Workspace {
  const old = workspace as unknown as Record<string, any>;
  delete old.hardConstraints;
  delete old.softConstraints;
  for (const course of old.courses) for (const spec of planning.intakeFields) delete course[spec.key];
  return old as Workspace;
}
