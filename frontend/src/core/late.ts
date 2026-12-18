// Functions of workspace modules that load after the one calling them. Imports only go to earlier
// modules (src/core/index.js keeps the old script order), so later ones are reached through
// window, where every module puts its names (expose.ts). This gives those calls their types.
import type { Instructor, RecordKey, StaffRole, Workspace } from '../../../shared/workspace';
import type { FormRecord } from './app.ts';

interface Later {
  // workspace.js
  checkpoint(): void;
  readForm(form: HTMLFormElement, key: RecordKey): FormRecord;
  recordIdentity(key: RecordKey, record: FormRecord): string | undefined;
  renameReferences(key: RecordKey, old: FormRecord, next: FormRecord, parent?: number): void;
  deletionBlock(key: RecordKey, index: number, parent?: number): string;
  validateRecordFields(record: FormRecord, key: RecordKey, index?: number, parent?: number): string;
  validateTeachingPlacement(record: FormRecord, key: RecordKey): string;
  // staff.js
  staffRole(person: Instructor): StaffRole;
  validateStaffRecord(record: FormRecord, key: RecordKey, index?: number, parent?: number): string;
  // planning.js
  normalizePlanningData(workspace: Workspace): void;
  validatePlanningRecord(record: FormRecord, key: RecordKey): string;
}

export const later = window as unknown as Later;
