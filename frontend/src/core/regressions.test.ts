// Bugs found by the December 2026 frontend review. Each case is a small semester built for it; the
// expected results are those of the website's solver checks (prototype/semester_check.py).
import { fireEvent } from '@testing-library/react';
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { one } from '../test/dom.ts';

let app: typeof import('./app.ts');
let ws: typeof import('./workspace.ts');
let staff: typeof import('./staff.ts');
let review: typeof import('./placement.ts');
let exams: typeof import('./exams.ts');
let planning: typeof import('./planning.ts');
let site: typeof import('../site/model.ts');
let run: typeof import('../site/run.ts');
let timetable: typeof import('../timetable/model.ts');
beforeAll(async () => {
  await boot();
  app = await import('./app.ts');
  ws = await import('./workspace.ts');
  staff = await import('./staff.ts');
  review = await import('./placement.ts');
  exams = await import('./exams.ts');
  planning = await import('./planning.ts');
  site = await import('../site/model.ts');
  run = await import('../site/run.ts');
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
const exam = (code: string, more: Fields = {}) => ({ course: code, type: 'Final', duration: 120, demand: 20, invigilator: '', confirmedGroups: '', ...more });

describe('free places', () => {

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
    expect(site.roomsAt(target).map((r) => r.code)).toEqual(['R2', 'R3']);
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

/** Saves the edit dialog of a record with these fields changed. */
function save(key: 'courses' | 'sections' | 'labs' | 'exams', index: number, parent: number | undefined, values: Record<string, string>) {
  app.edit(key, index, parent);
  const form = one<HTMLFormElement>('#edit-form');
  for (const [name, value] of Object.entries(values)) (form.elements.namedItem(name) as HTMLInputElement).value = value;
  fireEvent.submit(form);
}
const titles = () => site.findings().problems.map((p) => p.kind);
const imported = (type: string, more: Fields = {}) => ({ sourceType: type, ...more });

describe('labs taught by assistants', () => {
  const labs = [lab('A1.L', imported('recitation', { start: '11:40', end: '12:30' })), lab('A1.M', imported('recitation', { day: 'TUESDAY', start: '08:40', end: '09:30', classroom: 'R2' }))];

  test('saving a lab in its dialog leaves the policy of every lab as it was', () => {
    semester([course('A1', [section('A1.A')], labs)]);
    save('labs', 0, 0, { demand: '21' });
    expect(app.data.courses[0].labs[0].demand).toBe(21);
    expect(app.data.courses[0].labs[0].staffPolicy || '').toBe('');
    expect(run.assistantsTeach()).toBe(true);
  });

  test('the page and a run check the lead of the same labs', () => {
    // Labs of past semesters have no source type.
    for (const source of [{}, { sourceType: 'recitation' }])
      for (const policy of [undefined, 'Check Conflicts']) {
        const other = lab('A2.N', { ...source, start: '13:40', end: '14:30', staffPolicy: policy });
        semester([course('A1', [section('A1.A', { end: '09:30' })]), course('A2', [], [lab('A2.L', { ...source, end: '09:30', classroom: 'R2' }), other])]);
        expect(titles().includes('Instructor overlap')).toBe(!run.assistantsTeach());
        expect(run.assistantsTeach()).toBe(!policy);
      }
  });

  test('free places of a lab respect the hours of its assistant', () => {
    const away = Object.fromEntries([8, 9, 10, 11, 12, 13, 14, 15].map((h) => ['0-' + h, 'Unavailable']));
    semester([course('A1', [], [lab('A1.L', { day: 'TUESDAY', staffPolicy: 'Coordinator Only', teachingAssistant: 'tiaa@x.edu' })])], {
      instructors: [person('Ada', 'L'), { ...person('Tia', 'A', 'Teaching Assistant'), availability: away }],
    });
    const s = ws.allSessions()[0];
    expect([...site.freeStarts(s).keys()].filter((k) => k.startsWith('MONDAY'))).toEqual([]);
    expect(site.freePlaces(s, 99).filter((p) => p.day === 'MONDAY')).toEqual([]);
  });
});

describe('problems a run would reject', () => {
  test('two meetings of a class on one day', () => {
    semester([course('A1', [section('A1.A', { end: '09:30', additionalMeetings: [{ day: 'TUESDAY', start: '12:40', end: '13:30', classroom: 'R1', blocks: 1 }] })])]);
    const second = ws.allSessions()[1];
    expect([...site.freeStarts(second).keys()].filter((k) => k.startsWith('MONDAY'))).toEqual([]);
    expect(titles()).toEqual([]);
    timetable.timetable.move(second, { day: 'MONDAY', start: '12:40', end: '13:30', room: 'R1' });
    expect(titles()).toEqual(['Two meetings of a class on one day']);
  });

  test('a room without the equipment the class needs', () => {
    semester([course('A1', [section('A1.A', { equipment: 'lab;projector' })])], { classrooms: [{ ...room('R1'), equipment: 'projector' }, { ...room('LAB'), equipment: 'projector;lab' }] });
    expect(site.fittingRooms(ws.allSessions()[0]).map((r) => r.code)).toEqual(['LAB']);
    expect(titles()).toEqual(['Room without the needed equipment']);
  });

  test('a recitation at the time of any lecture of its course', () => {
    semester([course('A1', [section('A1.A'), section('A1.B', { day: 'TUESDAY' })], [lab('A1.L', { instructor: 'Bob M', classroom: 'R2' })])]);
    expect(titles()).toEqual(['Linked lecture overlap']);
  });

  test('a group of courses from different halves of the term may share an hour', () => {
    const halves = [{ fromDate: '2026-09-28', toDate: '2026-11-15' }, { fromDate: '2026-11-16', toDate: '2027-01-10' }];
    const rule = { name: 'Year 1', type: 'Different Time', elements: 'A1, A2', enforcement: 'Hard', importance: 50, blockPolicy: 'Multi-Section Choice' };
    const both = (dates: Fields[]) => semester([course('A1', [section('A1.A', dates[0])]), course('A2', [section('A2.A', { instructor: 'Bob M', classroom: 'R2', ...dates[1] })])], { standardRules: [rule] });
    both(halves);
    expect(errors()).toEqual([]);
    both([{}, {}]);
    expect(errors()).toHaveLength(1);
  });

  test('courses of one department and term may overlap, with a remark', () => {
    const distributions = [{ term: 1, department: 'CS', percentage: 100 }];
    semester([{ ...course('A1', [section('A1.A')]), distributions }, { ...course('A2', [section('A2.A', { instructor: 'Bob M', classroom: 'R2' })]), distributions }]);
    expect(errors()).toEqual([]);
    expect(staff.scheduleIssues().map((i) => i.title)).toContain('Student cohort clash (same department & term)');
  });
});

test('a problem points at the class of its own course when two courses use one section name', () => {
  semester([course('A1', [section('A')]), course('A2', [section('A', { instructor: 'Bob M', day: 'TUESDAY' })])], {
    instructors: [person('Ada', 'L'), { ...person('Bob', 'M'), availability: { '1-8': 'Unavailable' } }],
  });
  expect(site.findings().problems.map((p) => p.sessions[0].course)).toEqual(['A2']);
});

test('a class made on the site and then shortened counts its hours again', () => {
  semester([course('A1', [section('A1.A', open)])]);
  timetable.timetable.move(ws.allSessions()[0], { day: 'MONDAY', start: '08:40', end: '10:30', room: 'R1' });
  save('sections', 0, 0, { end: '09:30' });
  expect(app.data.courses[0].sections[0]).toMatchObject({ end: '09:30', blocks: 1 });
});

test('imported classes may have a second teacher, or no teacher yet', () => {
  semester([course('A1', [section('A1.A', imported('lecture', { teachingAssistant: 'bobm@x.edu' })), section('A1.B', imported('lecture', { instructor: '', day: 'TUESDAY' }))])]);
  expect(app.data.courses[0].sections).toHaveLength(2);
});

describe('exams', () => {
  test('a grading limit without a due date or grading days compares nothing', () => {
    semester([course('A1', [])], { modelInputs: { exam: { maxGradingLoad: 5 } } });
    expect(exams.examGradingViolation(exam('A1', { taCount: 1 }) as never, '2027-01-04')).toBeNull();
  });

  test('clearing the assistants of an imported exam clears them for the load too', () => {
    semester([course('A1', [])], { exams: [exam('A1', { taCount: 2, assistantCount: 2 })] });
    save('exams', 0, undefined, { taCount: '' });
    expect(exams.examGradingViolation({ ...app.data.exams[0], minGradingDays: 1 } as never, '2027-01-04')).toBeNull();
    app.data.modelInputs = { exam: { maxGradingLoad: 5 } } as never;
    expect(exams.examGradingViolation({ ...app.data.exams[0], minGradingDays: 1 } as never, '2027-01-04')).toBeNull();
  });

  const windowOf = (date: string, start: string, end: string, more: Fields = {}) => ({ type: 'Final', date, start, end, ...more });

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


describe('found by the review of December 23, 2026', () => {
  const at = (day: string, hour: number, classroom = 'R1') => ({ day, start: `${two(hour)}:40`, end: `${two(hour + 1)}:30`, classroom });
  const session = (name: string) => ws.allSessions().find((s) => s.name === name)!;
  const free = (name: string, slot: Fields) =>
    review.probeSessionSlotFast(session(name), slot as never, app.data.classrooms, review.buildFastPlacementIndex(ws.allSessions())).freeRooms.map((r) => r.code);

  test('an imported class with two teachers, or none yet, can be moved and edited', () => {
    semester([course('A1', [section('A1.A', { sourceType: 'lecture', teachingAssistant: 'bobm@x.edu' }), section('A1.B', { ...at('TUESDAY', 8), sourceType: 'lecture', instructor: '' })])]);
    expect(errors().filter((title) => title.startsWith('Invalid'))).toEqual([]);
    for (const name of ['A1.A', 'A1.B']) expect(timetable.timetable.move(session(name), { day: 'FRIDAY', start: name === 'A1.A' ? '08:40' : '12:40', end: name === 'A1.A' ? '10:30' : '13:30', room: 'R1' }), name).toBe(true);
    save('sections', 0, 0, { demand: '21' });
    expect(app.data.courses[0].sections[0]).toMatchObject({ demand: 21, day: 'FRIDAY', teachingAssistant: 'bobm@x.edu' });
  });

  test('an assistant needs the travel time between two buildings as well', () => {
    semester([course('A1', [section('A1.A', { ...at('MONDAY', 8), teachingAssistant: 'tiaa@x.edu' })]), course('A2', [section('A2.A', { ...at('MONDAY', 9, 'R2'), instructor: 'Bob M', teachingAssistant: 'tiaa@x.edu' })])], {
      buildings: [{ name: 'B', campus: 'C' }, { name: 'Z', campus: 'C' }], classrooms: [room('R1'), { ...room('R2'), building: 'Z' }],
      buildingTravel: [{ from: 'B', to: 'Z', minutes: 20 }],
    });
    expect(errors()).toEqual(['Unreachable consecutive buildings (travel time)']);
    expect(free('A2.A', at('MONDAY', 9))).toEqual(['R1']);
  });

  test('parallel lectures of one course are no conflict for the people who give them together', () => {
    const parallel = (name: string, classroom: string) => section(name, { classroom, teachingAssistant: 'tiaa@x.edu', sourceType: 'lecture' });
    semester([course('A1', [parallel('A1.A', 'R1'), parallel('A1.B', 'R2')])]);
    expect(errors()).toEqual([]);
    semester([course('A1', [parallel('A1.A', 'R1')]), course('A2', [parallel('A2.A', 'R2')])]);
    expect(errors()).toContain('Teaching staff overlap');
  });

  test('a group of the Rules page keeps the only class of its kind apart, as a run does', () => {
    const labs = [lab('A1.L', { ...at('MONDAY', 8, 'R2'), instructor: 'Cem K' }), lab('A1.R', { ...at('TUESDAY', 8, 'R2'), instructor: 'Cem K', activityType: 'Recitation' })];
    semester([course('A1', [section('A1.A', at('FRIDAY', 8))], labs), course('A2', [section('A2.A', { ...at('MONDAY', 8), instructor: 'Bob M' })])], {
      standardRules: [{ name: 'Y1', type: 'Different Time', elements: 'A1, A2', enforcement: 'Hard', importance: 50, blockPolicy: 'Multi-Section Choice' }],
    });
    expect(errors()).toEqual(['Academic block violation: Y1']);
    expect(free('A2.A', at('TUESDAY', 8))).toEqual([]);
    expect(free('A2.A', at('WEDNESDAY', 8))).not.toEqual([]);
  });

  test('a slash in a course code neither takes it out of its block nor survives a rename', () => {
    semester([course('A/B 1', [section('A/B 1-0', { codes: 'A/B 1' })]), course('C1', [section('C1.A', { instructor: 'Bob M', classroom: 'R2' })])],
      { modelInputs: { course: { tables: { academic_blocks: [{ block: 'P', course: 'A/B 1' }, { block: 'P', course: 'C1' }] } } } });
    expect(errors()).toEqual(['Academic block violation: P']);
    save('courses', 0, undefined, { code: 'A/B 2' });
    expect(app.data.courses[0].sections[0].codes).toBe('A/B 2');
  });

  test('a group with a free combination is not called impossible because a course has many lectures', () => {
    const lectures = Array.from({ length: 12 }, (_, i) => section('A1.' + i, at(week[Math.floor(i / 3)].toUpperCase(), 8 + (i % 3))));
    const labs = Array.from({ length: 5 }, (_, i) => lab('A1.L' + i, { ...at('FRIDAY', 8 + i), instructor: 'Cem K' }));
    semester([course('A1', lectures, labs), course('A2', [section('A2.A', { day: 'FRIDAY', start: '08:40', end: '12:30', classroom: 'R2', instructor: 'Bob M' })])]);
    expect(planning.checkBlockCohortFeasibility(app.data, ['A1', 'A2']).feasible).toBe(true);
  });

  test('the room type a course asks for is a requirement, as in a run', () => {
    semester([{ ...course('A1', [section('A1.A')]), classRequirements: 'Studio' }], { classroomTypes: [{ name: 'Lecture' }, { name: 'Studio' }] });
    expect(errors()).toEqual(['Technical room requirement mismatch']);
    semester([{ ...course('A1', [section('A1.A')]), classRequirements: 'Unknown here' }]);
    expect(errors()).toEqual([]);
  });

  test('clearing the assistants in the panel of an imported exam clears both counts', async () => {
    const { examFrom, formOf } = await import('../site/Exams.tsx');
    const old = exam('A1', { taCount: 2, assistantCount: 2 }) as never;
    const cleared = examFrom({ ...formOf(old), taCount: '' }, old);
    semester([course('A1', [])], { modelInputs: { exam: { maxGradingLoad: 5 } } });
    expect(exams.examGradingViolation({ ...cleared, minGradingDays: 1 }, '2027-01-04')).toBeNull();
  });

  test('a final after the day the grades are due is a problem', () => {
    semester([course('A1', [])], { modelInputs: { exam: { gradingDeadline: '2027-01-04' } } });
    expect(exams.examGradingViolation(exam('A1') as never, '2027-01-05')).toBeTruthy();
    expect(exams.examGradingViolation(exam('A1') as never, '2027-01-04')).toBeNull();
  });
});
