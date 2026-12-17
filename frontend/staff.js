/* Teaching-team schedules. Existing instructor records and URLs stay compatible. */
'use strict';

const staffRoles = ['Instructor', 'Teaching Assistant', 'Learning Assistant'];
const staffPolicies = ['Check Conflicts', 'Coordinator Only', 'Team-Taught Pool'];
const effectiveStaffPolicy = session => session?.staffPolicy || (session?.sourceType && session.sourceType !== 'lecture' ? 'Coordinator Only' : 'Check Conflicts');
const leadConflictsChecked = session => effectiveStaffPolicy(session) !== 'Coordinator Only';
const leadPairConflictsChecked = (a, b) =>
  leadConflictsChecked(a) && leadConflictsChecked(b) &&
  !(a.course === b.course && (
    (effectiveStaffPolicy(a) === 'Team-Taught Pool' && effectiveStaffPolicy(b) === 'Team-Taught Pool') ||
    (!a.staffPolicy && !b.staffPolicy && a.sourceType === 'lecture' && b.sourceType === 'lecture')
  ));
if (typeof window !== 'undefined') {
  window.effectiveStaffPolicy = effectiveStaffPolicy;
  window.leadConflictsChecked = leadConflictsChecked;
  window.leadPairConflictsChecked = leadPairConflictsChecked;
}
const staffView = {roles: [], faculty: '', department: '', day: '', start: '08:40', end: '19:30', status: '', query: '', slot: null};
const staffName = person => person.name + ' ' + person.surname;
const staffRole = person => person.role || 'Instructor';
const staffHref = person => '#instructors/schedule/' + encodeURIComponent(person.email);
const assistantFields = [['teachingAssistant', 'Teaching Assistant'], ['learningAssistant', 'Learning Assistant']];

function normalizeStaffData(workspace) {
  if (Array.isArray(workspace.instructors)) workspace.instructors.forEach(person => {
    if (person && typeof person === 'object' && person.role === undefined) person.role = 'Instructor';
  });
  if (Array.isArray(workspace.courses)) workspace.courses.forEach(course => {
    if (!course || typeof course !== 'object') return;
    for (const key of ['sections', 'labs']) if (Array.isArray(course[key])) course[key].forEach(session => {
      if (!session || typeof session !== 'object') return;
      assistantFields.forEach(([field]) => { if (session[field] === undefined) session[field] = ''; });
    });
  });
  return workspace;
}
normalizeStaffData(data);
normalizeStaffData(window.EXAMPLE_DATA);
titles.instructors = 'Teaching staff';
schemas.instructors.splice(3, 0, {...f('role', 'Staff role', 'select', staffRoles), default: 'Instructor'});
for (const key of ['sections', 'labs']) {
  const leadIdx = schemas[key].findIndex(spec => spec.key === 'instructor');
  schemas[key][leadIdx].label = 'Lead instructor';
  schemas[key].splice(leadIdx + 1, 0, {...f('staffPolicy', 'Staff conflict policy', 'select', staffPolicies), optional: true, default: 'Check Conflicts', emptyLabel: 'Check Conflicts (default)'});
  schemas[key].splice(2, 0,
    {...f('teachingAssistant', 'Teaching assistant', 'select', 'teachingAssistantEmails'), optional: true},
    {...f('learningAssistant', 'Learning assistant', 'select', 'learningAssistantEmails'), optional: true});
}
const optionsBeforeStaff = options;
options = function(source,parent) {
  if (source === 'teachingAssistantEmails') return data.instructors.filter(p => staffRole(p) === 'Teaching Assistant').map(p => p.email);
  if (source === 'learningAssistantEmails') return data.instructors.filter(p => staffRole(p) === 'Learning Assistant').map(p => p.email);
  return optionsBeforeStaff(source,parent);
};
function optionLabel(source, value) {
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

function sessionStaff(session) {
  const people = [];
  const lead = data.instructors.find(person => staffName(person) === session.instructor);
  if (lead) people.push(lead);
  assistantFields.forEach(([field]) => {
    const person = data.instructors.find(p => p.email === session[field]);
    if (person && !people.some(p => p.email === person.email)) people.push(person);
  });
  return people;
}
function staffSessionMap(scheduledOnly = false) {
  const byEmail = new Map();
  const byName = new Map(data.instructors.map(p => [staffName(p), p.email]));
  const emailSet = new Set(data.instructors.map(p => p.email));
  const add = (email, s) => {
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

function sessionsForStaff(person, scheduledOnly = false) {
  return (scheduledOnly ? scheduledSessions() : allSessions()).filter(session => sessionStaff(session).some(p => p.email === person.email));
}
function staffAssignment(person, session) {
  if (session.instructor === staffName(person)) return 'Lead instructor';
  return assistantFields.find(([field]) => session[field] === person.email)?.[1] || staffRole(person);
}
function occupiedMinutes(sessions) {
  return dayCodes().reduce((sum, day) => {
    const intervals = sessions.filter(s => s.day === day).map(s => [minutes(s.start), minutes(s.end)]).sort((a,b) => a[0]-b[0]);
    let end = -1, total = 0;
    intervals.forEach(([start, stop]) => { total += Math.max(0, stop - Math.max(start, end)); end = Math.max(end, stop); });
    return sum + total;
  }, 0);
}
function staffWindow(person, day, start, end, excludeKey = '', preloaded = null) {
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
function staffStatus(state) {
  if (state.collision || state.busy && state.blocked) return ['conflict', 'Schedule conflict'];
  if (state.busy) return ['occupied', 'Teaching'];
  if (state.blocked) return ['blocked', 'Unavailable'];
  return ['free', 'Free'];
}
function staffInScope() {
  return data.instructors.filter(person => (!staffView.roles.length || staffView.roles.includes(staffRole(person))) &&
    (!staffView.faculty || person.faculty === staffView.faculty) && (!staffView.department || person.department === staffView.department));
}
// The three teaching-staff pages are drawn by React (frontend/src/staff) from these models, through
// staff-bridge.js: the finder (#instructors), the weekly availability heatmap (#instructors/occupancy)
// and a person's schedule (#instructors/schedule/EMAIL). The page functions below only stand in
// until React is loaded.
function staffUnscheduledCount(people) {
  const emails = new Set(people.map(person => person.email));
  return allSessions().filter(s => !isScheduled(s) && sessionStaff(s).some(p => emails.has(p.email))).length;
}
const staffSessionView = (person, s) => ({key: sessionKey(s), name: s.name, courseIndex: s.courseIndex, day: s.day, start: s.start, end: s.end,
  classroom: s.classroom, assignment: staffAssignment(person, s)});

// Everything in the finder except the search box: the bridge keeps it while the user types,
// so each keystroke only filters these rows again.
function staffFinderBase() {
  const valid = (!staffView.day || dayCodes().includes(staffView.day)) && windowValid(staffView.start, staffView.end), people = staffInScope();
  const schedMap = valid ? staffSessionMap(true) : new Map();
  const states = valid ? people.map(person => ({person, ...staffWindow(person, staffView.day, staffView.start, staffView.end, '', schedMap.get(person.email) || [])})) : [];
  const rows = states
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

function staffFinderModel(base = staffFinderBase()) {
  const query = foldSearch(staffView.query);
  return {...base, query: staffView.query, rows: query ? base.rows.filter(row => row.search.includes(query)) : base.rows};
}

function staffSlotInspectorModel() {
  const slot = staffView.slot;
  if (!slot) return null;
  const schedMap = staffSessionMap(true);
  const states = staffInScope().map(person => ({person, ...staffWindow(person, slot.day, slot.start, slot.end, '', schedMap.get(person.email) || [])}));
  return {...slot, free: states.filter(s => s.free).length, teaching: states.filter(s => s.busy).length, people: states.map(state => {
    const [style, label] = staffStatus(state);
    return {email: state.person.email, href: staffHref(state.person), name: staffName(state.person), role: staffRole(state.person), style, label,
      detail: state.sessions.map(s => s.name).join(', ') || (state.blocked ? 'Personal availability restriction' : 'Free for the entire interval')};
  })};
}

function staffHeatmapModel() {
  const people = staffInScope(), selected = staffView.slot, schedMap = staffSessionMap(true);
  const rows = teachingHeatmapRows(days).map(({start, end, days: configured}) => ({start, end, cells: dayCodes().map(day => {
    if (!configured.has(day)) return {day, none: true};
    const states = people.map(p => staffWindow(p, day, start, end, '', schedMap.get(p.email) || []));
    const busy = states.filter(s => s.busy).length, percent = percentage(busy, people.length);
    return {day, start, end, busy, percent, free: states.filter(s => s.free).length, blocked: states.filter(s => s.blocked && !s.busy).length,
      level: busy ? Math.max(1, Math.ceil(percent / 25)) : 0, selected: selected?.day === day && selected?.start === start};
  })}));
  return {days, people: people.length, rows, unscheduled: staffUnscheduledCount(people), inspector: staffSlotInspectorModel()};
}

// A person's assignments and week; null when no staff member has this email.
function staffScheduleModel(email) {
  const person = data.instructors.find(p => p.email === email);
  if (!person) return null;
  const assigned = sessionsForStaff(person), sessions = assigned.filter(isScheduled);
  // Parallel classes a Coordinator Only or Team-Taught Pool policy allows are not conflicts.
  const allowed = (a, b) => staffAssignment(person, a) === 'Lead instructor' && staffAssignment(person, b) === 'Lead instructor' && !leadPairConflictsChecked(a, b);
  const conflicts = dayCodes().reduce((n, day) => n + sessions.filter(s => s.day === day).filter((s, i, list) => list.slice(i + 1).some(other =>
    overlaps(minutes(s.start), minutes(s.end), minutes(other.start), minutes(other.end)) && calendarsMeet(s, other) && !allowed(s, other))).length, 0);
  return {
    person, index: data.instructors.indexOf(person), sessions, conflicts,
    assigned: assigned.map(s => ({...staffSessionView(person, s), scheduled: isScheduled(s), instructor: s.instructor, roomHref: s.classroom ? roomHref(s.classroom) : ''})),
    hours: (occupiedMinutes(sessions) / 60).toFixed(1), unscheduled: staffUnscheduledCount([person])
  };
}

function staffFinder() {
  main.innerHTML = heading('Teaching staff', 'Find instructors, teaching assistants, and learning assistants, or open their weekly schedules.') + '<p role="status">Loading…</p>';
}
function staffHeatmap() {
  main.innerHTML = heading('Weekly staff availability', 'See how many people are teaching in each slot, then open an individual schedule.') + '<p role="status">Loading…</p>';
}
function staffSchedule(email) {
  const model = staffScheduleModel(email);
  main.innerHTML = model
    ? heading(staffName(model.person), 'Loading the weekly teaching schedule…')
    : heading('Staff member not found', 'This person may have been renamed or removed.') + '<a class="button primary" href="#instructors">Return to teaching staff</a>';
}

const validateBeforeStaff=validate;
validate=function(record,key,index,parent){
  const error=validateBeforeStaff(record,key,index,parent);if(error)return error;
  if(key==='instructors'){
    const old=index===undefined?data.instructors.find(p=>p===record):data.instructors[index];
    if(data.instructors.some(p=>p!==old&&staffName(p)===staffName(record)))return 'Use a distinct full name for each staff member; lead assignments currently use full names.';
    if(data.instructors.some(p=>p!==old&&p.email.toLowerCase()===record.email.toLowerCase()))return 'That staff email already exists.';
    if(old&&staffRole(old)!==record.role){
      for(const [field,role]of assistantFields)if(record.role!==role&&allSessions({includeDisabled:true}).some(s=>s[field]===old.email))return `Remove this person’s ${role} assignments before changing their role.`;
    }
  }
  if(['sections','labs'].includes(key)){
    const team=sessionStaff(record),assigned=assistantFields.map(([field])=>record[field]).filter(Boolean),lead=data.instructors.find(p=>staffName(p)===record.instructor);
    if(lead&&assigned.includes(lead.email)||new Set(assigned).size!==assigned.length)return 'A person can have only one assignment role in the same class.';
    if(team.length!==Number(Boolean(record.instructor))+assigned.length)return 'Choose existing staff members for every assignment.';
  }
  return '';
};

function staffAssignmentProblems(session){
  if(!isScheduled(session))return [];
  return sessionStaff(session).flatMap(person=>{
    const state=staffWindow(person,session.day,session.start,session.end,sessionKey(session)),reasons=[];
    if(state.busy)reasons.push(`${staffName(person)} has another class`);
    if(state.blocked)reasons.push(`${staffName(person)} is unavailable`);
    return reasons;
  });
}
const candidatesBeforeStaff=roomCandidates;
roomCandidates=function(session,...args){
  const problems=staffAssignmentProblems(session);
  return candidatesBeforeStaff(session,...args).map(candidate=>({...candidate,reasons:[...new Set([...candidate.reasons,...problems])]}));
};
const issuesBeforeStaff=scheduleIssues;
scheduleIssues=function(){
  const issues=issuesBeforeStaff(),sessions=allSessions();
  const byEmail=new Map(data.instructors.map(p=>[p.email,p]));
  const byName=new Map(data.instructors.map(p=>[staffName(p),p]));
  const scheduledByEmail=new Map();
  const pushFor=(p,s)=>{if(!p)return;let l=scheduledByEmail.get(p.email);if(!l){l=[];scheduledByEmail.set(p.email,l);}l.push(s);};
  for(const session of sessions){
    for(const [field,role]of assistantFields){
      if(!session[field])continue;
      const person=byEmail.get(session[field]);
      if(!person||staffRole(person)!==role)issues.push({severity:'error',title:`Invalid ${role} assignment`,description:`${session.name} needs an existing staff member with this role.`,courseIndex:session.courseIndex});
    }
    if(isScheduled(session)){
      const lead=byName.get(session.instructor);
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
      if(roleA!=='Lead instructor'&&staffWindow(person,a.day,a.start,a.end).blocked)issues.push({severity:'error',title:'Assistant unavailable',description:`${staffName(person)} is unavailable during ${a.name}.`,courseIndex:a.courseIndex});
      assigned.slice(i+1).forEach(b=>{
        const roleB=staffAssignment(person,b);
        if((roleA==='Lead instructor'&&!leadConflictsChecked(a))||(roleB==='Lead instructor'&&!leadConflictsChecked(b)))return;
        if(a.day===b.day&&overlaps(minutes(a.start),minutes(a.end),minutes(b.start),minutes(b.end))&&!(roleA==='Lead instructor'&&roleB==='Lead instructor'))issues.push({severity:'error',title:'Teaching staff overlap',description:`${staffName(person)} is assigned to ${a.name} and ${b.name} at the same time.`,courseIndex:a.courseIndex});
      });
    });
    for(const day of dayList){
      const daily=assigned.filter(s=>s.day===day&&!(staffAssignment(person,s)==='Lead instructor'&&!leadConflictsChecked(s))),hours=occupiedMinutes(daily)/60;
      if(hours>person.max&&daily.length)issues.push({severity:'warning',title:'Daily teaching limit exceeded',description:`${staffName(person)}: ${hours.toFixed(1)} scheduled hours on ${day}; maximum ${person.max}.`,courseIndex:daily[0].courseIndex});
    }
  }
  return issues;
};

function addAssistantExamples(){
  const examples=window.EXAMPLE_DATA.instructors.filter(p=>staffRole(p)!=='Instructor'&&!data.instructors.some(existing=>existing.email.toLowerCase()===p.email.toLowerCase()||staffName(existing)===staffName(p))&&data.departments.some(d=>d.abbreviation===p.department&&d.faculty===p.faculty));
  if(!examples.length){notify('No compatible example assistants to add. Use Add staff member.');return;}
  checkpoint();data.instructors.push(...clone(examples));const saved=persist();render();if(saved)notify(`${examples.length} example assistants added. Assign them inside a course’s sections or labs.`);
}

const renderBeforeStaff=render;
render=function(){
  renderBeforeStaff();
  const [page,action,email]=(location.hash.slice(1)||'dashboard').split('/');
  if(page==='instructors'){
    if(action==='schedule'){let decoded;try{decoded=decodeURIComponent(email||'');}catch(_){decoded='';}staffSchedule(decoded);}
    else if(action==='occupancy')staffHeatmap();
    else if(!action)staffFinder();
    else if(action==='edit'&&data.instructors[Number(email)]){
      const person=data.instructors[Number(email)],link=document.createElement('a');link.className='button primary room-detail-timetable';link.href=staffHref(person);link.textContent='Open weekly teaching schedule →';document.querySelector('.page-heading')?.after(link);
      const assigned=panel('All teaching assignments',`<div class="table-wrap"><table><thead><tr><th>Class</th><th>Assignment role</th><th>Day / time</th><th>Classroom</th></tr></thead><tbody>${sessionsForStaff(person).map(s=>`<tr><td><a class="text-link" href="#courses/edit/${s.courseIndex}">${esc(s.name)}</a></td><td>${esc(staffAssignment(person,s))}</td><td>${isScheduled(s)?esc(s.day+' '+s.start+'–'+s.end):'Not scheduled'}</td><td>${esc(s.classroom)}</td></tr>`).join('')}</tbody></table></div>`,true);
      const oldPanel=[...main.querySelectorAll('details.panel')].find(panel=>panel.querySelector('summary')?.textContent==='Assigned Sections');if(oldPanel)oldPanel.outerHTML=assigned;else main.insertAdjacentHTML('beforeend',assigned);
    }
  }
  if(page==='courses'&&action==='edit'){
    for(const key of ['sections','labs']){
      const wrapper=main.querySelector(`.data-table[data-key="${key}"]`);
      if(!wrapper)continue;
      wrapper.querySelectorAll('tbody tr').forEach(row=>{
        const session=rowsFor(key,Number(email))[Number(row.dataset.rowIndex)];
        schemas[key].forEach((spec,index)=>{
          const person=spec.key==='instructor'?data.instructors.find(p=>staffName(p)===session.instructor):assistantFields.some(([field])=>field===spec.key)?data.instructors.find(p=>p.email===session[spec.key]):null;
          if(person)row.cells[index].innerHTML=`<a class="text-link" href="${esc(staffHref(person))}">${esc(staffName(person))}</a>`;
        });
      });
    }
  }
  if(page==='help')main.insertAdjacentHTML('afterbegin','<div class="notice"><strong>Teaching staff:</strong> choose a day/time and filter by Instructor, Teaching Assistant, or Learning Assistant. Click a person to open their weekly schedule. Assign optional TAs and LAs when editing course sections or labs. Their assignments affect availability and schedule checks.</div>');
  document.title='Defterdar · '+(document.querySelector('nav a.active span')?.textContent||'Workspace');
};
render();
