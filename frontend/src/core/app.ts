// The workspace store: the data (saved in this browser), the record fields and their checks, and
// render(), which the rest of the app hooks into. No server is needed; shared semesters
// (shared.ts) save through workspaceHooks instead.
import type { CourseTableKey, RecordKey, TableKey, WeekDay, Workspace } from '../../../shared/workspace';
import { t, type MessageKey } from '../i18n.ts';
import { ask } from './confirm.ts';
import { expose } from './expose.ts';
import { later } from './late.ts';

/** A record as the dialog, the forms and the checks handle it: the fields of any table. */
export type FormRecord = Record<string, any>;

export type FieldType = 'text' | 'number' | 'select' | 'time' | 'date' | 'email' | 'textarea';

/** One field of a record dialog. `options` names a list (see options()) or gives the choices. */
export interface FieldSpec {
  key: string;
  label: MessageKey;
  type: FieldType;
  options: string | readonly string[] | null;
  optional?: boolean;
  multiple?: boolean;
  emptyLabel?: MessageKey;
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
const field = (key: string, label: MessageKey, type: FieldType = 'text', options: FieldSpec['options'] = null): FieldSpec => ({ key, label, type, options });
const f = field;
const sessionDays = days.map((d) => d.toUpperCase());
// The record dialog's fields per table. planning.ts adds the constraint tables, workspace.ts and
// staff.ts the staff and assistant fields.
const schemas = {
  campuses: [f('name', 'field.campusName')],
  buildings: [f('name', 'field.buildingName'), f('campus', 'occupancy.campus', 'select', 'campuses')],
  faculties: [f('name', 'field.facultyName')],
  departments: [f('name', 'field.departmentName'), f('abbreviation', 'field.abbreviation'), f('faculty', 'staff.faculty', 'select', 'faculties')],
  buildingScores: [f('department', 'common.department', 'select', 'departmentCodes'), f('building', 'occupancy.building', 'select', 'buildings'), f('score', 'planning.score', 'number')],
  classroomTypes: [f('name', 'field.classroomType')],
  courseTypes: [f('name', 'field.courseType')],
  timeStructure: [f('day', 'common.day', 'select', days), f('start', 'field.startTime', 'time'), f('end', 'field.endTime', 'time')],
  campusTravel: [f('from', 'field.fromCampus', 'select', 'campuses'), f('to', 'field.toCampus', 'select', 'campuses'), f('minutes', 'field.minimumMinutes', 'number')],
  buildingTravel: [f('from', 'field.fromBuilding', 'select', 'buildings'), f('to', 'field.toBuilding', 'select', 'buildings'), f('minutes', 'field.minimumMinutes', 'number')],
  campusBuildingTravel: [f('from', 'field.fromCampus', 'select', 'campuses'), f('to', 'field.toBuilding', 'select', 'buildings'), f('minutes', 'field.minimumMinutes', 'number')],
  instructors: [
    f('name', 'field.name'), f('surname', 'field.surname'), f('email', 'field.email', 'email'), f('faculty', 'staff.faculty', 'select', 'faculties'),
    f('department', 'common.department', 'select', 'departmentCodes'), f('min', 'field.minWorkingHoursPerDay', 'number'), f('max', 'field.maxWorkingHoursPerDay', 'number'),
  ],
  classrooms: [
    f('code', 'field.code'), f('name', 'field.name'), f('capacity', 'field.capacity', 'number'), f('type', 'feedback.type', 'select', 'classroomTypes'),
    f('campus', 'occupancy.campus', 'select', 'campuses'), f('building', 'occupancy.building', 'select', 'buildings'), f('gap', 'field.minimumMinutesBetweenClasses', 'number'),
  ],
  courses: [f('code', 'field.courseCode'), f('name', 'field.courseName'), f('department', 'common.department', 'select', 'departmentCodes'), f('patterns', 'field.patternsCommaSeparated')],
  standardRules: [f('name', 'field.ruleName'), f('type', 'field.ruleType', 'select', ['Same Time', 'Different Time', 'Same Day', 'Different Day']), f('elements', 'field.courseSectionElementsCommaSeparated')],
  orderRules: [f('name', 'field.ruleName'), f('before', 'field.beforeElementsCommaSeparated'), f('after', 'field.afterElementsCommaSeparated')],
  sections: [
    f('name', 'field.sectionName'), f('demand', 'field.expectedStudents', 'number'),
    { ...f('instructor', 'common.instructor', 'select', 'instructorNames'), optional: true, emptyLabel: 'common.unassigned' },
    { ...f('classroom', 'common.classroom', 'select', 'classroomCodes'), optional: true, emptyLabel: 'common.unassigned' },
    { ...f('day', 'common.day', 'select', sessionDays), optional: true, emptyLabel: 'common.unassigned' },
    { ...f('start', 'field.startTime', 'time'), optional: true }, { ...f('end', 'field.endTime', 'time'), optional: true },
  ],
  labs: [
    f('name', 'field.labRecitationName'),
    { ...f('activityType', 'field.activityType', 'select', ['Lab', 'Recitation']), optional: true, default: 'Lab', emptyLabel: 'field.useDefaultLab' },
    { ...f('linkedSection', 'field.linkedLectureSection', 'select', 'courseSections'), optional: true, emptyLabel: 'field.entireCourse' },
    { ...f('instructor', 'common.instructor', 'select', 'instructorNames'), optional: true, emptyLabel: 'common.unassigned' },
    { ...f('classroom', 'common.classroom', 'select', 'classroomCodes'), optional: true, emptyLabel: 'common.unassigned' },
    f('demand', 'field.expectedStudents', 'number'), f('scheduleType', 'field.scheduleType', 'select', ['Weekly', 'Biweekly']),
    { ...f('pattern', 'field.pattern'), optional: true },
    { ...f('day', 'common.day', 'select', sessionDays), optional: true, emptyLabel: 'common.unassigned' },
    { ...f('start', 'field.startTime', 'time'), optional: true }, { ...f('end', 'field.endTime', 'time'), optional: true },
  ],
  exams: [
    f('course', 'rules.course', 'select', 'courseCodes'), f('type', 'field.examType', 'select', ['Midterm', 'Final']),
    { ...f('duration', 'field.durationMinutes', 'number'), min: 1, default: 120 }, f('demand', 'field.expectedStudents', 'number'),
    { ...f('preferredClassroomType', 'field.preferredClassroomType', 'select', 'classroomTypes'), optional: true, emptyLabel: 'field.noPreference' },
    { ...f('invigilator', 'field.invigilator', 'select', 'staffEmails'), optional: true, emptyLabel: 'common.unassigned' },
    { ...f('date', 'field.assignedDate', 'date'), optional: true }, { ...f('start', 'field.assignedStart', 'time'), optional: true },
    { ...f('end', 'field.assignedEnd', 'time'), optional: true },
    { ...f('classroom', 'field.assignedClassroom', 'select', 'classroomCodes'), optional: true, emptyLabel: 'common.unassigned' },
  ],
  examWindows: [f('type', 'field.examType', 'select', ['Midterm', 'Final']), f('date', 'exams.date', 'date'), f('start', 'field.earliestStart', 'time'), f('end', 'field.latestFinish', 'time')],
  distributions: [f('term', 'field.term', 'number'), f('department', 'common.department', 'select', 'departmentCodes'), f('percentage', 'field.percentage', 'number')],
} satisfies Partial<Record<RecordKey, FieldSpec[]>> as Record<RecordKey, FieldSpec[]>;
const titles: Record<string, MessageKey> = {
  campuses: 'field.campuses', buildings: 'field.buildings', faculties: 'field.faculties', departments: 'field.departments', buildingScores: 'field.scoreBuilding',
  classroomTypes: 'field.classroomTypes', courseTypes: 'field.courseTypes', timeStructure: 'field.timeStructure', campusTravel: 'field.campusToCampus',
  buildingTravel: 'field.buildingToBuilding', campusBuildingTravel: 'field.campusToBuilding', instructors: 'field.instructors', classrooms: 'app.classrooms',
  courses: 'app.courses', standardRules: 'field.standardRules', orderRules: 'field.orderRules', sections: 'field.sections', labs: 'field.labsAndRecitations',
  distributions: 'field.percentageDistributionOfTheCourse',
  exams: 'exams.exam', examWindows: 'field.examWindow',
};
schemas.classrooms.push({ ...f('examCapacity', 'field.examSeats', 'number'), optional: true }, { ...f('equipment', 'field.equipmentSemicolonSeparated'), optional: true });
schemas.exams.push(
  { ...f('confirmedGroups', 'field.confirmedStudentOrCohortIds'), optional: true },
  { ...f('taCount', 'field.taCount', 'number'), min: 0, optional: true },
  { ...f('minGradingDays', 'field.minGradingDays', 'number'), min: 0, optional: true },
);
schemas.instructors.push({ ...f('accessRoomType', 'field.accessibilityRoomTypeRequest', 'select', 'classroomTypes'), optional: true, emptyLabel: 'field.noPreference' });
for (const key of ['sections', 'labs'] as const)
  schemas[key].push({ ...f('fromDate', 'field.firstTeachingDate', 'date'), optional: true }, { ...f('toDate', 'field.lastTeachingDate', 'date'), optional: true });
schemas.labs.push({ ...f('weekAnchor', 'field.weekContainingFirstBiweeklyMeeting', 'date'), optional: true });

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

// An open shared semester (shared.ts) saves to the server instead: it sets workspaceHooks.persist,
// and workspaceHooks.checkpoint for Undo (checkpoint, workspace.ts).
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
    notify(t('notice.inMemoryOnly'));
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
// (react-shell.ts) and names the tab. The older route #exams/allocate is renamed, and the planning
// fields are filled in for workspaces saved, restored or imported before they existed.
// Shared semesters (shared.ts), the React app (react-shell.ts) and the sidebar (ui-enhancements.ts)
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
  // planning.ts loads after this module, which draws once as it loads.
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
// references (workspace.ts), staff (staff.ts) and planning values (planning.ts). '' when none.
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
  if (key === 'instructors' && record.min > record.max) return t('notice.minNotAboveMax');
  if (key === 'distributions' && record.percentage > 100) return t('notice.percentageRange');
  if (key === 'timeStructure' && record.start >= record.end) return t('notice.endAfterStart');
  if (key === 'classrooms' && !data.buildings.some((b) => b.name === record.building && b.campus === record.campus))
    return t('notice.buildingOfCampus');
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
    notify(t('notice.identifierExists'));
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
  if (saved) notify(t('notice.changesSaved'));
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
    const row = rowsFor(key, parent)[index!];
    ask({ text: t('notice.confirmDelete'), action: 'common.delete', danger: true }, () => {
      // The workspace may have been reloaded while the question was open.
      if (rowsFor(key, parent)[index!] !== row) return;
      if (typeof later.checkpoint === 'function') later.checkpoint();
      rowsFor(key, parent).splice(index!, 1);
      const saved = persist();
      render();
      if (saved) notify(t('notice.recordDeleted'));
    });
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
    ? t('notice.replaceSharedWithDefault', { name: shared })
    : t('notice.replaceWithDefault');
  ask({ text: question, action: 'notice.replaceData' }, () => {
    if (typeof later.checkpoint === 'function') later.checkpoint();
    data = clone(window.EXAMPLE_DATA);
    const saved = persist();
    render();
    if (saved) notify(t('notice.defaultRestored'));
  });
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
if (typeof fetch === 'function' && typeof location !== 'undefined' && location.protocol.startsWith('http')) {
  fetch('/api/health')
    .then((r) => (r.ok ? r.json() : null))
    .then((info) => {
      const form = document.querySelector<HTMLFormElement>('#cloud-logout-form');
      if (form && info?.mode === 'cloud') form.hidden = false;
    })
    .catch(() => {});
}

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
