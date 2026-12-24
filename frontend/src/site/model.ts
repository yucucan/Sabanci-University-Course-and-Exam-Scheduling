import type { WeekDay } from '../../../shared/workspace.ts';
import { data, days } from '../core/app.ts';
import { allSessions, calendarsMeet, clock, configuredTeachingStarts, isScheduled, minutes, type Session, unavailableHours, usesFortyBlocks } from '../core/workspace.ts';
import { sessionKey } from '../core/occupancy.ts';
import { knownIssues, leadConflictsChecked, sessionStaff, staffName } from '../core/staff.ts';
import { buildFastPlacementIndex, configuredBlocks, probeSessionSlotFast, sessionRoomRequirement, unplacedMeetingDuration } from '../core/placement.ts';
import { issueDescription, issueTitle, type Issue } from '../issues.ts';
import type { Classroom, Instructor } from '../../../shared/workspace.ts';
import { getLang, num, tDay } from '../i18n.ts';
import { breakMinutes, teachingDays, university, usualSlots } from '../core/university.ts';
import { N, nameText, T } from './text.ts';

// How the pages name and group what is in the workspace, and what the Problems page finds and suggests.

/** A person as the pages show them. A workbook that holds codes has no surnames: "INS001 (coded)". */
export const who = (name: string | undefined): string => (name || '').replace(/ \(coded\)$/, '');
export const personName = (p: Instructor): string => who(staffName(p));

export type FacultyKey = 'f' | 'a' | 'b' | 'l' | 'n';
/** Each of the first four faculties of the settings has a colour of its own. */
const FACULTY_KEYS: Record<string, FacultyKey> = Object.fromEntries(Object.keys(university.faculties || {}).slice(0, 4).map((name, i) => [name, (['f', 'a', 'b', 'l'] as const)[i]]));
export const facultyNamed = (key: FacultyKey): string => Object.keys(FACULTY_KEYS).find((name) => FACULTY_KEYS[name] === key) || '';
const SUBJECTS = new Map(Object.entries(university.faculties || {}).flatMap(([name, list]) => list.map((s) => [s, name] as const)));
/** A course's faculty: its department's, or for older imports the one its subject belongs to. */
export function facultyOf(course: { code: string; department: string }): string {
  const own = data.departments.find((d) => d.abbreviation === course.department)?.faculty;
  if (own && own !== 'Imported subjects') return own;
  return SUBJECTS.get(course.code.split(' ')[0]) || SUBJECTS.get(course.department) || '';
}
export const facultyKey = (course: { code: string; department: string }): FacultyKey =>
  FACULTY_KEYS[facultyOf(course)] || FACULTY_KEYS[SUBJECTS.get(course.code.split(' ')[0]) || ''] || 'n';
export function facultyOfPerson(p: Instructor): string {
  if (p.faculty && p.faculty !== 'Imported subjects') return p.faculty;
  return SUBJECTS.get(p.department) || '';
}
export const facultyNames = (names: string[]) => [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr')).map((value) => ({ value, label: nameText(value) }));

/** What a class is: a lecture, a lab, a recitation… */
type Kind = { sourceType?: string; kind?: string; activityType?: string };
const kindKey = (s: Kind) => s.sourceType || (s.kind === 'Section' ? 'lecture' : (s.activityType || 'Lab').toLowerCase());
export function kindOf(s: Kind): string {
  return ({ lecture: T('Lecture'), recitation: T('Recitation'), discussion: T('Discussion'), lab: T('Lab') } as Record<string, string>)[kindKey(s)] || T('Class');
}
/** "ECON 301 recitation", with the section when the course has several of the kind ("AL 102 lecture A1"). */
export function classTitle(s: Session): string {
  const course = data.courses[s.courseIndex];
  const same = [...(course?.sections || []).map((r) => ({ ...r, kind: 'Section' })), ...(course?.labs || []).map((r) => ({ ...r, kind: 'Lab' }))].filter((r) => kindOf(r) === kindOf(s));
  return shortTitle(s, same.length > 1 ? ' ' + sectionPart(s) : '');
}
/** The same without looking for others of the kind. In Turkish the kind comes last: "AL 102 A1 dersi". */
export function shortTitle(s: Session, part = ''): string {
  if (getLang() !== 'tr') return `${s.course} ${kindOf(s).toLowerCase()}${part}`;
  return `${s.course}${part} ${({ lecture: T('lecture'), recitation: T('recitation'), discussion: T('discussion'), lab: T('lab') } as Record<string, string>)[kindKey(s)] || T('class')}`;
}
/** What a class is, with its section when the course has several of the kind: "Lecture A1". */
export function kindTitle(s: Session): string {
  const title = classTitle(s), part = ' ' + sectionPart(s);
  return kindOf(s) + (title.slice(s.course.length).includes(part) && title !== shortTitle(s) ? part : '');
}
/** The part of a section's name that tells it apart: A1 of AL102-LEC-A1, B of CS201.B. */
export const sectionPart = (s: { name: string }): string => s.name.split(/[-.]/).pop() || s.name;
export const timeText = (s: { day?: string; start?: string; end?: string }): string =>
  isScheduled(s) ? `${dayText(s.day!)} ${s.start} – ${s.end}` : T('No time yet');
export const dayText = (day: string): string => tDay(day[0].toUpperCase() + day.slice(1).toLowerCase());
export const shortDay = (day: string): string => tDay(day.slice(0, 3));
export const seatsText = (n: number) => N(n, '{n} seat', '{n} seats');
export const studentsText = (n: number) => N(n, '{n} student', '{n} students');
export const hoursText = (n: number) => N(n, '{n} hour', '{n} hours');
export const weekHours = (sessions: Session[]) => Math.round(sessions.filter(isScheduled).reduce((n, s) => n + (minutes(s.end) - minutes(s.start) + breakMinutes()) / 60, 0));
/** Hours a person is busy: classes at the same time count once. */
export const busyHours = (sessions: Session[]) =>
  new Set(sessions.filter(isScheduled).flatMap((s) => Array.from({ length: Math.ceil((minutes(s.end) - minutes(s.start)) / 60) }, (_, i) => s.day + (minutes(s.start) + i * 60)))).size;

/** The rows of a week: the start of each teaching hour. */
export function weekSlots(sessions: Session[] = []): number[] {
  const starts = data.timeStructure.map((s) => minutes(s.start));
  const placed = sessions.filter(isScheduled);
  const from = Math.min(...starts, ...placed.map((s) => minutes(s.start)), 24 * 60);
  const to = Math.max(...data.timeStructure.map((s) => minutes(s.end)), ...placed.map((s) => minutes(s.end)), 0);
  const slots: number[] = [];
  if (starts.length && !usesFortyBlocks()) return [...new Set([...starts, ...placed.map((s) => minutes(s.start))])].sort((a, b) => a - b);
  for (let at = Number.isFinite(from) && to > from ? from : 520; at < (to > from ? to : 1170); at += 60) slots.push(at);
  return slots;
}
/** When the teaching hour that starts then ends. */
export const slotEnd = (at: number): number => Math.max(...data.timeStructure.filter((s) => minutes(s.start) === at).map((s) => minutes(s.end)), 0) || at + (usualSlots()[0].end - usualSlots()[0].start);
/** The usual teaching days, and another when something is taught there; the week begins with its first day. */
const inWeekOrder = (all: typeof days) => { const first = Math.max(0, all.indexOf(teachingDays()[0] as WeekDay)); return [...all.slice(first), ...all.slice(0, first)]; };
export const weekDays = (sessions: Session[] = []) =>
  inWeekOrder(days).filter((day) => teachingDays().includes(day) || data.timeStructure.some((s) => s.day === day) || sessions.some((s) => isScheduled(s) && s.day === day.toUpperCase()));
export const openStarts = configuredTeachingStarts;

/** Sessions by a key, for lists that look one up for each row. */
export function grouped<K>(sessions: Session[], keys: (s: Session) => K[]): Map<K, Session[]> {
  const map = new Map<K, Session[]>();
  for (const s of sessions) for (const key of new Set(keys(s))) map.has(key) ? map.get(key)!.push(s) : map.set(key, [s]);
  return map;
}
export const staffEmails = (s: Session) => sessionStaff(s).map((p) => p.email);

// --- Rules that a planner can switch off (modelInputs.rules) ----------------------------------------

export type Level = 'low' | 'medium' | 'high';
export interface SiteRules { unavailability?: boolean; capacity?: boolean; together?: boolean; classesDuringExams?: boolean; levels?: Record<string, Level> }
export const siteRules = (): SiteRules => (data.modelInputs?.rules || {}) as SiteRules;

// --- Problems ---------------------------------------------------------------------------------------

export interface Problem {
  key: string;
  title: string;
  text: string;
  /** The classes it is about; the first is the easier one to move. */
  sessions: Session[];
  courseIndex: number;
  kind: string;
}
/** `roomy`: the class is in a room much larger than it needs. */
export interface Advice { key: string; session: Session; text: string; roomy?: boolean }
export interface Findings { problems: Problem[]; advice: Advice[]; unplaced: Session[]; noRoom: Session[] }

const PROGRAMS: Record<string, string> = {
  CS: 'Computer Science', DSA: 'Data Science', EE: 'Electronics Engineering', IE: 'Industrial Engineering', ME: 'Mechatronics', MAT: 'Materials Science',
  BIO: 'Molecular Biology', ECON: 'Economics', MAN: 'Management', MGMT: 'Management', PSY: 'Psychology', PSIR: 'Political Science', VACD: 'Visual Arts',
};
/** A group of courses taken together: "PLAN_DSA_S5" is Data Science, semester 5. */
export function groupName(id: string): { program: string; term: string } {
  const [, code, term] = /^PLAN_(\w+?)_S(\d+)/.exec(id) || [];
  const [, subject, year] = /^SYN_([A-Z]+)(\d)$/.exec(id) || [];
  if (subject) return { program: T('{subject}, year {year}', { subject, year }), term: '' };
  if (!code) return { program: id, term: '' };
  return { program: code === 'ALL' ? T('All programs') : nameText(PROGRAMS[code] || code), term };
}
const groupStudents = (id: string) => {
  const { program, term } = groupName(id);
  if (!term) return T('Students in “{name}” take both.', { name: program });
  return program === T('All programs') ? T('First-year students of every program take both, in semester {term}.', { term }) : T('{program} students take both in semester {term}.', { program, term });
};

function describe(issue: Issue, byName: Map<string, Session[]>): Problem {
  const p = issue.text?.params || {};
  // Two courses may use one section name: the first class named is in the course of the finding.
  const own = (value: unknown) => {
    const all = byName.get(String(value)) || [], here = all.filter((s) => s.courseIndex === issue.courseIndex);
    return here.length ? here : all;
  };
  const named = (list: Session[], day?: unknown, start?: unknown) => {
    return list.find((s) => s.day === day && (start === undefined || (s.start < String(p.end || '99') && s.end > String(start)))) || list[0];
  };
  let sessions: Session[];
  if (p.session !== undefined) {
    const [name, meeting] = String(p.session).split(' · Meeting ');
    sessions = own(name).filter((s) => (meeting ? s.meetingIndex === Number(meeting) - 1 : true));
    // The meeting the finding is about, when only one of several has the fault.
    if (issue.title === 'Room capacity overflow') sessions = sessions.filter((s) => s.classroom === p.room);
    sessions = sessions.slice(0, 1);
  } else {
    let a = named(own(p.a), p.day ?? p.dayA, p.start);
    let b = named((byName.get(String(p.b)) || []).filter((s) => s !== a), p.day ?? p.dayB, p.start);
    if (a && b && a.day === b.day && !(a.start < b.end && b.start < a.end)) {
      const pair = own(p.a).flatMap((x) => (byName.get(String(p.b)) || []).filter((y) => y !== x).map((y) => [x, y])).find(([x, y]) => x.day === y.day && x.start < y.end && y.start < x.end);
      if (pair && (!p.day || pair[0].day === p.day)) [a, b] = pair;
    }
    sessions = [a, b].filter(Boolean);
    // Offer to move the smaller, unlocked class.
    const weight = (s: Session) => (s.fixedTime ? 1e6 : 0) + (s.kind === 'Section' ? 1e4 : 0) + s.demand;
    sessions.sort((x, y) => weight(x) - weight(y));
  }
  const [a, b] = sessions;
  const titles = { a: a ? classTitle(a) : '', b: b ? classTitle(b) : '' };
  const at = a && isScheduled(a) ? `${dayText(a.day)} ${b && a.start < b.start ? b.start : a.start}` : '';
  const block = /^Academic block violation: (.*)$/.exec(issue.title)?.[1];
  let title = issueTitle(issue.title), text = issueDescription(issue);
  if (issue.text?.key === 'checks.descEveryLectureOverlaps') {
    sessions = byName.get(sessions[0]?.name || '')?.slice(0, 1) || [];
    title = T('Every lecture of {multi} overlaps {single}', { multi: String(p.multi), single: String(p.single) });
    text = block ? groupStudents(block) : text;
  } else if (a && b && block) {
    title = T('{a} and {b} overlap on {at}', { ...titles, at });
    text = groupStudents(block);
  } else if (a && b && issue.title === 'Classroom overlap') {
    title = T('{a} and {b} are both in {room} on {at}', { ...titles, at, room: a.classroom || '' });
    text = T('A classroom can hold one class at a time.');
  } else if (a && b && ['Instructor overlap', 'Teaching staff overlap'].includes(issue.title)) {
    title = T('{person} has two classes on {at}', { person: who(String(p.person)), at });
    text = T('{a} and {b} are at the same time.', titles);
  } else if (a && b && issue.title === 'Linked lecture overlap') {
    title = T('{a} and {b} overlap on {at}', { ...titles, at });
    text = T('The same students attend both.');
  } else if (a && issue.title === 'Room capacity overflow') {
    title = T('{a} does not fit in {room}', { ...titles, room: a.classroom || '' });
    text = T('{students} in a room with {seats}.', { students: studentsText(a.demand), seats: seatsText(Number(p.capacity)) });
  } else if (a && issue.title === 'Instructor unavailable') {
    title = T('{person} is not available for {a}', { ...titles, person: who(a.instructor) });
    text = T('{time} is marked as unavailable on the person’s page.', { time: timeText(a) });
  } else if (a && issue.title === 'Classroom unavailable') {
    title = T('{room} is closed during {a}', { ...titles, room: a.classroom || '' });
    text = timeText(a);
  } else if (a && issue.title === 'Missing instructor') {
    title = T('{a} has no instructor', titles);
    text = T('Choose one on the course page.');
  } else if (a && issue.title === 'Missing classroom') {
    title = T('{a} has no classroom', titles);
    text = p.ref ? T('{room} is not in the classroom list.', { room: String(p.ref) }) : timeText(a);
  } else if (a && issue.title === 'Meeting outside configured teaching hours') {
    title = T('{a} is outside the teaching hours', titles);
    text = timeText(a);
  }
  return { key: [issue.title.split(':')[0], ...sessions.map(sessionKey), sessions.length ? '' : text].join('|'), title, text: text.replace(/ \(coded\)/g, ''), sessions, courseIndex: issue.courseIndex, kind: issue.title };
}

let last: { key: string; findings: Findings } | null = null;
/** Everything wrong or worth a look, worked out once for each state of the workspace. */
export function findings(): Findings {
  const state = JSON.stringify(data), key = getLang() + state;
  if (last?.key === key) return last.findings;
  const pool = allSessions();
  const byName = grouped(pool, (s) => [s.name]);
  const problems = new Map<string, Problem>();
  const advice: Advice[] = [];
  for (const issue of knownIssues(state)) {
    if (issue.title.startsWith('Unplaced session')) continue;
    // A class that waits for a place is listed as such; that it has no room or person yet is no conflict.
    if (issue.severity === 'error' && issue.title.startsWith('Missing ') && !describe(issue, byName).sessions.some(isScheduled)) continue;
    if (issue.severity === 'error') {
      const problem = describe(issue, byName);
      if (!problems.has(problem.key)) problems.set(problem.key, problem);
    } else if (issue.title.startsWith('Under-utilized')) {
      const p = issue.text!.params;
      for (const s of byName.get(String(p.session)) || [])
        if (s.classroom === p.room && !advice.some((x) => x.key === sessionKey(s)))
          advice.push({ key: sessionKey(s), session: s, roomy: true, text: T('{students} in {room}, which has {seats}', { students: studentsText(s.demand), room: s.classroom!, seats: seatsText(Number(p.capacity)) }) });
    } else {
      const problem = describe(issue, byName);
      if (problem.sessions[0] && !advice.some((x) => x.key === problem.key)) advice.push({ key: problem.key, session: problem.sessions[0], text: problem.title });
    }
  }
  const result = {
    problems: [...problems.values()],
    advice,
    unplaced: pool.filter((s) => !isScheduled(s)),
    noRoom: pool.filter((s) => isScheduled(s) && !s.classroom),
  };
  last = { key, findings: result };
  return result;
}

// --- Free places ------------------------------------------------------------------------------------

export interface Place { day: string; start: string; end: string; room: Classroom | null }
export const duration = (s: Session) => (isScheduled(s) ? minutes(s.end) - minutes(s.start) : unplacedMeetingDuration(s));

/** Rooms with enough seats and the right equipment for a class, the best fit first. */
export function fittingRooms(s: Session): Classroom[] {
  const need = sessionRoomRequirement(s.kind, s, data.courses[s.courseIndex]);
  const special = need && data.classroomTypes.some((x) => x.name === need) ? need : '';
  const items = (value?: string | null) => String(value || '').split(';').map((v) => v.trim()).filter(Boolean);
  const equipment = items(s.equipment);
  return data.classrooms.filter((r) => r.capacity >= s.demand && equipment.every((v) => items(r.equipment).includes(v)) && (!special || r.type === special)).sort((a, b) => a.capacity - b.capacity);
}
const open = (entity: Classroom | Instructor, slot: { day: string; start: string; end: string }) =>
  !unavailableHours(entity, days.findIndex((d) => d.toUpperCase() === slot.day), slot.start, slot.end).length;
/** The people whose hours a class has to respect: its assistants, and its lead unless assistants teach it. */
const peopleOf = (s: Session) => sessionStaff(s).filter((p) => leadConflictsChecked(s) || staffName(p) !== s.instructor);
/** Rooms free at a class's own time, the best fit first. */
export function roomsAt(s: Session, day = s.day, start = s.start, end = s.end): Classroom[] {
  if (!day || !start || !end) return [];
  const key = sessionKey(s), at = { ...s, day, start, end };
  const busy = new Set(allSessions().filter((o) => isScheduled(o) && o.day === day && o.start < end && start < o.end && sessionKey(o) !== key && calendarsMeet(at, o)).map((o) => o.classroom));
  return fittingRooms(s).filter((r) => !busy.has(r.code) && open(r, { day, start, end }));
}
/** Times and rooms where a class causes no new conflict: its own room and day first. */
export function freePlaces(s: Session, limit = 3): Place[] {
  const index = buildFastPlacementIndex(allSessions());
  const key = sessionKey(s);
  const rooms = fittingRooms(s);
  const own = rooms.find((r) => r.code === s.classroom);
  const people = peopleOf(s);
  const dayIndex = (day: string) => days.findIndex((d) => d.toUpperCase() === day);
  const siblings = allSessions().filter((o) => o.name === s.name && sessionKey(o) !== key && isScheduled(o));
  const places: (Place & { cost: number })[] = [];
  for (const slot of configuredBlocks(duration(s))) {
    if (slot.day === s.day && slot.start === s.start) continue;
    if (siblings.some((o) => o.day === slot.day)) continue;
    if (people.some((p) => !open(p, slot))) continue;
    const probe = probeSessionSlotFast(s, slot, rooms, index);
    const free = probe.freeRooms.filter((r) => open(r, slot));
    if (!free.length) continue;
    const room = own && free.includes(own) ? own : free[0];
    const cost = (room === own ? 0 : 6) + (s.day ? (slot.day === s.day ? 0 : 3) + Math.abs(dayIndex(slot.day) - dayIndex(s.day)) * 0.5 + Math.abs(minutes(slot.start) - minutes(s.start || slot.start)) / 120 : dayIndex(slot.day) + minutes(slot.start) / 600);
    places.push({ ...slot, room, cost });
  }
  return places.sort((a, b) => a.cost - b.cost).slice(0, limit);
}
/** Starts, as "MONDAY-520", where the class can go in its own room (or a room given). */
export function freeStarts(s: Session, room?: Classroom | null): Map<string, { day: string; start: string; end: string }> {
  const index = buildFastPlacementIndex(allSessions());
  const people = peopleOf(s);
  const rooms = room ? [room] : fittingRooms(s);
  const taken = new Set(allSessions().filter((o) => o.courseIndex === s.courseIndex && o.kind === s.kind && o.sessionIndex === s.sessionIndex && o.meetingIndex !== s.meetingIndex && isScheduled(o)).map((o) => o.day));
  const map = new Map<string, { day: string; start: string; end: string }>();
  for (const slot of configuredBlocks(duration(s))) {
    if (slot.day === s.day && slot.start === s.start) continue;
    if (taken.has(slot.day)) continue;
    if (people.some((p) => !open(p, slot))) continue;
    const probe = probeSessionSlotFast(s, slot, rooms, index);
    if (probe.freeRooms.some((r) => open(r, slot))) map.set(slot.day + '-' + minutes(slot.start), slot);
  }
  return map;
}
export const placeText = (p: Place) => (p.room ? T('{day} {start} in {room}', { day: dayText(p.day), start: p.start, room: p.room.code }) : `${dayText(p.day)} ${p.start}`);

export { allSessions, clock, isScheduled, minutes, num, sessionKey };
export type { Session };
