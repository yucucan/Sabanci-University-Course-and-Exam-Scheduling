import { classic, sharedViewer } from '../classic.js';

// The exam pages' models and changes (exams.js). Each change saves and calls render().

// The shared semester open in this browser, when there is one (frontend/src/core/shared.js).
const sharedTerm = () => {
  const s = window.DefterdarShared?.snapshot?.();
  return s?.term ? s : null;
};

// With a shared semester open, Generate and Fit all queue an exam run on the server (HiGHS) and
// open Shared semesters to follow it.
function sharedRun(fields) {
  const form = new FormData();
  form.set('kind', 'exams');
  form.set('seconds', '30');
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (classic.avoidExamTeachingConflicts) form.set('avoidTeaching', 'on');
  location.hash = 'semesters';
  return window.DefterdarShared.handle('run', form);
}

// #exams, apart from the two tables the page works out for its search and order.
export const listModel = () => ({ board: classic.proctorBoardModel(), readOnly: sharedViewer() });

// #exam-allocation.
export function allocationModel() {
  const shared = sharedTerm();
  const model = classic.examAllocationModel();
  return shared
    ? // Server runs need no local windows or unassigned exams; a viewer or a pending change blocks them.
      { ...model, shared: true, canGenerate: true, canFitAll: true, readOnly: shared.role === 'viewer' || Boolean(shared.pending) }
    : { ...model, shared: false, readOnly: sharedViewer() };
}

const focus = (selector) => document.querySelector(selector)?.focus();

export const exams = {
  addFallFinalPeriods: () => classic.addFallFinalPeriods(),
  downloadCsv: () => classic.downloadExamAllocationsCsv(),
  // Proctor board: uncoveredOnly, date and roleFilter.
  setBoard: (field, value) => classic.setProctorBoard(field, value),
  setProctor: (examIndex, room, email) => classic.setBookingProctor(examIndex, room, email),
  autoAssign: () => classic.autoAssignUncoveredProctors(),
  // Allocation: avoidTeaching or one of the relaxations; then Generate, Fit all and Apply.
  setOption(key, on) {
    classic.setExamSearchOption(key, on);
    focus(key === 'avoidTeaching' ? '#exam-avoid-classes' : `[data-exam-relax="${key}"]`);
  },
  generate() {
    if (sharedTerm()) return void sharedRun({});
    classic.generateExamReview();
    focus('#exam-review-title');
  },
  fitAll() {
    if (sharedTerm()) return void sharedRun({ fitAll: 'on' });
    classic.fitAllExams();
    focus('#exam-review-title');
  },
  apply: () => classic.applyExamReview(),
};
