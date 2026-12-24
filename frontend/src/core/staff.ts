/* Teaching-team schedules. Existing instructor records and URLs stay compatible. */
import { data, f, schemas, titles } from './app.ts';
import { allSessions, calendarsMeet, isScheduled, minutes, unavailableHours, workspaceIssues } from './workspace.ts';
import { dayCodes, overlaps, scheduledSessions, sessionKey } from './occupancy.ts';
import type { Instructor, RecordKey, StaffPolicy, StaffRole, Workspace } from '../../../shared/workspace';
import type { Issue } from '../issues.ts';
import type { FormRecord } from './app.ts';
import type { Session } from './workspace.ts';
import { english, t, tRole, type MessageKey } from '../i18n.ts';

// A finding's description, in English (which the engines match on) and as a key for IssueCard.
const described = (key: MessageKey, params: Record<string, string | number>) => ({ description: english(key, params), text: { key, params } });
import { expose } from './expose.ts';

/** What decides how a session's lead instructor is checked for clashes. */
interface StaffedSession { course?: string; kind?: string; staffPolicy?: string; sourceType?: string }
/** A session's teaching team: the lead by full name, the assistants by email. */
interface TeamFields { instructor?: string; teachingAssistant?: string; learningAssistant?: string }

const staffRoles: StaffRole[] = ['Instructor', 'Teaching Assistant', 'Learning Assistant'];
const staffPolicies: StaffPolicy[] = ['Check Conflicts', 'Coordinator Only', 'Team-Taught Pool'];
/** The answer of assistantsTeach() while the checks run: they ask it for every pair of classes. */
let settled: boolean | null = null;
/** Assistants teach the labs and recitations: their lead is not kept free for them. One switch for all of them
 *  (Create timetable), which a run follows as well (site/run.ts, nonLectureStaff). */
const assistantsTeach = (): boolean => settled ?? !data.courses.some(c => c.labs.some(l => l.staffPolicy === 'Check Conflicts'));
const effectiveStaffPolicy = (session: StaffedSession | null | undefined): string =>
  session && (session.kind === 'Lab' || session.sourceType && session.sourceType !== 'lecture') && assistantsTeach() ? 'Coordinator Only' : session?.staffPolicy || 'Check Conflicts';
const leadConflictsChecked = (session: StaffedSession): boolean => effectiveStaffPolicy(session) !== 'Coordinator Only';
/** Two lectures of one course that the same people give at the same time, for one audience in two rooms: the
 *  imported file says so by placing them so, and a run keeps it (teamLectures). 'Check Conflicts' says otherwise. */
const givenTogether = (a: StaffedSession, b: StaffedSession): boolean => {
  const lecture = (s: StaffedSession) => s.sourceType === 'lecture';
  const pool = (s: StaffedSession) => effectiveStaffPolicy(s) === 'Team-Taught Pool';
  return a.course === b.course && (pool(a) && pool(b) || !a.staffPolicy && !b.staffPolicy && lecture(a) && lecture(b));
};
const leadPairConflictsChecked = (a: StaffedSession, b: StaffedSession): boolean =>
  leadConflictsChecked(a) && leadConflictsChecked(b) && !givenTogether(a, b);

const staffName = (person: { name: string; surname: string }) => person.name + ' ' + person.surname;
const staffRole = (person: { role?: StaffRole }): StaffRole => person.role || 'Instructor';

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
  schemas[key].splice(leadIdx + 1, 0, {...f('staffPolicy', 'staff.staffConflictPolicy', 'select', staffPolicies), optional: true, emptyLabel: 'staff.checkConflictsDefault'});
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

/** Whether a session has this person in its team, without looking up the whole team of each. */
function staffedBy(person: Instructor): (session: TeamFields) => boolean {
  const name = staffName(person);
  return (session) => session.instructor === name || assistantFields.some(([field]) => session[field] === person.email);
}

/** The names of the people who have to be at both sessions. */
function sharedStaff(a: Session, b: Session): string[] {
  const team = (s: Session) => sessionStaff(s).filter(p => leadConflictsChecked(s) || staffName(p) !== s.instructor).map(staffName);
  const there = team(b);
  return team(a).filter(name => there.includes(name));
}
function sessionsForStaff(person: Instructor, scheduledOnly = false): Session[] {
  return (scheduledOnly ? scheduledSessions() : allSessions()).filter(staffedBy(person));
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
/** The classes of a day that count for a person's daily limit (rule C13): not those they lead while assistants teach. */
const teachingOn=(person: Instructor, assigned: Session[], day: string): Session[] =>
  assigned.filter(s=>s.day===day&&!(staffAssignment(person,s)==='Lead instructor'&&!leadConflictsChecked(s)));
const WEEK=['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'];
/** The hours of the fullest such day. What a person teaches grows only when a class begins, so the first two weeks of each
 *  class are looked at, as on_one_date does in prototype/semester.py. All the classes are on one weekday. */
const mostHours=(daily: Session[]): number => {
  const anchor=(s: Session)=>s.scheduleType==='Biweekly'?s.weekAnchor:undefined;
  const known=daily.flatMap(s=>[s.fromDate,s.toDate,anchor(s)]).filter((d): d is string=>Boolean(d));
  if(!known.length)return occupiedMinutes(daily)/60;
  const shift=(iso: string,n: number)=>new Date(Date.parse(iso+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
  const begins=new Set([...daily.map(s=>s.fromDate),shift([...known].sort()[0],-14)].filter((d): d is string=>Boolean(d)));
  const dates=new Set([...begins].flatMap(d=>Array.from({length:14},(_,n)=>shift(d,n))).filter(d=>new Date(d+'T00:00:00Z').getUTCDay()===(WEEK.indexOf(daily[0].day||'')+1)%7));
  return Math.max(0,...[...dates].map(on=>occupiedMinutes(daily.filter(s=>calendarsMeet(s,{day:s.day,fromDate:on,toDate:on})))))/60;
};
interface StaffState { sessions: Session[]; busy: boolean; blocked: boolean; free: boolean; collision: boolean }
function staffWindow(person: Instructor, day: string, start: string, end: string, excludeKey = '', preloaded: Session[] | null = null): StaffState {
  if(!day){
    const states=dayCodes().map(d=>staffWindow(person,d,start,end,excludeKey,preloaded));
    return {sessions:states.flatMap(s=>s.sessions),busy:states.some(s=>s.busy),blocked:states.some(s=>s.blocked),free:states.every(s=>s.free),collision:states.some(s=>s.collision||s.busy&&s.blocked)};
  }
  const pool = preloaded || sessionsForStaff(person, true);
  const sessions = pool.filter(s => sessionKey(s) !== excludeKey && s.day === day && overlaps(minutes(start), minutes(end), minutes(s.start), minutes(s.end)) && !(staffAssignment(person, s) === 'Lead instructor' && !leadConflictsChecked(s)));
  const unavailable = unavailableHours(person,dayCodes().indexOf(day),start,end);
  const collision = sessions.some((a,i) => sessions.slice(i+1).some(b => overlaps(minutes(a.start), minutes(a.end), minutes(b.start), minutes(b.end)) && calendarsMeet(a, b) && !givenTogether(a, b)));
  return {sessions, busy: sessions.length > 0, blocked: unavailable.length > 0, free: !sessions.length && !unavailable.length, collision};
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

// Every finding: the workspace's (workspaceIssues, workspace.ts), then the staff's.
function scheduleIssues(): Issue[] {
  settled = assistantsTeach();
  try { return checkSchedule(); } finally { settled = null; }
}
const checkedStates: { key: string; issues: Issue[] }[] = [];
/** The same list for a state of the workspace that was checked just before: an edit asks before and after it, and
 *  then the page asks again. */
function knownIssues(key = JSON.stringify(data)): Issue[] {
  const known = checkedStates.find((s) => s.key === key);
  if (known) return known.issues;
  const issues = scheduleIssues();
  checkedStates.unshift({ key, issues });
  checkedStates.length = Math.min(3, checkedStates.length);
  return issues;
}
function checkSchedule(): Issue[] {
  const issues=workspaceIssues(),sessions=allSessions();
  const byEmail=new Map(data.instructors.map(p=>[p.email,p]));
  const byName=new Map(data.instructors.map(p=>[staffName(p),p]));
  const scheduledByEmail=new Map<string, Session[]>();
  const pushFor=(p: Instructor | null | undefined,s: Session)=>{if(!p)return;let l=scheduledByEmail.get(p.email);if(!l){l=[];scheduledByEmail.set(p.email,l);}l.push(s);};
  for(const session of sessions){
    for(const [field,role]of assistantFields){
      if(!session[field])continue;
      const person=byEmail.get(session[field]!);
      if(!person||!session.sourceType&&staffRole(person)!==role)issues.push({severity:'error',title:`Invalid ${role} assignment`,...described('checks.descNeedsRole',{session:session.name}),courseIndex:session.courseIndex,on:[session]});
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
      if(roleA!=='Lead instructor'&&staffWindow(person,a.day,a.start,a.end).blocked)issues.push({severity:'error',title:'Assistant unavailable',...described('checks.descStaffUnavailable',{person:staffName(person),session:a.name,day:a.day}),courseIndex:a.courseIndex,on:[a]});
      assigned.slice(i+1).forEach(b=>{
        if(a.day!==b.day)return;
        const roleB=staffAssignment(person,b);
        if((roleA==='Lead instructor'&&!leadConflictsChecked(a))||(roleB==='Lead instructor'&&!leadConflictsChecked(b)))return;
        if(a.day===b.day&&overlaps(minutes(a.start),minutes(a.end),minutes(b.start),minutes(b.end))&&calendarsMeet(a,b)&&!givenTogether(a,b)&&!(roleA==='Lead instructor'&&roleB==='Lead instructor'))issues.push({severity:'error',title:'Teaching staff overlap',...described('checks.descStaffOverlap',{person:staffName(person),a:a.name,b:b.name}),courseIndex:a.courseIndex,on:[a,b]});
      });
    });
    for(const day of dayList){
      const daily=teachingOn(person,assigned,day),hours=mostHours(daily);
      if(hours>person.max)issues.push({severity:'error',title:'Daily teaching limit exceeded',...described('checks.descDailyLimit',{person:staffName(person),hours:hours.toFixed(1),day,max:person.max}),courseIndex:daily[0].courseIndex});
    }
  }
  // Rules switched off on the Rules page (modelInputs.rules) leave nothing to report.
  const rules=(data.modelInputs?.rules||{}) as {unavailability?: boolean, capacity?: boolean, together?: boolean};
  return issues.filter(i=>!(rules.unavailability===false&&(/unavailable$/.test(i.title)||i.title==='Daily teaching limit exceeded'))&&!(rules.capacity===false&&i.title==='Room capacity overflow')
    &&!(rules.together===false&&/^(Academic block|Student cohort)/.test(i.title)));
}

export {
  staffRoles, staffPolicies, assistantsTeach, effectiveStaffPolicy, leadConflictsChecked, leadPairConflictsChecked, givenTogether, sharedStaff, staffName, staffRole,
  assistantFields, normalizeStaffData, optionLabel, sessionStaff, sessionsForStaff, staffAssignment, occupiedMinutes,
  staffWindow, teachingOn, mostHours, validateStaffRecord, scheduleIssues, knownIssues, staffedBy,
};
// For the modules that load earlier (late.ts).
expose({ leadConflictsChecked, leadPairConflictsChecked, sharedStaff, staffRole, normalizeStaffData, validateStaffRecord });
