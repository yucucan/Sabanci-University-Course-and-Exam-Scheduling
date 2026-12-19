import { sharedViewer } from '../hooks.ts';
import type { MessageKey } from '../i18n.ts';
import { studio } from '../timetable/model.ts';
import { data, days } from '../core/app.ts';
import { dayCodes, windowValid } from '../core/occupancy.ts';
import { staffAssignment, staffFinderBase, staffFinderModel, staffHeatmapModel, staffName, staffRole, staffRoles, staffScheduleModel } from '../core/staff.ts';
import { calendarModel, currentRoute, sessionCardModel } from '../core/proposal.ts';
import type { StaffView } from './view.ts';

// The teaching-staff pages: the finder (#instructors), weekly staff availability
// (#instructors/occupancy) and a person's schedule (#instructors/schedule/EMAIL). The models are in
// staff.ts (staffInScope, staffFinderModel, staffHeatmapModel, staffScheduleModel) and the calendar
// in proposal.ts (calendarModel); these shape them for the pages, for the filters in view.ts.

export type FinderBase = ReturnType<typeof staffFinderBase>;
export type FinderView = ReturnType<typeof finderModel>;
export type HeatmapView = ReturnType<typeof heatmapModel>;
export type ScheduleView = ReturnType<typeof scheduleModel>;

const SORTS: [string, MessageKey][] = [
  ['name', 'staff.nameAZ'],
  ['name-desc', 'staff.nameZA'],
  ['hours-desc', 'staff.teachingHoursHighestFirst'],
  ['hours', 'staff.teachingHoursLowestFirst'],
];

// Faculty, department and roles: the people both lists are drawn from (staffInScope).
function scope(view: StaffView) {
  return {
    faculty: view.faculty,
    department: view.department,
    faculties: data.faculties.map((f) => f.name),
    departments: data.departments.filter((d) => !view.faculty || d.faculty === view.faculty).map((d) => ({ value: d.abbreviation, label: d.name })),
    roles: staffRoles.map((role) => ({ value: role, checked: view.roles.includes(role) })),
    active: view.roles.length + [view.faculty, view.department].filter(Boolean).length,
  };
}
const common = (view: StaffView) => ({
  sort: view.sort,
  sorts: SORTS.map(([value, label]) => ({ value, label })),
  scope: scope(view),
  readOnly: sharedViewer(),
});
// The finder's filters in use, its time window included.
const active = (view: StaffView) =>
  scope(view).active + [view.day, view.status, view.query].filter(Boolean).length + Number(view.start !== '08:40' || view.end !== '19:30');
// Everything but the search box: the page keeps these rows while the user types, so search only
// filters them.
export const baseKey = ({ query, ...rest }: StaffView) => JSON.stringify(rest);
export const finderBase = (view: StaffView) => staffFinderBase(view);

export function finderModel(view: StaffView, base: FinderBase) {
  return {
    ...staffFinderModel(view, base),
    ...common(view),
    days: days.map((label, i) => ({ value: dayCodes()[i], label })),
    active: active(view),
  };
}

export const heatmapModel = (view: StaffView) => ({ ...staffHeatmapModel(view), ...common(view) });

// A person's week (#instructors/schedule/EMAIL).
export function scheduleModel(scheduleEmail: string, weekends: boolean) {
  const model = staffScheduleModel(scheduleEmail);
  if (!model) return { email: scheduleEmail, weekends, missing: true as const };
  const { person, sessions } = model;
  const calendar = calendarModel(sessions, { entity: person, weekends });
  const card = (s: (typeof sessions)[number]) => ({ ...sessionCardModel(s, { hideInstructor: true }), selected: false, note: staffAssignment(person, s) });
  return {
    missing: false as const,
    email: person.email,
    index: model.index,
    name: staffName(person),
    subtitle: `${staffRole(person)} · ${person.department} · ${person.faculty}`,
    role: staffRole(person),
    assigned: model.assigned,
    scheduled: sessions.length,
    hours: model.hours,
    conflicts: model.conflicts,
    unscheduled: model.unscheduled,
    weekends,
    choices: data.instructors.map((p) => ({ value: p.email, label: `${staffName(p)} · ${staffRole(p)}` })),
    calendar: {
      ...calendar,
      days: calendar.days.map((d) => ({ ...d, events: d.events.map(({ session, ...place }) => ({ ...place, card: card(session) })) })),
    },
  };
}

// The person in #instructors/schedule/EMAIL.
export function routeEmail() {
  try {
    return decodeURIComponent(currentRoute().split('/')[2] || '');
  } catch {
    return '';
  }
}

// A single day and a valid time window, which the weekly view can highlight.
export const validSlot = (view: Pick<StaffView, 'day' | 'start' | 'end'>) => windowValid(view.start, view.end) && dayCodes().includes(view.day);
export function editInStudio(email: string) {
  const person = data.instructors.find((p) => p.email === email);
  if (person) studio.open('instructor', staffName(person));
}
