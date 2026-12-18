// Workspaces an earlier visit left in the browser, built from the example data, for the restore and
// upgrade tests (src/core/*.restore.test.ts). Each of those runs in its own page, as a reload would.
import type { Workspace } from '../../../shared/workspace';

type Loose = Record<string, any>;

/** A save from this version, with CS202 switched off. */
export function recentSave(example: Workspace): Workspace {
  example.courses.find((c) => c.code === 'CS202')!.scheduleStatus = 'Off';
  return example;
}

/** A save from the earliest version: no rule lists, no On/Off switches, no rule importance. */
export function earliestSave(example: Workspace): Loose {
  const legacy = JSON.parse(JSON.stringify(example)) as Loose;
  delete legacy.hardConstraints;
  delete legacy.softConstraints;
  for (const course of legacy.courses) delete course.scheduleStatus;
  for (const rule of [...legacy.standardRules, ...legacy.orderRules]) {
    delete rule.enforcement;
    delete rule.importance;
  }
  legacy.courses[0].notes = 'Earlier browser data';
  return legacy;
}

/** A save of the earlier full catalogue (346 courses), with faculty edits to keep and a rule on an archived course. */
export function fullCatalogueSave(example: Workspace): Workspace {
  const cs201 = example.courses.find((c) => c.code === 'CS201')!;
  cs201.scheduleStatus = 'Off';
  cs201.notes = 'Retained faculty edits';
  const archived = ['ME480', 'ME481', 'CS408', 'CS301', ...Array.from({ length: 302 }, (_, i) => 'ARCHIVE' + i)];
  for (const code of archived) {
    example.courses.push({ code, name: 'Test-only archived catalogue record', department: 'CS', patterns: '', sections: [], labs: [], distributions: [] } as unknown as Workspace['courses'][number]);
  }
  const old = example.courses.find((c) => c.code === 'CS408')!;
  const current = example.courses.find((c) => c.code === 'CS202')!;
  old.sections = current.sections.map((s) => ({ ...s, name: s.name.replace('CS202', 'CS408') }));
  old.labs = current.labs.map((s) => ({ ...s, name: s.name.replace('CS202', 'CS408') }));
  example.orderRules.push({ name: 'Archived course relationship', before: 'CS408.A', after: 'CS408.L-A', enforcement: 'Hard', importance: 50 });
  return example;
}
