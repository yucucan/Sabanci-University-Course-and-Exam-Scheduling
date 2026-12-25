// Changes made by hand, on random small semesters: what the page offers as free breaks no rule, and what breaks
// one is never saved without a question. fast-check shrinks a failure to its smallest semester.
import fc from 'fast-check';
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { one } from '../test/dom.ts';

let app: typeof import('../core/app.ts');
let ws: typeof import('../core/workspace.ts');
let staff: typeof import('../core/staff.ts');
let placement: typeof import('../core/placement.ts');
let site: typeof import('../site/model.ts');
let timetable: (typeof import('./model.ts'))['timetable'];
beforeAll(async () => {
  window.HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; }; // setup.ts answers yes at once
  await boot();
  app = await import('../core/app.ts');
  ws = await import('../core/workspace.ts');
  staff = await import('../core/staff.ts');
  placement = await import('../core/placement.ts');
  site = await import('../site/model.ts');
  timetable = (await import('./model.ts')).timetable;
});

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY'], HOURS = [8, 9, 10, 11];
const two = (n: number) => String(n).padStart(2, '0');
const at = (day: number, hour: number) => ({ day: DAYS[day], start: `${two(HOURS[hour])}:40`, end: `${two(HOURS[hour] + 1)}:30` });
const shut = fc.array(fc.tuple(fc.nat(2), fc.nat(3)), { maxLength: 4 }).map((cells) => Object.fromEntries(cells.map(([d, h]) => [`${d}-${HOURS[h]}`, 'Unavailable'])));
const meeting = fc.record({ placed: fc.boolean(), day: fc.nat(2), hour: fc.nat(3), room: fc.nat(2), lead: fc.nat(2), demand: fc.constantFrom(10, 30), lab: fc.boolean() });
const semester = fc.record({
  courses: fc.array(fc.array(meeting, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 4 }),
  rooms: fc.array(shut, { minLength: 3, maxLength: 3 }),
  people: fc.array(shut, { minLength: 3, maxLength: 3 }),
  block: fc.boolean(),
  rule: fc.constantFrom('', 'Different Time', 'Different Day', 'Same Day', 'Choice', 'Order'),
  most: fc.constantFrom(1, 2, 10), // hours a day
});
const PEOPLE = ['Ada L', 'Bob M', 'Cem K'];

function open(s: typeof semester extends fc.Arbitrary<infer T> ? T : never) {
  one<HTMLDialogElement>('#confirm-dialog').open = false; // a failure may have left its question
  const empty = Object.fromEntries(window.WorkspaceSchema!.WORKSPACE_TABLE_KEYS!.map((key: string) => [key, []]));
  const codes = s.courses.map((_, i) => `CS ${i + 1}`);
  const row = (code: string, m: (typeof s.courses)[0][0], i: number) => ({
    name: `${code}-${m.lab ? 'L' : ''}${i}`, demand: m.demand, instructor: PEOPLE[m.lead], teachingAssistant: '', learningAssistant: '', blocks: 1,
    ...(m.placed ? { ...at(m.day, m.hour), classroom: `R${m.room}` } : { day: '', start: '', end: '', classroom: '' }),
  });
  app.setData(ws.validateImport({
    ...empty,
    campuses: [{ name: 'C' }], buildings: [{ name: 'B', campus: 'C' }], faculties: [{ name: 'F' }],
    departments: [{ name: 'CS', abbreviation: 'CS', faculty: 'F' }], classroomTypes: [{ name: 'Lecture' }],
    timeStructure: ['Monday', 'Tuesday', 'Wednesday'].flatMap((day) => HOURS.map((h) => ({ day, start: `${two(h)}:40`, end: `${two(h + 1)}:30` }))),
    instructors: PEOPLE.map((p, i) => ({ name: p.split(' ')[0], surname: p.split(' ')[1], email: `${i}@x.edu`, role: 'Instructor', faculty: 'F', department: 'CS', min: 0, max: s.most, availability: s.people[i] })),
    classrooms: s.rooms.map((availability, i) => ({ code: `R${i}`, name: `R${i}`, capacity: i ? 40 : 20, type: 'Lecture', campus: 'C', building: 'B', gap: 0, availability })),
    courses: s.courses.map((ms, i) => ({
      code: codes[i], name: codes[i], department: 'CS', patterns: '', scheduleStatus: 'On', distributions: [],
      sections: ms.flatMap((m, j) => (m.lab ? [] : [row(codes[i], m, j)])),
      labs: ms.flatMap((m, j) => (m.lab ? [{ ...row(codes[i], m, j), scheduleType: 'Weekly', linkedSection: '', pattern: '', activityType: 'Lab' }] : [])),
    })),
    orderRules: s.rule === 'Order' && codes.length > 1 ? [{ name: 'o', before: codes[0], after: codes[1], enforcement: 'Hard', importance: 50 }] : [],
    standardRules: s.rule && s.rule !== 'Order' && codes.length > 1 ? [{ name: 'r', type: s.rule === 'Choice' ? 'Different Time' : s.rule, ...(s.rule === 'Choice' ? { blockPolicy: 'Multi-Section Choice' } : {}), elements: codes.slice(0, 2).join(', '), enforcement: 'Hard', importance: 50 }] : [],
    modelInputs: s.block ? { course: { tables: { academic_blocks: codes.map((course) => ({ block: 'P', course })) } } } : {},
  }) as typeof app.data);
}
const errors = () => staff.scheduleIssues();
const fresh = (before: ReturnType<typeof errors>) => placement.addedErrors(before, errors()).map((i) => i.title);
/** Another seed looks at other semesters: EDITS_SEED=7 npx vitest run edits */
const SEED = Number(process.env.EDITS_SEED || 0);
const asked = () => one<HTMLDialogElement>('#confirm-dialog').open;

test('a place that the page offers breaks no rule and is saved without a question', () => {
  let offered = 0;
  fc.assert(fc.property(semester, fc.nat(), (s, which) => {
    open(s);
    const pool = ws.allSessions(), session = pool[which % pool.length], start = JSON.stringify(app.data);
    const places = [
      ...site.freePlaces(session, 50).map((p) => ({ day: p.day, start: p.start, end: p.end, room: p.room!.code })),
      ...site.fittingRooms(session).flatMap((r) => [...site.freeStarts(session, r).values()].map((p) => ({ ...p, room: r.code }))),
    ];
    for (const to of places) {
      app.setData(JSON.parse(start));
      const before = errors();
      const saved = timetable.move(session, to);
      offered++;
      expect({ to, session: session.name, saved, asked: asked(), fresh: fresh(before) }).toEqual({ to, session: session.name, saved: true, asked: false, fresh: [] });
    }
  }), { numRuns: 60, seed: SEED + 1 });
  expect(offered).toBeGreaterThan(100);
}, 60_000); // 60 semesters with every free place of a class: 3 s alone, more beside other tests

test('a move that breaks a rule asks first; No changes nothing, Yes saves it, and Undo takes it back', () => {
  let questions = 0;
  fc.assert(fc.property(semester, fc.nat(), fc.nat(2), fc.nat(3), fc.nat(2), (s, which, day, hour, room) => {
    open(s);
    const pool = ws.allSessions(), session = pool[which % pool.length], start = JSON.stringify(app.data), before = errors();
    const to = { ...at(day, hour), room: `R${room}` };
    const saved = timetable.move(session, to);
    if (asked()) {
      questions++;
      expect([saved, JSON.stringify(app.data)]).toEqual([false, start]);
      one('#confirm-no').click();
      expect(JSON.stringify(app.data)).toBe(start);
      timetable.move(session, to);
      one('#confirm-yes').click();
      expect(fresh(before)).not.toEqual([]);
    } else if (saved) expect(fresh(before)).toEqual([]);
    else return expect(JSON.stringify(app.data)).toBe(start);
    const now = ws.allSessions().find((x) => x.name === session.name)!;
    expect([now.day, now.start, now.end, now.classroom]).toEqual([to.day, to.start, to.end, to.room]);
    ws.undoLocally();
    expect(JSON.stringify(app.data)).toBe(start);
  }), { numRuns: 150, seed: SEED + 2 });
  expect(questions).toBeGreaterThan(20);
}, 60_000);
