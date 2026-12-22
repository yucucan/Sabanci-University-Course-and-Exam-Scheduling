/* Teaching-team schedules. Existing instructor records and URLs stay compatible. */
import { clone, data, days, f, foldSearch, notify, persist, render, schemas, titles } from './app.ts';
import { allSessions, calendarsMeet, checkpoint, compareRecords, isScheduled, minutes, unavailableHours, workspaceIssues } from './workspace.ts';
import { dayCodes, overlaps, percentage, roomCandidatesByRoom, roomHref, scheduledSessions, sessionKey, teachingHeatmapRows, windowValid } from './occupancy.ts';
import type { Instructor, RecordKey, StaffPolicy, StaffRole, Workspace } from '../../../shared/workspace';
import type { Issue } from '../IssueCard.tsx';
import type { FormRecord } from './app.ts';
import type { Session } from './workspace.ts';
import { english, t, tRole, type MessageKey } from '../i18n.ts';

// A finding's description, in English (which the engines match on) and as a key for IssueCard.
const described = (key: MessageKey, params: Record<string, string | number>) => ({ description: english(key, params), text: { key, params } });
import { expose } from './expose.ts';

/** What decides how a session's lead instructor is checked for clashes. */
interface StaffedSession { course?: string; staffPolicy?: string; sourceType?: string }
/** A session's teaching team: the lead by full name, the assistants by email. */
interface TeamFields { instructor?: string; teachingAssistant?: string; learningAssistant?: string }

const staffRoles: StaffRole[] = ['Instructor', 'Teaching Assistant', 'Learning Assistant'];
const staffPolicies: StaffPolicy[] = ['Check Conflicts', 'Coordinator Only', 'Team-Taught Pool'];
const effectiveStaffPolicy = (session: StaffedSession | null | undefined): string => session?.staffPolicy || (session?.sourceType && session.sourceType !== 'lecture' ? 'Coordinator Only' : 'Check Conflicts');
const leadConflictsChecked = (session: StaffedSession): boolean => effectiveStaffPolicy(session) !== 'Coordinator Only';
const leadPairConflictsChecked = (a: StaffedSession, b: StaffedSession): boolean =>
  leadConflictsChecked(a) && leadConflictsChecked(b) &&
  !(a.course === b.course && (
    (effectiveStaffPolicy(a) === 'Team-Taught Pool' && effectiveStaffPolicy(b) === 'Team-Taught Pool') ||
    (!a.staffPolicy && !b.staffPolicy && a.sourceType === 'lecture' && b.sourceType === 'lecture')
  ));
// The teaching-staff pages' filters and order (`view` below). They are React's
// (frontend/src/staff/view.ts); these are their starting values. `sort` orders the people in scope.
function staffViewDefaults() {
  return {roles: [] as string[], faculty: '', department: '', day: '', start: '08:40', end: '19:30', status: '', query: '',
    slot: null as {day: string, start: string, end: string} | null, weekends: false, sort: 'name'};
}
type StaffView = ReturnType<typeof staffViewDefaults>;
const staffName = (person: { name: string; surname: string }) => person.name + ' ' + person.surname;
const staffRole = (person: { role?: StaffRole }): StaffRole => person.role || 'Instructor';
const staffHref = (person: { email: string }) => '#instructors/schedule/' + encodeURIComponent(person.email);
const assistantFields: ['teachingAssistant' | 'learningAssistant', StaffRole][] = [['teachingAssistant', 'Teaching Assistant'], ['learningAssistant', 'Learning Assistant']];

// Fills in what older saved workspaces lack: a role for each person, blank assistant fields.
function normalizeStaffData(workspace: Workspace): Workspace {
  if (Array.isArray(workspace.instructors)) workspace.instructors.forEach(person => {
    if (person && typeof person === 'object' && person.role === undefined) person.role = 'Instructor';
  });
  if (Array.isArray(workspace.courses)) workspace.courses.forEach(course => {
    if (!course || typeof course !== 'object') return;
    for (const key of ['sections', 'labs'] as const) if (Array.isArray(course[key])) course[key].forEach(session => {
      if (!session || typeof session !== 'object') return;
      assistantFields.forEach(([field]) => { if (session[field] === undefined) session[field] = ''; });
    });
  });
  return workspace;
}
normalizeStaffData(data);
normalizeStaffData(window.EXAMPLE_DATA);
titles.instructors = 'common.teachingStaff';
schemas.instructors.splice(3, 0, {...f('role', 'staff.staffRole', 'select', staffRoles), default: 'Instructor'});
for (const key of ['sections', 'labs'] as const) {
  const leadIdx = schemas[key].findIndex(spec => spec.key === 'instructor');
  schemas[key][leadIdx].label = 'common.leadInstructor';
  schemas[key].splice(leadIdx + 1, 0, {...f('staffPolicy', 'staff.staffConflictPolicy', 'select', staffPolicies), optional: true, default: 'Check Conflicts', emptyLabel: 'staff.checkConflictsDefault'});
  schemas[key].splice(2, 0,
    {...f('teachingAssistant', 'staff.teachingAssistant', 'select', 'teachingAssistantEmails'), optional: true},
    {...f('learningAssistant', 'staff.learningAssistant', 'select', 'learningAssistantEmails'), optional: true});
}
function optionLabel(source: string, value: string): string {
  if (source === 'courseCodes') {
    const course = data.courses.find(record => record.code === value);
    return course ? `${course.code} · ${course.name}` : value;
  }
  if (['teachingAssistantEmails', 'learningAssistantEmails', 'staffEmails'].includes(source)) {
    const person = data.instructors.find(p => p.email === value);
    return person ? `${staffName(person)} · ${staffRole(person)} · ${person.email}` : value;
  }
  return value;
}

function sessionStaff(session: TeamFields): Instructor[] {
  const people: Instructor[] = [];
  const lead = data.instructors.find(person => staffName(person) === session.instructor);
  if (lead) people.push(lead);
  assistantFields.forEach(([field]) => {
    const person = data.instructors.find(p => p.email === session[field]);
    if (person && !people.some(p => p.email === person.email)) people.push(person);
  });
  return people;
}
function staffSessionMap(scheduledOnly = false): Map<string, Session[]> {
  const byEmail = new Map<string, Session[]>();
  const byName = new Map(data.instructors.map(p => [staffName(p), p.email]));
  const emailSet = new Set(data.instructors.map(p => p.email));
  const add = (email: string | undefined, s: Session) => {
    if (!email) return;
    let list = byEmail.get(email);
    if (!list) { list = []; byEmail.set(email, list); }
    list.push(s);
  };
  for (const s of (scheduledOnly ? scheduledSessions() : allSessions())) {
    const leadEmail = s.instructor ? byName.get(s.instructor) : '';
    if (leadEmail) add(leadEmail, s);
    for (const [field] of assistantFields) {
      const em = s[field];
      if (em && em !== leadEmail && emailSet.has(em)) add(em, s);
    }
  }
  return byEmail;
}

function sessionsForStaff(person: Instructor, scheduledOnly = false): Session[] {
  return (scheduledOnly ? scheduledSessions() : allSessions()).filter(session => sessionStaff(session).some(p => p.email === person.email));
}
function staffAssignment(person: Instructor, session: TeamFields): string {
  if (session.instructor === staffName(person)) return 'Lead instructor';
  return assistantFields.find(([field]) => session[field] === person.email)?.[1] || staffRole(person);
}
function occupiedMinutes(sessions: Pick<Session, 'day' | 'start' | 'end'>[]): number {
  return dayCodes().reduce((sum, day) => {
    const intervals = sessions.filter(s => s.day === day).map((s): [number, number] => [minutes(s.start), minutes(s.end)]).sort((a,b) => a[0]-b[0]);
    let end = -1, total = 0;
    intervals.forEach(([start, stop]) => { total += Math.max(0, stop - Math.max(start, end)); end = Math.max(end, stop); });
    return sum + total;
  }, 0);
}
interface StaffState { sessions: Session[]; busy: boolean; blocked: boolean; free: boolean; collision: boolean }
function staffWindow(person: Instructor, day: string, start: string, end: string, excludeKey = '', preloaded: Session[] | null = null): StaffState {
  if(!day){
    const states=dayCodes().map(d=>staffWindow(person,d,start,end,excludeKey,preloaded));
    return {sessions:states.flatMap(s=>s.sessions),busy:states.some(s=>s.busy),blocked:states.some(s=>s.blocked),free:states.every(s=>s.free),collision:states.some(s=>s.collision||s.busy&&s.blocked)};
  }
  const pool = preloaded || sessionsForStaff(person, true);
  const sessions = pool.filter(s => sessionKey(s) !== excludeKey && s.day === day && overlaps(minutes(start), minutes(end), minutes(s.start), minutes(s.end)) && !(staffAssignment(person, s) === 'Lead instructor' && !leadConflictsChecked(s)));
  const unavailable = unavailableHours(person,dayCodes().indexOf(day),start,end);
  const collision = sessions.some((a,i) => sessions.slice(i+1).some(b => overlaps(minutes(a.start), minutes(a.end), minutes(b.start), minutes(b.end)) && calendarsMeet(a, b) && !(staffAssignment(person, a) === 'Lead instructor' && staffAssignment(person, b) === 'Lead instructor' && !leadPairConflictsChecked(a, b))));
  return {sessions, busy: sessions.length > 0, blocked: unavailable.length > 0, free: !sessions.length && !unavailable.length, collision};
}
function staffStatus(state: Pick<StaffState, 'collision' | 'busy' | 'blocked'>): [string, MessageKey] {
  if (state.collision || state.busy && state.blocked) return ['conflict', 'staff.scheduleConflict'];
  if (state.busy) return ['occupied', 'staff.teaching2'];
  if (state.blocked) return ['blocked', 'common.unavailable2'];
  return ['free', 'occupancy.free'];
}
// A person's teaching hours on `day` (every day when blank), for sorting.
function staffSortRecord(person: Instructor, sessions: Session[] = sessionsForStaff(person, true), day = '') {
  return {name: staffName(person), hours: occupiedMinutes(sessions.filter(s => !day || s.day === day)) / 60};
}
// Roles, faculty and department narrow the people, in `view.sort` order. Each person's sort record
// is worked out once (teaching hours only when sorting by them).
function staffInScope(view: Partial<StaffView> = staffViewDefaults()): Instructor[] {
  const staffView = {...staffViewDefaults(), ...view}, sort = staffView.sort || 'name';
  const byEmail = sort.startsWith('hours') ? staffSessionMap(true) : null;
  return data.instructors.filter(person => (!staffView.roles.length || staffView.roles.includes(staffRole(person))) &&
    (!staffView.faculty || person.faculty === staffView.faculty) && (!staffView.department || person.department === staffView.department))
    .map(person => ({person, record: (byEmail ? staffSortRecord(person, byEmail.get(person.email) || [], staffView.day) : {name: staffName(person)}) as FormRecord}))
    .sort((a, b) => compareRecords(a.record, b.record, sort)).map(({person}) => person);
}
// The three teaching-staff pages are drawn by React (frontend/src/staff) from these models (via
// src/staff/model.ts): the finder (#instructors), the weekly availability heatmap (#instructors/occupancy)
// and a person's schedule (#instructors/schedule/EMAIL). The page functions below only stand in
// until React is loaded.
function staffUnscheduledCount(people: Instructor[]): number {
  const emails = new Set(people.map(person => person.email));
  return allSessions().filter(s => !isScheduled(s) && sessionStaff(s).some(p => emails.has(p.email))).length;
}
export interface StaffSessionView { key: string; name: string; courseIndex: number; day: string; start: string; end: string; classroom?: string; assignment: string }
export interface StaffFinderRow {
  index: number; email: string; href: string; name: string; role: string; department: string; faculty: string; style: string; label: MessageKey;
  hours: string; min: number; max: number; aboveMax: boolean; sessions: StaffSessionView[]; search: string;
}
const staffSessionView = (person: Instructor, s: Session): StaffSessionView => ({key: sessionKey(s), name: s.name, courseIndex: s.courseIndex, day: s.day, start: s.start, end: s.end,
  classroom: s.classroom, assignment: staffAssignment(person, s)});

// Everything in the finder except the search box: the page keeps it while the user types,
// so each keystroke only filters these rows again.
function staffFinderBase(view: Partial<StaffView> = staffViewDefaults()) {
  const staffView = {...staffViewDefaults(), ...view};
  const valid = (!staffView.day || dayCodes().includes(staffView.day)) && windowValid(staffView.start, staffView.end), people = staffInScope(staffView);
  const schedMap = valid ? staffSessionMap(true) : new Map<string, Session[]>();
  const states = valid ? people.map(person => ({person, ...staffWindow(person, staffView.day, staffView.start, staffView.end, '', schedMap.get(person.email) || [])})) : [];
  const rows: StaffFinderRow[] = states
    .filter(state => !staffView.status || (staffView.status === 'free' ? state.free : staffView.status === 'busy' ? state.busy : staffView.status === 'conflict' ? state.collision || state.busy && state.blocked : state.blocked))
    .map(state => {
      const person = state.person, [style, label] = staffStatus(state);
      const personSessions = (schedMap.get(person.email) || []).filter(s => !staffView.day || s.day === staffView.day);
      // The maximum is per day: with "All days" compare the busiest day, not the week's total.
      const busiestDay = Math.max(0, ...dayCodes().map(day => occupiedMinutes(personSessions.filter(s => s.day === day)) / 60));
      return {index: data.instructors.indexOf(person), email: person.email, href: staffHref(person), name: staffName(person), role: staffRole(person),
        department: person.department, faculty: person.faculty, style, label, hours: (occupiedMinutes(personSessions) / 60).toFixed(1),
        min: person.min, max: person.max, aboveMax: busiestDay > person.max, sessions: state.sessions.map(s => staffSessionView(person, s)),
        search: foldSearch(`${staffName(person)} ${person.email} ${staffRole(person)} ${person.faculty} ${person.department}`)};
    });
  return {
    valid, day: staffView.day, start: staffView.start, end: staffView.end, status: staffView.status,
    matching: people.length, free: states.filter(s => s.free).length, teaching: states.filter(s => s.busy).length,
    blocked: states.filter(s => s.blocked && !s.busy).length, unscheduled: staffUnscheduledCount(people),
    noAssistants: !data.instructors.some(p => staffRole(p) !== 'Instructor'), rows
  };
}

function staffFinderModel(view: Partial<StaffView> = staffViewDefaults(), base = staffFinderBase(view)) {
  const query = foldSearch(view.query || '');
  return {...base, query: view.query || '', rows: query ? base.rows.filter(row => row.search.includes(query)) : base.rows};
}

const STAFF_NOTES: Record<'blocked' | 'free', MessageKey> = { blocked: 'staff.personalAvailabilityRestriction', free: 'staff.freeForTheEntireInterval' };
function staffSlotInspectorModel(view: Partial<StaffView> = staffViewDefaults()) {
  const slot = view.slot;
  if (!slot) return null;
  const schedMap = staffSessionMap(true);
  const states = staffInScope(view).map(person => ({person, ...staffWindow(person, slot.day, slot.start, slot.end, '', schedMap.get(person.email) || [])}));
  return {...slot, free: states.filter(s => s.free).length, teaching: states.filter(s => s.busy).length, people: states.map(state => {
    const [style, label] = staffStatus(state);
    return {email: state.person.email, href: staffHref(state.person), name: staffName(state.person), role: staffRole(state.person), style, label,
      classes: state.sessions.map(s => s.name).join(', '), note: STAFF_NOTES[state.blocked ? 'blocked' : 'free']};
  })};
}

function staffHeatmapModel(view: Partial<StaffView> = staffViewDefaults()) {
  const people = staffInScope(view), selected = view.slot, schedMap = staffSessionMap(true);
  const rows = teachingHeatmapRows(days).map(({start, end, days: configured}) => ({start, end, cells: dayCodes().map(day => {
    if (!configured.has(day)) return {day, none: true as const};
    const states = people.map(p => staffWindow(p, day, start, end, '', schedMap.get(p.email) || []));
    const busy = states.filter(s => s.busy).length, percent = percentage(busy, people.length);
    return {day, start, end, busy, percent, free: states.filter(s => s.free).length, blocked: states.filter(s => s.blocked && !s.busy).length,
      level: busy ? Math.max(1, Math.ceil(percent / 25)) : 0, selected: selected?.day === day && selected?.start === start};
  })}));
  return {days, people: people.length, rows, unscheduled: staffUnscheduledCount(people), inspector: staffSlotInspectorModel(view)};
}

// A person's assignments and week; null when no staff member has this email.
function staffScheduleModel(email: string) {
  const person = data.instructors.find(p => p.email === email);
  if (!person) return null;
  const assigned = sessionsForStaff(person), sessions = assigned.filter(isScheduled);
  // Parallel classes a Coordinator Only or Team-Taught Pool policy allows are not conflicts.
  const allowed = (a: Session, b: Session) => staffAssignment(person, a) === 'Lead instructor' && staffAssignment(person, b) === 'Lead instructor' && !leadPairConflictsChecked(a, b);
  const conflicts = dayCodes().reduce((n, day) => n + sessions.filter(s => s.day === day).filter((s, i, list) => list.slice(i + 1).some(other =>
    overlaps(minutes(s.start), minutes(s.end), minutes(other.start), minutes(other.end)) && calendarsMeet(s, other) && !allowed(s, other))).length, 0);
  return {
    person, index: data.instructors.indexOf(person), sessions, conflicts,
    assigned: assigned.map(s => ({...staffSessionView(person, s), scheduled: isScheduled(s), instructor: s.instructor, roomHref: s.classroom ? roomHref(s.classroom) : ''})),
    hours: (occupiedMinutes(sessions) / 60).toFixed(1), unscheduled: staffUnscheduledCount([person])
  };
}

function validateStaffRecord(record: FormRecord, key: RecordKey, index?: number): string {
  if(key==='instructors'){
    const old=index===undefined?data.instructors.find(p=>p===record):data.instructors[index];
    if(data.instructors.some(p=>p!==old&&staffName(p)===staffName(record as Instructor)))return t('notice.distinctStaffName');
    if(data.instructors.some(p=>p!==old&&p.email.toLowerCase()===record.email.toLowerCase()))return t('notice.staffEmailExists');
    if(old&&staffRole(old)!==record.role){
      for(const [field,role]of assistantFields)if(record.role!==role&&allSessions({includeDisabled:true}).some(s=>s[field]===old.email))return t('notice.removeRoleAssignments', { role: tRole(role) });
    }
  }
  if(['sections','labs'].includes(key)){
    const team=sessionStaff(record),assigned=assistantFields.map(([field])=>record[field]).filter(Boolean),lead=data.instructors.find(p=>staffName(p)===record.instructor);
    if(lead&&assigned.includes(lead.email)||new Set(assigned).size!==assigned.length)return t('notice.oneRolePerClass');
    if(team.length!==Number(Boolean(record.instructor))+assigned.length)return t('notice.existingStaffForAll');
  }
  return '';
}

function staffAssignmentProblems(session: Session): string[] {
  if(!isScheduled(session))return [];
  return sessionStaff(session).flatMap(person=>{
    // The lead's own rule (Coordinator Only, Team-Taught Pool) is applied by roomCandidatesByRoom.
    if(staffAssignment(person,session)==='Lead instructor')return [];
    const state=staffWindow(person,session.day,session.start,session.end,sessionKey(session)),reasons: string[]=[];
    if(state.busy)reasons.push(`${staffName(person)} has another class`);
    if(state.blocked)reasons.push(`${staffName(person)} is unavailable`);
    return reasons;
  });
}
// The rooms for a session (roomCandidatesByRoom, occupancy.ts), each also showing the staff's clashes.
function roomCandidates(session: Session, requiredType: string, spaceWeight: number){
  const problems=staffAssignmentProblems(session);
  return roomCandidatesByRoom(session,requiredType,spaceWeight).map(candidate=>({...candidate,reasons:[...new Set([...candidate.reasons,...problems])]}));
}
// Every finding: the workspace's (workspaceIssues, workspace.ts), then the staff's.
function scheduleIssues(): Issue[] {
  const issues=workspaceIssues(),sessions=allSessions();
  const byEmail=new Map(data.instructors.map(p=>[p.email,p]));
  const byName=new Map(data.instructors.map(p=>[staffName(p),p]));
  const scheduledByEmail=new Map<string, Session[]>();
  const pushFor=(p: Instructor | null | undefined,s: Session)=>{if(!p)return;let l=scheduledByEmail.get(p.email);if(!l){l=[];scheduledByEmail.set(p.email,l);}l.push(s);};
  for(const session of sessions){
    for(const [field,role]of assistantFields){
      if(!session[field])continue;
      const person=byEmail.get(session[field]!);
      if(!person||staffRole(person)!==role)issues.push({severity:'error',title:`Invalid ${role} assignment`,...described('checks.descNeedsRole',{session:session.name}),courseIndex:session.courseIndex});
    }
    if(isScheduled(session)){
      const lead=byName.get(session.instructor||'');
      if(lead)pushFor(lead,session);
      for(const [field]of assistantFields){
        const p=session[field]?byEmail.get(session[field]):null;
        if(p&&p!==lead)pushFor(p,session);
      }
    }
  }
  const dayList=dayCodes();
  for(const person of data.instructors){
    const assigned=scheduledByEmail.get(person.email)||[];
    if(!assigned.length)continue;
    assigned.forEach((a,i)=>{
      const roleA=staffAssignment(person,a);
      if(roleA!=='Lead instructor'&&staffWindow(person,a.day,a.start,a.end).blocked)issues.push({severity:'error',title:'Assistant unavailable',...described('checks.descStaffUnavailable',{person:staffName(person),session:a.name}),courseIndex:a.courseIndex});
      assigned.slice(i+1).forEach(b=>{
        const roleB=staffAssignment(person,b);
        if((roleA==='Lead instructor'&&!leadConflictsChecked(a))||(roleB==='Lead instructor'&&!leadConflictsChecked(b)))return;
        if(a.day===b.day&&overlaps(minutes(a.start),minutes(a.end),minutes(b.start),minutes(b.end))&&calendarsMeet(a,b)&&!(roleA==='Lead instructor'&&roleB==='Lead instructor'))issues.push({severity:'error',title:'Teaching staff overlap',...described('checks.descStaffOverlap',{person:staffName(person),a:a.name,b:b.name}),courseIndex:a.courseIndex});
      });
    });
    for(const day of dayList){
      const daily=assigned.filter(s=>s.day===day&&!(staffAssignment(person,s)==='Lead instructor'&&!leadConflictsChecked(s))),hours=Math.max(0,...daily.map(s=>occupiedMinutes(daily.filter(other=>calendarsMeet(s,other)))))/60;
      if(hours>person.max&&daily.length)issues.push({severity:'warning',title:'Daily teaching limit exceeded',...described('checks.descDailyLimit',{person:staffName(person),hours:hours.toFixed(1),day,max:person.max}),courseIndex:daily[0].courseIndex});
    }
  }
  return issues;
}

function addAssistantExamples(){
  const examples=window.EXAMPLE_DATA.instructors.filter(p=>staffRole(p)!=='Instructor'&&!data.instructors.some(existing=>existing.email.toLowerCase()===p.email.toLowerCase()||staffName(existing)===staffName(p))&&data.departments.some(d=>d.abbreviation===p.department&&d.faculty===p.faculty));
  if(!examples.length){notify(t('notice.noExampleAssistants'));return;}
  checkpoint();data.instructors.push(...clone(examples));const saved=persist();render();if(saved)notify(t('notice.exampleAssistantsAdded', { n: examples.length }));
}



export { staffRoles, staffPolicies, effectiveStaffPolicy, leadConflictsChecked, leadPairConflictsChecked, staffViewDefaults, staffName, staffRole, staffHref, assistantFields, normalizeStaffData, optionLabel, sessionStaff, staffSessionMap, sessionsForStaff, staffAssignment, occupiedMinutes, staffWindow, staffStatus, staffSortRecord, staffInScope, staffUnscheduledCount, staffSessionView, staffFinderBase, staffFinderModel, staffSlotInspectorModel, staffHeatmapModel, staffScheduleModel, validateStaffRecord, staffAssignmentProblems, roomCandidates, scheduleIssues, addAssistantExamples };
// For the scripts and checks that still read these as globals.
expose({ staffRoles, staffPolicies, effectiveStaffPolicy, leadConflictsChecked, leadPairConflictsChecked, staffViewDefaults, staffName, staffRole, staffHref, assistantFields, normalizeStaffData, optionLabel, sessionStaff, staffSessionMap, sessionsForStaff, staffAssignment, occupiedMinutes, staffWindow, staffStatus, staffSortRecord, staffInScope, staffUnscheduledCount, staffSessionView, staffFinderBase, staffFinderModel, staffSlotInspectorModel, staffHeatmapModel, staffScheduleModel, validateStaffRecord, staffAssignmentProblems, roomCandidates, scheduleIssues, addAssistantExamples });
