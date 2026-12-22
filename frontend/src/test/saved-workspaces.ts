// Workspaces an earlier visit left in the browser, built from the example data, for the restore
// tests (src/core/*.restore.test.ts). Each of those runs in its own page, as a reload would.
import type { Workspace } from '../../../shared/workspace';

/** A save from this version, with CS202 switched off. */
export function recentSave(example: Workspace): Workspace {
  example.courses.find((c) => c.code === 'CS202')!.scheduleStatus = 'Off';
  return example;
}
