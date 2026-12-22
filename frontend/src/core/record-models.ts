import type { Meeting, RecordKey } from '../../../shared/workspace.ts';
import type { FieldType } from './app.ts';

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
  /** Shown under "More details". */
  more?: boolean;
}

/** The Add / Edit dialog of a record (recordDialogModel). */
export interface RecordDialogModel {
  key: RecordKey;
  index: number | undefined;
  parent: number | undefined;
  adding: boolean;
  title: MessageKey;
  hint: MessageKey | null;
  fields: RecordField[];
  /** A section's or lab's extra weekly meetings. */
  meetings?: { list: Partial<Meeting>[]; days: readonly string[]; rooms: readonly string[] };
}








