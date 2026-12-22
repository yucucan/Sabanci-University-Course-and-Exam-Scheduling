import { sharedViewer } from '../hooks.ts';
import { notify } from '../core/app.ts';
import { t } from '../i18n.ts';
import { addFallFinalPeriods, EXAM_RELAX_LABELS, examRelaxSettings, applyExamReview, autoAssignUncoveredProctors, avoidExamTeachingConflicts, downloadExamAllocationsCsv, examAllocationModel, fitAllExams, generateExamReview, gradingRuleModel, proctorBoardModel, setBookingProctor, setExamSearchOption, setGradingRule, setProctorBoard } from '../core/exams.ts';
import { sharedSemester } from '../core/shared.ts';

// The exam pages' models and changes (exams.ts). Each change saves and calls render().

// The shared semester open in this browser, when there is one (frontend/src/core/shared.ts).
const sharedTerm = () => {
  const s = sharedSemester.snapshot?.();
  return s?.term ? s : null;
};

// With a shared semester open, Generate and Fit all queue an exam run on the server (HiGHS) and
// open Shared semesters to follow it.
function sharedRun(fields: Record<string, string>) {
  const form = new FormData();
  form.set('kind', 'exams');
  form.set('seconds', '30');
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  // The page's options; the solver splits exams across rooms on its own.
  if (examRelaxSettings.rescheduleAssigned) form.set('reschedule', 'on');
  if (examRelaxSettings.allowSeatOverflow) form.set('rel_examAllowOverflow', 'on');
  if (examRelaxSettings.ignoreUnavailability) form.set('rel_ignoreUnavailability', 'on');
  if (examRelaxSettings.allowSameCourseParallel) notify(t('notice.sharedRunLeavesOut', { options: t(EXAM_RELAX_LABELS.allowSameCourseParallel) }));
  if (avoidExamTeachingConflicts) form.set('avoidTeaching', 'on');
  location.hash = 'semesters';
  return sharedSemester.handle('run', form);
}

// #exams, apart from the two tables the page works out for its search and order.
export const listModel = () => ({ board: proctorBoardModel(), grading: gradingRuleModel(), readOnly: sharedViewer() });

// #exam-allocation.
export function allocationModel() {
  const shared = sharedTerm();
  const model = examAllocationModel();
  return shared
    ? // Server runs need no local windows or unassigned exams; a viewer or a pending change blocks them.
      { ...model, shared: true, canGenerate: true, canFitAll: true, readOnly: shared.role === 'viewer' || Boolean(shared.pending) }
    : { ...model, shared: false, readOnly: sharedViewer() };
}

const focus = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus();

export type ListModel = ReturnType<typeof listModel>;
export type AllocationModel = ReturnType<typeof allocationModel>;

export const exams = {
  addFallFinalPeriods: () => addFallFinalPeriods(),
  setGradingRule: (field: 'gradingDeadline' | 'maxGradingLoad', value: string) => setGradingRule(field, value),
  downloadCsv: () => downloadExamAllocationsCsv(),
  // Proctor board: uncoveredOnly, date and roleFilter.
  setBoard: (field: 'uncoveredOnly' | 'date' | 'roleFilter', value: string | boolean) => setProctorBoard(field, value),
  setProctor: (examIndex: number, room: string, email: string) => setBookingProctor(examIndex, room, email),
  autoAssign: () => autoAssignUncoveredProctors(),
  // Allocation: avoidTeaching or one of the relaxations; then Generate, Fit all and Apply.
  setOption(key: string, on: boolean) {
    setExamSearchOption(key, on);
    focus(key === 'avoidTeaching' ? '#exam-avoid-classes' : `[data-exam-relax="${key}"]`);
  },
  generate() {
    if (sharedTerm()) return void sharedRun({});
    generateExamReview();
    focus('#exam-review-title');
  },
  fitAll() {
    if (sharedTerm()) return void sharedRun({ fitAll: 'on' });
    fitAllExams();
    focus('#exam-review-title');
  },
  apply: () => applyExamReview(),
};
