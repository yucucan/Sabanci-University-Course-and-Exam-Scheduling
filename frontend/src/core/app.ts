// The workspace store: the data (saved in this browser), the record fields and their checks, and
// render(), which the rest of the app hooks into. No server is needed; shared semesters
// (shared.js) save through workspaceHooks instead.
import type { CourseTableKey, RecordKey, TableKey, WeekDay, Workspace } from '../../../shared/workspace';
import { expose } from './expose.ts';
import { later } from './late.ts';

/** A record as the dialog, the forms and the checks handle it: the fields of any table. */
export type FormRecord = Record<string, any>;

export type FieldType = 'text' | 'number' | 'select' | 'time' | 'date' | 'email' | 'textarea';

/** One field of a record dialog. `options` names a list (see options()) or gives the choices. */
export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  options: string | readonly string[] | null;
  optional?: boolean;
  multiple?: boolean;
  emptyLabel?: string;
  default?: string | number;
  min?: number;
  max?: number;
  step?: 'any';
}

/** The record a dialog edits: a table, and the row (none for Add) and course for course tables. */
export interface EditTarget {
  key: RecordKey;
  index?: number;
  parent?: number;
}

const STORAGE_KEY = 'defterdar-proposal-v2';
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
let data: Workspace = clone(window.EXAMPLE_DATA);
// A saved workspace keeps every table of the example; workbook inputs (modelInputs) are an object, not a table.
function savedWorkspaceFits(saved: unknown, example: Workspace): saved is Workspace {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
  const table = saved as Record<string, unknown>;
  return Object.entries(example).every(([k, value]) =>
    Array.isArray(value)
      ? Array.isArray(table[k])
      : table[k] === undefined || (table[k] !== null && typeof table[k] === 'object' && !Array.isArray(table[k])),
  );
}
try {
  const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) as string);
  if (savedWorkspaceFits(saved, data)) data = saved;
} catch (_) {}

const main = document.querySelector<HTMLElement>('#main')!;
const dialog = document.querySelector<HTMLDialogElement>('#editor')!;
const esc = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// Search ignores case and accents (Turkish dotless i included).
const foldSearch = (value: unknown): string =>
  String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLowerCase();
const days: WeekDay[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const courseIsEnabled = (course: { scheduleStatus?: string }): boolean => course.scheduleStatus !== 'Off';
const field = (key: string, label: string, type: FieldType = 'text', options: FieldSpec['options'] = null): FieldSpec => ({ key, label, type, options });
const f = field;
const sessionDays = days.map((d) => d.toUpperCase());
// The record dialog's fields per table. planning.js adds the constraint tables, workspace.js and
// staff.js the staff and assistant fields.
const schemas = {
  campuses: [f('name', 'Campus name')],
  buildings: [f('name', 'Building name'), f('campus', 'Campus', 'select', 'campuses')],
  faculties: [f('name', 'Faculty name')],
  departments: [f('name', 'Department name'), f('abbreviation', 'Abbreviation'), f('faculty', 'Faculty', 'select', 'faculties')],
  buildingScores: [f('department', 'Department', 'select', 'departmentCodes'), f('building', 'Building', 'select', 'buildings'), f('score', 'Score', 'number')],
  classroomTypes: [f('name', 'Classroom type')],
  courseTypes: [f('name', 'Course type')],
  timeStructure: [f('day', 'Day', 'select', days), f('start', 'Start time', 'time'), f('end', 'End time', 'time')],
  campusTravel: [f('from', 'From campus', 'select', 'campuses'), f('to', 'To campus', 'select', 'campuses'), f('minutes', 'Minimum minutes', 'number')],
  buildingTravel: [f('from', 'From building', 'select', 'buildings'), f('to', 'To building', 'select', 'buildings'), f('minutes', 'Minimum minutes', 'number')],
  campusBuildingTravel: [f('from', 'From campus', 'select', 'campuses'), f('to', 'To building', 'select', 'buildings'), f('minutes', 'Minimum minutes', 'number')],
  instructors: [
    f('name', 'Name'), f('surname', 'Surname'), f('email', 'Email', 'email'), f('faculty', 'Faculty', 'select', 'faculties'),
    f('department', 'Department', 'select', 'departmentCodes'), f('min', 'Min working hours per day', 'number'), f('max', 'Max working hours per day', 'number'),
  ],
  classrooms: [
    f('code', 'Code'), f('name', 'Name'), f('capacity', 'Capacity', 'number'), f('type', 'Type', 'select', 'classroomTypes'),
    f('campus', 'Campus', 'select', 'campuses'), f('building', 'Building', 'select', 'buildings'), f('gap', 'Minimum minutes between classes', 'number'),
  ],
  courses: [f('code', 'Course code'), f('name', 'Course name'), f('department', 'Department', 'select', 'departmentCodes'), f('patterns', 'Patterns (comma separated)')],
  standardRules: [f('name', 'Rule name'), f('type', 'Rule type', 'select', ['Same Time', 'Different Time', 'Same Day', 'Different Day']), f('elements', 'Course / section elements (comma separated)')],
  orderRules: [f('name', 'Rule name'), f('before', 'Before elements (comma separated)'), f('after', 'After elements (comma separated)')],
  sections: [
    f('name', 'Section name'), f('demand', 'Expected students', 'number'),
    { ...f('instructor', 'Instructor', 'select', 'instructorNames'), optional: true, emptyLabel: 'Unassigned' },
    { ...f('classroom', 'Classroom', 'select', 'classroomCodes'), optional: true, emptyLabel: 'Unassigned' },
    { ...f('day', 'Day', 'select', sessionDays), optional: true, emptyLabel: 'Unassigned' },
    { ...f('start', 'Start time', 'time'), optional: true }, { ...f('end', 'End time', 'time'), optional: true },
  ],
  labs: [
    f('name', 'Lab / recitation name'),
    { ...f('activityType', 'Activity type', 'select', ['Lab', 'Recitation']), optional: true, default: 'Lab', emptyLabel: 'Use default (Lab)' },
    { ...f('linkedSection', 'Linked lecture section', 'select', 'courseSections'), optional: true, emptyLabel: 'Entire course' },
    { ...f('instructor', 'Instructor', 'select', 'instructorNames'), optional: true, emptyLabel: 'Unassigned' },
    { ...f('classroom', 'Classroom', 'select', 'classroomCodes'), optional: true, emptyLabel: 'Unassigned' },
    f('demand', 'Expected students', 'number'), f('scheduleType', 'Schedule type', 'select', ['Weekly', 'Biweekly']),
    { ...f('pattern', 'Pattern'), optional: true },
    { ...f('day', 'Day', 'select', sessionDays), optional: true, emptyLabel: 'Unassigned' },
    { ...f('start', 'Start time', 'time'), optional: true }, { ...f('end', 'End time', 'time'), optional: true },
  ],
  exams: [
    f('course', 'Course', 'select', 'courseCodes'), f('type', 'Exam type', 'select', ['Midterm', 'Final']),
    { ...f('duration', 'Duration (minutes)', 'number'), min: 1, default: 120 }, f('demand', 'Expected students', 'number'),
    { ...f('preferredClassroomType', 'Preferred classroom type', 'select', 'classroomTypes'), optional: true, emptyLabel: 'No preference' },
    { ...f('invigilator', 'Invigilator', 'select', 'staffEmails'), optional: true, emptyLabel: 'Unassigned' },
    { ...f('date', 'Assigned date', 'date'), optional: true }, { ...f('start', 'Assigned start', 'time'), optional: true },
    { ...f('end', 'Assigned end', 'time'), optional: true },
    { ...f('classroom', 'Assigned classroom', 'select', 'classroomCodes'), optional: true, emptyLabel: 'Unassigned' },
  ],
  examWindows: [f('type', 'Exam type', 'select', ['Midterm', 'Final']), f('date', 'Date', 'date'), f('start', 'Earliest start', 'time'), f('end', 'Latest finish', 'time')],
  distributions: [f('term', 'Term', 'number'), f('department', 'Department', 'select', 'departmentCodes'), f('percentage', 'Percentage', 'number')],
} as Record<RecordKey, FieldSpec[]>;
const titles: Record<string, string> = {
  campuses: 'Campuses', buildings: 'Buildings', faculties: 'Faculties', departments: 'Departments', buildingScores: 'Score Building',
  classroomTypes: 'Classroom Types', courseTypes: 'Course Types', timeStructure: 'Time Structure', campusTravel: 'Campus to Campus',
  buildingTravel: 'Building to Building', campusBuildingTravel: 'Campus to Building', instructors: 'Instructors', classrooms: 'Classrooms',
  courses: 'Courses', standardRules: 'Standard Rules', orderRules: 'Order Rules', sections: 'Sections', labs: 'Labs and recitations',
  distributions: 'Percentage Distribution of the Course by the Terms',
  exams: 'Exam', examWindows: 'Exam window',
};
schemas.classrooms.push({ ...f('examCapacity', 'Exam seats', 'number'), optional: true }, { ...f('equipment', 'Equipment (semicolon separated)'), optional: true });
schemas.exams.push({ ...f('confirmedGroups', 'Confirmed student or cohort IDs (comma separated)'), optional: true });
schemas.instructors.push({ ...f('accessRoomType', 'Accessibility room type request', 'select', 'classroomTypes'), optional: true, emptyLabel: 'No preference' });
for (const key of ['sections', 'labs'] as const)
  schemas[key].push({ ...f('fromDate', 'First teaching date', 'date'), optional: true }, { ...f('toDate', 'Last teaching date', 'date'), optional: true });
schemas.labs.push({ ...f('weekAnchor', 'Week containing first biweekly meeting', 'date'), optional: true });

/** The record the dialog is editing (set by edit()). */
let activeEdit: EditTarget | null = null;

let toastTimer: ReturnType<typeof setTimeout> | undefined;
let dialogTimer: ReturnType<typeof setTimeout> | undefined;
function notify(message: string): void {
  // A modal dialog sits in the browser's top layer, above the toast: show the message inside it.
  const open = document.querySelector<HTMLDialogElement>('dialog[open]');
  if (open && open.id === 'editor' && open.dataset.reactRoot !== undefined)
    open.dispatchEvent(new CustomEvent('defterdar-error', { detail: message }));
  else if (open) {
    let note = open.querySelector<HTMLElement>('.dialog-error');
    if (!note) {
      note = document.createElement('p');
      note.className = 'dialog-error';
      note.setAttribute('role', 'alert');
      const head = open.querySelector('.dialog-heading');
      if (head) head.after(note);
      else open.prepend(note);
    }
    const shown = note;
    shown.textContent = message;
    shown.hidden = false;
    clearTimeout(dialogTimer);
    dialogTimer = setTimeout(() => { shown.hidden = true; }, 6000);
  }
  const toast = document.querySelector<HTMLElement>('#toast')!;
  toast.textContent = message;
  toast.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.style.display = 'none'), 3000);
}

// An open shared semester (shared.js) saves to the server instead: it sets workspaceHooks.persist,
// and workspaceHooks.checkpoint for Undo (checkpoint, workspace.js).
const workspaceHooks: { persist: (() => boolean) | null; checkpoint: (() => void) | null } = { persist: null, checkpoint: null };
/** Saves the workspace; false when it could not be kept (a message says why). */
function persist(): boolean {
  return workspaceHooks.persist ? workspaceHooks.persist() : persistLocally();
}
function persistLocally(): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (_) {
    notify('Changes are in memory only. Export data to keep them.');
    return false;
  }
}

/** The choices of a select field: a list given in place, or one named after the workspace. */
function options(source: FieldSpec['options'], parent?: number): readonly string[] {
  if (Array.isArray(source)) return source;
  if (source === 'teachingAssistantEmails') return data.instructors.filter((p) => later.staffRole(p) === 'Teaching Assistant').map((p) => p.email);
  if (source === 'learningAssistantEmails') return data.instructors.filter((p) => later.staffRole(p) === 'Learning Assistant').map((p) => p.email);
  if (source === 'courseSections') return (data.courses[parent!]?.sections || []).map((r) => r.name);
  if (source === 'departmentCodes') return data.departments.map((r) => r.abbreviation);
  if (source === 'instructorNames') return data.instructors.map((r) => r.name + ' ' + r.surname);
  if (source === 'classroomCodes') return data.classrooms.map((r) => r.code);
  if (source === 'courseCodes') return data.courses.map((r) => r.code);
  if (source === 'staffEmails') return data.instructors.map((r) => r.email);
  const tables = data as unknown as Record<string, { name: string }[] | undefined>;
  return (tables[source as string] || []).map((r) => r.name);
}
/** A table's rows: a workspace table, or a course's sections, labs or distributions. */
function rowsFor(key: RecordKey, parent?: number): FormRecord[] {
  return (parent === undefined ? data[key as TableKey] : data.courses[parent][key as CourseTableKey]) as FormRecord[];
}

// Add and Edit open the record dialog. React draws it (src/records/dialogState.ts sets editHooks.open).
const editHooks: { open: ((key: RecordKey, index?: number, parent?: number) => void) | null } = { open: null };
function edit(key: RecordKey, index?: number, parent?: number): void {
  activeEdit = { key, index, parent };
  if (editHooks.open) editHooks.open(key, index, parent);
  else dialog.showModal();
}

// The app's frame for the current route: the sidebar and the workspace margin. React draws #main
// (react-shell.js) and names the tab. The older route #exams/allocate is renamed, and the planning
// fields are filled in for workspaces saved, restored or imported before they existed.
// Shared semesters (shared.js), the React app (react-shell.js) and the sidebar (ui-enhancements.js)
// add their own steps around it, in that order.
const renderHooks: { before: (() => void)[]; after: (() => void)[] } = { before: [], after: [] };
function beforeRender(hook: () => void): void {
  renderHooks.before.push(hook);
}
function afterRender(hook: () => void): void {
  renderHooks.after.push(hook);
}
function render(): void {
  for (const hook of renderHooks.before) hook();
  if (location.hash === '#exams/allocate') history.replaceState(null, '', '#exam-allocation');
  // planning.js loads after this module, which draws once as it loads.
  if (typeof later.normalizePlanningData === 'function') later.normalizePlanningData(data);
  const page = location.hash.slice(1).split('/')[0] || 'dashboard';
  document.querySelectorAll<HTMLAnchorElement>('nav a').forEach((a) => {
    const selected = a.hash === '#' + page;
    a.classList.toggle('active', selected);
    if (selected) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.querySelector<HTMLElement>('#sidebar')!.hidden = page === 'login';
  const workspace = document.querySelector<HTMLElement>('#workspace')!;
  workspace.style.marginLeft = page === 'login' ? '0' : '';
  workspace.classList.toggle('login-workspace', page === 'login');
  for (const hook of renderHooks.after) hook();
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** The dialog's fields as a record (numbers as numbers, text trimmed); readForm adds the rest. */
function readFormFields(form: HTMLFormElement, key: RecordKey): FormRecord {
  const controls = form.elements as unknown as Record<string, Control | undefined>;
  return Object.fromEntries(
    schemas[key].map((spec) => {
      if (spec.multiple) {
        const select = controls[spec.key] as HTMLSelectElement;
        return [spec.key, select.disabled ? [] : Array.from(select.selectedOptions, (option) => option.value)];
      }
      const value = controls[spec.key]?.value ?? '';
      return [spec.key, spec.type === 'number' && value !== '' ? Number(value) : value.trim()];
    }),
  );
}
// A record's problems before a save or JSON import, checked in turn: these basics, its fields and
// references (workspace.js), staff (staff.js) and planning values (planning.js). '' when none.
function validate(record: FormRecord, key: RecordKey, index?: number, parent?: number): string {
  return (
    validateBasics(record, key) ||
    later.validateRecordFields(record, key, index, parent) ||
    later.validateStaffRecord(record, key, index, parent) ||
    later.validatePlanningRecord(record, key) ||
    ''
  );
}
function validateBasics(record: FormRecord, key: RecordKey): string {
  if (key === 'instructors' && record.min > record.max) return 'Minimum working hours must not exceed maximum.';
  if (key === 'distributions' && record.percentage > 100) return 'Percentage must be between 0 and 100.';
  if (key === 'timeStructure' && record.start >= record.end) return 'End time must be later than start time.';
  if (key === 'classrooms' && !data.buildings.some((b) => b.name === record.building && b.campus === record.campus))
    return 'Choose a building belonging to the selected campus.';
  return '';
}

// Saving the record dialog (#edit-form) or a record page's details (#detail-form).
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const ctx: EditTarget | null =
    form.id === 'edit-form' ? activeEdit
    : form.id === 'detail-form' ? { key: form.dataset.key as RecordKey, index: Number(form.dataset.index) }
    : null;
  if (!ctx) return;
  const { key, index, parent } = ctx;
  const record = later.readForm(form, key);
  const error = validate(record, key, index, parent) || (typeof later.validateTeachingPlacement === 'function' ? later.validateTeachingPlacement(record, key) : '');
  if (error) {
    notify(error);
    return;
  }
  const rows = rowsFor(key, parent);
  const identity = later.recordIdentity(key, record);
  if (identity && rows.some((row, i) => i !== index && later.recordIdentity(key, row) === identity)) {
    notify('A record with this identifier already exists.');
    return;
  }
  if (typeof later.checkpoint === 'function') later.checkpoint();
  if (index === undefined) {
    if (key === 'courses') Object.assign(record, { sections: [], labs: [], distributions: [] });
    rows.push(record);
  } else {
    const old = rows[index];
    if (typeof later.renameReferences === 'function') later.renameReferences(key, old, record, parent);
    // Sessions name their lead instructor by full name and their room by code.
    if (key === 'instructors' || key === 'classrooms') {
      const from = key === 'instructors' ? old.name + ' ' + old.surname : old.code;
      const to = key === 'instructors' ? record.name + ' ' + record.surname : record.code;
      const prop = key === 'instructors' ? 'instructor' : 'classroom';
      data.courses.forEach((c) => [...c.sections, ...c.labs].forEach((s) => {
        if (s[prop] === from) s[prop] = to;
      }));
    }
    rows[index] = { ...old, ...record };
  }
  const saved = persist();
  dialog.close();
  render();
  if (saved) notify('Changes saved');
});

// Add, Edit and Delete buttons anywhere: data-action, data-key, and data-index / data-parent.
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('[data-action]');
  if (!b) return;
  const key = b.dataset.key as RecordKey;
  const index = b.dataset.index === undefined ? undefined : Number(b.dataset.index);
  const parent = b.dataset.parent === undefined ? undefined : Number(b.dataset.parent);
  if (b.dataset.action === 'add' || b.dataset.action === 'edit') edit(key, index, parent);
  if (b.dataset.action === 'delete') {
    if (typeof later.deletionBlock === 'function') {
      const reason = later.deletionBlock(key, index!, parent);
      if (reason) {
        notify(reason);
        return;
      }
    }
    if (!confirm('Delete this record? You can undo this change.')) return;
    if (typeof later.checkpoint === 'function') later.checkpoint();
    rowsFor(key, parent).splice(index!, 1);
    const saved = persist();
    render();
    if (saved) notify('Record deleted');
  }
});

// Search boxes of tables outside the React pages (the React tables filter their own rows).
document.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  if (!input.matches('.search') || input.closest('[data-react-root]')) return;
  const wrapper = input.closest('.data-table')!;
  const q = foldSearch(input.value);
  let count = 0;
  wrapper.querySelectorAll<HTMLTableRowElement>('tbody tr').forEach((row) => {
    row.hidden = !foldSearch(row.textContent).includes(q);
    if (!row.hidden) count++;
  });
  wrapper.querySelector('.row-count')!.textContent = count + ' matching records';
});

document.querySelector<HTMLButtonElement>('#reset')!.onclick = () => {
  const shared = typeof window.sharedSemesterName === 'function' ? window.sharedSemesterName() : '';
  const question = shared
    ? `Replace the shared semester "${shared}" with the default data for every planner? Undo change in Shared semesters can restore it.`
    : 'Replace the current workspace with the default data? Use Undo to recover your previous records.';
  if (confirm(question)) {
    if (typeof later.checkpoint === 'function') later.checkpoint();
    data = clone(window.EXAMPLE_DATA);
    const saved = persist();
    render();
    if (saved) notify('Default data restored');
  }
};

function downloadJson(filename: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
document.querySelector<HTMLButtonElement>('#export')!.onclick = () => downloadJson('defterdar-data.json', data);
window.addEventListener('hashchange', () => render());
render();

/** Replaces the whole workspace (Undo, imports, examples, shared semesters). */
function setData(value: Workspace): Workspace {
  data = value;
  return value;
}

export {
  editHooks, STORAGE_KEY, clone, data, savedWorkspaceFits, main, dialog, esc, foldSearch, days, courseIsEnabled, field, f, schemas,
  titles, activeEdit, notify, workspaceHooks, persist, persistLocally, options, rowsFor, edit, renderHooks, beforeRender,
  afterRender, render, readFormFields, validate, validateBasics, downloadJson, setData,
};
// For the scripts and checks that still read these as globals.
expose({
  editHooks, STORAGE_KEY, clone, savedWorkspaceFits, main, dialog, esc, foldSearch, days, courseIsEnabled, field, f, schemas, titles,
  notify, workspaceHooks, persist, persistLocally, options, rowsFor, edit, renderHooks, beforeRender, afterRender, render,
  readFormFields, validate, validateBasics, downloadJson, setData,
}, {
  data: [() => data, (value) => { data = value; }],
  activeEdit: [() => activeEdit, (value) => { activeEdit = value; }],
});
