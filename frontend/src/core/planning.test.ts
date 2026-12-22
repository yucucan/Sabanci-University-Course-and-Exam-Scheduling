// Planning fields on the small example (data.js): the course intake fields and older backups.
import { beforeAll, describe, expect, test } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { boot } from '../test/boot.ts';
import { one } from '../test/dom.ts';
import type { Workspace } from '../../../shared/workspace';

let core: typeof import('./app.ts');
let planning: typeof import('./planning.ts');
let workspace: typeof import('./workspace.ts');
let counts: { hard: number };
beforeAll(async () => {
  await boot('small');
  core = await import('./app.ts');
  planning = await import('./planning.ts');
  workspace = await import('./workspace.ts');
  counts = { hard: planning.planningRuleExamples.hardConstraints.length };
});

function fill(values: Record<string, string>) {
  const form = one<HTMLFormElement>('#edit-form');
  for (const [name, value] of Object.entries(values)) (form.elements.namedItem(name) as HTMLInputElement).value = value;
  fireEvent.submit(form);
}

describe('course intake fields', () => {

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

/** A backup from before the rule lists and the intake fields. */
function olderBackup(workspace: Workspace): Workspace {
  const old = workspace as unknown as Record<string, any>;
  delete old.hardConstraints;
  delete old.softConstraints;
  for (const course of old.courses) for (const spec of planning.intakeFields) delete course[spec.key];
  return old as Workspace;
}
