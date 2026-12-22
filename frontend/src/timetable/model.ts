import { courseIsEnabled, data, days, notify, persist, render } from '../core/app.ts';
import { allSessions, checkpoint, clock, compareRecords, isScheduled, minutes, sessionLabel, sessionRecord, teachingBlockCount } from '../core/workspace.ts';
import { roomHref, roomWindow, sessionKey } from '../core/occupancy.ts';
import { leadConflictsChecked, occupiedMinutes, sessionStaff, sessionsForStaff, staffHref, staffName, staffRole, staffWindow } from '../core/staff.ts';
import { configuredBlocks, unplacedMeetingDuration } from '../core/schedule-review.ts';
import type { Classroom, Instructor, Workspace } from '../../../shared/workspace.ts';
import type { SlotChoice } from '../Calendar.tsx';
import { sharedViewer } from '../hooks.ts';
import { num, t, tAvailability, tDay, tRole } from '../i18n.ts';

/** A day cut to three capitals as the timetable panels show it (MON), in the current language. */
const shortDay = (day: string): string => {
  const short = day.slice(0, 3);
  const name = short[0] + short.slice(1).toLowerCase();
  const text = tDay(name);
  return text === name ? short : text.toLocaleUpperCase('tr');
};
import { calendarModel, sessionCardModel, setTimetableFilters, studioBrowserAutoFocus, studioCommit, timetableFilters, timetableStudio, timetableView } from '../core/proposal.ts';

// The Weekly timetable (#timetable). The studio's state (timetableStudio, timetableFilters,
// timetableView), studioCommit and the calendar model stay in proposal.ts; this works out the page's
// view and holds its changes (`studio`), which the room and staff pages use too (studio.open).
// Each change calls render(), so the page works its view out again.

/** A section, lab or additional meeting as allSessions (workspace.ts) lists it. */
export type Session = ReturnType<typeof allSessions>[number];
/** What the studio can focus on: a classroom, a person or a course. */
export type FocusKind = 'classroom' | 'instructor' | 'course';
export type StudioMode = FocusKind | 'all';
export type TimetableView = ReturnType<typeof view>;
export type EditorView = TimetableView['editor'];
/** The Edit form's values (Editor.tsx). */
export interface SessionEdit {
  day: string;
  slot: string;
  classroom: string;
  instructor: string;
  fixedTime: boolean;
}

const noFocus = () => ({ course: '', instructor: '', classroom: '' });
const enabledCourses = () => data.courses.filter(courseIsEnabled);
const roomList = () => data.classrooms.filter((r) => !timetableStudio.building || r.building === timetableStudio.building);
const staffList = () => data.instructors.filter((p) => !timetableStudio.department || p.department === timetableStudio.department);
const duration = (s: Session) => (isScheduled(s) ? minutes(s.end) - minutes(s.start) : unplacedMeetingDuration(s));
const byTime = (a: Session, b: Session) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start);

function focus() {
  const room = timetableFilters.classroom ? data.classrooms.find((r) => r.code === timetableFilters.classroom) : null;
  const person = timetableFilters.instructor ? data.instructors.find((p) => staffName(p) === timetableFilters.instructor) : null;
  return { room, person, entity: room || person || null };
}
function shown(pool: Session[]) {
  return pool.filter(
    (s) =>
      (!timetableFilters.course || s.course === timetableFilters.course) &&
      (!timetableFilters.instructor || sessionStaff(s).some((p) => staffName(p) === timetableFilters.instructor)) &&
      (!timetableFilters.classroom || s.classroom === timetableFilters.classroom),
  );
}
function selected(pool = allSessions()) {
  return timetableStudio.selectedKey ? pool.find((s) => sessionKey(s) === timetableStudio.selectedKey) || null : null;
}

// Time-slot choices for the selected session on one day, each marked free or busy for its room and lead.
export function slotChoices(session: Session, day: string) {
  const selfKey = sessionKey(session);
  const blocks = configuredBlocks(duration(session));
  const room = data.classrooms.find((r) => r.code === session.classroom);
  const lead = data.instructors.find((p) => staffName(p) === session.instructor);
  const dayBlocks = blocks.filter((b) => b.day === day);
  const choices = new Map<string, { day: string; start: string; end: string }>();
  // The session's own time stays a choice on its own day, even when it is not a teaching block.
  if (day === session.day && isScheduled(session)) choices.set(`${session.start}|${session.end}`, { day, start: session.start, end: session.end });
  // A day without teaching blocks offers the other days' hours.
  for (const b of dayBlocks.length ? dayBlocks : blocks) choices.set(`${b.start}|${b.end}`, { day, start: b.start, end: b.end });
  return [...choices.values()].sort((a, b) => a.start.localeCompare(b.start)).map((b) => {
    const free =
      (!room || roomWindow(room, b.day, b.start, b.end, selfKey).free) &&
      (!lead || !leadConflictsChecked(session) || staffWindow(lead, b.day, b.start, b.end, selfKey).free);
    return { value: `${b.start}|${b.end}`, start: b.start, label: `${b.start}–${b.end} (${free ? '✓ ' + t('occupancy.free') : '⚠ ' + t('timetable.busy')})` };
  });
}

function editorView(pool: Session[], room: Classroom | null | undefined, person: Instructor | null | undefined) {
  const s = selected(pool);
  if (s) {
    const dur = duration(s);
    const selfKey = sessionKey(s);
    const day = s.day || 'MONDAY';
    const start = s.start || configuredBlocks(dur)[0]?.start || '08:40';
    const end = s.end || clock(minutes(start) + dur);
    const current = data.classrooms.find((r) => r.code === s.classroom);
    const roomOption = (r: Classroom) => {
      const free = isScheduled(s) ? roomWindow(r, day, start, end, selfKey).free : true;
      return { value: r.code, label: t('timetable.roomOption', { code: r.code, seats: num(r.capacity), building: r.building }) + (free ? '' : ' · ' + t('timetable.busy')) };
    };
    const slots = slotChoices(s, day);
    return {
      type: 'edit' as const,
      key: selfKey,
      // Changes whenever the record does (a save, Undo), so the form shows the saved values again.
      version: [s.day, s.start, s.end, s.classroom, s.instructor, Boolean(s.fixedTime)].join('|'),
      label: sessionLabel(s),
      course: data.courses[s.courseIndex]?.name || '',
      courseIndex: s.courseIndex,
      demand: s.demand,
      room: current ? { code: current.code, capacity: current.capacity } : null,
      days: days.map((d) => ({ value: d.toUpperCase(), label: d })),
      day,
      slots: slots.length ? slots : [{ value: `${start}|${end}`, start, label: `${start}–${end}` }],
      slot: `${start}|${end}`,
      fitRooms: data.classrooms.filter((r) => r.capacity >= s.demand).sort((a, b) => a.capacity - b.capacity).map(roomOption),
      smallRooms: data.classrooms.filter((r) => r.capacity < s.demand).sort((a, b) => b.capacity - a.capacity).map(roomOption),
      classroom: s.classroom || '',
      staff: data.instructors.map((p) => ({ value: staffName(p), label: `${staffName(p)} · ${p.department}` })),
      instructor: s.instructor || '',
      fixedTime: Boolean(s.fixedTime),
    };
  }
  if (timetableStudio.targetSlot) {
    const { day, start } = timetableStudio.targetSlot;
    // Every unplaced session can be chosen, sorted by name.
    const unplaced = pool.filter((x) => !isScheduled(x)).sort((a, b) => sessionLabel(a).localeCompare(sessionLabel(b), undefined, { numeric: true }));
    return {
      type: 'assign' as const,
      day,
      start,
      end: clock(minutes(start) + 110),
      target: room ? room.code : person ? staffName(person) : 'this slot',
      candidates: (unplaced.length ? unplaced : pool.slice(0, 30)).map((x) => ({ value: sessionKey(x), label: `${sessionLabel(x)} (${t('planning.studentsCount', { n: num(x.demand) })})` })),
    };
  }
  const item = (x: Session, detail: string) => ({ key: sessionKey(x), label: sessionLabel(x), detail: `${shortDay(x.day)} ${x.start}–${x.end} · ${detail}` });
  if (room) {
    const list = pool.filter((x) => x.classroom === room.code && isScheduled(x)).sort(byTime);
    return {
      type: 'room' as const,
      title: room.code,
      href: roomHref(room.code),
      tags: [t('timetable.seatsCount', { n: num(room.capacity) }), room.type, room.building],
      hours: (occupiedMinutes(list) / 60).toFixed(1),
      sessions: list.map((x) => item(x, t('timetable.seatsCount', { n: num(x.demand) }))),
    };
  }
  if (person) {
    const list = sessionsForStaff(person, true).sort(byTime);
    const hours = (occupiedMinutes(list) / 60).toFixed(1);
    return {
      type: 'person' as const,
      title: staffName(person),
      href: staffHref(person),
      tags: [tRole(staffRole(person)), person.department, t('timetable.hrsPerWeekCount', { n: hours })],
      target: `${person.min}–${person.max}`,
      sessions: list.map((x) => item(x, x.classroom || t('common.noRoom'))),
    };
  }
  return { type: 'none' as const };
}

function view() {
  const pool = allSessions();
  const sessions = shown(pool);
  const { room, person, entity } = focus();
  const mode = timetableStudio.showAllCampus ? 'all' : timetableStudio.mode;
  const rooms = roomList(),
    staff = staffList(),
    courses = enabledCourses();
  const card = { hideClassroom: Boolean(room), hideInstructor: Boolean(person), roomCapacity: room?.capacity || 0 };
  const calendar = calendarModel(sessions.filter(isScheduled), {
    entity,
    weekends: timetableView.weekends,
    selectedSession: selected(pool),
    paintMode: timetableStudio.paintMode,
  });
  const order = (a: Session, b: Session) =>
    compareRecords({ code: a.course, name: data.courses[a.courseIndex].name }, { code: b.course, name: data.courses[b.courseIndex].name }, 'code');
  const readOnly = sharedViewer();
  return {
    readOnly,
    mode,
    allCampusTab: pool.length > 35,
    canPaint: Boolean(entity),
    paint: !readOnly && timetableStudio.paintMode,
    buildings:
      timetableStudio.mode === 'classroom' && data.buildings.length > 1
        ? [{ value: '', label: t('timetable.allBuildingsCount', { n: data.classrooms.length }) }, ...data.buildings.map((b) => ({ value: b.name, label: b.name }))]
        : null,
    building: timetableStudio.building,
    departments:
      timetableStudio.mode === 'instructor' && data.departments.length > 1
        ? data.departments.map((d) => ({ value: d.abbreviation, label: `${d.abbreviation} · ${d.name}` }))
        : null,
    staffCount: data.instructors.length,
    department: timetableStudio.department,
    filters: { ...timetableFilters },
    choices: {
      classroom: rooms.map((r) => ({ value: r.code, label: t('timetable.roomOption', { code: r.code, seats: num(r.capacity), building: r.building }) })),
      instructor: staff.map((p) => ({ value: staffName(p), label: `${staffName(p)} · ${p.department}` })),
      course: courses.map((c) => ({ value: c.code, label: c.code + ' · ' + c.name })),
    },
    steppers: {
      classroom: timetableStudio.mode === 'classroom' && rooms.length > 1,
      instructor: timetableStudio.mode === 'instructor' && staff.length > 1,
      course: timetableStudio.mode === 'course' && courses.length > 1,
    },
    scheduled: sessions.filter(isScheduled).length,
    awaiting: sessions.filter((s) => !isScheduled(s)).length,
    weekends: timetableView.weekends,
    title: room
      ? t('timetable.classroomScheduleTitle', { name: room.code })
      : person
        ? t('timetable.instructorScheduleTitle', { name: staffName(person) })
        : timetableFilters.course
          ? t('timetable.courseScheduleTitle', { name: timetableFilters.course })
          : t('timetable.theTeachingWeek'),
    calendar: {
      ...calendar,
      days: calendar.days.map((d) => ({
        ...d,
        events: d.events.map(({ session, lane, columns, top, height }) => ({ lane, columns, top, height, card: sessionCardModel(session, card) })),
      })),
    },
    editor: editorView(pool, room, person),
    unplaced: sessions
      .filter((s) => !isScheduled(s))
      .sort(order)
      .map((s) => ({ key: sessionKey(s), name: s.name, detail: `${s.instructor} · ${s.classroom || t('common.noRoom')} · ${t('planning.studentsCount', { n: num(s.demand) })}`, courseIndex: s.courseIndex })),
  };
}

function clearSelection() {
  timetableStudio.selectedKey = '';
  timetableStudio.targetSlot = null;
}
// Records the change made by mutate if studioCommit accepts it, then saves and reports. False when the
// change was refused or waits for an answer.
function commit(session: Session, mutate: (workspace: Workspace) => void, message: string, after?: () => void) {
  return studioCommit(session, mutate, () => {
    const saved = persist();
    after?.();
    render();
    if (saved) notify(message);
  });
}

export const studio = {
  view,
  slots(day: string) {
    const s = selected();
    return s ? slotChoices(s, day) : [];
  },
  // The classroom, instructor and course selectors: picking one focuses the studio on it.
  setFocus(kind: FocusKind, value: string) {
    timetableFilters[kind] = value;
    if (value) {
      timetableStudio.mode = kind;
      timetableStudio.showAllCampus = false;
      for (const other of ['classroom', 'instructor', 'course'] as const) if (other !== kind) timetableFilters[other] = '';
    }
    clearSelection();
    render();
  },
  setMode(mode: StudioMode) {
    clearSelection();
    timetableStudio.paintMode = false;
    setTimetableFilters(noFocus());
    if (mode === 'all') {
      timetableStudio.showAllCampus = true;
      return render();
    }
    timetableStudio.showAllCampus = false;
    timetableStudio.mode = mode;
    const pool = allSessions();
    const rooms = roomList(),
      staff = staffList(),
      courses = enabledCourses();
    if (mode === 'classroom' && rooms.length) timetableFilters.classroom = (rooms.find((r) => pool.some((s) => s.classroom === r.code)) || rooms[0]).code;
    if (mode === 'instructor' && staff.length) timetableFilters.instructor = staffName(staff.find((p) => pool.some((s) => s.instructor === staffName(p))) || staff[0]);
    if (mode === 'course' && courses.length) timetableFilters.course = (courses.find((c) => [...c.sections, ...c.labs].some(isScheduled)) || courses[0]).code;
    render();
  },
  setBuilding(name: string) {
    timetableStudio.building = name;
    const rooms = roomList(),
      pool = allSessions();
    if (rooms.length) setTimetableFilters({ ...noFocus(), classroom: (rooms.find((r) => pool.some((s) => s.classroom === r.code)) || rooms[0]).code });
    render();
  },
  setDepartment(abbreviation: string) {
    timetableStudio.department = abbreviation;
    const staff = staffList();
    if (staff.length) timetableFilters.instructor = staffName(staff[0]);
    render();
  },
  step(direction: number) {
    const move = <T,>(list: T[], index: (list: T[]) => number, kind: FocusKind, value: (item: T) => string) => {
      if (!list.length) return;
      const i = Math.max(0, index(list));
      timetableFilters[kind] = value(list[(i + direction + list.length) % list.length]);
    };
    if (timetableStudio.mode === 'classroom') move(roomList(), (l) => l.findIndex((r) => r.code === timetableFilters.classroom), 'classroom', (r) => r.code);
    else if (timetableStudio.mode === 'instructor') move(staffList(), (l) => l.findIndex((p) => staffName(p) === timetableFilters.instructor), 'instructor', staffName);
    else if (timetableStudio.mode === 'course') move(enabledCourses(), (l) => l.findIndex((c) => c.code === timetableFilters.course), 'course', (c) => c.code);
    clearSelection();
    render();
  },
  togglePaint() {
    if (sharedViewer()) return;
    timetableStudio.paintMode = !timetableStudio.paintMode;
    timetableStudio.targetSlot = null;
    render();
  },
  setWeekends(on: boolean) {
    timetableView.weekends = on;
    render();
  },
  clearFocus() {
    setTimetableFilters(noFocus());
    timetableStudio.showAllCampus = true;
    timetableStudio.paintMode = false;
    clearSelection();
    render();
  },
  // A calendar block (closes Paint) or a session in the side list.
  select(key: string, fromCalendar?: boolean) {
    timetableStudio.selectedKey = key;
    timetableStudio.targetSlot = null;
    if (fromCalendar) timetableStudio.paintMode = false;
    render();
  },
  deselect() {
    timetableStudio.selectedKey = '';
    render();
  },
  clearSlot() {
    timetableStudio.targetSlot = null;
    render();
  },
  unplace() {
    const s = selected();
    if (!s) return false;
    return commit(
      s,
      (workspace) => {
        const record = sessionRecord(workspace, s);
        record.blocks = teachingBlockCount(record.start, record.end) || record.blocks || 1;
        Object.assign(record, { day: '', start: '', end: '' });
        // An additional meeting is either fully placed or fully empty, room included.
        if (s.meetingIndex) record.classroom = '';
      },
      t('notice.unplacedSession', { session: sessionLabel(s) }),
      () => (timetableStudio.selectedKey = ''),
    );
  },
  save({ day, slot, classroom, instructor, fixedTime }: SessionEdit) {
    const s = selected();
    if (!s) return false;
    const [start, end] = String(slot || '').split('|');
    if (!start || !end || !day) {
      notify(t('notice.chooseDayAndSlot'));
      return false;
    }
    return commit(
      s,
      (workspace) => {
        const record = sessionRecord(workspace, s);
        Object.assign(record, { day, start, end, classroom, fixedTime, blocks: teachingBlockCount(start, end) || record.blocks });
        // The lead teaches every meeting of a section, so an extra meeting changes the section's lead.
        if (!s.meetingIndex) record.instructor = instructor;
        else {
          const parent = sessionRecord(workspace, { ...s, meetingIndex: 0 });
          if (parent) parent.instructor = instructor;
        }
      },
      t('timetable.savedPlacement', { session: sessionLabel(s), day: shortDay(day), start, end, room: classroom ? ' · ' + classroom : '' }),
    );
  },
  place(key: string) {
    const target = allSessions().find((s) => sessionKey(s) === key);
    if (!target || !timetableStudio.targetSlot) return false;
    const { day, start } = timetableStudio.targetSlot;
    const end = clock(minutes(start) + unplacedMeetingDuration(target));
    const { room, person } = focus();
    return commit(
      target,
      (workspace) => {
        const record = sessionRecord(workspace, target);
        Object.assign(record, { day, start, end });
        if (room) record.classroom = room.code;
        if (person && !target.meetingIndex) record.instructor = staffName(person);
      },
      t('notice.placedOn', { session: sessionLabel(target), day: tDay(day), start, end }),
      () => {
        timetableStudio.targetSlot = null;
        timetableStudio.selectedKey = sessionKey(target);
      },
    );
  },
  // An empty calendar slot: paints availability, moves the selected session there, or opens Assign.
  clickSlot({ day, start, hour, drop, closed }: SlotChoice) {
    if (sharedViewer()) return;
    const { entity } = focus();
    const s = selected();
    if (timetableStudio.paintMode && entity) {
      const dayIndex = days.map((d) => d.toUpperCase()).indexOf(day);
      if (dayIndex < 0 || Number.isNaN(hour)) return;
      checkpoint();
      const states = ['Available', 'Preferred', 'Unavailable'] as const;
      entity.availability ||= {};
      const key = `${dayIndex}-${hour}`;
      entity.availability[key] = states[(states.indexOf(entity.availability[key] || 'Available') + 1) % 3];
      const saved = persist();
      render();
      if (saved) notify(`${shortDay(day)} ${start}: ${tAvailability(entity.availability[key])}`);
      return;
    }
    if (s && drop === 'slot-drop-ok') {
      const end = clock(minutes(start) + duration(s));
      commit(s, (workspace) => Object.assign(sessionRecord(workspace, s), { day, start, end }), t('timetable.movedPlacement', { session: sessionLabel(s), day: shortDay(day), start, end }));
      return;
    }
    if (!s && !closed) {
      timetableStudio.targetSlot = { day, start };
      render();
    }
  },
  print: () => window.print(),
  // "Edit in Timetable Studio" on a room or staff page: open the studio focused on that room or person.
  open(kind: FocusKind, value: string) {
    timetableStudio.mode = kind;
    timetableStudio.showAllCampus = false;
    clearSelection();
    setTimetableFilters({ ...noFocus(), [kind]: value });
    location.hash = 'timetable';
  },
};

// Keeps the studio consistent before each draw: a course switched Off loses focus, the browser
// opens on a busy room when the plan is large, and Paint needs a room or person.
function normalize() {
  if (timetableFilters.course && !data.courses.some((c) => c.code === timetableFilters.course && courseIsEnabled(c))) timetableFilters.course = '';
  studioBrowserAutoFocus();
  if (!focus().entity) timetableStudio.paintMode = false;
}

// The page's view. The studio is made consistent first (normalize).
export function timetablePageModel() {
  normalize();
  return view();
}
