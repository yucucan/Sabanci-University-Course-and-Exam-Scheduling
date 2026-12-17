'use strict';
// The exam pages are drawn by React (frontend/src/exams): the exam list, windows and proctor board
// (#exams) and "Allocate rooms and times" (#exam-allocation). Their models and changes stay in
// exams.js (examListModel, recordTableModel for the windows, proctorBoardModel,
// examAllocationModel); this bridge hands React a view of them and the pages' actions, as
// window.DefterdarExams. Add, Edit and Delete use the workspace's record dialogs (the [data-action]
// handler in app.js).
(() => {
  const channel = reactChannel();
  let cachedList = null,
    cachedAllocation = null;
  // Each table's search and column order; kept while the page is open.
  const tables = { exams: { query: '', sort: '' }, examWindows: { query: '', sort: '' } };

  function emit() {
    cachedList = cachedAllocation = null;
    channel.notify();
  }

  // The shared semester open in this browser, when there is one (frontend/shared.js).
  const sharedTerm = () => {
    const s = window.DefterdarShared?.snapshot?.();
    return s?.term ? s : null;
  };
  const readOnly = () => sharedTerm()?.role === 'viewer';

  // With a shared semester open, Generate and Fit all queue an exam run on the server (HiGHS) and
  // open Shared semesters to follow it.
  function sharedRun(fields) {
    const form = new FormData();
    form.set('kind', 'exams');
    form.set('seconds', '30');
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    if (avoidExamTeachingConflicts) form.set('avoidTeaching', 'on');
    location.hash = 'semesters';
    return window.DefterdarShared.handle('run', form);
  }

  function list() {
    if (cachedList) return cachedList;
    cachedList = {
      exams: { ...examListModel(tables.exams.query, tables.exams.sort), ...tables.exams },
      windows: { ...recordTableModel('examWindows', tables.examWindows), ...tables.examWindows },
      board: proctorBoardModel(),
      readOnly: readOnly(),
    };
    return cachedList;
  }

  function allocation() {
    if (cachedAllocation) return cachedAllocation;
    const shared = sharedTerm();
    const model = examAllocationModel();
    cachedAllocation = shared
      ? // Server runs need no local windows or unassigned exams; a viewer or a pending change blocks them.
        { ...model, shared: true, canGenerate: true, canFitAll: true, readOnly: shared.role === 'viewer' || Boolean(shared.pending) }
      : { ...model, shared: false, readOnly: readOnly() };
    return cachedAllocation;
  }

  const focus = (selector) => document.querySelector(selector)?.focus();

  window.DefterdarExams = {
    subscribe: channel.subscribe,
    list,
    allocation,
    tableQuery(key, value) {
      tables[key].query = value;
      emit();
    },
    // A column heading: ascending first, then descending.
    sortTable(key, column) {
      tables[key].sort = tables[key].sort === column ? column + '-desc' : column;
      emit();
    },
    addFallFinalPeriods: () => addFallFinalPeriods(),
    downloadCsv: () => downloadExamAllocationsCsv(),
    // Proctor board: uncoveredOnly, date and roleFilter.
    setBoard: (field, value) => setProctorBoard(field, value),
    setProctor: (examIndex, room, email) => setBookingProctor(examIndex, room, email),
    autoAssign: () => autoAssignUncoveredProctors(),
    // Allocation: avoidTeaching or one of the relaxations; then Generate, Fit all and Apply.
    setOption(key, on) {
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

  examsPage = function () {
    showReactPage('exams', 'exams-root', heading('Exam scheduling', 'Manage midterms, finals, and the windows when they can be scheduled.'));
  };
  examAllocationPage = function () {
    showReactPage('exam-allocation', 'exam-allocation-root', heading('Allocate rooms and times', 'Generate and review proposed placements for midterms and finals.'));
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
