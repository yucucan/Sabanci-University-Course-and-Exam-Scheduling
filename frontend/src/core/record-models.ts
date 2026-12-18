import type { ExamRoomDetail, Meeting, RecordKey } from '../../../shared/workspace.ts';
import type { FieldType } from './app.ts';
import type { RecordTableView } from '../RecordTable.tsx';
import type { MessageKey } from '../i18n.ts';

// The shapes of the record models in records.ts, as the
// record pages and the record dialog read them.

export interface Choice {
  value: string;
  label: string;
}

/** A field of a record form (recordFieldsModel): its schema, current value and choices. */
export interface RecordField {
  key: string;
  label: MessageKey;
  type: FieldType;
  required: boolean;
  /** A list of values for a multiple select, otherwise the text of the value. */
  value: string | string[];
  multiple?: boolean;
  /** The label of the empty choice of an optional select; null when there is none. */
  empty?: MessageKey | null;
  options?: Choice[];
  /** The field whose value picks this list's choices (Building by campus, Department by faculty). */
  dependsOn?: string;
  choicesBy?: Record<string, string[]>;
  min?: number;
  max?: number;
  step?: number | 'any';
}

/** The Add / Edit dialog of a record (recordDialogModel). */
export interface RecordDialogModel {
  key: RecordKey;
  index: number | undefined;
  parent: number | undefined;
  adding: boolean;
  title: MessageKey;
  hint: { className: string; text: MessageKey } | null;
  fields: RecordField[];
  /** A section's or lab's extra weekly meetings. */
  meetings?: { list: Partial<Meeting>[]; days: readonly string[]; rooms: readonly string[] };
  /** An exam's extra rooms, with a proctor and surname range for each. */
  examRooms?: { rooms: string[]; extra: string[]; details: ExamRoomDetail[]; staff: { email: string; name: string }[] };
  /** Constraints link teaching staff through a picker. */
  staffPicker: boolean;
}

/** One teaching block of a staff member's or classroom's week (availabilityModel). */
export interface AvailabilityRow {
  label: string;
  cells: { day: string; slot: string; state: string }[];
}

interface RecordPageBase {
  index: number;
  missing: false;
  listTitle: MessageKey;
  title: string;
  description: MessageKey;
  fields: RecordField[];
  version: string;
}
export interface CoursePage extends RecordPageBase {
  key: 'courses';
  enabled: boolean;
  children: Record<'sections' | 'labs' | 'distributions', RecordTableView>;
}
export interface StaffPage extends RecordPageBase {
  key: 'instructors';
  href: string;
  availability: AvailabilityRow[];
  assignments: { name: string; courseIndex: number; role: string; time: string; classroom: string }[];
  constraints: { key: 'hardConstraints' | 'softConstraints'; index: number; name: string; hard: boolean }[];
}
export interface RoomPage extends RecordPageBase {
  key: 'classrooms';
  href: string;
  availability: AvailabilityRow[];
  assignments: { name: string; instructor: string; classroom: string; demand: number | string }[];
}
/** A record page (recordPageModel): a course, a staff member, a classroom, or none at that index. */
export type RecordPageModel = { key: string; index: number; missing: true } | CoursePage | StaffPage | RoomPage;
