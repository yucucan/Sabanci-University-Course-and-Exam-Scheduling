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
const proposalControls={};
const proposalSort={};
let lastProposalRoute=null;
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
  if(currentRoute().includes('/')&&currentRoute()!=='instructors/occupancy')return [];
  if(page==='instructors')return [['name','Name: A–Z'],['name-desc','Name: Z–A'],['hours-desc','Teaching hours: highest first'],['hours','Teaching hours: lowest first']];
  if(page==='courses')return [['code','Course code: A–Z'],['name','Course title: A–Z'],['name-desc','Course title: Z–A'],['capacity-desc','Capacity: highest first'],['capacity','Capacity: lowest first']];
  if(['occupancy','classrooms'].includes(page))return [['code','Room code: A–Z'],['name','Room name: A–Z'],['capacity-desc','Capacity: highest first'],['capacity','Capacity: lowest first']];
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
function staffSortRecord(person){return {name:staffName(person),hours:occupiedMinutes(sessionsForStaff(person,true).filter(s=>!staffView.day||s.day===staffView.day))/60};}
const staffScopeBeforeProposal=staffInScope;
staffInScope=function(){return staffScopeBeforeProposal().sort((a,b)=>compareRecords(staffSortRecord(a),staffSortRecord(b),proposalSort.instructors||'name'));};
const roomScopeBeforeProposal=roomsInScope;
roomsInScope=function(){const page=currentRoute().split('/')[0];return roomScopeBeforeProposal().sort((a,b)=>compareRecords(a,b,proposalSort[page]||'code'));};
function applyViewSort(page){
  const sort=proposalSort[page]||sortOptions(page)[0]?.[0];if(!sort)return;
  let rows=[],record=()=>({});
  if(page==='courses'){
    rows=[...main.querySelectorAll('.data-table[data-key="courses"] tbody tr')];record=row=>data.courses[Number(row.dataset.rowIndex)];
  }else if(page==='instructors'){
    if(currentRoute()==='instructors/occupancy'){
      rows=[...main.querySelectorAll('#staff-slot-inspector .slot-room')];record=row=>staffSortRecord(data.instructors.find(person=>staffHref(person)===row.getAttribute('href')));
    }else{rows=[...main.querySelectorAll('.staff-result')];record=row=>staffSortRecord(data.instructors[Number(row.querySelector('[data-action="edit"]').dataset.index)]);}
  }else if(page==='classrooms'){
    rows=[...main.querySelectorAll('.room-result')];record=row=>data.classrooms[Number(row.querySelector('[data-action="edit"]').dataset.index)];
  }else if(page==='occupancy'){
    rows=[...main.querySelectorAll('.room-shortcuts>a')];record=row=>data.classrooms.find(r=>roomHref(r.code)===row.getAttribute('href'))||{};
  }else if(page==='rules'){
    for(const grid of main.querySelectorAll('.constraint-grid')){
      const groupSort=sort==='default'?(grid.closest('.soft')?'importance-desc':'name'):sort;
      const constraint=row=>data[row.dataset.constraintKey][Number(row.dataset.constraintIndex)];
      [...grid.children].filter(row=>row.dataset.constraintKey)
        .sort((a,b)=>compareRecords(constraint(a),constraint(b),groupSort)).forEach(row=>grid.append(row));
    }
    return;
  }
  if(!rows.length)return;
  const parent=rows[0].parentElement;
  rows.sort((a,b)=>compareRecords(record(a),record(b),sort)).forEach(row=>parent.append(row));
}
function addViewControls(page,route){
  // React pages draw their own filter and sort controls.
  if(main.querySelector('[data-react-root]'))return;
  const selectors=page==='courses'?'.course-filter-panel':page==='classrooms'?'.time-picker,.scope-panel,.room-search':page==='instructors'?'.time-picker,.staff-filter-panel,.room-search':page==='occupancy'?'.scope-panel':'';
  const parts=selectors?[...main.querySelectorAll(selectors)]:[];
  const choices=sortOptions(page);
  if(!parts.length&&!choices.length)return;
  const state=proposalControls[route]||={filters:false,sort:false};
  const holder=document.createElement('section');holder.className='view-controls';
  const count=activeFilters(page);
  holder.innerHTML=`<div class="view-control-buttons">${parts.length?`<button data-toggle-controls="filters" aria-expanded="${state.filters}" aria-controls="view-filter-panel">☷ Filters${count?' · '+count+' active':''}</button>`:''}${choices.length?`<button data-toggle-controls="sort" aria-expanded="${state.sort}" aria-controls="view-sort-panel">↕ Sort</button>`:''}${count?'<button class="text-link" data-clear-view>Clear filters</button>':'<span class="muted">Showing all records. Open filters to narrow the view.</span>'}</div><div id="view-filter-panel" ${state.filters?'':'hidden'}></div><div id="view-sort-panel" class="sort-panel" ${state.sort?'':'hidden'}>${choices.length?`<label>Sort by<select id="view-sort">${choices.map(([value,label])=>`<option value="${value}" ${(proposalSort[page]||choices[0][0])===value?'selected':''}>${label}</option>`).join('')}</select></label><small>Sorting changes the view; your saved records keep their order.</small>`:''}</div>`;
  const firstPanel=holder.querySelector('#view-filter-panel');
  // Moving existing controls keeps their bound handlers and input state intact.
  parts.forEach(part=>firstPanel.append(part));
  main.querySelector('.page-heading')?.after(holder);
  holder.querySelectorAll('[data-toggle-controls]').forEach(button=>{
    const type=button.dataset.toggleControls,panel=holder.querySelector(type==='filters'?'#view-filter-panel':'#view-sort-panel');
    button.onclick=()=>{state[type]=!state[type];button.setAttribute('aria-expanded',String(state[type]));panel.hidden=!state[type];};
  });
  holder.querySelector('[data-clear-view]')?.addEventListener('click',()=>{resetViewFilters(page);render();});
  holder.querySelector('#view-sort')?.addEventListener('change',event=>{proposalSort[page]=event.target.value;applyViewSort(page);});
  if(page==='occupancy'){
    const rooms=main.querySelector('.room-shortcuts');
    if(rooms){
      const roomControls=document.createElement('div');roomControls.className='view-controls';
      const buttons=document.createElement('div');buttons.className='view-control-buttons';
      buttons.append(holder.querySelector('[data-toggle-controls="sort"]'));
      roomControls.append(buttons,holder.querySelector('#view-sort-panel'));
      rooms.before(roomControls);
    }
  }
  applyViewSort(page);
}

function decorateDataTables(){
  main.querySelectorAll('.data-table').forEach((wrapper,tableIndex)=>{
    if(wrapper.dataset.key==='courses'&&currentRoute()==='courses')return;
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
function updateCourseRows(){
  const matches=new Set(filteredCourseIndices());
  main.querySelectorAll('.data-table[data-key="courses"] tbody tr').forEach(row=>row.hidden=!matches.has(Number(row.dataset.rowIndex)));
  main.querySelectorAll('[data-intake-index]').forEach(row=>row.hidden=!matches.has(Number(row.dataset.intakeIndex)));
  const count=main.querySelector('.data-table[data-key="courses"] .row-count');if(count)count.textContent=`${matches.size} of ${data.courses.length} courses`;
  const empty=main.querySelector('#courses-empty');if(empty)empty.hidden=matches.size>0;
}
coursesPage=function(){
  const visible=['code','name','scheduleStatus','department','catalogEcts','credits','openStatus','patterns','capacity','plannedSections'];
  const all=schemas.courses;let content;
  try{schemas.courses=visible.map(key=>all.find(spec=>spec.key===key));content=table('courses');}finally{schemas.courses=all;}
  main.innerHTML=heading('Courses','Explore the course catalogue and collect the inputs needed for a teaching plan.')+
    `<section class="panel course-filter-panel"><div class="panel-content filter-bar"><label>Search courses<input id="course-search" type="search" value="${esc(courseView.query)}" placeholder="Course code, title, or notes"></label>${selectControl('course-department','Subject',data.departments.map(d=>[d.abbreviation,d.abbreviation+' · '+d.name]),courseView.department,'All subjects')}${selectControl('course-status','Open status',['Not specified','Planned','Open','Closed'],courseView.status,'All statuses')}<label>Minimum capacity<input id="course-min" type="number" min="0" step="1" value="${courseView.min}" placeholder="Any"></label><label>Maximum capacity<input id="course-max" type="number" min="0" step="1" value="${courseView.max}" placeholder="Any"></label></div></section>`+
    `<section class="panel"><div class="panel-content">${content}</div></section>`+facultyIntakeRegister();
  main.querySelector('.data-table .search')?.remove();
  const scheduleSort=main.querySelector('[data-sort="scheduleStatus"]');scheduleSort.firstChild.textContent='In schedule ';
  const scheduleColumn=scheduleSort.closest('th').cellIndex;
  main.querySelectorAll('.data-table[data-key="courses"] tbody tr').forEach(row=>{
    const index=Number(row.dataset.rowIndex),course=data.courses[index],enabled=courseIsEnabled(course);
    row.cells[scheduleColumn].innerHTML=courseScheduleSwitch(course,index);
    const count=course.sections.length;
    row.cells[1].insertAdjacentHTML('beforeend',`<br><a class="text-link" href="#courses/edit/${index}">${count?count+' section'+(count===1?'':'s'):'Add sections'}</a>`);
    row.classList.toggle('course-excluded',!enabled);
  });
  main.querySelector('#course-status').closest('label').insertAdjacentHTML('afterend',selectControl('course-schedule-status','In this semester’s schedule',['On','Off'],courseView.scheduleStatus,'All courses'));
  main.querySelector('.page-heading').insertAdjacentHTML('afterend','<p class="course-schedule-hint"><strong>Semester planning:</strong> switch a course Off to leave its sections and labs out of this plan. Its records and assignments are kept so you can switch it back On for another semester. This setting is separate from the faculty’s Open status.</p>');
  main.querySelector('.data-table .table-wrap').insertAdjacentHTML('beforeend','<p id="courses-empty" class="empty" hidden>No courses match these filters. Clear a filter or broaden the capacity range.</p>');
  main.querySelector('#course-search').oninput=event=>{courseView.query=event.target.value;updateCourseRows();updateFilterCount('courses');};
  for(const [id,key]of [['course-department','department'],['course-status','status'],['course-schedule-status','scheduleStatus'],['course-min','min'],['course-max','max']])main.querySelector('#'+id).onchange=event=>{
    if(['min','max'].includes(key)&&event.target.value!==''&&(!Number.isInteger(event.target.valueAsNumber)||event.target.valueAsNumber<0)){notify('Enter a nonnegative whole capacity, or leave it blank.');event.target.value=courseView[key];return;}
    const next={...courseView,[key]:event.target.value};
    if(next.min!==''&&next.max!==''&&Number(next.min)>Number(next.max)){notify('Minimum capacity cannot exceed maximum capacity.');event.target.value=courseView[key];return;}
    courseView[key]=event.target.value;render();
  };
  updateCourseRows();
};
function courseScheduleSwitch(course,index){
  const enabled=courseIsEnabled(course);
  return `<button type="button" role="switch" aria-checked="${enabled}" aria-label="Include ${esc(course.code)} in this semester’s schedule" data-course-schedule="${index}" class="course-schedule-switch ${enabled?'is-on':''}"><span class="switch-track" aria-hidden="true"></span><span>${enabled?'On':'Off'}</span></button>`;
}
function updateFilterCount(page){
  const button=main.querySelector('[data-toggle-controls="filters"]');if(!button)return;
  const count=activeFilters(page);button.textContent='☷ Filters'+(count?' · '+count+' active':'');
  const group=button.parentElement;
  if(count){
    group.querySelector('.muted')?.remove();
    if(!group.querySelector('[data-clear-view]')){const clear=document.createElement('button');clear.className='text-link';clear.dataset.clearView='';clear.textContent='Clear filters';clear.onclick=()=>{resetViewFilters(page);render();};group.append(clear);}
  }else{
    group.querySelector('[data-clear-view]')?.remove();
    if(!group.querySelector('.muted')){const note=document.createElement('span');note.className='muted';note.textContent='Showing all records. Open filters to narrow the view.';group.append(note);}
  }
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


function dashboardMiniHeatmap(){
  const miniDays=[['MONDAY','Mon'],['TUESDAY','Tue'],['WEDNESDAY','Wed'],['THURSDAY','Thu'],['FRIDAY','Fri']];
  const miniSlots=[['08:40','10:30'],['10:40','12:30'],['13:40','15:30'],['15:40','17:30']];
  let peakPct=0;
  const rows=miniSlots.map(([start,end])=>{
    const cells=miniDays.map(([day,shortDay])=>{
      const occ=slotOccupancy(data.classrooms,day,start,end);
      if(occ.percent>peakPct)peakPct=occ.percent;
      const lvl=occ.collisions?'warn':occ.percent>=65?'l3':occ.percent>=35?'l2':occ.percent>0?'l1':'';
      return `<a class="mini-cell ${lvl}" href="#occupancy" title="${shortDay} ${start}–${end}: ${occ.occupied}/${occ.total} rooms (${occ.percent}%)${occ.collisions?' · '+occ.collisions+' conflict(s)':''}" aria-label="${shortDay} ${start} ${occ.percent}% occupied"></a>`;
    }).join('');
    return `<div class="mini-time">${start}</div>${cells}`;
  }).join('');
  return `<div class="hero-mini-load"><div class="hero-mini-head"><span data-i18n="hero.miniTitle">WEEKLY ROOM LOAD (:40 GRID)</span><strong>${peakPct}% <span data-i18n="hero.peak">peak</span></strong></div><div class="mini-grid"><div></div>${miniDays.map(([,d])=>`<div class="mini-day">${d}</div>`).join('')}${rows}</div></div>`;
}

dashboard=function(){
  const sessions=allSessions(),scheduled=sessions.filter(isScheduled),issues=scheduleIssues(),m=computeScheduleMetrics(issues);
  window.__lastIssuesSummary={len:issues.length,hard:m.hardErrors};
  const totalSeats=data.classrooms.reduce((n,r)=>n+r.capacity,0);
  const enabledCourses=data.courses.filter(courseIsEnabled).length;
  const coursePct=data.courses.length?Math.round(enabledCourses/data.courses.length*100):0;
  const placedPct=sessions.length?Math.round(scheduled.length/sessions.length*100):0;
  const checkBarPct=Math.min(100,issues.length?Math.max(14,issues.length*8):0);
  const allocatedExams=data.exams.filter(examIsAssigned).length;
  main.innerHTML=`<div class="page-heading overview-page-head"><div><h1 data-i18n="overview.heading">Scheduling and capacity overview</h1><p data-i18n="overview.sub">Live academic timetable, classroom inventory, and exam readiness for Sabancı University.</p></div><div class="overview-view-tabs" role="tablist" aria-label="Overview switch"><a href="#dashboard" class="is-active" data-i18n="overview.tabOverview">Overview</a><a href="#timetable" data-i18n="overview.tabTimetable">Weekly Timetable (:40)</a></div></div>`+
    `<section class="welcome proposal-welcome"><div><span class="eyebrow">SABANCI UNIVERSITY · DEFTERDAR</span><h2 data-i18n="hero.title">Course, Classroom &amp; Exam Scheduling</h2><p>${scheduled.length} of ${sessions.length} teaching sessions placed across ${data.classrooms.length} rooms (${totalSeats.toLocaleString('en')} seats)${data.exams.length?` · ${allocatedExams}/${data.exams.length} exams allocated`:''}.</p><div class="welcome-actions"><a class="button primary" href="#timetable" data-i18n="hero.ctaTimetable">Open Weekly Timetable →</a><a class="button welcome-secondary" href="#planning" data-i18n="hero.ctaPlanning">Schedule &amp; Repair (HiGHS)</a><a class="button welcome-secondary" href="#exams" data-i18n="hero.ctaExams">Exams &amp; Proctors</a></div></div>${dashboardMiniHeatmap()}</section>`+
    `<div class="stats">${[
      ['Active courses',enabledCourses+' / '+data.courses.length,'courses',sessions.length+' teaching sessions',coursePct,''],
      ['Booked seat fill',m.seatFillPct+'%','planning/counterfactual',m.wastedSeatHours+' unused seat-hrs',Math.min(100,Math.max(0,m.seatFillPct)),'is-emerald'],
      ['Classrooms & labs',data.classrooms.length,'classrooms',totalSeats.toLocaleString('en')+' total seats',placedPct,''],
      ['Schedule checks',issues.length,'issues',m.hardErrors?m.hardErrors+' hard conflict(s)':'0 hard errors',checkBarPct,m.hardErrors?'is-crimson':'is-emerald']
    ].map(([label,count,href,note,pct,tone])=>`<a class="stat ${tone}" href="#${href}"><span>${label}</span><strong>${count}</strong><small>${note} ↗</small><div class="stat-progress"><i style="width:${pct}%"></i></div></a>`).join('')}</div>`+
    `<div class="dashboard-columns"><section class="panel"><div class="section-heading"><h2><span data-i18n="overview.checksTitle">Schedule &amp; feasibility checks</span> <span class="count-badge">${issues.length}</span></h2><a href="#issues" data-i18n="overview.allChecks">All checks →</a></div><div class="panel-content">${(m.unplacedSessions||m.hardErrors)?`<div class="notice"><strong>${m.unplacedSessions} unplaced session(s) · ${m.hardErrors} hard conflict(s).</strong> <button type="button" class="primary" data-open-fit-all>Find ways to fit all sessions →</button></div>`:''}${issueCards(issues.slice(0,5))}</div></section><section class="panel"><div class="section-heading"><h2 data-i18n="overview.quickTitle">Quick workspace actions</h2><a href="#semesters" data-i18n="overview.sharedDb">HiGHS + PostgreSQL →</a></div><div class="panel-content"><div class="overview-action-grid">${[
      ['01','Schedule & Repair','Generate placements, run minimal-disruption repair, or compare ways to fit all sessions.','planning'],
      ['02','Exams & Proctors','Allocate exam windows, split large rooms, and balance proctor coverage.','exams'],
      ['03','Role & Block Studio','Configure Coordinator / Team-Taught staff modes and Multi-Section Choice blocks.','rules'],
      ['04','Historical Archive','Load any of the 83 Sabancı BannerWeb semesters (1999–2026) into PostgreSQL.','semesters']
    ].map(([n,title,text,href])=>`<a class="overview-action-card" href="#${href}"><span>${n}</span><h3>${title} ↗</h3><p>${text}</p></a>`).join('')}</div></div></section></div>`;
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

function addRelationshipConversions(){
  for(const key of ['standardRules','orderRules'])main.querySelectorAll(`.data-table[data-key="${key}"] tbody tr`).forEach(row=>{
    const index=Number(row.dataset.rowIndex),rule=data[key][index],button=document.createElement('button');
    button.textContent='Make '+(rule.enforcement==='Hard'?'soft':'hard');button.dataset.convertRule=key;button.dataset.index=index;row.querySelector('.actions')?.prepend(button);
  });
}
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
  const conversion=event.target.closest('[data-convert-rule]');
  if(conversion){
    const key=conversion.dataset.convertRule,index=Number(conversion.dataset.index),record=data[key]?.[index];if(!record)return;
    checkpoint();record.enforcement=record.enforcement==='Hard'?'Soft':'Hard';
    const saved=persist();render();if(saved)notify('Constraint strength changed. Undo restores the previous setting.');
  }
  const nav=event.target.closest('#sidebar nav a');
  if(nav){
    event.preventDefault();const page=nav.hash.slice(1);resetViewFilters(page);proposalControls[page]={filters:false,sort:false};
    if(location.hash!==nav.hash)location.hash=nav.hash;else render();
  }
});
document.addEventListener('change',event=>{
  const select=event.target.closest('[data-constraint-type]');
  if(select){
    const key=select.dataset.constraintType,index=Number(select.dataset.index),record=data[key]?.[index];
    const target=select.value==='Hard'?'hardConstraints':'softConstraints';
    if(!record||key===target)return;
    if(data[target].some(rule=>rule.name===record.name)){
      select.value=key==='hardConstraints'?'Hard':'Soft';
      notify('A constraint with this name already exists in the other group. Rename it first.');
      return;
    }
    checkpoint();data[key].splice(index,1);data[target].push({...record,importance:record.importance??50});
    const saved=persist();render();
    main.querySelector(`[data-constraint-type="${target}"][data-index="${data[target].length-1}"]`)?.focus();
    if(saved)notify('Constraint strength changed. Undo restores the previous setting.');
    return;
  }
  if(event.target.matches('[data-rule-importance]')){
    const rule=data.softConstraints[Number(event.target.dataset.ruleImportance)],value=event.target.valueAsNumber;
    if(!rule)return;
    if(!Number.isInteger(value)||value<0||value>100){event.target.value=rule.importance;notify('Importance must be a whole number from 0 to 100.');return;}
    if(value===rule.importance)return;const idx=event.target.dataset.ruleImportance;checkpoint();rule.importance=value;const saved=persist();render();main.querySelector(`[data-rule-importance="${idx}"]`)?.focus();if(saved)notify('Importance saved');
  }
});
document.addEventListener('input',event=>{
  if(event.target.matches('#staff-search,#finder-search'))updateFilterCount(currentRoute().split('/')[0]);
});

function replacePersonalCalendar(page,action,reference){
  const old=main.querySelector('.room-calendar-scroll');if(!old)return;
  let entity,sessions,card;
  if(page==='occupancy'&&action==='room'){
    let code;try{code=decodeURIComponent(reference);}catch(_){return;}
    entity=data.classrooms.find(r=>r.code===code);if(!entity)return;
    sessions=scheduledSessions().filter(s=>s.classroom===code);
    card=s=>sessionCard(s,{hideClassroom:true,roomCapacity:entity.capacity});
    const switcher=main.querySelector('#room-switcher');
    if(switcher){
      const panelBody=switcher.closest('.panel-content');
      if(panelBody){
        panelBody.classList.add('room-switcher-bar');
        const idx=data.classrooms.indexOf(entity);
        const prevRoom=data.classrooms[(idx-1+data.classrooms.length)%data.classrooms.length];
        const nextRoom=data.classrooms[(idx+1)%data.classrooms.length];
        panelBody.insertAdjacentHTML('beforeend',
          `<div class="studio-step-btns"><button type="button" id="room-prev-btn" title="Previous classroom">◀ Prev</button><button type="button" id="room-next-btn" title="Next classroom">Next ▶</button></div>`+
          `<label class="weekend-switch"><input id="room-weekends-toggle" type="checkbox" ${roomView.weekends?'checked':''}> Show weekends</label>`+
          `<button type="button" class="primary" id="room-edit-studio-btn">Edit in Timetable Studio →</button>`
        );
        panelBody.querySelector('#room-prev-btn').onclick=()=>{location.hash=roomHref(prevRoom.code);};
        panelBody.querySelector('#room-next-btn').onclick=()=>{location.hash=roomHref(nextRoom.code);};
        panelBody.querySelector('#room-weekends-toggle').onchange=e=>{roomView.weekends=e.target.checked;render();};
        panelBody.querySelector('#room-edit-studio-btn').onclick=()=>{
          timetableStudio.mode='classroom';
          timetableStudio.showAllCampus=false;
          timetableStudio.selectedKey='';
          timetableStudio.targetSlot=null;
          timetableFilters={course:'',instructor:'',classroom:entity.code};
          location.hash='timetable';
        };
      }
    }
    old.outerHTML=weeklyCalendar(sessions,{entity,card,weekends:Boolean(roomView.weekends),label:'Personal weekly timetable'});
    return;
  }else if(page==='instructors'&&action==='schedule'){
    let email;try{email=decodeURIComponent(reference);}catch(_){return;}
    entity=data.instructors.find(p=>p.email===email);if(!entity)return;
    sessions=sessionsForStaff(entity,true);
    card=s=>sessionCard(s,{hideInstructor:true}).replace('</a>',`<small class="assignment-role">${esc(staffAssignment(entity,s))}</small></a>`);
    old.outerHTML=`<div class="filter-bar room-switcher-bar"><label class="weekend-switch"><input id="staff-weekends-toggle" type="checkbox" ${staffView.weekends?'checked':''}> Show weekends</label><button type="button" class="primary" id="staff-edit-studio-btn">Edit in Timetable Studio →</button></div>`+
      weeklyCalendar(sessions,{entity,card,weekends:Boolean(staffView.weekends),label:'Personal weekly timetable'});
    main.querySelector('#staff-weekends-toggle').onchange=e=>{staffView.weekends=e.target.checked;render();main.querySelector('#staff-weekends-toggle')?.focus();};
    main.querySelector('#staff-edit-studio-btn').onclick=()=>{
      timetableStudio.mode='instructor';
      timetableStudio.showAllCampus=false;
      timetableStudio.selectedKey='';
      timetableStudio.targetSlot=null;
      timetableFilters={course:'',instructor:staffName(entity),classroom:''};
      location.hash='timetable';
    };
    return;
  }
}
function showLegacyRestore(){
  let legacy;try{legacy=localStorage.getItem('kitai-static-demo-v1');}catch(_){return;}
  if(!legacy)return;
  const note=document.createElement('div');note.className='notice';note.innerHTML='<strong>An earlier workspace is available.</strong> <button id="restore-earlier-demo">Restore the earlier workspace</button>';
  main.append(note);note.querySelector('button').onclick=()=>{
    try{const restored=validateImport(JSON.parse(legacy));if(!confirm('Restore the earlier browser workspace here? Use Undo to recover the current workspace.'))return;checkpoint();data=restored;const saved=persist();render();if(saved)notify('Earlier workspace restored. Undo is available.');}catch(error){notify('Earlier data could not be restored: '+error.message);}
  };
}
function showWorkspaceBackup(suffix,html,filename){
  let backup;try{backup=localStorage.getItem(STORAGE_KEY+suffix);}catch(_){return;}
  if(!backup)return;
  const note=document.createElement('div');note.className='notice';
  note.innerHTML=html;
  main.append(note);note.querySelector('button').onclick=()=>{
    const url=URL.createObjectURL(new Blob([backup],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
}
function showIntroCatalogueBackup(){
  showWorkspaceBackup('-before-intro-catalogue','<strong>Your catalogue was reduced to the introductory selection.</strong> The earlier workspace is kept as a backup. <button id="download-catalogue-backup">Download earlier catalogue backup</button>','defterdar-before-intro-catalogue.json');
  showWorkspaceBackup('-before-fall2026','<strong>The demonstration workspace was replaced by the Fall 2026 data.</strong> The earlier workspace is kept as a backup. <button id="download-demo-backup">Download earlier workspace</button>','defterdar-before-fall2026.json');
}
const renderBeforeProposal=render;
render=function(){
  if(currentRoute()==='exams/allocate')history.replaceState(null,'','#exam-allocation');
  const requestedRoute=currentRoute();
  if(requestedRoute!==lastProposalRoute){proposalControls[requestedRoute]={filters:false,sort:false};lastProposalRoute=requestedRoute;}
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
  if(page==='dashboard'){main.querySelector('.occupancy-entry')?.remove();showLegacyRestore();showIntroCatalogueBackup();}
  if(page==='general'){
    const notice=main.querySelector('.notice');if(notice)notice.innerHTML='<strong>Planning foundations.</strong> Teaching blocks run for 50 minutes, from :40 to :30. A meeting can span up to three consecutive blocks. Saturday and Sunday support substitute classes. Confirm term-specific windows, event blocks, and registration dates before scheduling classes.';
  }
  replacePersonalCalendar(page,action,reference);
  addRelationshipConversions();
  addViewControls(page,route);
  decorateDataTables();
  document.title='Defterdar · '+(main.querySelector('h1')?.textContent||'Sabancı University');
};
render();
