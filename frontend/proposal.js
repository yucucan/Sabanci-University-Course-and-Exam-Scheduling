/* Defterdar proposal experience. UI state is separate from saved academic records. */
'use strict';

// Upgrade the earlier full-catalogue example once at load; explicit imports remain unrestricted.
function trimEarlierCatalogue(workspace){
  if(!Array.isArray(workspace.courses)||workspace.courses.length<=40)return null;
  const selected=new Set(window.SABANCI_CATALOG.map(course=>course.code));
  const storedCodes=new Set(workspace.courses.map(course=>course.code));
  if(![...selected].every(code=>storedCodes.has(code))||!['ME480','ME481','CS408','CS301'].every(code=>storedCodes.has(code)))return null;
  if(Array.isArray(workspace.exams)&&workspace.exams.some(exam=>!selected.has(exam?.course)))return null;
  const next=clone(workspace);
  next.courses=next.courses.filter(course=>selected.has(course.code));
  const elements=new Set(next.courses.flatMap(course=>[course.code,...course.sections.map(s=>s.name),...course.labs.map(s=>s.name)]));
  const retained=values=>typeof values==='string'&&values.split(',').every(value=>elements.has(value.trim()));
  next.standardRules=next.standardRules.filter(rule=>retained(rule.elements));
  next.orderRules=next.orderRules.filter(rule=>retained(rule.before)&&retained(rule.after));
  return next;
}
const INTRO_CATALOGUE_REVISION=STORAGE_KEY+'-intro-catalogue-v1';
let introMigrationPending=true;
try{introMigrationPending=localStorage.getItem(INTRO_CATALOGUE_REVISION)!=='done';}catch(_){}
if(introMigrationPending){
  const introCatalogue=trimEarlierCatalogue(data);
  if(introCatalogue){
    try{
      localStorage.setItem(STORAGE_KEY+'-before-intro-catalogue',localStorage.getItem(STORAGE_KEY)||JSON.stringify(data));
      data=introCatalogue;
      if(persist())try{localStorage.setItem(INTRO_CATALOGUE_REVISION,'done');}catch(_){}
    }catch(_){
      // Preserve the earlier saved workspace when a backup cannot be written.
      notify('The catalogue backup could not be saved. Your existing catalogue is still open.');
    }
  }else{
    try{localStorage.setItem(INTRO_CATALOGUE_REVISION,'done');}catch(_){}
  }
}

schemas.courses.find(s=>s.key==='patterns').optional=true;
schemas.courses.push({...f('catalogEcts','Catalogue ECTS','number'),optional:true,step:'any'});
intakeColumns.splice(3,0,['Catalogue ECTS',c=>c.catalogEcts]);
const courseView={query:'',department:'',status:'',scheduleStatus:'',min:'',max:''};
const proposalSort={};
const timetableView={weekends:false};
timetableFilters={course:'',instructor:'',classroom:''};

function resetViewFilters(page){
  if(['occupancy','classrooms'].includes(page))Object.assign(roomView,{types:[],campus:'',building:'',minSeats:0,day:'',start:'08:40',end:'19:30',status:'',query:'',selectedSlot:null});
  if(page==='instructors')Object.assign(staffView,{roles:[],faculty:'',department:'',day:'',start:'08:40',end:'19:30',status:'',query:'',slot:null});
  if(page==='courses')Object.assign(courseView,{query:'',department:'',status:'',scheduleStatus:'',min:'',max:''});
  if(page==='timetable')timetableFilters={course:'',instructor:'',classroom:''};
  if(page==='planning')planningView.requiredType='';
}
function currentRoute(){return (location.hash.slice(1)||'dashboard');}
function activeFilters(page){
  if(page==='courses')return Object.values(courseView).filter(v=>v!=='').length;
  if(page==='timetable')return Object.values(timetableFilters).filter(Boolean).length;
  if(page==='instructors')return staffView.roles.length+[staffView.faculty,staffView.department,staffView.day,staffView.status,staffView.query].filter(Boolean).length+Number(staffView.start!=='08:40'||staffView.end!=='19:30');
  if(['classrooms','occupancy'].includes(page))return roomView.types.length+[roomView.campus,roomView.building,roomView.status,roomView.query,roomView.day].filter(Boolean).length+Number(roomView.minSeats>0)+Number(roomView.start!=='08:40'||roomView.end!=='19:30');
  return 0;
}
function sortOptions(page){
  if(currentRoute().includes('/'))return [];
  if(page==='courses')return [['code','Course code: A–Z'],['name','Course title: A–Z'],['name-desc','Course title: Z–A'],['capacity-desc','Capacity: highest first'],['capacity','Capacity: lowest first']];
  if(page==='rules')return [['default','Priority and name'],['name','Constraint name: A–Z'],['name-desc','Constraint name: Z–A'],['importance-desc','Importance: highest first'],['importance','Importance: lowest first']];
  return [];
}
function compareRecords(a,b,sort){
  const descending=sort.endsWith('-desc'),key=sort.replace('-desc','');
  let result;
  const av=a[key],bv=b[key];
  if(['hours','capacity','importance','score'].includes(key)){
    const emptyA=av===''||av===undefined,emptyB=bv===''||bv===undefined;
    if(emptyA!==emptyB)return emptyA?1:-1;
    result=Number(av||0)-Number(bv||0);
  }else result=String(av||'').localeCompare(String(bv||''),'en',{numeric:true,sensitivity:'base'});
  return result*(descending?-1:1)||String(a.code||a.name||'').localeCompare(String(b.code||b.name||''),'en',{numeric:true});
}
function staffSortRecord(person,sessions=sessionsForStaff(person,true)){return {name:staffName(person),hours:occupiedMinutes(sessions.filter(s=>!staffView.day||s.day===staffView.day))/60};}
const staffScopeBeforeProposal=staffInScope;
// Each person's sort record is worked out once (teaching hours only when sorting by them).
staffInScope=function(){
  const sort=proposalSort.instructors||'name',byEmail=sort.startsWith('hours')?staffSessionMap(true):null;
  return staffScopeBeforeProposal().map(person=>({person,record:byEmail?staffSortRecord(person,byEmail.get(person.email)||[]):{name:staffName(person)}}))
    .sort((a,b)=>compareRecords(a.record,b.record,sort)).map(({person})=>person);
};
const roomScopeBeforeProposal=roomsInScope;
roomsInScope=function(){const page=currentRoute().split('/')[0];return roomScopeBeforeProposal().sort((a,b)=>compareRecords(a,b,proposalSort[page]||'code'));};
function decorateDataTables(){
  main.querySelectorAll('.data-table').forEach((wrapper,tableIndex)=>{
    // React tables (Courses, Rules) have their own search and sorting.
    if(wrapper.closest('[data-react-root]'))return;
    const toolbar=wrapper.querySelector('.toolbar'),search=toolbar?.querySelector('.search');if(!search)return;
    const id='table-controls-'+tableIndex,key=wrapper.dataset.key;
    const toggle=document.createElement('button');toggle.type='button';toggle.textContent='☷ Filters';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',id);
    const filter=document.createElement('div');filter.id=id;filter.hidden=true;filter.className='table-filter-panel';filter.append(search);toolbar.prepend(toggle);toolbar.after(filter);
    toggle.onclick=()=>{filter.hidden=!filter.hidden;toggle.setAttribute('aria-expanded',String(!filter.hidden));};
    const sort=document.createElement('button');sort.type='button';sort.textContent='↕ Sort';sort.setAttribute('aria-expanded','false');
    const sortPanel=document.createElement('div');sortPanel.className='table-filter-panel';sortPanel.hidden=true;
    sortPanel.id=id+'-sort';sort.setAttribute('aria-controls',sortPanel.id);
    sortPanel.innerHTML=`<label>Sort column<select><option value="">Choose a column</option>${schemas[key].map(spec=>`<option value="${spec.key}">${esc(spec.label)}</option>`).join('')}</select></label><label>Direction<select data-sort-direction><option value="ascending">Ascending</option><option value="descending">Descending</option></select></label>`;
    toolbar.append(sort);filter.after(sortPanel);sort.onclick=()=>{sortPanel.hidden=!sortPanel.hidden;sort.setAttribute('aria-expanded',String(!sortPanel.hidden));};
    sortPanel.onchange=()=>{
      const prop=sortPanel.querySelector('select').value;if(!prop)return;
      const th=[...wrapper.querySelectorAll('th')].find(th=>th.querySelector('[data-sort]')?.dataset.sort===prop);if(!th)return;
      const descending=sortPanel.querySelector('[data-sort-direction]').value==='descending';th.setAttribute('aria-sort',descending?'ascending':'none');th.querySelector('button').click();
    };
  });
}

function filteredCourseIndices(){
  const query=foldSearch(courseView.query.trim());
  return data.courses.map((c,index)=>({c,index})).filter(({c})=>
    (!query||foldSearch(`${c.code} ${c.name} ${c.department} ${c.notes||''}`).includes(query))&&
    (!courseView.department||c.department===courseView.department)&&(!courseView.status||c.openStatus===courseView.status)&&
    (!courseView.scheduleStatus||c.scheduleStatus===courseView.scheduleStatus)&&
    (courseView.min===''||c.capacity!==''&&c.capacity!==undefined&&Number(c.capacity)>=Number(courseView.min))&&
    (courseView.max===''||c.capacity!==''&&c.capacity!==undefined&&Number(c.capacity)<=Number(courseView.max))
  ).map(({index})=>index);
}
// The Courses list (#courses), drawn by React (frontend/src/courses): the filtered courses in the
// chosen order, the table's columns, and the faculty intake register for the same courses.
const courseListColumns=['code','name','scheduleStatus','department','catalogEcts','credits','openStatus','patterns','capacity','plannedSections'];
function courseListModel(){
  const sort=proposalSort.courses||'code',matches=filteredCourseIndices();
  const columns=courseListColumns.map(key=>({key,label:key==='scheduleStatus'?'In schedule':schemas.courses.find(spec=>spec.key===key).label}));
  const rows=matches.map(index=>data.courses[index]).sort((a,b)=>compareRecords(a,b,sort)).map(course=>{
    const index=data.courses.indexOf(course);
    return {index,code:course.code,name:course.name,sections:course.sections.length,enabled:courseIsEnabled(course),
      cells:Object.fromEntries(courseListColumns.map(key=>[key,course[key]??'']))};
  });
  return {
    filters:{...courseView},total:data.courses.length,sort,columns,rows,
    departments:data.departments.map(d=>({value:d.abbreviation,label:d.abbreviation+' · '+d.name})),
    register:intakeRegisterModel(matches)
  };
}

const timetableStudio={mode:'classroom',building:'',department:'',selectedKey:'',paintMode:false,targetSlot:null,showAllCampus:false};

function studioBrowserAutoFocus(){
  if(timetableStudio.showAllCampus)return;
  const isJsdom=typeof navigator!=='undefined'&&/jsdom/i.test(navigator.userAgent||'');
  if(isJsdom||allSessions().length<=35)return;
  if(timetableFilters.course||timetableFilters.instructor||timetableFilters.classroom)return;
  const scheduled=scheduledSessions();
  if(timetableStudio.mode==='classroom'){
    const rooms=data.classrooms.filter(r=>!timetableStudio.building||r.building===timetableStudio.building);
    const active=rooms.find(r=>scheduled.some(s=>s.classroom===r.code))||rooms[0]||data.classrooms[0];
    if(active)timetableFilters.classroom=active.code;
  }else if(timetableStudio.mode==='instructor'){
    const people=data.instructors.filter(p=>!timetableStudio.department||p.department===timetableStudio.department);
    const active=people.find(p=>scheduled.some(s=>s.instructor===staffName(p)))||people[0]||data.instructors[0];
    if(active)timetableFilters.instructor=staffName(active);
  }else if(timetableStudio.mode==='course'){
    const active=data.courses.find(c=>courseIsEnabled(c)&&[...c.sections,...c.labs].some(isScheduled))||data.courses.find(courseIsEnabled);
    if(active)timetableFilters.course=active.code;
  }
}

// Apply a Timetable Studio change only when the record stays valid (the server's schema check would
// otherwise refuse the shared save) and outside closed teaching hours; ask before adding other conflicts.
function studioCommit(session,mutate){
  const kind=session.kind==='Lab'?'labs':'sections';
  const hardBefore=new Set(scheduleIssues().filter(i=>i.severity==='error').map(issueIdentity));
  const live=data;
  let problem='',added=[];
  data=clone(live);
  try{
    mutate(data);
    const record=data.courses[session.courseIndex]?.[kind]?.[session.sessionIndex];
    problem=record?(validate(record,kind,session.sessionIndex,session.courseIndex)||validateTeachingPlacement(record,kind)):'The session no longer exists.';
    if(!problem){
      added=scheduleIssues().filter(i=>i.severity==='error'&&!hardBefore.has(issueIdentity(i)));
      const closed=added.find(i=>i.title==='Meeting outside configured teaching hours');
      if(closed)problem=closed.description;
    }
  }finally{data=live;}
  if(problem){notify('Not saved: '+problem);return false;}
  if(added.length&&!confirm(`This change adds ${added.length} hard conflict${added.length===1?'':'s'}, for example ${added[0].title}: ${added[0].description}\n\nSave it anyway?`))return false;
  checkpoint();
  mutate(data);
  return true;
}
function studioSlotDropMap(selectedSession,displayedDays,slots,availabilityOffset){
  const map=new Map();
  if(!selectedSession)return map;
  const dur=isScheduled(selectedSession)?(minutes(selectedSession.end)-minutes(selectedSession.start)):unplacedMeetingDuration(selectedSession);
  const selfKey=sessionKey(selectedSession);
  const room=data.classrooms.find(r=>r.code===selectedSession.classroom);
  const inst=data.instructors.find(p=>staffName(p)===selectedSession.instructor);
  const configured=usesSabanciBlocks()?configuredTeachingStarts():null;
  const index=typeof buildFastPlacementIndex==='function'?buildFastPlacementIndex(allSessions()):null;
  for(const day of displayedDays){
    const dayUpper=day.toUpperCase();
    for(const time of slots){
      const start=clock(time),end=clock(time+dur);
      let ok=true;
      if(usesSabanciBlocks()&&!teachingBlockCount(start,end))ok=false;
      // Every hour of the meeting must be an open teaching block (not Friday prayer, not after 19:30).
      for(let t=time;ok&&configured&&t<time+dur;t+=60)if(!configured.has(dayUpper+'-'+t))ok=false;
      if(ok&&index){
        // Teaching staff, linked lecture, academic block, cohort and relationship rules.
        const probe=probeSessionSlotFast(selectedSession,{day:dayUpper,start,end},room?[room]:[],index);
        if(probe.rule!=='Competing placement'&&!(room&&probe.freeRooms.length))ok=false;
      }
      if(ok&&room){
        const rw=roomWindow(room,dayUpper,start,end,selfKey);
        if(!rw.free)ok=false;
      }
      if(ok&&inst&&leadConflictsChecked(selectedSession)){
        const sw=staffWindow(inst,dayUpper,start,end,selfKey);
        if(!sw.free)ok=false;
      }
      map.set(`${dayUpper}-${time}`,ok?'slot-drop-ok':'slot-drop-busy');
    }
  }
  return map;
}

// A session block on a weekly calendar, as data (React's timetable) and as HTML (room and staff pages).
function sessionCardModel(s,{hideClassroom=false,hideInstructor=false,roomCapacity=0}={}){
  const line1=hideClassroom
    ?`${s.demand}${roomCapacity?'/'+roomCapacity:''} seats${!hideInstructor&&s.instructor?' · '+s.instructor:''}`
    :`${s.classroom||'No room'} · ${s.demand} students`;
  return {
    key:sessionKey(s),lab:s.kind==='Lab',selected:timetableStudio.selectedKey===sessionKey(s),
    time:`${s.start} – ${s.end}${s.kind==='Lab'?' · '+sessionType(s):''}`,
    label:sessionLabel(s),course:data.courses[s.courseIndex].name,line1,
    line2:(hideClassroom||hideInstructor)?'':(s.instructor||'Unassigned'),href:`#courses/edit/${s.courseIndex}`
  };
}
function sessionCard(s,options={}){
  const c=sessionCardModel(s,options);
  return `<a class="session-card ${c.lab?'lab':''} ${c.selected?'is-selected':''}" data-session-key="${esc(c.key)}" href="${c.href}"><span class="session-time">${esc(c.time)}</span><strong>${esc(c.label)}</strong><span>${esc(c.course)}</span><small>${esc(c.line1)}</small>${c.line2?`<small>${esc(c.line2)}</small>`:''}</a>`;
}

// The geometry of a weekly calendar: days, :40 teaching slots (closed, preferred, or a drop target
// for the selected session), unavailable hours of the focused room or person, and laid-out sessions.
function calendarModel(sessions,{entity=null,weekends=true,selectedSession=null,paintMode=false}={}){
  const displayedDays=weekends||sessions.some(s=>['SATURDAY','SUNDAY'].includes(s.day))?days:days.slice(0,5);
  const bounds=timeBounds(sessions),slots=[],availabilityOffset=usesSabanciBlocks()?40:0;
  for(let time=bounds.start;time<bounds.end;time+=60)slots.push(time);
  const rowHeight=64,height=(bounds.end-bounds.start)/60*rowHeight,y=time=>(time-bounds.start)/60*rowHeight;
  const configured=availabilityOffset?configuredTeachingStarts():null;
  const dropMap=selectedSession&&!paintMode?studioSlotDropMap(selectedSession,displayedDays,slots,availabilityOffset):null;
  const order=(a,b)=>compareRecords({code:a.course,name:data.courses[a.courseIndex].name},{code:b.course,name:data.courses[b.courseIndex].name},proposalSort.timetable||'code');
  return {
    rowHeight,height,
    axis:slots.map(time=>({label:clock(time),end:clock(Math.min(time+50,bounds.end)),top:y(time)})),
    days:displayedDays.map(day=>{
      const upper=day.toUpperCase(),dayIndex=days.indexOf(day);
      return {
        day,upper,weekend:['Saturday','Sunday'].includes(day),
        slots:slots.map(time=>{
          const closed=Boolean(configured&&!configured.has(upper+'-'+time));
          const hour=Math.floor((time-availabilityOffset)/60);
          const preferred=entity?.availability?.[`${dayIndex}-${hour}`]==='Preferred';
          return {start:clock(time),hour,closed,preferred,drop:dropMap&&!closed?(dropMap.get(`${upper}-${time}`)||''):'',
            top:y(time),height:Math.min(60,bounds.end-time)/60*rowHeight,label:`${day} ${clock(time)} ${closed?'Closed to teaching':'Teaching slot'}`};
        }),
        unavailable:entity?Object.entries(entity.availability||{}).filter(([key,value])=>value==='Unavailable'&&Number(key.split('-')[0])===dayIndex).map(([key])=>{
          const start=Number(key.split('-')[1])*60+availabilityOffset,top=Math.max(bounds.start,start),end=Math.min(bounds.end,start+(availabilityOffset?50:60));
          return end>top?{key,top:y(top),height:(end-top)/60*rowHeight}:null;
        }).filter(Boolean):[],
        events:layoutEvents(sessions.filter(s=>s.day===upper).sort(order)).map(({session,lane,columns})=>({
          session,lane,columns,top:y(minutes(session.start)),height:(minutes(session.end)-minutes(session.start))/60*rowHeight
        }))
      };
    })
  };
}
function weeklyCalendar(sessions,{entity=null,card=sessionCard,weekends=true,label='Weekly timetable',selectedSession=null,paintMode=false}={}){
  const m=calendarModel(sessions,{entity,weekends,selectedSession,paintMode});
  const slot=x=>`<div class="proposal-empty-slot ${x.drop} ${x.preferred?'is-preferred-slot':''}" data-slot-day="${x.day}" data-slot-start="${x.start}" data-slot-hour="${x.hour}" style="top:${x.top}px;height:${x.height}px" aria-label="${x.label}">${x.closed?'<small>Closed to teaching</small>':x.preferred?'<small class="slot-pref-tag">Preferred</small>':''}</div>`;
  return `<div class="proposal-calendar-scroll" tabindex="0" role="region" aria-label="${esc(label)}; scroll horizontally to view all days"><div class="proposal-calendar" style="--display-days:${m.days.length};--slot-height:${m.rowHeight}px"><div class="calendar-corner">Time</div>${m.days.map(d=>`<div class="room-day-heading">${d.day}${d.weekend?'<small>Substitute classes</small>':''}</div>`).join('')}<div class="proposal-time-axis" style="height:${m.height}px">${m.axis.map(a=>`<span style="top:${a.top}px">${a.label}<small>${a.end}</small></span>`).join('')}</div>${m.days.map(d=>
    `<div class="proposal-day-track" data-calendar-day="${d.upper}" style="height:${m.height}px">${d.slots.map(x=>slot({...x,day:d.upper})).join('')}${d.unavailable.map(u=>`<div class="unavailable-block" style="top:${u.top}px;height:${u.height}px"><span>Unavailable</span></div>`).join('')}${d.events.map(({session:s,lane,columns,top,height})=>`<div class="proposal-event ${columns>1?'has-overlap':''}" style="top:${top}px;height:${height}px;left:calc(${lane/columns*100}% + 5px);width:calc(${100/columns}% - 10px)" ${columns>1?'title="Overlapping sessions are shown side by side"':''}>${card(s)}</div>`).join('')}</div>`
  ).join('')}</div></div>`;
}

// #timetable is drawn by React (frontend/src/timetable) through timetable-bridge.js, which replaces
// this placeholder; the studio state, studioCommit and the calendar model above stay here.
timetable=function(){
  main.innerHTML=heading('Weekly timetable','Focus on a classroom, instructor, or course to inspect and edit its weekly schedule directly.')+'<p role="status">Loading…</p>';
};

const scheduleSettings={stage:'initial',seatWeight:70,surgePercent:0,capacityDay:'',capacitySlot:'',relax:{splitOversizedSections:false,unlockFixedTimes:false,softRulesAndCohorts:false,relaxTravelAndGap:false,allowRoomOverflow:false,ignoreUnavailability:false}};

function computeScheduleMetrics(precomputedIssues=null){
  const sessions=allSessions(),scheduled=sessions.filter(isScheduled),issues=precomputedIssues||scheduleIssues();
  let bookedSeatHours=0,usedSeatHours=0,overflowStudents=0,overflowSections=0,wastedLargeRooms=0,buildingScoreSum=0,buildingScoreCount=0;
  for(const s of scheduled){
    const room=data.classrooms.find(r=>r.code===s.classroom);
    const hrs=Math.max(0,(minutes(s.end)-minutes(s.start))/60);
    if(room){
      bookedSeatHours+=room.capacity*hrs;
      usedSeatHours+=Math.min(s.demand,room.capacity)*hrs;
      if(s.demand>room.capacity){overflowSections++;overflowStudents+=s.demand-room.capacity;}
      if(room.capacity>=180&&s.demand>0&&s.demand<=50&&s.demand/room.capacity<=0.22)wastedLargeRooms++;
      const dept=data.courses[s.courseIndex]?.department;
      const bScore=data.buildingScores.find(b=>b.department===dept&&b.building===room.building)?.score??75;
      buildingScoreSum+=bScore;buildingScoreCount++;
    }
  }
  const unplacedSessions=sessions.length-scheduled.length;
  const unplacedStudents=sessions.filter(s=>!isScheduled(s)).reduce((n,s)=>n+(Number(s.demand)||0),0);
  const seatFillPct=bookedSeatHours?Math.round(usedSeatHours/bookedSeatHours*100):0;
  const wastedSeatHours=Math.max(0,Math.round(bookedSeatHours-usedSeatHours));
  const avgBuildingScore=buildingScoreCount?Math.round(buildingScoreSum/buildingScoreCount):80;
  const travelViolations=issues.filter(i=>i.category==='travel').length;
  const cohortClashes=issues.filter(i=>i.category==='cohort').length;
  const hardErrors=issues.filter(i=>i.severity==='error').length;
  return {
    totalSessions:sessions.length,
    scheduledCount:scheduled.length,
    unplacedSessions,
    unplacedStudents,
    bookedSeatHours:Math.round(bookedSeatHours),
    usedSeatHours:Math.round(usedSeatHours),
    wastedSeatHours,
    seatFillPct,
    overflowSections,
    overflowStudents,
    wastedLargeRooms,
    avgBuildingScore,
    travelViolations,
    cohortClashes,
    hardErrors,
    totalIssues:issues.length
  };
}


// The Overview (#dashboard) is drawn by React (frontend/src/overview, via overview-bridge.js). This is
// its model: the headline numbers, a weekday room-load grid, the KPI cards, the first schedule
// findings, the planning cycle, and notices about earlier workspaces kept in this browser.
const OVERVIEW_DAYS=[['MONDAY','Mon'],['TUESDAY','Tue'],['WEDNESDAY','Wed'],['THURSDAY','Thu'],['FRIDAY','Fri']];
const OVERVIEW_SLOTS=[['08:40','10:30'],['10:40','12:30'],['13:40','15:30'],['15:40','17:30']];
const WORKSPACE_BACKUPS=[
  {suffix:'-before-intro-catalogue',id:'download-catalogue-backup',filename:'defterdar-before-intro-catalogue.json',
    title:'Your catalogue was reduced to the introductory selection.',button:'Download earlier catalogue backup'},
  {suffix:'-before-fall2026',id:'download-demo-backup',filename:'defterdar-before-fall2026.json',
    title:'The demonstration workspace was replaced by the Fall 2026 data.',button:'Download earlier workspace'}
];
const LEGACY_WORKSPACE_KEY='kitai-static-demo-v1';
const storedItem=key=>{try{return localStorage.getItem(key);}catch(_){return null;}};
function overviewModel(){
  const sessions=allSessions(),scheduled=sessions.filter(isScheduled),issues=scheduleIssues(),m=computeScheduleMetrics(issues);
  window.__lastIssuesSummary={len:issues.length,hard:m.hardErrors};
  const seats=data.classrooms.reduce((n,r)=>n+r.capacity,0);
  const enabledCourses=data.courses.filter(courseIsEnabled).length;
  let peak=0;
  const rows=OVERVIEW_SLOTS.map(([start,end])=>({start,end,cells:OVERVIEW_DAYS.map(([day,short])=>{
    const occ=slotOccupancy(data.classrooms,day,start,end);
    peak=Math.max(peak,occ.percent);
    return {day,short,occupied:occ.occupied,total:occ.total,percent:occ.percent,collisions:occ.collisions,
      level:occ.collisions?'warn':occ.percent>=65?'l3':occ.percent>=35?'l2':occ.percent>0?'l1':''};
  })}));
  const pct=(part,whole)=>whole?Math.round(part/whole*100):0;
  return {
    sessions:sessions.length,scheduled:scheduled.length,rooms:data.classrooms.length,seats,
    exams:data.exams.length,allocatedExams:data.exams.filter(examIsAssigned).length,
    load:{days:OVERVIEW_DAYS.map(([,short])=>short),rows,peak},
    stats:[
      {label:'Active courses',value:enabledCourses+' / '+data.courses.length,href:'courses',note:sessions.length+' teaching sessions',pct:pct(enabledCourses,data.courses.length),tone:''},
      {label:'Booked seat fill',value:m.seatFillPct+'%',href:'planning/counterfactual',note:m.wastedSeatHours+' unused seat-hrs',pct:Math.min(100,Math.max(0,m.seatFillPct)),tone:'is-emerald'},
      {label:'Classrooms & labs',value:data.classrooms.length,href:'classrooms',note:seats.toLocaleString('en')+' total seats',pct:pct(scheduled.length,sessions.length),tone:''},
      {label:'Schedule checks',value:issues.length,href:'issues',note:m.hardErrors?m.hardErrors+' hard conflict(s)':'0 hard errors',
        pct:Math.min(100,issues.length?Math.max(14,issues.length*8):0),tone:m.hardErrors?'is-crimson':'is-emerald'}
    ],
    checks:{total:issues.length,unplaced:m.unplacedSessions,hardErrors:m.hardErrors,top:issues.slice(0,5).map((issue,key)=>({...issue,key}))},
    stages:planningStages.map(([title,owner,text])=>({title,owner,text})),
    legacyWorkspace:Boolean(storedItem(LEGACY_WORKSPACE_KEY)),
    backups:WORKSPACE_BACKUPS.filter(b=>storedItem(STORAGE_KEY+b.suffix))
  };
}
// The workspace an older version of this page kept in this browser, after confirmation (Undo restores).
function restoreLegacyWorkspace(){
  const legacy=storedItem(LEGACY_WORKSPACE_KEY);if(!legacy)return;
  try{const restored=validateImport(JSON.parse(legacy));if(!confirm('Restore the earlier browser workspace here? Use Undo to recover the current workspace.'))return;checkpoint();data=restored;const saved=persist();render();if(saved)notify('Earlier workspace restored. Undo is available.');}catch(error){notify('Earlier data could not be restored: '+error.message);}
}
function downloadWorkspaceBackup(suffix){
  const backup=storedItem(STORAGE_KEY+suffix),entry=WORKSPACE_BACKUPS.find(b=>b.suffix===suffix);if(!backup||!entry)return;
  const url=URL.createObjectURL(new Blob([backup],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=entry.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
// Shown until the React bundle loads.
dashboard=function(){
  main.innerHTML=heading('Scheduling and capacity overview','Live academic timetable, classroom inventory, and exam readiness for Sabancı University.');
};

function guidePage(){
  const guides=[
    ['planning','Schedule review','Review placements before applying changes','Select a planning stage and generate candidate placements. Compare each changed section, check remaining issues, and apply the reviewed schedule when ready.'],
    ['planning/counterfactual','Capacity comparison','Measure booked and available capacity','Compare saved before and after measurements, check free configured room hours by type, and estimate seat shortages at higher demand.'],
    ['general','General (Spreadsheet #1)','Configure university inventory & travel times','Define campuses, buildings, classroom types, the 08:40–19:30 time structure, room turnaround gaps, and inter-building travel times.'],
    ['courses','Courses (Spreadsheet #2)','Collect the 18 Sabancı faculty intake fields','Browse catalogue entries, edit the 18 internal faculty intake columns (SU credit, Dist. of hours, Double coded course, Corequisites, Class reqs, Room request), and manage sections, labs, and term distributions.'],
    ['instructors','Teaching staff','Manage hard unavailability & soft preferred hours','Filter instructors, TAs, and LAs by department or time window. Open a staff record to toggle Available, Preferred, and Unavailable slots.'],
    ['classrooms','Classrooms','Inspect capacities, attributes, and turnaround gaps','Filter rooms by capacity, building, or required technical type (Lecture Hall, Classroom, Computer Laboratory, Science Lab).'],
    ['timetable','Weekly timetable','Visualize the complete 08:40–19:30 teaching week','See every teaching block, including gaps and side-by-side overlaps. Filter by course, instructor, or classroom.'],
    ['exams','Exams','Allocate times and rooms for midterms and finals','Enter exam durations, student counts, and allowed windows. Generate, review, and apply date-specific classroom and time assignments.'],
    ['occupancy','Room occupancy','Explore campus heatmaps and slot utilization','Inspect the share of rooms occupied in each 50-minute teaching block. Use Show weekends to include Saturday and Sunday.'],
    ['issues','Schedule checks','Audit overflows, travel violations, and cohort clashes','Automatically verify classroom capacity overflows, wasted large halls, inter-building travel times, room turnaround gaps, academic conflict blocks, and same-term student clashes.']
  ];
  main.innerHTML=heading('Defterdar guide','Manage scheduling data, review placements, and check capacity.')+
    `<section class="guide-intro panel"><div class="panel-content"><h2>Start with your scheduling data</h2><p>Import inventory and intake CSVs, review the timetable, and generate placements for review. Use Filters to narrow a list and Undo to recover the previous workspace.</p><div class="guide-start"><a class="button primary" href="#planning">Schedule review</a><button type="button" class="button" data-open-spreadsheets>Open spreadsheets</button></div></div></section>`+
    `<div class="guide-grid">${guides.map(([href,title,subtitle,text],index)=>`<section class="panel guide-function"><div class="panel-content"><span class="guide-number">${String(index+1).padStart(2,'0')}</span><h2>${title}</h2><h3>${subtitle}</h3><p>${text}</p><a class="text-link" href="#${href}">Open ${title.toLowerCase()} →</a></div></section>`).join('')}</div>`;
}

loadPresentationExample=function(skipConfirm=false){
  if(typeof window.sharedSemesterName==='function'&&window.sharedSemesterName()){
    notify('The practice scenario replaces the whole workspace. Switch to the local browser workspace first.');return;
  }
  if(!skipConfirm&&!confirm('Load the illustrative manual-scheduling conflict scenario? This populates room overflows, wasted hall capacity, an unreachable building transition, a same-term cohort clash, and an unplaced high-capacity section. Undo restores your current workspace.'))return;
  // The scenario is written for the demonstration catalogue (IE311, DEMO-102, …), not the Fall 2026 data.
  checkpoint();data=clone(window.SABANCI_DEMO_DATA||window.EXAMPLE_DATA);
  normalizePlanningData(data);
  // 1. Overflowing section: IE311.DEMO (68 students in DEMO-102 with 53 seats -> +15 overflow)
  const ie311=data.courses.find(c=>c.code==='IE311');
  if(ie311)ie311.sections.push({name:'IE311.B',instructor:'Ece Demo',classroom:'DEMO-102',demand:68,day:'THURSDAY',start:'10:40',end:'12:30',teachingAssistant:'',learningAssistant:''});
  // 2. Wasted capacity: ENS208.A (41 students placed in 243-seat DEMO-201 shared hall -> 17% fill, 202 empty seats)
  const ens208=data.courses.find(c=>c.code==='ENS208');
  if(ens208&&ens208.sections[0])ens208.sections[0].classroom='DEMO-201';
  // 3. Unreachable consecutive buildings: Deniz Demo teaches CS201.A (MON 08:40–10:30 in DEMO-101, FENS building)
  //    and DSA210.A moved to MON 10:40–12:30 in DEMO-203 (Shared building) -> 10 min break < 15 min required travel!
  const dsa210=data.courses.find(c=>c.code==='DSA210');
  if(dsa210&&dsa210.sections[0]){
    Object.assign(dsa210.sections[0],{day:'MONDAY',start:'10:40',end:'12:30',classroom:'DEMO-203'});
  }
  // 4. Same-Department/Term Cohort & Academic Block Clash: MATH101.A placed on MONDAY 08:40–10:30 overlapping CS201.A
  const math101=data.courses.find(c=>c.code==='MATH101');
  if(math101&&math101.sections[0]){
    math101.sections[0].day='MONDAY';math101.sections[0].start='08:40';math101.sections[0].end='10:30';
    math101.distributions=[{term:1,department:'CS',percentage:60},{term:1,department:'MATH',percentage:40}];
  }
  // Include an additional section of an existing course so the catalogue stays intact.
  const computing=data.courses.find(c=>c.code==='CS201');
  if(computing)computing.sections.push({name:'CS201.B',instructor:'Deniz Demo',classroom:'DEMO-101',demand:118,day:'',start:'',end:'',teachingAssistant:'',learningAssistant:''});
  // 6. Unavailable room slot overlap on DEMO-PC1 during CS202.L-A (Friday 16:40)
  const pc1=data.classrooms.find(r=>r.code==='DEMO-PC1');
  if(pc1)pc1.availability={'4-16':'Unavailable'};
  scheduleReview=null;
  const saved=persist();
  if(!['planning','issues','timetable','occupancy'].includes(currentRoute().split('/')[0]))location.hash='planning';
  render();
  if(saved)notify('Conflict scenario loaded. Generate candidate placements in Schedule review.');
};

document.addEventListener('click',event=>{
  if(event.target.closest('[data-trigger-demo-scenario]')){loadPresentationExample();return;}
  if(event.target.closest('#spreadsheets-btn,[data-open-spreadsheets]')){openSpreadsheetModal();return;}
  // Schedule review buttons are React's (frontend/src/planning); these links open it from other pages.
  if(event.target.closest('[data-open-fit-all]')){window.DefterdarPlanning.openFitAll();return;}
  if(event.target.closest('[data-export-uni-csv]')){exportUniversitySpreadsheetCsv();return;}
  if(event.target.closest('[data-export-dept-csv]')){exportDepartmentIntakeCsv();return;}
  if(event.target.closest('[data-export-schedule-csv]')){exportScheduleCsv();return;}
  const courseSwitch=event.target.closest('[data-course-schedule]');
  if(courseSwitch){
    const index=Number(courseSwitch.dataset.courseSchedule),course=data.courses[index];if(!course)return;
    checkpoint();course.scheduleStatus=courseIsEnabled(course)?'Off':'On';
    const saved=persist();render();
    const replacement=main.querySelector(`[data-course-schedule="${index}"]`);if(replacement&&!replacement.closest('tr')?.hidden)replacement.focus({preventScroll:true});
    notify(saved?`${course.code} is ${course.scheduleStatus} for this semester’s schedule. Assignments are kept.`:'Change is in memory only. Export data to keep it.');
  }
  const nav=event.target.closest('#sidebar nav a');
  if(nav){
    event.preventDefault();const page=nav.hash.slice(1);resetViewFilters(page);
    if(location.hash!==nav.hash)location.hash=nav.hash;else render();
  }
});

const renderBeforeProposal=render;
render=function(){
  if(currentRoute()==='exams/allocate')history.replaceState(null,'','#exam-allocation');
  renderBeforeProposal();
  const route=currentRoute(),[page,action,reference]=route.split('/');
  if(page==='help')guidePage();
  if(page==='feedback')feedbackPage();
  if(page==='exams')examsPage();
  if(page==='exam-allocation')examAllocationPage();
  if(page==='help')main.querySelector('.guide-function a[href="#courses"]')?.insertAdjacentHTML('beforebegin','<p><strong>Choose courses for this semester:</strong> each course has an On/Off switch. Off courses stay in the catalogue, but their sections and labs are excluded from timetables, occupancy, staff hours, checks, and room comparisons. Switch them back On to restore their saved assignments. Course details also offer this setting; select a value and Save changes. Filters can show On or Off courses.</p>');
  if(page==='courses'&&action==='edit'&&data.courses[Number(reference)]){
    const course=data.courses[Number(reference)];
    main.querySelector('.page-heading')?.insertAdjacentHTML('afterend',`<p class="course-schedule-hint"><strong>In this semester’s schedule: ${courseIsEnabled(course)?'On':'Off'}.</strong> ${courseIsEnabled(course)?'This course’s sections and labs contribute to the plan.':'This course is excluded from scheduled views and checks. Its sections, labs, and assignments are kept.'} Change “In this semester’s schedule” below and Save changes to update it.</p>`);
    const sections=main.querySelector('[data-key="sections"]');
    const labs=main.querySelector('[data-key="labs"]');
    main.querySelector('#detail-form').closest('section').before(sections.closest('details'),labs.closest('details'));
    sections.querySelector('[data-action="add"]').textContent='+ Add section';
    labs.querySelector('[data-action="add"]').textContent='+ Add lab or recitation';
  }
  if(page==='general'){
    const notice=main.querySelector('.notice');if(notice)notice.innerHTML='<strong>Planning foundations.</strong> Teaching blocks run for 50 minutes, from :40 to :30. A meeting can span up to three consecutive blocks. Saturday and Sunday support substitute classes. Confirm term-specific windows, event blocks, and registration dates before scheduling classes.';
  }
  decorateDataTables();
  document.title='Defterdar · '+(main.querySelector('h1')?.textContent||'Sabancı University');
};
render();
