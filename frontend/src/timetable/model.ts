import { blockMinutes, breakMinutes } from '../core/university.ts';
import { courseIsEnabled, data, followHooks, notify, persist, render } from '../core/app.ts';
import { allSessions, clock, isScheduled, minutes, sessionRecord, teachingBlockCount, type Session } from '../core/workspace.ts';
import { sessionKey } from '../core/occupancy.ts';
import { staffedBy, staffName } from '../core/staff.ts';
import { configuredBlocks, meetingLength } from '../core/placement.ts';
import { studioCommit } from '../core/edits.ts';
import { semesters } from '../core/shared.ts';
import type { Workspace } from '../../../shared/workspace.ts';
import { classTitle, dayText, fittingRooms, who } from '../site/model.ts';
import { t } from '../i18n.ts';

// The timetable's state (whose week is shown, the class being edited) and its changes. A change that
// would break a rule is asked about first (studioCommit). Each one calls render(), which draws the page.

export type View = 'room' | 'person' | 'course';
export interface SessionEdit { day: string; start: string; end: string; classroom: string; instructor: string; fixedTime: boolean }

const state = { view: 'room' as View, value: '', selected: '', unplaced: false };
let owner = '';
const memory = () => 'defterdar-timetable:' + owner;

const byName = new Intl.Collator('tr', { numeric: true }).compare;
/** What can be shown, in the order the picker lists it and the arrows step through it. */
export const choices: Record<View, () => string[]> = {
  room: () => data.classrooms.map((r) => r.code),
  person: () => data.instructors.map(staffName).sort((a, b) => byName(who(a), who(b))),
  course: () => data.courses.filter(courseIsEnabled).map((c) => c.code).sort(byName),
};
/** The sessions of a room, a person or a course. */
export function sessionsOf(view: View, value: string, pool = allSessions()): Session[] {
  if (view !== 'person') return pool.filter((s) => (view === 'room' ? s.classroom : s.course) === value);
  const person = data.instructors.find((p) => staffName(p) === value);
  return person ? pool.filter(staffedBy(person)) : [];
}

function first(view: View): string {
  const list = choices[view](), pool = allSessions().filter(isScheduled);
  const used = new Set(pool.map((s) => (view === 'room' ? s.classroom : view === 'course' ? s.course : s.instructor)));
  return list.find((v) => used.has(v)) || list[0] || '';
}
function set(change: Partial<typeof state>) {
  Object.assign(state, change);
  try { localStorage.setItem(memory(), JSON.stringify({ view: state.view, value: state.value })); } catch {}
  render();
}

/** What the page shows: the last room, person or course looked at, or the first one with classes. */
export function current() {
  const id = semesters.snapshot().term || 'here';
  if (id !== owner) {
    owner = id;
    Object.assign(state, { view: 'room', value: '', selected: '', unplaced: false });
    try { Object.assign(state, JSON.parse(localStorage.getItem(memory()) || '{}')); } catch {}
  }
  if (!choices[state.view]?.().includes(state.value)) Object.assign(state, { view: choices[state.view] ? state.view : 'room', value: first(state.view) });
  return state;
}
export const selectedSession = () => (state.selected ? allSessions().find((s) => sessionKey(s) === state.selected) || null : null);

followHooks.push((now) => {
  const [, course, kind, index, rest = ''] = /^(\d+):(Section|Lab):(\d+)(.*)$/.exec(state.selected) || [];
  if (!course) return;
  const [at, own] = [now('courses', Number(course)), now(kind === 'Section' ? 'sections' : 'labs', Number(index), Number(course))];
  state.selected = at < 0 || own < 0 ? '' : `${at}:${kind}:${own}${rest}`;
});

function commit(session: Session, mutate: (workspace: Workspace) => void, message: string, after?: () => void) {
  return studioCommit(session, mutate, () => {
    const saved = persist();
    after?.();
    render();
    if (saved) notify(message);
  });
}

export const timetable = {
  show: (view: View, value?: string) => set({ view, value: value ?? first(view), selected: '', unplaced: false }),
  step(way: 1 | -1) {
    const list = choices[state.view]();
    if (!list.length) return;
    set({ value: list[(list.indexOf(state.value) + way + list.length) % list.length], selected: '' });
  },
  select: (key: string) => set({ selected: key, unplaced: false }),
  listUnplaced: (on: boolean) => set({ unplaced: on, selected: '' }),
  /** Opens a class on the Timetable tab, in its room's week (or its course's). */
  open(session: Session) {
    current();
    const room = data.classrooms.some((r) => r.code === session.classroom);
    set({ view: room ? 'room' : 'course', value: room ? session.classroom! : session.course, selected: sessionKey(session), unplaced: false });
    location.hash = 'timetable';
  },
  goTo(view: View, value: string) {
    current();
    set({ view, value, selected: '', unplaced: false });
    location.hash = 'timetable';
  },
  /** Times of the week as long as the class. */
  times(s: Session) {
    const list = configuredBlocks(meetingLength(s));
    if (isScheduled(s) && !list.some((b) => b.day === s.day && b.start === s.start)) list.push({ day: s.day, start: s.start, end: s.end });
    return list;
  },
  save(s: Session, edit: SessionEdit) {
    return commit(s, (workspace) => {
      const record = sessionRecord(workspace, s);
      Object.assign(record, { day: edit.day, start: edit.start, end: edit.end, classroom: edit.classroom, fixedTime: edit.fixedTime, blocks: teachingBlockCount(edit.start, edit.end) || record.blocks });
      // The lead teaches every meeting of a section.
      sessionRecord(workspace, { ...s, meetingIndex: 0 }).instructor = edit.instructor;
    }, t('timetable.savedPlacement', { session: classTitle(s), day: dayText(edit.day), start: edit.start, end: edit.end, room: edit.classroom ? ', ' + edit.classroom : '' }), () => follow(edit.classroom));
  },
  move(s: Session, to: { day: string; start: string; end?: string; room?: string }) {
    const length = meetingLength(s);
    const end = to.end || configuredBlocks(length).find((b) => b.day === to.day && b.start === to.start)?.end
      || clock(minutes(to.start) + ('hours' in length ? length.hours * blockMinutes() - breakMinutes() : length.minutes));
    const room = to.room ?? s.classroom ?? '';
    return commit(s, (workspace) => {
      const record = sessionRecord(workspace, s);
      Object.assign(record, { day: to.day, start: to.start, end, classroom: room, blocks: teachingBlockCount(to.start, end) || record.blocks });
    }, t('timetable.movedPlacement', { session: classTitle(s), day: dayText(to.day), start: to.start, end }), () => follow(room));
  },
  setRoom: (s: Session, room: string) =>
    commit(s, (workspace) => { sessionRecord(workspace, s).classroom = room; }, t('timetable.roomSet', { session: classTitle(s), room }), () => follow(room)),
  unplace(s: Session) {
    return commit(s, (workspace) => {
      const record = sessionRecord(workspace, s);
      record.blocks = teachingBlockCount(record.start, record.end) || record.blocks || 1;
      Object.assign(record, { day: '', start: '', end: '' });
      // An additional meeting is either fully placed or fully empty, room included.
      if (s.meetingIndex) record.classroom = '';
    }, t('notice.unplacedSession', { session: classTitle(s) }), () => { state.selected = ''; });
  },
  fittingRooms,
};
/** The week shown goes along with a class that moved to another room. */
function follow(room: string) {
  if (state.view === 'room' && state.selected && room && location.hash === '#timetable') state.value = room;
}
