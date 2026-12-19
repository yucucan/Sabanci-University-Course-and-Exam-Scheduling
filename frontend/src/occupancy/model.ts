import { sharedViewer } from '../hooks.ts';
import { num, t, type MessageKey } from '../i18n.ts';
import { studio } from '../timetable/model.ts';
import { data, days } from '../core/app.ts';
import { classroomFinderModel, dayCodes, occupancyModel, percentage, roomTimetableModel, roomTitle, sessionKey, windowValid } from '../core/occupancy.ts';
import type { RoomView } from './view.ts';
import { calendarModel, currentRoute, sessionCardModel } from '../core/proposal.ts';

// Room occupancy (#occupancy), classroom timetables (#occupancy/room/CODE) and the classroom finder
// (#classrooms). The models are in occupancy.ts (occupancyModel, slotInspectorModel,
// roomTimetableModel, classroomFinderModel) and the calendar in proposal.ts (calendarModel); these
// shape them for the pages, for the filters and orders in view.ts.

/** A page's view, with its own order as `sort`. */
export type SortedView = RoomView & { sort: string };
export type FinderView = ReturnType<typeof finderModel>;
export type HeatmapView = ReturnType<typeof heatmapModel>;
export type RoomPageView = ReturnType<typeof roomModel>;

const SORTS: [string, MessageKey][] = [
  ['code', 'planning.roomCodeAZ'],
  ['name', 'occupancy.roomNameAZ'],
  ['capacity-desc', 'planning.capacityHighestFirst'],
  ['capacity', 'planning.capacityLowestFirst'],
];

// Campus, building, minimum seats and classroom types: the scope both pages filter rooms by.
function scope(view: RoomView) {
  return {
    campus: view.campus,
    building: view.building,
    minSeats: view.minSeats,
    campuses: data.campuses.map((c) => c.name),
    buildings: data.buildings.filter((b) => !view.campus || b.campus === view.campus).map((b) => b.name),
    types: data.classroomTypes.map((type) => ({ value: type.name, label: roomTitle(type.name), checked: view.types.includes(type.name) })),
    active: view.types.length + [view.campus, view.building].filter(Boolean).length + Number(view.minSeats > 0),
  };
}
const sorts = () => SORTS.map(([value, label]) => ({ value, label }));
// The finder's filters in use, its time window included.
const active = (view: RoomView) =>
  scope(view).active + [view.status, view.query, view.day].filter(Boolean).length + Number(view.start !== '08:40' || view.end !== '19:30');
// Viewers of a shared semester see the finder without Add, Edit and Delete.
const readOnly = () => sharedViewer();

// `view` carries the finder's order as `sort`.
export function finderModel(view: SortedView) {
  const model = classroomFinderModel(view);
  return {
    ...model,
    rows: model.rows.map(({ room, ...row }) => row),
    days: days.map((label, i) => ({ value: dayCodes()[i], label })),
    sort: view.sort,
    sorts: sorts(),
    scope: scope(view),
    active: active(view),
    readOnly: readOnly(),
  };
}

// `view` carries the heatmap's order as `sort`.
export function heatmapModel(view: SortedView) {
  return { ...occupancyModel(view), sort: view.sort, sorts: sorts(), scope: scope(view) };
}

// A classroom's week (#occupancy/room/CODE).
export function roomModel(roomCode: string, weekends: boolean) {
  const model = roomTimetableModel(roomCode);
  if (!model) return { code: roomCode, weekends, missing: true as const };
  const { room: r, sessions } = model;
  const calendar = calendarModel(sessions, { entity: r, weekends });
  const card = (s: (typeof sessions)[number]) => ({ ...sessionCardModel(s, { hideClassroom: true, roomCapacity: r.capacity }), selected: false });
  return {
    missing: false as const,
    code: r.code,
    index: model.index,
    title: model.title,
    subtitle: model.subtitle,
    capacity: r.capacity,
    previous: model.previous,
    next: model.next,
    utilization: model.utilization,
    bookedHours: model.bookedHours,
    seatFill: model.seatFill,
    weekends,
    choices: data.classrooms.map((x) => ({
      value: x.code,
      label: x.name && x.name !== x.code ? `${x.code} · ${x.name}` : t('timetable.roomOption', { code: x.code, seats: num(x.capacity), building: x.building }),
    })),
    calendar: {
      ...calendar,
      days: calendar.days.map((d) => ({ ...d, events: d.events.map(({ session, ...place }) => ({ ...place, card: card(session) })) })),
    },
    sessions: sessions.map((s) => ({
      key: sessionKey(s),
      name: s.name,
      courseIndex: s.courseIndex,
      when: `${s.day} · ${s.start}–${s.end}`,
      instructor: s.instructor,
      demand: s.demand,
      fill: percentage(s.demand, r.capacity),
    })),
  };
}

// The room in #occupancy/room/CODE.
export function routeRoom() {
  try {
    return decodeURIComponent(currentRoute().split('/')[2] || '');
  } catch {
    return '';
  }
}

// A day and a valid time window, which the heatmap can show.
export const validSlot = (view: Pick<RoomView, 'day' | 'start' | 'end'>) => windowValid(view.start, view.end) && dayCodes().includes(view.day);
export const editInStudio = (code: string) => studio.open('classroom', code);
