// Functions of workspace modules that load after the one calling them. Imports only go to earlier
// modules (src/core/index.ts keeps the old script order), so later ones are reached through
// window, where every module puts its names (expose.ts). This gives those calls their types.
import type { Instructor, RecordKey, StaffRole, Workspace } from '../../../shared/workspace';
import type { FormRecord } from './app.ts';
import type { Session } from './workspace.ts';

/** Who leads a session's teaching team and how strictly their clashes are checked. */
interface StaffedSession { course?: string; kind?: string; staffPolicy?: string; sourceType?: string }
/** Whether the sections of an academic block leave every student a clash-free combination. */
export interface CohortCheck {
  feasible: boolean;
  validPathsCount: number;
  coursesChecked: string[];
  bottleneckCourses: string[];
  /** The search stopped before it could decide. */
  undecided?: boolean;
}

interface Later {
  // workspace.ts
  checkpoint(): void;
  readForm(form: HTMLFormElement, key: RecordKey): FormRecord;
  recordIdentity(key: RecordKey, record: FormRecord): string | undefined;
  renameReferences(key: RecordKey, old: FormRecord, next: FormRecord, parent?: number): void;
  deletionBlock(key: RecordKey, index: number, parent?: number): string;
  validateRecordFields(record: FormRecord, key: RecordKey, index?: number, parent?: number): string;
  validateTeachingPlacement(record: FormRecord, key: RecordKey): string;
  // occupancy.ts
  windowValid(start: string | undefined, end: string | undefined): boolean;
  // edits.ts
  /** Tries a change on a copy; asks before it adds a hard conflict, and runs `yes` when nothing speaks against it. */
  askFirst(change: () => void, yes: () => void, renamed: boolean): boolean;
  // staff.ts
  staffRole(person: Instructor): StaffRole;
  leadConflictsChecked(session: StaffedSession): boolean;
  leadPairConflictsChecked(a: StaffedSession, b: StaffedSession): boolean;
  normalizeStaffData(workspace: Workspace): Workspace;
  sharedStaff(a: Session, b: Session): string[];
  validateStaffRecord(record: FormRecord, key: RecordKey, index?: number, parent?: number): string;
  // planning.ts
  normalizePlanningData(workspace: Workspace): Workspace;
  checkBlockCohortFeasibility(workspace: Workspace, tokens: string[]): CohortCheck;
  validatePlanningRecord(record: FormRecord, key: RecordKey): string;
}

export const later = window as unknown as Later;
