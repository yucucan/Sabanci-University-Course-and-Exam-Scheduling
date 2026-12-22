// Bugs found by the December 2026 frontend review. Each case is a small semester built for it; the
// expected results are those of the website's solver checks (prototype/semester_check.py).
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { boot } from '../test/boot.ts';

let app: typeof import('./app.ts');
let ws: typeof import('./workspace.ts');
let staff: typeof import('./staff.ts');
let review: typeof import('./schedule-review.ts');
let exams: typeof import('./exams.ts');
let planning: typeof import('./planning.ts');
let timetable: typeof import('../timetable/model.ts');
beforeAll(async () => {
  await boot();
  app = await import('./app.ts');
  ws = await import('./workspace.ts');
  staff = await import('./staff.ts');
  review = await import('./schedule-review.ts');
  exams = await import('./exams.ts');
  planning = await import('./planning.ts');
  timetable = await import('../timetable/model.ts');
});

type Fields = Record<string, unknown>;
const week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const two = (n: number) => String(n).padStart(2, '0');
const grid = (hours = [8, 9, 10, 11, 12, 13, 14, 15]) => week.flatMap((day) => hours.map((h) => ({ day, start: `${two(h)}:40`, end: `${two(h + 1)}:30` })));
const section = (name: string, more: Fields = {}) => ({
  name, demand: 20, instructor: 'Ada L', teachingAssistant: '', learningAssistant: '', classroom: 'R1', day: 'MONDAY', start: '08:40', end: '10:30', ...more,
});
const open = { day: '', start: '', end: '', classroom: '' };
const lab = (name: string, more: Fields = {}) => ({ ...section(name), scheduleType: 'Weekly', linkedSection: '', pattern: '', activityType: 'Lab', ...more });
const course = (code: string, sections: Fields[], labs: Fields[] = []) => ({
  code, name: code, department: 'CS', patterns: '', scheduleStatus: 'On', sections, labs, distributions: [],
});
const person = (name: string, surname: string, role = 'Instructor') => ({
  name, surname, email: `${name}${surname}@x.edu`.toLowerCase(), role, faculty: 'F', department: 'CS', min: 0, max: 10,
});
const room = (code: string, capacity = 50) => ({ code, name: code, capacity, type: 'Lecture', campus: 'C', building: 'B', gap: 0 });
const oddWeeks = { scheduleType: 'Biweekly', weekAnchor: '2026-09-28' };
const evenWeeks = { scheduleType: 'Biweekly', weekAnchor: '2026-10-05' };
const block = (...codes: string[]) => ({ course: { tables: { academic_blocks: codes.map((code) => ({ block: 'P', course: code })) } } });

function semester(courses: Fields[], more: Fields = {}) {
  const empty = Object.fromEntries(window.WorkspaceSchema!.WORKSPACE_TABLE_KEYS!.map((key: string) => [key, []]));
  app.setData(
    ws.validateImport({
      ...empty,
      campuses: [{ name: 'C' }],
      buildings: [{ name: 'B', campus: 'C' }],
      faculties: [{ name: 'F' }],
      departments: [{ name: 'CS', abbreviation: 'CS', faculty: 'F' }],
      classroomTypes: [{ name: 'Lecture' }],
      timeStructure: grid(),
      instructors: [person('Ada', 'L'), person('Bob', 'M'), person('Tia', 'A', 'Teaching Assistant'), person('Cem', 'K')],
      classrooms: [room('R1'), room('R2'), room('R3')],
      courses,
      ...more,
    }) as typeof app.data,
  );
}
const errors = () => staff.scheduleIssues().filter((i) => i.severity === 'error').map((i) => i.title);
const unplaced = () => ws.allSessions().filter((s) => !ws.isScheduled(s)).length;
const exam = (code: string, more: Fields = {}) => ({ course: code, type: 'Final', duration: 120, demand: 20, invigilator: '', confirmedGroups: '', ...more });

describe('schedule review', () => {
  test('places a second meeting that has no time yet', () => {
    semester([course('A1', [section('A1.A', { additionalMeetings: [{ ...open, blocks: 1 }] })])]);
    expect(unplaced()).toBe(1);
    review.setScheduleReview(review.buildScheduleReview('review', 50));
    review.applyScheduleReview();
    expect(unplaced()).toBe(0);
  });

  test('places both parts of a 2+1 section and lists both changes', () => {
    semester([course('A1', [section('A1.A', { ...open, pattern: '2+1' })])]);
    const made = review.buildScheduleReview('review', 50);
    expect(made.changes.map((c) => c.changeType)).toEqual(['Newly placed', 'Newly placed']);
    review.setScheduleReview(made);
    review.applyScheduleReview();
    expect(ws.allSessions().map((s) => ws.minutes(s.end) - ws.minutes(s.start)).sort()).toEqual([110, 50]);
  });

  test('keeps the part of a 2+1 section that found no place visible as unplaced', () => {
    // One teaching day: the two parts fit in it, but the room and the teacher are free for two hours only.
    semester([course('A1', [section('A1.A', { ...open, pattern: '2+1' })])], { timeStructure: grid([8, 9]).slice(0, 2) });
    review.setScheduleReview(review.buildScheduleReview('review', 50));
    review.applyScheduleReview();
    expect(ws.allSessions()).toHaveLength(2);
    expect(unplaced()).toBe(1);
  });

  test("does not offer a time at which the section's assistant teaches", () => {
    semester([
      course('A1', [section('A1.A', { ...open, teachingAssistant: 'tiaa@x.edu' })]),
      course('A2', [section('A2.A', { instructor: 'Bob M', teachingAssistant: 'tiaa@x.edu', classroom: 'R2' })]),
    ]);
    const s = ws.allSessions()[0];
    const probe = (start: string, end: string) =>
      review.probeSessionSlotFast(s, { day: 'MONDAY', start, end }, app.data.classrooms, review.buildFastPlacementIndex(ws.allSessions())).freeRooms.length;
    expect(probe('08:40', '10:30')).toBe(0);
    expect(probe('10:40', '12:30')).toBe(3);
  });

  test('offers the hour of a lab that runs in the other weeks', () => {
    semester([course('A1', [], [lab('A1.L', { ...oddWeeks }), lab('A1.M', { ...evenWeeks, ...open })])]);
    const s = ws.allSessions()[1];
    const free = review.probeSessionSlotFast(s, { day: 'MONDAY', start: '08:40', end: '10:30' }, app.data.classrooms, review.buildFastPlacementIndex(ws.allSessions())).freeRooms;
    expect(free.map((r) => r.code)).toContain('R1');
  });
});

describe('schedule checks agree with the solver', () => {
  test("a lab without a linked section may not overlap the course's only lecture", () => {
    semester([course('A1', [section('A1.A')], [lab('A1.L', { instructor: 'Bob M', classroom: 'R2' })])]);
    expect(errors()).toEqual(['Linked lecture overlap']);
  });

  test('a week anchor left on a weekly lab is ignored', () => {
    semester([course('A1', [], [lab('A1.L', { weekAnchor: '2026-09-28' }), lab('A1.M', evenWeeks)])]);
    expect(errors()).toContain('Classroom overlap');
  });

  test('alternate-week labs share an assistant, a rule and a daily limit without a clash', () => {
    const labs = [lab('A1.L', { ...oddWeeks, teachingAssistant: 'tiaa@x.edu' }), lab('A2.L', { ...evenWeeks, teachingAssistant: 'tiaa@x.edu' })];
    semester([course('A1', [], [labs[0]]), course('A2', [], [labs[1]])], {
      standardRules: [{ name: 'r', type: 'Different Time', elements: 'A1, A2', enforcement: 'Hard', importance: 50 }],
      orderRules: [{ name: 'o', before: 'A1', after: 'A2', enforcement: 'Hard', importance: 50 }],
    });
    expect(errors()).toEqual([]);
    semester([course('A1', [], [labs[0], lab('A1.N', { ...evenWeeks, start: '11:40', end: '13:30', teachingAssistant: 'tiaa@x.edu' })])], {
      instructors: [person('Ada', 'L'), { ...person('Tia', 'A', 'Teaching Assistant'), max: 2 }],
    });
    expect(staff.scheduleIssues().map((i) => i.title)).not.toContain('Daily teaching limit exceeded');
  });

  test('renaming a course keeps its academic blocks for the solver', () => {
    semester([course('A1', [section('A1.A', { codes: 'A1/B7' })]), course('A2', [section('A2.A', { instructor: 'Bob M', classroom: 'R2', codes: 'A2/A1' })])], {
      modelInputs: block('A1', 'A2'),
    });
    const old = app.data.courses[0];
    ws.renameReferences('courses', old, { ...old, code: 'A9' });
    expect(app.data.courses.map((c) => c.sections[0].codes)).toEqual(['A9/B7', 'A2/A9']);
  });

  test('academic blocks reach a section through a cross-listed code', () => {
    semester([course('A1', [section('A1.A', { codes: 'A1/A5' })]), course('A2', [section('A2.A', { instructor: 'Bob M', classroom: 'R2' })])], {
      modelInputs: block('A5', 'A2'),
    });
    expect(errors()).toEqual(['Academic block violation: P']);
    const s = ws.allSessions()[0];
    const probe = review.probeSessionSlotFast(s, { day: 'MONDAY', start: '08:40', end: '10:30' }, app.data.classrooms, review.buildFastPlacementIndex(ws.allSessions()));
    expect(probe.freeRooms).toEqual([]);
  });

  test('a coordinator-only lab is not rejected by every room because its lead teaches elsewhere', () => {
    semester([course('A1', [section('A1.A')]), course('A2', [], [lab('A2.L', { staffPolicy: 'Coordinator Only', classroom: 'R2' })])]);
    expect(errors()).toEqual([]);
    const target = ws.allSessions()[1];
    expect(staff.roomCandidates(target, '', 50).filter((c) => !c.reasons.length).map((c) => c.room.code)).toEqual(['R2', 'R3']);
  });

  test('a rule switched from Soft back to All-Pairs is hard again', () => {
    semester([course('A1', [section('A1.A')]), course('A2', [])], {
      standardRules: [{ name: 'r', type: 'Different Time', elements: 'A1, A2', enforcement: 'Hard', importance: 50 }],
    });
    planning.setBlockPolicy({ kind: 'standardRule', index: 0, id: 'r' }, 'Soft (Weighted)');
    expect(app.data.standardRules[0].enforcement).toBe('Soft');
    planning.setBlockPolicy({ kind: 'standardRule', index: 0, id: 'r' }, 'All-Pairs');
    expect(app.data.standardRules[0].enforcement).toBe('Hard');
  });
});

describe('timetable editor', () => {
  test('keeps offering the current time when it is not a teaching block', () => {
    semester([course('A1', [section('A1.A', { start: '18:40', end: '20:30', sourceType: 'lecture' })])]);
    const choices = timetable.slotChoices(ws.allSessions()[0], 'MONDAY').map((c) => c.value);
    expect(choices).toContain('18:40|20:30');
    expect(choices).toContain('08:40|10:30');
  });

  test('judges the times of a day without teaching blocks for that day', () => {
    semester([course('A1', [section('A1.A')]), course('A2', [section('A2.A', { instructor: 'Bob M', day: 'TUESDAY' })])]);
    const choices = timetable.slotChoices(ws.allSessions()[1], 'SATURDAY');
    expect(new Set(choices.map((c) => c.value)).size).toBe(choices.length);
    expect(choices.every((c) => c.label.includes('✓'))).toBe(true); // nobody teaches on Saturday
  });
});

describe('exams', () => {
  const windowOf = (date: string, start: string, end: string, more: Fields = {}) => ({ type: 'Final', date, start, end, ...more });

  test('rescheduling never gives the room of an exam that stays to another exam', () => {
    semester([course('A1', []), course('A2', [])], {
      classrooms: [room('R1')],
      examWindows: [windowOf('2027-01-04', '09:00', '11:00')],
      exams: [exam('A1', { demand: 60, date: '2027-01-04', start: '09:00', end: '11:00', classroom: 'R1' }), exam('A2')],
    });
    const made = exams.buildExamReview(false, { rescheduleAssigned: true });
    expect(made.placements).toEqual([]);
    expect(made.unallocated.map((u) => u.exam.course).sort()).toEqual(['A1', 'A2']);
  });

  test('a proctor who is unavailable at the new time is not kept', () => {
    semester([course('A1', [])], {
      examWindows: [windowOf('2027-01-04', '09:00', '11:00')],
      instructors: [person('Ada', 'L'), { ...person('Bob', 'M'), availability: { '0-8': 'Unavailable', '0-9': 'Unavailable', '0-10': 'Unavailable' } }],
      exams: [exam('A1', { demand: 90, date: '2027-01-05', start: '09:00', end: '11:00', classroom: 'R1', extraRooms: ['R2'], roomDetails: [{ room: 'R2', staff: 'bobm@x.edu', range: '' }] })],
    });
    const [placed] = exams.buildExamReview(false, { rescheduleAssigned: true, splitAcrossRooms: true }).placements;
    expect(placed.assignment.date).toBe('2027-01-04');
    expect(placed.assignment.roomDetails!.map((d) => d.staff)).toEqual(['', '']);
  });

  test('an empty assistant count falls back to the imported one', () => {
    semester([course('A1', [])], { modelInputs: { exam: { gradingDeadline: '2027-01-06', maxGradingLoad: 10 } } });
    const long = exam('A1', { demand: 90, taCount: '', assistantCount: 2 });
    expect(exams.examGradingViolation(long as never, '2027-01-04')).toContain('22.5');
  });

  test('an exam inside an official period starts when the period starts', () => {
    semester([course('A1', [])], {
      examWindows: [windowOf('2027-01-04', '09:00', '11:30', { officialPeriod: true })],
      exams: [exam('A1', { date: '2027-01-04', start: '09:15', end: '11:15', classroom: 'R1' })],
    });
    expect(exams.examFindings(app.data.exams[0], 0, app.data.exams)).toHaveLength(1);
    app.data.exams[0].start = '09:00';
    app.data.exams[0].end = '11:00';
    expect(exams.examFindings(app.data.exams[0], 0, app.data.exams)).toEqual([]);
  });
});

describe('a run of a shared semester', () => {
  test('uses the stage and options chosen on the page', async () => {
    const { sharedSemester } = await import('./shared.ts');
    const { scheduleSettings } = await import('./proposal.ts');
    const model = await import('../planning/model.ts');
    const examPage = await import('../exams/model.ts');
    const sent: Fields[] = [];
    vi.spyOn(sharedSemester, 'snapshot').mockReturnValue({ term: '202601', role: 'editor' } as never);
    vi.spyOn(sharedSemester, 'handle').mockImplementation(async (_action, form) => void sent.push(Object.fromEntries(form as FormData)));
    const kept = { stage: scheduleSettings.stage, relax: { ...scheduleSettings.relax } };
    try {
      scheduleSettings.stage = 'postreg';
      Object.assign(scheduleSettings.relax, { unlockFixedTimes: false, allowRoomOverflow: true, softRulesAndCohorts: true });
      model.planning.generate();
      expect(sent[0]).toMatchObject({ kind: 'courses', freezeTimes: 'on', rel_allowOverflow: 'on', rel_hardRulesToSoft: 'on', rel_academicBlocks: 'soft' });
      expect(sent[0]).not.toHaveProperty('rel_unlockFixedTimes');
      scheduleSettings.stage = 'repair';
      model.planning.generate();
      expect(sent[1]).toMatchObject({ repairMode: 'on' });
      Object.assign(exams.examRelaxSettings, { rescheduleAssigned: true, allowSeatOverflow: true });
      examPage.exams.generate();
      expect(sent[2]).toMatchObject({ kind: 'exams', reschedule: 'on', rel_examAllowOverflow: 'on' });
    } finally {
      scheduleSettings.stage = kept.stage;
      Object.keys(scheduleSettings.relax).forEach((k) => delete (scheduleSettings.relax as Fields)[k]);
      Object.assign(scheduleSettings.relax, kept.relax);
      Object.assign(exams.examRelaxSettings, { rescheduleAssigned: false, allowSeatOverflow: false });
      vi.restoreAllMocks();
    }
  });
});
