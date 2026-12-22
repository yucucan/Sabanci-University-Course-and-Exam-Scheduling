// Exam scheduling and Allocate rooms and times, in order on one workspace: the exam form, the record dialog's
// refusals, allocation and Fit all, the exam list, final periods, shared-semester buttons, Undo, import, and
// the allocation model's treatment of classes, availability and preferred room types.
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, change, click, one, type } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let exams: typeof import('../core/exams.ts');
let workspace: typeof import('../core/workspace.ts');
let inspectWorkspace: typeof import('../core/schedule-review.ts').inspectWorkspace;
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  exams = await import('../core/exams.ts');
  workspace = await import('../core/workspace.ts');
  ({ inspectWorkspace } = await import('../core/schedule-review.ts'));
});

const form = () => one<HTMLFormElement>('#edit-form');
const fields = () => form().elements as unknown as Record<string, HTMLInputElement & HTMLSelectElement>;
const submit = () => form().querySelector<HTMLButtonElement>('[type="submit"]')!.click();
function add(key: string, values: Record<string, string | number>) {
  click(`[data-action="add"][data-key="${key}"]`);
  for (const [name, value] of Object.entries(values)) fields()[name].value = String(value);
  submit();
}
const assigned = () => core.data.exams.filter(exams.examIsAssigned).length;
const exam = { course: 'CS202', type: 'Midterm', duration: 60, demand: 15, invigilator: 'demo.staff.1@example.com' };
let preferredType: string;

describe('Exam scheduling, then allocation', () => {
  test('the page lists exams, then their windows; the add form has no time or room', () => {
    app.route('exams');
    expect(one('#main h1').textContent).toBe('Exam scheduling');
    expect(document.querySelector('#sidebar a[href="#exams"].active')).not.toBeNull();
    const list = one('[data-key="exams"]').closest('section')!;
    expect(list.nextElementSibling!.querySelector('[data-key="examWindows"]')).not.toBeNull();
    expect(document.querySelector('#generate-exam-review')).toBeNull();
    click('[data-action="add"][data-key="exams"]');
    expect(fields().preferredClassroomType.value).toBe('');
    expect(fields().preferredClassroomType.options).toHaveLength(core.data.classroomTypes.length + 1);
    for (const name of ['date', 'start', 'end', 'classroom']) expect(form().elements.namedItem(name)).toBeNull();
    click('#cancel');
  });

  test('editing an exam with rooms shows a coverage row for each extra room', () => {
    const roomed = core.data.exams.findIndex((e) => e.classroom);
    if (roomed < 0) return;
    core.edit('exams', roomed);
    const extra = fields().extraRooms;
    const other = [...extra.options].find((o) => o.value !== fields().classroom.value)!;
    other.selected = true;
    extra.dispatchEvent(new Event('change', { bubbles: true }));
    expect(all('[data-coverage-room]').map((r) => r.dataset.coverageRoom).slice(-1)).toEqual([other.value]);
    expect(form().querySelector(`[data-coverage-room="${other.value}"] select`)).not.toBeNull();
    click('#cancel');
  });

  test('a refused save shows its reason inside the dialog, and is gone when it opens again', () => {
    core.edit('instructors', 0);
    fields().min.value = '9';
    fields().max.value = '2';
    submit();
    expect(one('#editor .dialog-error').textContent).toBe('Minimum working hours must not exceed maximum.');
    expect(one<HTMLDialogElement>('#editor').open).toBe(true);
    click('#cancel');
    core.edit('instructors', 0);
    expect(document.querySelector('#editor .dialog-error')).toBeNull();
    expect(fields().min.value).toBe(String(core.data.instructors[0].min));
    click('#close-dialog');
    expect(one<HTMLDialogElement>('#editor').open).toBe(false);
  });

  test('an exam is placed only with a date, a time and a room', () => {
    add('exams', exam);
    expect(assigned()).toBe(0);
    click('[data-action="edit"][data-key="exams"]');
    fields().date.value = '2026-11-21';
    submit();
    expect(core.data.exams[0].date).toBe('');
    fields().start.value = '09:00';
    fields().end.value = '10:00';
    fields().classroom.value = 'DEMO-101';
    submit();
    preferredType = core.data.classroomTypes[0].name;
    add('exams', exam);
    add('exams', { ...exam, type: 'Final', duration: 90, preferredClassroomType: preferredType });
    add('exams', { ...exam, demand: 500 });
    add('examWindows', { type: 'Midterm', date: '2026-11-21', start: '09:00', end: '11:00' });
    add('examWindows', { type: 'Final', date: '2026-12-19', start: '13:00', end: '15:00' });
  });

  test('allocation has its own page; Generate and Apply place what fits and save it', () => {
    const link = one<HTMLAnchorElement>('#sidebar a[href="#exam-allocation"]');
    expect(link.querySelector('span')!.textContent).toBe('Allocate rooms and times');
    app.route(link.hash);
    expect(one('#main h1').textContent).toBe('Allocate rooms and times');
    expect(link.classList.contains('active')).toBe(true);
    expect(document.querySelector('[data-key="exams"],[data-key="examWindows"]')).toBeNull();
    app.route('exams/allocate');
    expect(location.hash).toBe('#exam-allocation');
    click('#generate-exam-review');
    expect(assigned()).toBe(1);
    const summary = one('#exam-review-title').parentElement!.textContent;
    expect(summary).toMatch(/2 proposed · 1 awaiting allocation/);
    expect(summary).toMatch(/No classroom seats 500 students/);
    click('#apply-exam-review');
    expect(core.data.exams.slice(0, 3).map((e) => [e.date, e.start, e.end])).toEqual([
      ['2026-11-21', '09:00', '10:00'], ['2026-11-21', '10:00', '11:00'], ['2026-12-19', '13:00', '14:30'],
    ]);
    expect(JSON.parse(localStorage.getItem(core.STORAGE_KEY)!).exams.filter(exams.examIsAssigned)).toHaveLength(3);
  });

  test('Fit all will not double-book a busy proctor, and splits a large exam once one is free', () => {
    expect(document.querySelector('#exam-fit-diagnostics')).not.toBeNull();
    click('#fit-all-exams-btn');
    expect(exams.examReview!.unallocated).toHaveLength(1);
    expect(inspectWorkspace(core.clone(core.data), () => {
      core.data.exams[3].invigilator = 'demo.staff.2@example.com';
      const review = exams.buildFitAllExamReview(true);
      return review.unallocated.length === 0 && review.placements[0].assignment.extraRooms!.length > 0;
    })).toBe(true);
  });

  test('the exam list sorts by date unless a column is chosen, and searches', () => {
    app.route(one<HTMLAnchorElement>('#main a[href="#exams"]').hash);
    const body = () => one('[data-key="exams"] tbody');
    expect(body().textContent).toMatch(/2026-12-19.*13:00.*14:30/);
    const rows = () => all<HTMLTableRowElement>('[data-key="exams"] tbody tr');
    const dates = rows().map((row) => row.cells[6].textContent!).filter(Boolean);
    expect(dates).toEqual([...dates].sort());
    click('[data-key="exams"] [data-sort="demand"]');
    click('[data-key="exams"] [data-sort="demand"]');
    expect(rows()[0].cells[3].textContent).toBe('500');
    type('[data-key="exams"] .search', 'Final');
    expect(rows()).toHaveLength(1);
    expect(one('[data-key="exams"] .row-count').textContent).toBe('1 of 4 records');
    type('[data-key="exams"] .search', '');
    expect(rows()).toHaveLength(4);
    expect(document.querySelector('#download-exam-allocations')).not.toBeNull();
    expect(body().textContent).toMatch(/Awaiting allocation/);
  });

  test('a proctor can be chosen in the list; the fall final periods load and undo', () => {
    const proctor = document.querySelector<HTMLSelectElement>('[data-proctor-booking]');
    if (proctor && proctor.options.length > 1) {
      const index = Number(proctor.dataset.proctorBooking);
      const choice = proctor.options[1].value;
      change('[data-proctor-booking]', choice);
      expect(core.data.exams[index].invigilator).toBe(choice);
      click('#undo');
    }
    click('#fall-final-periods');
    expect(core.data.examWindows).toHaveLength(42);
    expect(all('[data-key="examWindows"] tbody tr')).toHaveLength(42);
    click('#undo');
    expect(core.data.examWindows).toHaveLength(2);
  });

  test('the class-conflict switch keeps focus; the solver link is drawn once', () => {
    app.route('exam-allocation');
    click('#exam-avoid-classes');
    expect(exams.avoidExamTeachingConflicts).toBe(false);
    expect(document.activeElement).toBe(one('#exam-avoid-classes'));
    click('#exam-avoid-classes');
    expect(exams.avoidExamTeachingConflicts).toBe(true);
    expect(all('.backend-solver-link')).toHaveLength(1);
    core.render();
    expect(all('.backend-solver-link')).toHaveLength(1);
  });

  test('with a shared semester open the buttons queue server runs, and a viewer cannot start them', async () => {
    const { sharedSemester: shared } = await import('../core/shared.ts');
    const real = shared.snapshot;
    try {
      shared.snapshot = () => ({ ...real(), term: 'fall', role: 'viewer', pending: false });
      core.render();
      expect(one('#generate-exam-review').textContent).toBe('Generate shared exam allocation (HiGHS)');
      expect(one<HTMLButtonElement>('#generate-exam-review').disabled).toBe(true);
      expect(one('#fit-all-exams-btn').textContent).toBe('Fit all shared exams (relax constraints)');
      shared.snapshot = () => ({ ...real(), term: 'fall', role: 'editor', pending: false });
      core.render();
      expect(one<HTMLButtonElement>('#generate-exam-review').disabled).toBe(false);
    } finally {
      shared.snapshot = real;
    }
    core.render();
    expect(one('#generate-exam-review').textContent).toBe('Generate allocations');
  });

  test('exams and windows import, older files included, and Undo takes them all back', () => {
    app.route('exams');
    const imported = workspace.validateImport(core.clone(core.data));
    expect(imported.examWindows).toHaveLength(2);
    expect(imported.exams[2].preferredClassroomType).toBe(preferredType);
    const noDuration = core.clone(core.data);
    delete (noDuration.exams[0] as { duration?: number }).duration;
    expect(workspace.validateImport(noDuration).exams[0].duration).toBe(60);
    const noExams = core.clone(core.data) as Partial<typeof core.data>;
    delete noExams.exams;
    delete noExams.examWindows;
    expect(workspace.validateImport(noExams).examWindows).toHaveLength(0);
    click('#undo');
    expect(assigned()).toBe(1);
    for (let i = 0; i < 7; i++) click('#undo');
    expect(core.data.exams).toHaveLength(0);
  });
});

describe('the allocation model', () => {
  type Room = (typeof core.data.classrooms)[number];
  const room = (fields: Pick<Room, 'code' | 'type' | 'capacity'> & Partial<Room>): Room =>
    ({ name: '', campus: '', building: '', gap: 0, ...fields });
  // A day in the exam week on the weekday of a scheduled class.
  function classDay() {
    const session = workspace.allSessions().find(workspace.isScheduled)!;
    const weekday = core.days.findIndex((day) => day.toUpperCase() === session.day);
    return { session, weekday, date: '2026-11-' + (16 + weekday), length: workspace.minutes(session.end!) - workspace.minutes(session.start!) };
  }

  test('avoids weekly classes when asked, and unavailable rooms always', () => {
    expect(inspectWorkspace(core.clone(core.data), () => {
      const { session, weekday, date, length } = classDay();
      const room = core.data.classrooms.find((r) => r.code === session.classroom)!;
      room.availability = {};
      core.data.classrooms = [room];
      core.data.examWindows = [{ type: 'Midterm', date, start: session.start!, end: session.end! }];
      core.data.exams = [{ type: 'Midterm', course: session.course, demand: 1, duration: length }];
      const conflicts = exams.buildExamReview(true).placements.length;
      const noClasses = exams.buildExamReview(false).placements.length;
      room.availability[weekday + '-' + Number(session.start!.slice(0, 2))] = 'Unavailable';
      return [conflicts, noClasses, exams.buildExamReview(false).placements.length];
    })).toEqual([0, 1, 0]);
  });

  test('a placed exam is checked against classes, room availability and the allowed windows', () => {
    expect(inspectWorkspace(core.clone(core.data), () => {
      const { session, weekday, date, length } = classDay();
      const extra = room({ code: 'EXTRA', capacity: 100, type: 'Classroom', availability: {} });
      core.data.classrooms = [extra];
      const placed = { course: session.course, type: 'Final' as const, duration: length, demand: 1 } as (typeof core.data.exams)[number];
      core.data.examWindows = [{ type: 'Final', date, start: session.start!, end: session.end! }];
      core.data.exams = [placed];
      if (exams.buildExamReview(true).placements.length || exams.buildExamReview(false).placements.length !== 1) return false;
      Object.assign(placed, { date, start: session.start, end: session.end, classroom: extra.code });
      extra.availability![weekday + '-' + Number(placed.start!.slice(0, 2))] = 'Unavailable';
      core.data.examWindows = [];
      const findings = exams.examFindings(placed, 0, core.data.exams, exams.examTeachingSessions()).join(' ');
      return findings.includes('weekly class') && findings.includes('unavailable') && findings.includes('allowed exam windows');
    })).toBe(true);
  });

  test('prefers the requested room type, and falls back when it is too small', () => {
    expect(inspectWorkspace(core.clone(core.data), () => {
      const preferred = room({ code: 'LAB', type: 'Lab', capacity: 40, availability: { '0-8': 'Unavailable' } });
      core.data.classrooms = [room({ code: 'STANDARD', type: 'Classroom', capacity: 30 }), preferred];
      core.data.examWindows = [{ type: 'Midterm', date: '2026-11-16', start: '08:40', end: '10:30' }];
      core.data.exams = [{ type: 'Midterm', course: 'CS202', demand: 30, duration: 50, preferredClassroomType: 'Lab' }];
      const first = exams.buildExamReview(false).placements[0].assignment;
      preferred.capacity = 20;
      const fallback = exams.buildExamReview(false).placements[0].assignment;
      return [first.classroom, first.start, fallback.classroom, fallback.start];
    })).toEqual(['LAB', '09:40', 'STANDARD', '08:40']);
  });
});

test('the proctor board shows coverage, and auto-assign gives each room its own proctor', () => {
  const saved = core.clone(core.data);
  try {
    core.data.examWindows.push({ type: 'Final', date: '2027-01-05', start: '09:00', end: '12:00' });
    core.data.exams.push({
      course: 'CS201', type: 'Final', duration: 120, demand: 200, date: '2027-01-05', start: '09:00', end: '11:00',
      classroom: 'DEMO-201', extraRooms: ['DEMO-101'], roomDetails: [{ room: 'DEMO-101', staff: '', range: 'M-Z' }], invigilator: '', confirmedGroups: 'G1',
    });
    app.route('exams');
    expect(document.querySelector('#proctor-coverage-board')).not.toBeNull();
    expect(document.querySelector('#daily-limit-coverage-badge')).not.toBeNull();
    expect(all('#proctor-bookings-table tbody tr').length).toBeGreaterThanOrEqual(2);
    click('#auto-assign-proctors');
    const placed = core.data.exams.at(-1)!;
    expect(placed.invigilator).toBeTruthy();
    expect(placed.roomDetails![0].staff).toBeTruthy();
    expect(placed.invigilator).not.toBe(placed.roomDetails![0].staff);
    click('#undo');
  } finally {
    core.setData(saved);
    core.render();
  }
});

test('grading workload rule checks students / (taCount * gradingDays) <= maxGradingLoad and supports Undo', () => {
  const saved = core.clone(core.data);
  try {
    core.data.examWindows.push({ type: 'Final', date: '2027-01-12', start: '09:00', end: '12:00' });
    core.data.exams.push({
      course: 'CS201', type: 'Final', duration: 120, demand: 200, taCount: 2,
      date: '2027-01-12', start: '09:00', end: '11:00', classroom: 'DEMO-201',
    });
    app.route('exams');
    change('#exam-grading-deadline', '2027-01-15');
    change('#exam-max-grading-load', '20');
    expect(core.data.modelInputs?.exam?.gradingDeadline).toBe('2027-01-15');
    expect(core.data.modelInputs?.exam?.maxGradingLoad).toBe(20);
    expect(one('#grading-violations-badge').textContent).toContain('1');
    expect(one('#grading-violations-list').textContent).toContain('CS201');

    // Invalid calendar dates like Feb 31 are rejected by setGradingRule and validateImport
    expect(exams.setGradingRule('gradingDeadline', '2027-02-31')).toBe(false);
    expect(core.data.modelInputs?.exam?.gradingDeadline).toBe('2027-01-15');
    const badDeadline = core.clone(core.data);
    badDeadline.modelInputs = { exam: { gradingDeadline: '2027-02-31' } };
    expect(() => workspace.validateImport(badDeadline)).toThrow(/grading deadline/i);

    // Exam Record Dialog exposes taCount and minGradingDays fields
    click('[data-action="add"][data-key="exams"]');
    const form = one<HTMLFormElement>('#edit-form');
    expect(form.elements.namedItem('taCount')).not.toBeNull();
    expect(form.elements.namedItem('minGradingDays')).not.toBeNull();
    one<HTMLDialogElement>('#editor').close();

    click('#undo');
    expect(core.data.modelInputs?.exam?.maxGradingLoad).toBeUndefined();
  } finally {
    core.setData(saved);
    core.render();
  }
});
