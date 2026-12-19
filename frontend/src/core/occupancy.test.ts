// Room occupancy models on the small example (data.js): room windows and peak demand, availability,
// the room filters, the classroom finder, the heatmap and its inspector, room timetables and their event
// layout, and the synthetic room example with its room recommendations.
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { click } from '../test/dom.ts';

let core: typeof import('./app.ts');
let occupancy: typeof import('./occupancy.ts');
let workspace: typeof import('./workspace.ts');
let roomCandidates: typeof import('./staff.ts').roomCandidates;
beforeAll(async () => {
  await boot('small');
  core = await import('./app.ts');
  occupancy = await import('./occupancy.ts');
  workspace = await import('./workspace.ts');
  ({ roomCandidates } = await import('./staff.ts'));
});
beforeEach(() => core.setData(core.clone(window.EXAMPLE_DATA)));

const room = (index = 0) => core.data.classrooms[index];
const monday = (start: string, end: string, index = 0) => occupancy.roomWindow(room(index), 'MONDAY', start, end);
const mondayMorning = () => occupancy.slotOccupancy(core.data.classrooms, 'MONDAY', '09:30', '10:30');
/** The room filters as the Classrooms page starts them, for Monday 09:30–10:30. */
const view = (changes: Record<string, unknown> = {}) =>
  Object.assign(occupancy.roomViewDefaults(), { day: 'MONDAY', start: '09:30', end: '10:30' }, changes);

describe('room windows', () => {
  test('one of nine rooms holds CS101 on Monday morning; the edges of a class are free', () => {
    expect(mondayMorning().occupied).toBe(1);
    expect(mondayMorning().percent).toBe(11);
    expect(monday('11:20', '12:20').free).toBe(true);
    expect(monday('09:00', '09:30').free).toBe(true);
    expect(monday('11:19', '12:00').occupied).toBe(true);
    expect(monday('09:30', '10:30').seatFill).toBe(50);
  });

  test('peak demand does not add up classes that follow each other, nor count a room twice', () => {
    const sections = core.data.courses[0].sections;
    sections.push({ ...sections[0], name: 'Sequential', start: '11:20', end: '12:20', demand: 40 });
    expect(monday('09:30', '12:20').peakDemand).toBe(60);
    expect(monday('09:30', '12:20').collision).toBe(false);
    sections.push({ ...sections[0], name: 'Conflict', demand: 80 });
    expect(monday('09:30', '10:30').peakDemand).toBe(140);
    expect(monday('09:30', '10:30').collision).toBe(true);
    expect(mondayMorning().occupied).toBe(1);
  });

  test('an empty room marked unavailable is not free', () => {
    room(1).availability = { '0-9': 'Unavailable' };
    expect(monday('09:30', '10:30', 1).free).toBe(false);
    expect(monday('09:30', '10:30', 1).blocked).toBe(true);
    expect(mondayMorning().blocked).toBe(1);
  });
});

describe('the room filters and the classroom finder', () => {
  test('several room types add up; a seat minimum narrows them', () => {
    expect(occupancy.roomsInScope(view({ types: ['Computer Laboratory', 'Amphitheater'] }))).toHaveLength(3);
    expect(occupancy.roomsInScope(view({ types: ['Computer Laboratory', 'Amphitheater'], minSeats: 100 }))).toHaveLength(2);
  });

  test('lists occupied rooms with their page, refuses a window that ends before it starts, and lists all for any day', () => {
    const occupied = occupancy.classroomFinderModel(view({ status: 'occupied' }));
    expect(occupied.rows).toHaveLength(1);
    expect(occupied.rows[0].href.startsWith('#occupancy/room/')).toBe(true);
    const backwards = occupancy.classroomFinderModel(view({ end: '08:00' }));
    expect(backwards.valid).toBe(false);
    expect(backwards.rows).toHaveLength(0);
    expect(occupancy.classroomFinderModel(view({ day: '' })).rows).toHaveLength(9);
  });

  test('search narrows the rooms, and clearing it keeps the other filters', () => {
    expect(occupancy.classroomFinderModel(view({ query: 'TH-101', minSeats: 10 })).rows).toHaveLength(1);
    expect(occupancy.classroomFinderModel(view({ query: '', minSeats: 10 })).rows).toHaveLength(9);
  });
});

describe('the heatmap and room timetables', () => {
  test('a heatmap block counts its rooms, and its inspector lists every room in scope', () => {
    const whole = view({ day: '', start: '08:40', end: '19:30' });
    const cell = occupancy.occupancyModel(whole).rows.flatMap((row) => row.cells).find((c) => c.day === 'MONDAY' && c.start === '09:30')!;
    expect(cell.occupied).toBe(1);
    const inspector = occupancy.occupancyModel({ ...whole, selectedSlot: { day: 'MONDAY', start: '09:30', end: cell.end! } }).inspector!;
    expect(inspector.rooms).toHaveLength(9);
    expect(inspector.rooms.filter((r) => r.style === 'occupied')).toHaveLength(1);
  });

  test("a room's timetable lists its classes; an unknown room has none", () => {
    const timetable = occupancy.roomTimetableModel('TH-101')!;
    expect(timetable.room.code).toBe('TH-101');
    expect(timetable.sessions.some((s) => s.name === 'CS101.01')).toBe(true);
    expect(occupancy.roomTimetableModel('does-not-exist')).toBeNull();
  });

  test('overlapping events share the width, so none hides behind another', () => {
    const a = workspace.allSessions()[0];
    const placed = occupancy.layoutEvents([a, { ...a, start: '10:00', end: '12:00' }, { ...a, start: '12:00', end: '13:00' }]);
    expect(placed.map((p) => p.columns)).toEqual([2, 2, 1]);
  });
});

test('the synthetic room example shows a full Monday, and a recommended room repairs it with Undo', () => {
  const before = JSON.stringify(core.data);
  occupancy.loadSyntheticRoomExample();
  expect(mondayMorning().occupied).toBe(5);
  expect(workspace.validateImport(core.clone(core.data)).courses).toHaveLength(12);
  const session = workspace.allSessions().find((s) => occupancy.sessionKey(s) === occupancy.planningView.session)!;
  const candidates = roomCandidates(session, '', occupancy.planningView.spaceWeight);
  expect(candidates.find((c) => c.room.code === 'AH-101')!.reasons).toHaveLength(0);
  expect(candidates.find((c) => c.room.code === 'TH-201')!.reasons.length).toBeGreaterThan(0);
  expect(occupancy.applyRoomCandidate('TH-201')).toBe(false);
  expect(occupancy.applyRoomCandidate('AH-101')).toBe(true);
  expect(core.data.courses[5].sections[0].classroom).toBe('AH-101');
  expect(occupancy.roomWindow(core.data.classrooms.find((r) => r.code === 'TH-201')!, 'MONDAY', '09:30', '10:30').free).toBe(true);
  click('#undo');
  expect(core.data.courses[5].sections[0].classroom).toBe('TH-201');
  click('#undo');
  expect(JSON.stringify(core.data)).toBe(before);
});

test('a malformed import changes nothing, and a room in use cannot be deleted', () => {
  const before = JSON.stringify(core.data);
  expect(() => workspace.validateImport({})).toThrow();
  expect(JSON.stringify(core.data)).toBe(before);
  expect(workspace.deletionBlock('classrooms', 0)).toContain('used');
});
