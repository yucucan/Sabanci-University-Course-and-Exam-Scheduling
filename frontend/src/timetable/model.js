import { classic } from '../classic.js';

// The Weekly timetable (#timetable). The studio's state (timetableStudio, timetableFilters,
// timetableView), studioCommit and the calendar model stay in proposal.js; this works out the page's
// view and holds its changes (`studio`), which the room and staff pages use too (studio.open).
// Each change calls render(), so the page works its view out again.

const noFocus = () => ({ course: '', instructor: '', classroom: '' });
const enabledCourses = () => classic.data.courses.filter(classic.courseIsEnabled);
const roomList = () => classic.data.classrooms.filter((r) => !classic.timetableStudio.building || r.building === classic.timetableStudio.building);
const staffList = () => classic.data.instructors.filter((p) => !classic.timetableStudio.department || p.department === classic.timetableStudio.department);
const duration = (s) => (classic.isScheduled(s) ? classic.minutes(s.end) - classic.minutes(s.start) : classic.unplacedMeetingDuration(s));
const byTime = (a, b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start);

function focus() {
  const room = classic.timetableFilters.classroom ? classic.data.classrooms.find((r) => r.code === classic.timetableFilters.classroom) : null;
  const person = classic.timetableFilters.instructor ? classic.data.instructors.find((p) => classic.staffName(p) === classic.timetableFilters.instructor) : null;
  return { room, person, entity: room || person || null };
}
function shown(pool) {
  return pool.filter(
    (s) =>
      (!classic.timetableFilters.course || s.course === classic.timetableFilters.course) &&
      (!classic.timetableFilters.instructor || classic.sessionStaff(s).some((p) => classic.staffName(p) === classic.timetableFilters.instructor)) &&
      (!classic.timetableFilters.classroom || s.classroom === classic.timetableFilters.classroom),
  );
}
function selected(pool = classic.allSessions()) {
  return classic.timetableStudio.selectedKey ? pool.find((s) => classic.sessionKey(s) === classic.timetableStudio.selectedKey) || null : null;
}

// Time-slot choices for the selected session on one day, each marked free or busy for its room and lead.
function slotChoices(session, day) {
  const selfKey = classic.sessionKey(session);
  const blocks = classic.configuredBlocks(duration(session));
  const room = classic.data.classrooms.find((r) => r.code === session.classroom);
  const lead = classic.data.instructors.find((p) => classic.staffName(p) === session.instructor);
  const dayBlocks = blocks.filter((b) => b.day === day);
  return (dayBlocks.length ? dayBlocks : blocks).map((b) => {
    const free =
      (!room || classic.roomWindow(room, b.day, b.start, b.end, selfKey).free) &&
      (!lead || !classic.leadConflictsChecked(session) || classic.staffWindow(lead, b.day, b.start, b.end, selfKey).free);
    return { value: `${b.start}|${b.end}`, start: b.start, label: `${b.start}–${b.end} (${free ? '✓ Free' : '⚠ Busy'})` };
  });
}

function editorView(pool, room, person) {
  const s = selected(pool);
  if (s) {
    const dur = duration(s);
    const selfKey = classic.sessionKey(s);
    const day = s.day || 'MONDAY';
    const start = s.start || classic.configuredBlocks(dur)[0]?.start || '08:40';
    const end = s.end || classic.clock(classic.minutes(start) + dur);
    const current = classic.data.classrooms.find((r) => r.code === s.classroom);
    const roomOption = (r) => {
      const free = classic.isScheduled(s) ? classic.roomWindow(r, day, start, end, selfKey).free : true;
      return { value: r.code, label: `${r.code} (${r.capacity} seats · ${r.building})${free ? '' : ' · Busy'}` };
    };
    const slots = slotChoices(s, day);
    return {
      type: 'edit',
      key: selfKey,
      // Changes whenever the record does (a save, Undo), so the form shows the saved values again.
      version: [s.day, s.start, s.end, s.classroom, s.instructor, Boolean(s.fixedTime)].join('|'),
      label: classic.sessionLabel(s),
      course: classic.data.courses[s.courseIndex]?.name || '',
      courseIndex: s.courseIndex,
      demand: s.demand,
      room: current ? { code: current.code, capacity: current.capacity } : null,
      days: classic.days.map((d) => ({ value: d.toUpperCase(), label: d })),
      day,
      slots: slots.length ? slots : [{ value: `${start}|${end}`, start, label: `${start}–${end}` }],
      slot: `${start}|${end}`,
      fitRooms: classic.data.classrooms.filter((r) => r.capacity >= s.demand).sort((a, b) => a.capacity - b.capacity).map(roomOption),
      smallRooms: classic.data.classrooms.filter((r) => r.capacity < s.demand).sort((a, b) => b.capacity - a.capacity).map(roomOption),
      classroom: s.classroom || '',
      staff: classic.data.instructors.map((p) => ({ value: classic.staffName(p), label: `${classic.staffName(p)} · ${p.department}` })),
      instructor: s.instructor || '',
      fixedTime: Boolean(s.fixedTime),
    };
  }
  if (classic.timetableStudio.targetSlot) {
    const { day, start } = classic.timetableStudio.targetSlot;
    // Every unplaced session can be chosen, sorted by name.
    const unplaced = pool.filter((x) => !classic.isScheduled(x)).sort((a, b) => classic.sessionLabel(a).localeCompare(classic.sessionLabel(b), undefined, { numeric: true }));
    return {
      type: 'assign',
      day,
      start,
      end: classic.clock(classic.minutes(start) + 110),
      target: room ? room.code : person ? classic.staffName(person) : 'this slot',
      candidates: (unplaced.length ? unplaced : pool.slice(0, 30)).map((x) => ({ value: classic.sessionKey(x), label: `${classic.sessionLabel(x)} (${x.demand} students)` })),
    };
  }
  const item = (x, detail) => ({ key: classic.sessionKey(x), label: classic.sessionLabel(x), detail: `${x.day.slice(0, 3)} ${x.start}–${x.end} · ${detail}` });
  if (room) {
    const list = pool.filter((x) => x.classroom === room.code && classic.isScheduled(x)).sort(byTime);
    return {
      type: 'room',
      title: room.code,
      href: classic.roomHref(room.code),
      tags: [`${room.capacity} seats`, room.type, room.building],
      hours: (classic.occupiedMinutes(list) / 60).toFixed(1),
      sessions: list.map((x) => item(x, `${x.demand} seats`)),
    };
  }
  if (person) {
    const list = classic.sessionsForStaff(person, true).sort(byTime);
    const hours = (classic.occupiedMinutes(list) / 60).toFixed(1);
    return {
      type: 'person',
      title: classic.staffName(person),
      href: classic.staffHref(person),
      tags: [classic.staffRole(person), person.department, `${hours} hrs/wk`],
      target: `${person.min}–${person.max}`,
      sessions: list.map((x) => item(x, x.classroom || 'No room')),
    };
  }
  return { type: 'none' };
}

function view() {
  const pool = classic.allSessions();
  const sessions = shown(pool);
  const { room, person, entity } = focus();
  const mode = classic.timetableStudio.showAllCampus ? 'all' : classic.timetableStudio.mode;
  const rooms = roomList(),
    staff = staffList(),
    courses = enabledCourses();
  const card = { hideClassroom: Boolean(room), hideInstructor: Boolean(person), roomCapacity: room?.capacity || 0 };
  const calendar = classic.calendarModel(sessions.filter(classic.isScheduled), {
    entity,
    weekends: classic.timetableView.weekends,
    selectedSession: selected(pool),
    paintMode: classic.timetableStudio.paintMode,
  });
  const order = (a, b) =>
    classic.compareRecords({ code: a.course, name: classic.data.courses[a.courseIndex].name }, { code: b.course, name: classic.data.courses[b.courseIndex].name }, 'code');
  return {
    mode,
    allCampusTab: pool.length > 35,
    canPaint: Boolean(entity),
    paint: classic.timetableStudio.paintMode,
    buildings:
      classic.timetableStudio.mode === 'classroom' && classic.data.buildings.length > 1
        ? [{ value: '', label: `All Buildings (${classic.data.classrooms.length})` }, ...classic.data.buildings.map((b) => ({ value: b.name, label: b.name }))]
        : null,
    building: classic.timetableStudio.building,
    departments:
      classic.timetableStudio.mode === 'instructor' && classic.data.departments.length > 1
        ? classic.data.departments.map((d) => ({ value: d.abbreviation, label: `${d.abbreviation} · ${d.name}` }))
        : null,
    staffCount: classic.data.instructors.length,
    department: classic.timetableStudio.department,
    filters: { ...classic.timetableFilters },
    choices: {
      classroom: rooms.map((r) => ({ value: r.code, label: `${r.code} (${r.capacity} seats · ${r.building})` })),
      instructor: staff.map((p) => ({ value: classic.staffName(p), label: `${classic.staffName(p)} · ${p.department}` })),
      course: courses.map((c) => ({ value: c.code, label: c.code + ' · ' + c.name })),
    },
    steppers: {
      classroom: classic.timetableStudio.mode === 'classroom' && rooms.length > 1,
      instructor: classic.timetableStudio.mode === 'instructor' && staff.length > 1,
      course: classic.timetableStudio.mode === 'course' && courses.length > 1,
    },
    scheduled: sessions.filter(classic.isScheduled).length,
    awaiting: sessions.filter((s) => !classic.isScheduled(s)).length,
    weekends: classic.timetableView.weekends,
    title: room
      ? room.code + ' · Classroom Schedule'
      : person
        ? classic.staffName(person) + ' · Instructor Schedule'
        : classic.timetableFilters.course
          ? classic.timetableFilters.course + ' · Course Schedule'
          : 'The teaching week',
    calendar: {
      ...calendar,
      days: calendar.days.map((d) => ({
        ...d,
        events: d.events.map(({ session, lane, columns, top, height }) => ({ lane, columns, top, height, card: classic.sessionCardModel(session, card) })),
      })),
    },
    editor: editorView(pool, room, person),
    unplaced: sessions
      .filter((s) => !classic.isScheduled(s))
      .sort(order)
      .map((s) => ({ key: classic.sessionKey(s), name: s.name, detail: `${s.instructor} · ${s.classroom || 'No room'} · ${s.demand} students`, courseIndex: s.courseIndex })),
  };
}

function clearSelection() {
  classic.timetableStudio.selectedKey = '';
  classic.timetableStudio.targetSlot = null;
}
// Records the change made by mutate if studioCommit accepts it, then saves and reports.
function commit(session, mutate, message, after) {
  if (!classic.studioCommit(session, mutate)) return false;
  const saved = classic.persist();
  after?.();
  classic.render();
  if (saved) classic.notify(message);
  return true;
}

export const studio = {
  view,
  slots(day) {
    const s = selected();
    return s ? slotChoices(s, day) : [];
  },
  // The classroom, instructor and course selectors: picking one focuses the studio on it.
  setFocus(kind, value) {
    classic.timetableFilters[kind] = value;
    if (value) {
      classic.timetableStudio.mode = kind;
      classic.timetableStudio.showAllCampus = false;
      for (const other of ['classroom', 'instructor', 'course']) if (other !== kind) classic.timetableFilters[other] = '';
    }
    clearSelection();
    classic.render();
  },
  setMode(mode) {
    clearSelection();
    classic.timetableStudio.paintMode = false;
    classic.timetableFilters = noFocus();
    if (mode === 'all') {
      classic.timetableStudio.showAllCampus = true;
      return classic.render();
    }
    classic.timetableStudio.showAllCampus = false;
    classic.timetableStudio.mode = mode;
    const pool = classic.allSessions();
    const rooms = roomList(),
      staff = staffList(),
      courses = enabledCourses();
    if (mode === 'classroom' && rooms.length) classic.timetableFilters.classroom = (rooms.find((r) => pool.some((s) => s.classroom === r.code)) || rooms[0]).code;
    if (mode === 'instructor' && staff.length) classic.timetableFilters.instructor = classic.staffName(staff.find((p) => pool.some((s) => s.instructor === classic.staffName(p))) || staff[0]);
    if (mode === 'course' && courses.length) classic.timetableFilters.course = (courses.find((c) => [...c.sections, ...c.labs].some(classic.isScheduled)) || courses[0]).code;
    classic.render();
  },
  setBuilding(name) {
    classic.timetableStudio.building = name;
    const rooms = roomList(),
      pool = classic.allSessions();
    if (rooms.length) classic.timetableFilters = { ...noFocus(), classroom: (rooms.find((r) => pool.some((s) => s.classroom === r.code)) || rooms[0]).code };
    classic.render();
  },
  setDepartment(abbreviation) {
    classic.timetableStudio.department = abbreviation;
    const staff = staffList();
    if (staff.length) classic.timetableFilters.instructor = classic.staffName(staff[0]);
    classic.render();
  },
  step(direction) {
    const move = (list, index, kind, value) => {
      if (!list.length) return;
      const i = Math.max(0, index(list));
      classic.timetableFilters[kind] = value(list[(i + direction + list.length) % list.length]);
    };
    if (classic.timetableStudio.mode === 'classroom') move(roomList(), (l) => l.findIndex((r) => r.code === classic.timetableFilters.classroom), 'classroom', (r) => r.code);
    else if (classic.timetableStudio.mode === 'instructor') move(staffList(), (l) => l.findIndex((p) => classic.staffName(p) === classic.timetableFilters.instructor), 'instructor', classic.staffName);
    else if (classic.timetableStudio.mode === 'course') move(enabledCourses(), (l) => l.findIndex((c) => c.code === classic.timetableFilters.course), 'course', (c) => c.code);
    clearSelection();
    classic.render();
  },
  togglePaint() {
    classic.timetableStudio.paintMode = !classic.timetableStudio.paintMode;
    classic.timetableStudio.targetSlot = null;
    classic.render();
  },
  setWeekends(on) {
    classic.timetableView.weekends = on;
    classic.render();
  },
  clearFocus() {
    classic.timetableFilters = noFocus();
    classic.timetableStudio.showAllCampus = true;
    classic.timetableStudio.paintMode = false;
    clearSelection();
    classic.render();
  },
  // A calendar block (closes Paint) or a session in the side list.
  select(key, fromCalendar) {
    classic.timetableStudio.selectedKey = key;
    classic.timetableStudio.targetSlot = null;
    if (fromCalendar) classic.timetableStudio.paintMode = false;
    classic.render();
  },
  deselect() {
    classic.timetableStudio.selectedKey = '';
    classic.render();
  },
  clearSlot() {
    classic.timetableStudio.targetSlot = null;
    classic.render();
  },
  unplace() {
    const s = selected();
    if (!s) return false;
    return commit(
      s,
      (workspace) => {
        const record = classic.sessionRecord(workspace, s);
        record.blocks = classic.teachingBlockCount(record.start, record.end) || record.blocks || 1;
        Object.assign(record, { day: '', start: '', end: '' });
        // An additional meeting is either fully placed or fully empty, room included.
        if (s.meetingIndex) record.classroom = '';
      },
      `Unplaced ${classic.sessionLabel(s)}. Undo is available.`,
      () => (classic.timetableStudio.selectedKey = ''),
    );
  },
  save({ day, slot, classroom, instructor, fixedTime }) {
    const s = selected();
    if (!s) return false;
    const [start, end] = String(slot || '').split('|');
    if (!start || !end || !day) {
      classic.notify('Choose a day and a time slot.');
      return false;
    }
    return commit(
      s,
      (workspace) => {
        const record = classic.sessionRecord(workspace, s);
        Object.assign(record, { day, start, end, classroom, fixedTime, blocks: classic.teachingBlockCount(start, end) || record.blocks });
        // The lead teaches every meeting of a section, so an extra meeting changes the section's lead.
        if (!s.meetingIndex) record.instructor = instructor;
        else {
          const parent = classic.sessionRecord(workspace, { ...s, meetingIndex: 0 });
          if (parent) parent.instructor = instructor;
        }
      },
      `Saved ${classic.sessionLabel(s)} → ${day.slice(0, 3)} ${start}–${end}${classroom ? ' · ' + classroom : ''}.`,
    );
  },
  place(key) {
    const target = classic.allSessions().find((s) => classic.sessionKey(s) === key);
    if (!target || !classic.timetableStudio.targetSlot) return false;
    const { day, start } = classic.timetableStudio.targetSlot;
    const end = classic.clock(classic.minutes(start) + classic.unplacedMeetingDuration(target));
    const { room, person } = focus();
    return commit(
      target,
      (workspace) => {
        const record = classic.sessionRecord(workspace, target);
        Object.assign(record, { day, start, end });
        if (room) record.classroom = room.code;
        if (person && !target.meetingIndex) record.instructor = classic.staffName(person);
      },
      `Placed ${classic.sessionLabel(target)} on ${day} ${start}–${end}.`,
      () => {
        classic.timetableStudio.targetSlot = null;
        classic.timetableStudio.selectedKey = classic.sessionKey(target);
      },
    );
  },
  // An empty calendar slot: paints availability, moves the selected session there, or opens Assign.
  clickSlot({ day, start, hour, drop, closed }) {
    const { entity } = focus();
    const s = selected();
    if (classic.timetableStudio.paintMode && entity) {
      const dayIndex = classic.days.map((d) => d.toUpperCase()).indexOf(day);
      if (dayIndex < 0 || Number.isNaN(hour)) return;
      classic.checkpoint();
      const states = ['Available', 'Preferred', 'Unavailable'];
      entity.availability ||= {};
      const key = `${dayIndex}-${hour}`;
      entity.availability[key] = states[(states.indexOf(entity.availability[key] || 'Available') + 1) % 3];
      const saved = classic.persist();
      classic.render();
      if (saved) classic.notify(`${day.slice(0, 3)} ${start}: ${entity.availability[key]}`);
      return;
    }
    if (s && drop === 'slot-drop-ok') {
      const end = classic.clock(classic.minutes(start) + duration(s));
      commit(s, (workspace) => Object.assign(classic.sessionRecord(workspace, s), { day, start, end }), `Moved ${classic.sessionLabel(s)} to ${day.slice(0, 3)} ${start}–${end}.`);
      return;
    }
    if (!s && !closed) {
      classic.timetableStudio.targetSlot = { day, start };
      classic.render();
    }
  },
  print: () => window.print(),
  // "Edit in Timetable Studio" on a room or staff page: open the studio focused on that room or person.
  open(kind, value) {
    classic.timetableStudio.mode = kind;
    classic.timetableStudio.showAllCampus = false;
    clearSelection();
    classic.timetableFilters = { ...noFocus(), [kind]: value };
    location.hash = 'timetable';
  },
};

// Keeps the studio consistent before each draw: a course switched Off loses focus, the browser
// opens on a busy room when the plan is large, and Paint needs a room or person.
function normalize() {
  if (classic.timetableFilters.course && !classic.data.courses.some((c) => c.code === classic.timetableFilters.course && classic.courseIsEnabled(c))) classic.timetableFilters.course = '';
  classic.studioBrowserAutoFocus();
  if (!focus().entity) classic.timetableStudio.paintMode = false;
}

// The page's view. The studio is made consistent first (normalize).
export function timetablePageModel() {
  normalize();
  return view();
}
