/* Classroom occupancy and room-fit prototype. No remote data or optimizer is used. */
import { clone, data, days, esc, foldSearch, main, notify, persist, render, setData } from './app.ts';
import type { Classroom, SessionDay } from '../../../shared/workspace';
import { allSessions, calendarsMeet, checkpoint, compareRecords, isScheduled, minTravelMinutes, minutes, sessionRecord, teachingBlockCount, unavailableHours, usesSabanciBlocks } from './workspace.ts';
import type { Session } from './workspace.ts';
import { t, type MessageKey } from '../i18n.ts';
import { ask } from './confirm.ts';
import { expose } from './expose.ts';
import { later } from './late.ts';


// The room pages' filters and order (`view` below). They are React's (frontend/src/occupancy/view.ts);
// these are their starting values. `sort` orders the rooms in scope.
function roomViewDefaults() {
  return {types: [] as string[], campus: '', building: '', minSeats: 0, day: '', start: '08:40', end: '19:30', status: '', query: '',
    weekends: false, selectedSlot: null as {day: string, start: string, end: string} | null, sort: 'code'};
}
type RoomView = ReturnType<typeof roomViewDefaults>;
const planningView = {session: '', requiredType: '', spaceWeight: 70};
const dayCodes = () => days.map(day => day.toUpperCase());
const roomHref = (code: string) => '#occupancy/room/' + encodeURIComponent(code);
const overlaps = (start: number | string, end: number | string, otherStart: number | string, otherEnd: number | string) => start < otherEnd && otherStart < end;
const percentage = (part: number, total: number) => total ? Math.round(part / total * 100) : 0;
const roomTitle = (type: string) => type === 'Amphitheater' ? 'Auditorium / Amphitheater' : type === 'Computer Laboratory' ? 'Computer room / Laboratory' : type;
const sessionKey = (session: Pick<Session, 'courseIndex' | 'kind' | 'sessionIndex' | 'meetingIndex'>) => `${session.courseIndex}:${session.kind}:${session.sessionIndex}${session.meetingIndex?`:${session.meetingIndex}`:''}`;

function windowValid(start: string | undefined, end: string | undefined): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(start ?? '') && /^([01]\d|2[0-3]):[0-5]\d$/.test(end ?? '') && start! < end!;
}

// Campus, building, minimum seats and classroom types narrow the rooms, in `view.sort` order.
function roomsInScope(view: Partial<RoomView> = roomViewDefaults()): Classroom[] {
  const roomView = {...roomViewDefaults(), ...view};
  return data.classrooms.filter(room =>
    (!roomView.types.length || roomView.types.includes(room.type)) &&
    (!roomView.campus || room.campus === roomView.campus) &&
    (!roomView.building || room.building === roomView.building) &&
    room.capacity >= Number(roomView.minSeats || 0)
  ).sort((a, b) => compareRecords(a, b, roomView.sort || 'code'));
}

function scheduledSessions() { return allSessions().filter(isScheduled); }

// Endpoints are exclusive: a class ending at 10:30 does not occupy 10:30–11:00.
// A room is free only when the entire requested interval is free.
interface RoomState {
  sessions: Session[]; unavailable: number[]; occupied: boolean; blocked: boolean; free: boolean;
  peakDemand: number; seatFill: number; collision: boolean;
}
function roomWindow(room: Classroom, day: string, start: string, end: string, excludeKey = ''): RoomState {
  if(!day){
    const states=dayCodes().map(d=>roomWindow(room,d,start,end,excludeKey));
    return {sessions:states.flatMap(s=>s.sessions),unavailable:states.flatMap(s=>s.unavailable),occupied:states.some(s=>s.occupied),blocked:states.some(s=>s.blocked),free:states.every(s=>s.free),peakDemand:Math.max(0,...states.map(s=>s.peakDemand)),seatFill:Math.max(0,...states.map(s=>s.seatFill)),collision:states.some(s=>s.collision)};
  }
  const from = minutes(start), to = minutes(end);
  const sessions = scheduledSessions().filter(session => session.classroom === room.code &&
    session.day === day && sessionKey(session) !== excludeKey &&
    overlaps(from, to, minutes(session.start), minutes(session.end)));
  const dayIndex = dayCodes().indexOf(day);
  const unavailable = unavailableHours(room,dayIndex,start,end);
  // Compute peak simultaneous demand, not the sum of sequential classes in a slot.
  const events = sessions.flatMap((session): [number, number][] => [
    [Math.max(from, minutes(session.start)), session.demand],
    [Math.min(to, minutes(session.end)), -session.demand]
  ]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0, peakDemand = 0;
  events.forEach(([, delta]) => { current += delta; peakDemand = Math.max(peakDemand, current); });
  const collision = sessions.some((a, i) => sessions.slice(i + 1).some(b => overlaps(minutes(a.start), minutes(a.end), minutes(b.start), minutes(b.end)) && calendarsMeet(a, b)));
  return {sessions, unavailable, occupied: sessions.length > 0, blocked: unavailable.length > 0,
    free: sessions.length === 0 && unavailable.length === 0, peakDemand,
    seatFill: percentage(peakDemand, room.capacity), collision};
}

function slotOccupancy(rooms: Classroom[], day: string, start: string, end: string) {
  if (!day) {
    const states = rooms.map(room => ({room, ...roomWindow(room, day, start, end)}));
    const occupied = states.filter(state => state.occupied).length;
    return {states, occupied, free: states.filter(state => state.free).length,
      blocked: states.filter(state => state.blocked && !state.occupied).length,
      total: rooms.length, collisions: states.filter(state => state.collision).length,
      percent: percentage(occupied, rooms.length)};
  }
  const from = minutes(start), to = minutes(end), dayIndex = dayCodes().indexOf(day);
  const byRoom = new Map<string, Session[]>();
  for (const s of scheduledSessions()) {
    if (s.day === day && s.classroom && overlaps(from, to, minutes(s.start), minutes(s.end))) {
      let list = byRoom.get(s.classroom);
      if (!list) { list = []; byRoom.set(s.classroom, list); }
      list.push(s);
    }
  }
  const states = rooms.map(room => {
    const sessions = byRoom.get(room.code) || [];
    const unavailable = unavailableHours(room, dayIndex, start, end);
    let peakDemand = 0;
    if (sessions.length === 1) {
      peakDemand = sessions[0].demand;
    } else if (sessions.length > 1) {
      const events = sessions.flatMap((session): [number, number][] => [
        [Math.max(from, minutes(session.start)), session.demand],
        [Math.min(to, minutes(session.end)), -session.demand]
      ]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let current = 0;
      events.forEach(([, delta]) => { current += delta; peakDemand = Math.max(peakDemand, current); });
    }
    const collision = sessions.length > 1 && sessions.some((a, i) => sessions.slice(i + 1).some(b => overlaps(minutes(a.start), minutes(a.end), minutes(b.start), minutes(b.end)) && calendarsMeet(a, b)));
    return {room, sessions, unavailable, occupied: sessions.length > 0, blocked: unavailable.length > 0,
      free: sessions.length === 0 && unavailable.length === 0, peakDemand,
      seatFill: percentage(peakDemand, room.capacity), collision};
  });
  const occupied = states.filter(state => state.occupied).length;
  return {states, occupied, free: states.filter(state => state.free).length,
    blocked: states.filter(state => state.blocked && !state.occupied).length,
    total: rooms.length, collisions: states.filter(state => state.collision).length,
    percent: percentage(occupied, rooms.length)};
}

function selectControl(id: string, label: string, values: (string | [string, string])[], value: string, placeholder: string) {
  return `<label>${label}<select id="${id}"><option value="">${placeholder}</option>${values.map(item => {
    const [v, text] = Array.isArray(item) ? item : [item, item];
    return `<option value="${esc(v)}" ${value === v ? 'selected' : ''}>${esc(text)}</option>`;
  }).join('')}</select></label>`;
}

function statCards(items: [string, string | number, string][]) {
  return `<div class="stats occupancy-stats">${items.map(([label, value, note]) => `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`).join('')}</div>`;
}

function timeBounds(sessions: Pick<Session, 'start' | 'end'>[] = scheduledSessions()) {
  const values = sessions.flatMap(session => [minutes(session.start), minutes(session.end)]);
  // Keep a recognizable teaching-day grid and extend it for early/late classes.
  return {start: Math.min(520, ...values.map(v => Math.floor((v-40) / 60) * 60+40)), end: Math.max(1170, ...values)};
}

function teachingHeatmapRows(visibleDays: string[]) {
  const rows = new Map<string, {start: string, end: string, days: Set<string>}>();
  const standard = usesSabanciBlocks();
  for (const {day,start,end} of data.timeStructure) {
    if (!visibleDays.includes(day) || !windowValid(start,end) || (standard && teachingBlockCount(start,end)!==1)) continue;
    const key = `${start}-${end}`;
    if (!rows.has(key)) rows.set(key,{start,end,days:new Set()});
    rows.get(key)!.days.add(day.toUpperCase());
  }
  return [...rows.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end));
}

// The campus heatmap (#occupancy) is drawn by React (frontend/src/occupancy) from these models
// (via src/occupancy/model.ts), for the page's `view` (src/occupancy/view.ts: weekends and the inspected
// block too).
function occupancyModel(view: Partial<RoomView> = roomViewDefaults()) {
  const roomView = {...roomViewDefaults(), ...view};
  const rooms = roomsInScope(roomView);
  const visibleDays = roomView.weekends ? days : days.slice(0,5);
  const selected = roomView.selectedSlot;
  let busyRoomSlots = 0, cellCount = 0, peak = 0;
  const rows = teachingHeatmapRows(visibleDays).map(({start, end, days: configured}) => ({start, end, cells: visibleDays.map(label => {
    const day = label.toUpperCase();
    if (!configured.has(day)) return {day, none: true as const};
    const cell = slotOccupancy(rooms, day, start, end);
    cellCount++; busyRoomSlots += cell.occupied; peak = Math.max(peak, cell.percent);
    return {day, start, end, percent: cell.percent, occupied: cell.occupied, free: cell.free, blocked: cell.blocked,
      level: cell.occupied ? Math.max(1, Math.ceil(cell.percent / 25)) : 0,
      selected: selected?.day === day && selected?.start === start && selected?.end === end};
  })}));
  const totalRoomSlots = rooms.length * cellCount;
  return {
    days: visibleDays, rows, weekends: roomView.weekends,
    rooms: rooms.map(room => ({code: room.code, href: roomHref(room.code), name: room.name, label: room.name && room.name !== room.code ? room.name : room.building,
      type: roomTitle(room.type), capacity: room.capacity, building: room.building})),
    seats: rooms.reduce((total, room) => total + room.capacity, 0),
    busyRoomSlots, totalRoomSlots, occupiedPercent: percentage(busyRoomSlots, totalRoomSlots), peak,
    scheduled: scheduledSessions().filter(s => visibleDays.some(day => day.toUpperCase() === s.day) && rooms.some(r => r.code === s.classroom)).length,
    unscheduled: allSessions().filter(session => !isScheduled(session)).length,
    inspector: selected ? slotInspectorModel(roomView) : null
  };
}

function statusLabel(state: Pick<RoomState, 'collision' | 'occupied' | 'blocked'>): [string, MessageKey] {
  if (state.collision) return ['conflict', 'occupancy.roomConflict'];
  if (state.occupied && state.blocked) return ['conflict', 'occupancy.occupiedUnavailable'];
  if (state.occupied) return ['occupied', 'occupancy.occupied'];
  if (state.blocked) return ['blocked', 'common.unavailable2'];
  return ['free', 'occupancy.free'];
}

const ROOM_NOTES: Record<'blocked' | 'free', MessageKey> = { blocked: 'occupancy.roomAvailabilityRestriction', free: 'occupancy.freeForTheCompleteInterval' };
function slotInspectorModel(view: RoomView = roomViewDefaults()) {
  const slot = view.selectedSlot;
  if (!slot) return null;
  const summary = slotOccupancy(roomsInScope(view), slot.day, slot.start, slot.end);
  return {...slot, free: summary.free, occupied: summary.occupied, blocked: summary.blocked, rooms: summary.states.map(state => {
    const [style, label] = statusLabel(state);
    return {code: state.room.code, href: roomHref(state.room.code), name: state.room.name, capacity: state.room.capacity, style, label,
      classes: state.sessions.map(s => s.name).join(', '), note: ROOM_NOTES[state.blocked ? 'blocked' : 'free']};
  })};
}

// The classroom finder (#classrooms) is drawn by React (frontend/src/occupancy) from this model
// (via src/occupancy/model.ts): rooms in scope that are free, occupied or unavailable during a window.
function classroomFinderModel(view: Partial<RoomView> = roomViewDefaults()) {
  const roomView = {...roomViewDefaults(), ...view};
  const valid = (!roomView.day || dayCodes().includes(roomView.day)) && windowValid(roomView.start, roomView.end);
  const scope = roomsInScope(roomView);
  const states = valid ? scope.map(room => ({room, ...roomWindow(room, roomView.day, roomView.start, roomView.end)})) : [];
  const query = foldSearch(roomView.query);
  const rows = states
    .filter(state => !roomView.status || (roomView.status === 'free' ? state.free : roomView.status === 'occupied' ? state.occupied : state.blocked))
    .filter(state => foldSearch(`${state.room.code} ${state.room.name} ${roomTitle(state.room.type)} ${state.room.building}`).includes(query))
    .map(state => {
      const room = state.room, [style, label] = statusLabel(state);
      return {room, index: data.classrooms.indexOf(room), code: room.code, href: roomHref(room.code), name: room.name, type: roomTitle(room.type),
        building: room.building, capacity: room.capacity, style, label, occupied: state.occupied, blocked: state.blocked,
        seatFill: state.seatFill, peakDemand: state.peakDemand, over: state.peakDemand > room.capacity,
        sessions: state.sessions.map(s => ({key: sessionKey(s), name: s.name, courseIndex: s.courseIndex, day: s.day, start: s.start, end: s.end}))};
    });
  return {
    valid, day: roomView.day, start: roomView.start, end: roomView.end, status: roomView.status, query: roomView.query,
    matching: scope.length, free: states.filter(s => s.free).length, occupied: states.filter(s => s.occupied).length,
    blocked: states.filter(s => s.blocked && !s.occupied).length,
    unscheduled: allSessions().filter(session => !isScheduled(session)).length,
    rows
  };
}

function layoutEvents<T extends {start: string, end: string}>(sessions: T[]) {
  // Overlapping sessions receive separate columns so conflicts remain visible.
  const sorted = [...sessions].sort((a,b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const result: {session: T, lane: number, columns: number}[] = [];
  let group: T[] = [], groupEnd = -1;
  function flush() {
    const lanes: number[] = [];
    const placed = group.map(session => {
      let lane = lanes.findIndex(end => end <= minutes(session.start));
      if (lane < 0) lane = lanes.length;
      lanes[lane] = minutes(session.end);
      return {session, lane};
    });
    placed.forEach(item => result.push({...item, columns: lanes.length})); group = [];
  }
  for (const session of sorted) {
    if (minutes(session.start) >= groupEnd && group.length) flush();
    if (!group.length) groupEnd = -1;
    group.push(session); groupEnd = Math.max(groupEnd, minutes(session.end));
  }
  if (group.length) flush();
  return result;
}

// A classroom's week (#occupancy/room/CODE); null when no room has this code.
function roomTimetableModel(code: string) {
  const room = data.classrooms.find(r => r.code === code);
  if (!room) return null;
  const sessions = scheduledSessions().filter(s => s.classroom === code).sort((a, b) => dayCodes().indexOf(a.day) - dayCodes().indexOf(b.day) || a.start.localeCompare(b.start));
  const bounds = timeBounds(sessions);
  const bookedMinutes = dayCodes().reduce((sum, day) => {
    const intervals = sessions.filter(s => s.day === day).map(s => [minutes(s.start), minutes(s.end)]).sort((a,b) => a[0]-b[0]);
    let total = 0, end = -1;
    intervals.forEach(([start, stop]) => { total += Math.max(0, stop - Math.max(start,end)); end = Math.max(end,stop); });
    return sum + total;
  }, 0);
  const demandMinutes = sessions.reduce((sum,s) => sum + s.demand * (minutes(s.end) - minutes(s.start)), 0);
  const sessionMinutes = sessions.reduce((sum,s) => sum + minutes(s.end) - minutes(s.start), 0);
  const index = data.classrooms.indexOf(room), count = data.classrooms.length;
  return {
    room, index, sessions,
    title: room.name && room.name !== room.code ? `${room.code} · ${room.name}` : room.code,
    subtitle: `${roomTitle(room.type)} · ${room.building} · ${room.campus}`,
    previous: data.classrooms[(index - 1 + count) % count].code, next: data.classrooms[(index + 1) % count].code,
    utilization: percentage(bookedMinutes, (bounds.end - bounds.start) * days.length), bookedHours: (bookedMinutes / 60).toFixed(1),
    seatFill: sessionMinutes ? Math.round(demandMinutes / (sessionMinutes * room.capacity) * 100) : null
  };
}

// Single-session classroom evaluator used in the Session Room Explorer tab.
/** A room for a session: its score and, when it does not fit, why. */
export interface RoomCandidate { room: Classroom; reasons: string[]; score: number; seatScore: number; buildingPreference: number }
function roomCandidatesByRoom(session: Session, requiredType: string, spaceWeight: number): RoomCandidate[] {
  if (!isScheduled(session)) return [];
  const instructor = data.instructors.find(i=>i.name+' '+i.surname===session.instructor);
  const instructorConflicts = scheduledSessions().filter(s=>sessionKey(s)!==sessionKey(session)&&s.instructor===session.instructor&&s.day===session.day&&later.leadPairConflictsChecked(s,session)&&calendarsMeet(s,session)&&overlaps(minutes(s.start),minutes(s.end),minutes(session.start),minutes(session.end)));
  const instructorBlocked=later.leadConflictsChecked(session)&&unavailableHours(instructor,dayCodes().indexOf(session.day),session.start,session.end).length>0;
  return data.classrooms.map(room=>{
    const state=roomWindow(room,session.day,session.start,session.end,sessionKey(session)), reasons: string[]=[];
    if(room.capacity<session.demand)reasons.push(t('notice.needsMoreSeats', { n: session.demand-room.capacity }));
    if(requiredType&&room.type!==requiredType)reasons.push(t('notice.differentRoomType'));
    if(state.occupied)reasons.push(t('notice.anotherClassOverlaps'));
    if(state.blocked)reasons.push(t('notice.roomUnavailable'));
    if(instructorConflicts.length)reasons.push(t('notice.instructorHasAnotherClass'));
    if(instructorBlocked)reasons.push(t('notice.instructorUnavailable'));
    if(!instructor)reasons.push(t('notice.instructorMissing'));
    const tooClose=scheduledSessions().some(s=>s.classroom===room.code&&s.day===session.day&&sessionKey(s)!==sessionKey(session)&&!overlaps(minutes(s.start),minutes(s.end),minutes(session.start),minutes(session.end))&&
      Math.min(Math.abs(minutes(s.start)-minutes(session.end)),Math.abs(minutes(session.start)-minutes(s.end)))<room.gap);
    if(tooClose)reasons.push(t('notice.lessThanTurnaround', { n: room.gap }));
    const travelConflict=scheduledSessions().some(s=>{
      if(s.instructor!==session.instructor||s.day!==session.day||!later.leadConflictsChecked(s)||!later.leadConflictsChecked(session)||!calendarsMeet(s,session)||sessionKey(s)===sessionKey(session)||overlaps(minutes(s.start),minutes(s.end),minutes(session.start),minutes(session.end)))return false;
      const otherRoom=data.classrooms.find(r=>r.code===s.classroom);
      const reqTravel=minTravelMinutes(room,otherRoom);
      const gap=Math.min(Math.abs(minutes(s.start)-minutes(session.end)),Math.abs(minutes(session.start)-minutes(s.end)));
      return reqTravel>0&&gap<reqTravel;
    });
    if(travelConflict)reasons.push(t('notice.insufficientTravel'));
    const department=data.courses[session.courseIndex].department;
    const buildingPreference=data.buildingScores.find(score=>score.department===department&&score.building===room.building)?.score||0;
    const seatScore=room.capacity>=session.demand?100*(1-(room.capacity-session.demand)/Math.max(room.capacity,1)):0;
    const score=Math.round(seatScore*(spaceWeight/100)+Math.min(100,buildingPreference)*(1-spaceWeight/100));
    return {room,reasons,score,seatScore:Math.round(seatScore),buildingPreference};
  }).sort((a,b)=>Number(a.reasons.length>0)-Number(b.reasons.length>0)||b.score-a.score||a.room.code.localeCompare(b.room.code));
}

// Assigns the room to the session chosen in Room comparison, if the room still passes the checks.
function applyRoomCandidate(code: string) {
  const session=allSessions().find(s=>sessionKey(s)===planningView.session);
  const candidate=session&&later.roomCandidates(session,planningView.requiredType,planningView.spaceWeight).find(c=>c.room.code===code);
  if(!candidate||candidate.reasons.length){notify(t('notice.roomNoLongerPasses'));return false;}
  checkpoint();
  sessionRecord(data,session).classroom=candidate.room.code;
  const saved=persist();render();if(saved)notify(t('notice.roomAssigned', { session: session.name, room: candidate.room.code }));
  return true;
}

// A small synthetic room example for the occupancy tests (occupancy.test.ts). The sidebar's practice
// scenario is loadPresentationExample (proposal.ts).
function loadSyntheticRoomExample(skipConfirm=false) {
  if(!skipConfirm){ask({ text: t('notice.confirmSyntheticData'), action: 'notice.replaceData' },()=>loadSyntheticRoomExample(true));return;}
  checkpoint();setData(clone(window.EXAMPLE_DATA));
  const labs=[['WEDNESDAY','13:30','15:20'],['THURSDAY','13:30','15:20'],['FRIDAY','13:30','15:20'],['THURSDAY','09:30','11:20'],['WEDNESDAY','09:30','11:20']];
  let labIndex=0;data.courses.forEach(course=>course.labs.forEach(lab=>{const [day,start,end]=labs[labIndex++%labs.length];Object.assign(lab,{day,start,end});}));
  // Extra, clearly synthetic courses make density and room-fit differences easy to demonstrate.
  const examples: [string, string, string, string, string, string, string, string, number][]=[
    ['CS301','Database Systems','CS','TH-201','Grace Hopper','MONDAY','09:30','11:20',55],
    ['EE201','Signals and Systems','EE','TL-205','Claude Shannon','MONDAY','09:30','11:20',48],
    ['MATH201','Linear Algebra','MATH','NC-101','Ada Lovelace','MONDAY','09:30','11:20',115],
    ['PHYS201','Electromagnetism','PHYS','NC-202','Richard Feynman','MONDAY','09:30','11:20',60],
    ['CS302','Operating Systems','CS','TH-101','Donald Knuth','TUESDAY','09:30','11:20',75],
    ['EE202','Digital Design','EE','TL-LAB1','Nikola Tesla','TUESDAY','13:30','15:20',30],
    ['MATH202','Probability','MATH','AH-101','Carl Gauss','WEDNESDAY','13:30','15:20',50]
  ];
  examples.forEach(([code,name,department,classroom,instructor,day,start,end,demand])=>data.courses.push({code,name,department,patterns:'2+0',sections:[{name:code+'.01',classroom,instructor,day:day as SessionDay,start,end,demand}],labs:[],distributions:[{term:3,department,percentage:100}]}));
  // A capacity exception and a blocked room make both explanations visible.
  data.courses.find(c=>c.code==='CS301')!.sections[0].demand=68;
  data.classrooms.find(r=>r.code==='TH-LAB1')!.availability={'0-9':'Unavailable','0-10':'Unavailable'};
  planningView.session='5:Section:0';planningView.requiredType='';
  const saved=persist();location.hash='occupancy';render();if(saved)notify(t('notice.syntheticLoaded'));
}

document.addEventListener('click',event=>{
  if((event.target as Element | null)?.closest?.('.skip-link')){event.preventDefault();main.focus();return;}
});



export { roomViewDefaults, planningView, dayCodes, roomHref, overlaps, percentage, roomTitle, sessionKey, windowValid, roomsInScope, scheduledSessions, roomWindow, slotOccupancy, selectControl, statCards, timeBounds, teachingHeatmapRows, occupancyModel, statusLabel, slotInspectorModel, classroomFinderModel, layoutEvents, roomTimetableModel, roomCandidatesByRoom, applyRoomCandidate, loadSyntheticRoomExample };
// For the scripts and checks that still read these as globals.
expose({ roomViewDefaults, planningView, dayCodes, roomHref, overlaps, percentage, roomTitle, sessionKey, windowValid, roomsInScope, scheduledSessions, roomWindow, slotOccupancy, selectControl, statCards, timeBounds, teachingHeatmapRows, occupancyModel, statusLabel, slotInspectorModel, classroomFinderModel, layoutEvents, roomTimetableModel, roomCandidatesByRoom, applyRoomCandidate, loadSyntheticRoomExample });
