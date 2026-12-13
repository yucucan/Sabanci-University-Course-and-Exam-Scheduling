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
  if(page==='planning')return Number(Boolean(planningView.requiredType));
  if(page==='instructors')return staffView.roles.length+[staffView.faculty,staffView.department,staffView.day,staffView.status,staffView.query].filter(Boolean).length+Number(staffView.start!=='08:40'||staffView.end!=='19:30');
  if(['classrooms','occupancy'].includes(page))return roomView.types.length+[roomView.campus,roomView.building,roomView.status,roomView.query,roomView.day].filter(Boolean).length+Number(roomView.minSeats>0)+Number(roomView.start!=='08:40'||roomView.end!=='19:30');
  return 0;
}
function sortOptions(page){
  if(currentRoute().includes('/')&&!['instructors/occupancy','planning/session'].includes(currentRoute()))return [];
  if(page==='instructors')return [['name','Name: A–Z'],['name-desc','Name: Z–A'],['hours-desc','Teaching hours: highest first'],['hours','Teaching hours: lowest first']];
  if(page==='courses')return [['code','Course code: A–Z'],['name','Course title: A–Z'],['name-desc','Course title: Z–A'],['capacity-desc','Capacity: highest first'],['capacity','Capacity: lowest first']];
  if(['occupancy','classrooms'].includes(page))return [['code','Room code: A–Z'],['name','Room name: A–Z'],['capacity-desc','Capacity: highest first'],['capacity','Capacity: lowest first']];
  if(page==='rules')return [['default','Priority and name'],['name','Constraint name: A–Z'],['name-desc','Constraint name: Z–A'],['importance-desc','Importance: highest first'],['importance','Importance: lowest first']];
  if(currentRoute()==='planning/session')return [['score-desc','Recommendation score: highest first'],['code','Room code: A–Z'],['capacity','Capacity: lowest first'],['capacity-desc','Capacity: highest first']];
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
  }else if(currentRoute()==='planning/session'){
    rows=[...main.querySelectorAll('table tbody tr')];record=row=>({code:row.cells[0].textContent.trim(),capacity:Number(row.cells[1].textContent.match(/^\d+/)?.[0]),score:Number(row.cells[3].querySelector('strong')?.textContent)});
  }
  if(!rows.length)return;
  const parent=rows[0].parentElement;
  rows.sort((a,b)=>compareRecords(record(a),record(b),sort)).forEach(row=>parent.append(row));
}
function addViewControls(page,route){
  const selectors=page==='courses'?'.course-filter-panel':page==='classrooms'?'.time-picker,.scope-panel,.room-search':page==='instructors'?'.time-picker,.staff-filter-panel,.room-search':page==='occupancy'?'.scope-panel':route==='planning/session'?'label:has(#planning-type)':'';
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

function sessionCard(s,{hideClassroom=false,hideInstructor=false,roomCapacity=0}={}){
  const key=sessionKey(s),selected=timetableStudio.selectedKey===key;
  const line1=hideClassroom
    ?`${s.demand}${roomCapacity?'/'+roomCapacity:''} seats${!hideInstructor&&s.instructor?' · '+s.instructor:''}`
    :hideInstructor
      ?`${s.classroom||'No room'} · ${s.demand} students`
      :`${s.classroom||'No room'} · ${s.demand} students`;
  const line2=(hideClassroom||hideInstructor)?'':`<small>${esc(s.instructor||'Unassigned')}</small>`;
  return `<a class="session-card ${s.kind==='Lab'?'lab':''} ${selected?'is-selected':''}" data-session-key="${esc(key)}" href="#courses/edit/${s.courseIndex}"><span class="session-time">${esc(s.start)} – ${esc(s.end)}${s.kind==='Lab'?' · '+esc(sessionType(s)):''}</span><strong>${esc(sessionLabel(s))}</strong><span>${esc(data.courses[s.courseIndex].name)}</span><small>${esc(line1)}</small>${line2}</a>`;
}
function weeklyCalendar(sessions,{entity=null,card=sessionCard,weekends=true,label='Weekly timetable',selectedSession=null,paintMode=false}={}){
  const displayedDays=weekends||sessions.some(s=>['SATURDAY','SUNDAY'].includes(s.day))?days:days.slice(0,5);
  const bounds=timeBounds(sessions),slots=[],availabilityOffset=usesSabanciBlocks()?40:0;
  for(let time=bounds.start;time<bounds.end;time+=60)slots.push(time);
  const rowHeight=64,height=(bounds.end-bounds.start)/60*rowHeight;
  const configured=availabilityOffset?configuredTeachingStarts():null;
  const dropMap=selectedSession&&!paintMode?studioSlotDropMap(selectedSession,displayedDays,slots,availabilityOffset):null;
  function slotMarkup(day,time){
    const dayUpper=day.toUpperCase();
    const closed=configured&&!configured.has(dayUpper+'-'+time);
    const labelText=closed?'Closed to teaching':'Teaching slot';
    const hour=Math.floor((time-availabilityOffset)/60);
    const dayIndex=days.indexOf(day);
    const prefState=entity?.availability?.[`${dayIndex}-${hour}`]||'';
    const dropCls=dropMap&&!closed?(dropMap.get(`${dayUpper}-${time}`)||''):'';
    const prefCls=prefState==='Preferred'?'is-preferred-slot':'';
    return `<div class="proposal-empty-slot ${dropCls} ${prefCls}" data-slot-day="${dayUpper}" data-slot-start="${clock(time)}" data-slot-hour="${hour}" style="top:${(time-bounds.start)/60*rowHeight}px;height:${Math.min(60,bounds.end-time)/60*rowHeight}px" aria-label="${day} ${clock(time)} ${labelText}">${closed?'<small>Closed to teaching</small>':prefState==='Preferred'?'<small class="slot-pref-tag">Preferred</small>':''}</div>`;
  }
  return `<div class="proposal-calendar-scroll" tabindex="0" role="region" aria-label="${esc(label)}; scroll horizontally to view all days"><div class="proposal-calendar" style="--display-days:${displayedDays.length};--slot-height:${rowHeight}px"><div class="calendar-corner">Time</div>${displayedDays.map(day=>`<div class="room-day-heading">${day}${['Saturday','Sunday'].includes(day)?'<small>Substitute classes</small>':''}</div>`).join('')}<div class="proposal-time-axis" style="height:${height}px">${slots.map(time=>`<span style="top:${(time-bounds.start)/60*rowHeight}px">${clock(time)}<small>${clock(Math.min(time+50,bounds.end))}</small></span>`).join('')}</div>${displayedDays.map(day=>{
    const dayIndex=days.indexOf(day),daySessions=sessions.filter(s=>s.day===day.toUpperCase());
    return `<div class="proposal-day-track" data-calendar-day="${day.toUpperCase()}" style="height:${height}px">${slots.map(time=>slotMarkup(day,time)).join('')}${entity?Object.entries(entity.availability||{}).filter(([key,value])=>value==='Unavailable'&&Number(key.split('-')[0])===dayIndex).map(([key])=>{const start=Number(key.split('-')[1])*60+availabilityOffset;const top=Math.max(bounds.start,start),end=Math.min(bounds.end,start+(availabilityOffset?50:60));return end>top?`<div class="unavailable-block" style="top:${(top-bounds.start)/60*rowHeight}px;height:${(end-top)/60*rowHeight}px"><span>Unavailable</span></div>`:'';}).join(''):''}${layoutEvents([...daySessions].sort((a,b)=>compareRecords({code:a.course,name:data.courses[a.courseIndex].name},{code:b.course,name:data.courses[b.courseIndex].name},proposalSort.timetable||'code'))).map(({session:s,lane,columns})=>`<div class="proposal-event ${columns>1?'has-overlap':''}" style="top:${(minutes(s.start)-bounds.start)/60*rowHeight}px;height:${(minutes(s.end)-minutes(s.start))/60*rowHeight}px;left:calc(${lane/columns*100}% + 5px);width:calc(${100/columns}% - 10px)" ${columns>1?'title="Overlapping sessions are shown side by side"':''}>${card(s)}</div>`).join('')}</div>`;
  }).join('')}</div></div>`;
}

function renderTimetableEditorPanel(allPool,activeRoom,activePerson,activeEntity){
  const selected=timetableStudio.selectedKey?allPool.find(s=>sessionKey(s)===timetableStudio.selectedKey):null;
  if(selected){
    const dur=isScheduled(selected)?(minutes(selected.end)-minutes(selected.start)):unplacedMeetingDuration(selected);
    const selfKey=sessionKey(selected);
    const blocks=configuredBlocks(dur);
    const selDay=selected.day||'MONDAY';
    const selStart=selected.start||blocks[0]?.start||'08:40';
    const selEnd=selected.end||clock(minutes(selStart)+dur);
    const curRoom=data.classrooms.find(r=>r.code===selected.classroom);
    const curInst=data.instructors.find(p=>staffName(p)===selected.instructor);
    const dayBlocks=blocks.filter(b=>b.day===selDay);
    const slotOpts=(dayBlocks.length?dayBlocks:blocks).map(b=>{
      const rOk=!curRoom||roomWindow(curRoom,b.day,b.start,b.end,selfKey).free;
      const iOk=!curInst||!leadConflictsChecked(selected)||staffWindow(curInst,b.day,b.start,b.end,selfKey).free;
      const val=`${b.start}|${b.end}`;
      const tag=rOk&&iOk?'✓ Free':'⚠ Busy';
      return `<option value="${val}" ${b.start===selStart?'selected':''}>${b.start}–${b.end} (${tag})</option>`;
    }).join('');
    const fitRooms=data.classrooms.filter(r=>r.capacity>=selected.demand).sort((a,b)=>a.capacity-b.capacity);
    const smallRooms=data.classrooms.filter(r=>r.capacity<selected.demand).sort((a,b)=>b.capacity-a.capacity);
    const roomOption=r=>{
      const free=isScheduled(selected)?roomWindow(r,selDay,selStart,selEnd,selfKey).free:true;
      return `<option value="${esc(r.code)}" ${selected.classroom===r.code?'selected':''}>${esc(r.code)} (${r.capacity} seats · ${esc(r.building)})${free?'':' · Busy'}</option>`;
    };
    return `<aside class="panel timetable-editor-card" aria-label="Edit selected session"><div class="section-heading"><h2>Edit Placement</h2><button type="button" class="text-link" data-studio-deselect>Close ×</button></div><div class="panel-content"><div class="editor-session-meta"><strong>${esc(sessionLabel(selected))}</strong><span>${esc(data.courses[selected.courseIndex]?.name||'')}</span><div class="editor-badges"><span class="tag">${selected.demand} students</span>${curRoom?`<span class="tag">${esc(curRoom.code)} · ${curRoom.capacity} seats</span>`:'<span class="tag">No room</span>'}</div></div><form id="studio-edit-form" class="studio-form"><label>Day<select name="day">${days.map(d=>`<option value="${d.toUpperCase()}" ${selDay===d.toUpperCase()?'selected':''}>${d}</option>`).join('')}</select></label><label>Time slot<select name="slot">${slotOpts||`<option value="${esc(selStart)}|${esc(selEnd)}">${esc(selStart)}–${esc(selEnd)}</option>`}</select></label><label>Classroom<select name="classroom"><option value="">Unassigned</option><optgroup label="Fits ${selected.demand} students">${fitRooms.map(roomOption).join('')}</optgroup>${smallRooms.length?`<optgroup label="Smaller rooms">${smallRooms.map(roomOption).join('')}</optgroup>`:''}</select></label><label>Lead instructor<select name="instructor"><option value="">Unassigned</option>${data.instructors.map(p=>`<option value="${esc(staffName(p))}" ${selected.instructor===staffName(p)?'selected':''}>${esc(staffName(p))} · ${esc(p.department)}</option>`).join('')}</select></label><label class="weekend-switch"><input type="checkbox" name="fixedTime" ${selected.fixedTime?'checked':''}> Lock meeting time</label><div class="studio-form-actions"><button type="submit" class="primary">Save placement</button><button type="button" data-studio-unplace>Unplace time</button></div></form><p class="studio-tip">Tip: Click any highlighted green slot on the calendar to move this class in one click.</p><a class="text-link" href="#courses/edit/${selected.courseIndex}">Open full course record ↗</a></div></aside>`;
  }

  if(timetableStudio.targetSlot){
    const {day,start}=timetableStudio.targetSlot;
    const end=clock(minutes(start)+110);
    // Every unplaced session can be chosen (sorted by name); the list is no longer cut at 40.
    const unplaced=allPool.filter(s=>!isScheduled(s)).sort((a,b)=>sessionLabel(a).localeCompare(sessionLabel(b),undefined,{numeric:true}));
    const candidates=unplaced.length?unplaced:allPool.slice(0,30);
    return `<aside class="panel timetable-editor-card"><div class="section-heading"><h2>Assign ${esc(day)} ${esc(start)}</h2><button type="button" class="text-link" data-studio-clear-slot>Close ×</button></div><div class="panel-content"><p class="muted">Place a section into <strong>${esc(activeRoom?activeRoom.code:activePerson?staffName(activePerson):'this slot')}</strong> (${esc(day)} ${esc(start)}–${esc(end)}).</p><form id="studio-place-slot-form" class="studio-form"><label>Session<select name="sessionKey">${candidates.map(s=>`<option value="${esc(sessionKey(s))}">${esc(sessionLabel(s))} (${s.demand} students)</option>`).join('')}</select></label><button type="submit" class="primary">Assign here</button></form></div></aside>`;
  }

  if(activeRoom){
    const roomSessions=allPool.filter(s=>s.classroom===activeRoom.code&&isScheduled(s)).sort((a,b)=>a.day.localeCompare(b.day)||a.start.localeCompare(b.start));
    const hrs=(occupiedMinutes(roomSessions)/60).toFixed(1);
    return `<aside class="panel timetable-editor-card"><div class="section-heading"><h2>${esc(activeRoom.code)}</h2><a href="${esc(roomHref(activeRoom.code))}">Full room view ↗</a></div><div class="panel-content"><div class="editor-badges" style="margin-bottom:10px"><span class="tag">${activeRoom.capacity} seats</span><span class="tag">${esc(activeRoom.type)}</span><span class="tag">${esc(activeRoom.building)}</span></div><p class="muted"><strong>${hrs} hrs/week</strong> booked across ${roomSessions.length} session(s). Click any class block to move its time or room, or turn on Paint Availability.</p><div class="studio-session-list">${roomSessions.map(s=>`<button type="button" class="studio-session-item" data-studio-pick="${esc(sessionKey(s))}"><strong>${esc(sessionLabel(s))}</strong><span>${esc(s.day.slice(0,3))} ${esc(s.start)}–${esc(s.end)} · ${s.demand} seats</span></button>`).join('')||'<p class="muted">No scheduled classes in this classroom.</p>'}</div></div></aside>`;
  }

  if(activePerson){
    const personSessions=sessionsForStaff(activePerson,true).sort((a,b)=>a.day.localeCompare(b.day)||a.start.localeCompare(b.start));
    const hrs=(occupiedMinutes(personSessions)/60).toFixed(1);
    return `<aside class="panel timetable-editor-card"><div class="section-heading"><h2>${esc(staffName(activePerson))}</h2><a href="${esc(staffHref(activePerson))}">Full staff view ↗</a></div><div class="panel-content"><div class="editor-badges" style="margin-bottom:10px"><span class="tag">${esc(staffRole(activePerson))}</span><span class="tag">${esc(activePerson.department)}</span><span class="tag">${hrs} hrs/wk</span></div><p class="muted">Target: ${activePerson.min}–${activePerson.max} hrs/day. Click any class block to edit its slot, or toggle Paint Availability to mark preferred/unavailable hours.</p><div class="studio-session-list">${personSessions.map(s=>`<button type="button" class="studio-session-item" data-studio-pick="${esc(sessionKey(s))}"><strong>${esc(sessionLabel(s))}</strong><span>${esc(s.day.slice(0,3))} ${esc(s.start)}–${esc(s.end)} · ${esc(s.classroom||'No room')}</span></button>`).join('')||'<p class="muted">No scheduled classes for this person.</p>'}</div></div></aside>`;
  }

  return `<aside class="panel timetable-editor-card"><div class="section-heading"><h2>Timetable Editor</h2></div><div class="panel-content"><p class="muted">Select a <strong>Classroom</strong>, <strong>Instructor</strong>, or click any class block on the calendar to edit its day, time slot, room, or instructor directly.</p></div></aside>`;
}

timetable=function(){
  if(timetableFilters.course&&!data.courses.some(c=>c.code===timetableFilters.course&&courseIsEnabled(c)))timetableFilters.course='';
  studioBrowserAutoFocus();
  const allPool=allSessions();
  const sessions=allPool.filter(s=>(!timetableFilters.course||s.course===timetableFilters.course)&&(!timetableFilters.instructor||sessionStaff(s).some(p=>staffName(p)===timetableFilters.instructor))&&(!timetableFilters.classroom||s.classroom===timetableFilters.classroom));
  const activeRoom=timetableFilters.classroom?data.classrooms.find(r=>r.code===timetableFilters.classroom):null;
  const activePerson=timetableFilters.instructor?data.instructors.find(p=>staffName(p)===timetableFilters.instructor):null;
  const activeEntity=activeRoom||activePerson||null;
  if(!activeEntity)timetableStudio.paintMode=false;
  const selectedSession=timetableStudio.selectedKey?allPool.find(s=>sessionKey(s)===timetableStudio.selectedKey)||null:null;
  const roomList=data.classrooms.filter(r=>!timetableStudio.building||r.building===timetableStudio.building);
  const instList=data.instructors.filter(p=>!timetableStudio.department||p.department===timetableStudio.department);
  const courseList=data.courses.filter(courseIsEnabled);

  main.innerHTML=heading('Weekly timetable','Focus on a classroom, instructor, or course to inspect and edit its weekly schedule directly.')+
    `<section class="panel timetable-studio-bar"><div class="panel-content"><div class="studio-mode-row"><div class="studio-mode-tabs" role="tablist" aria-label="Timetable focus mode"><button type="button" class="${timetableStudio.mode==='classroom'&&!timetableStudio.showAllCampus?'is-active':''}" data-studio-mode="classroom">Classroom Timetable</button><button type="button" class="${timetableStudio.mode==='instructor'&&!timetableStudio.showAllCampus?'is-active':''}" data-studio-mode="instructor">Instructor Timetable</button><button type="button" class="${timetableStudio.mode==='course'&&!timetableStudio.showAllCampus?'is-active':''}" data-studio-mode="course">Course Timetable</button>${allPool.length>35?`<button type="button" class="${timetableStudio.showAllCampus?'is-active':''}" data-studio-mode="all">All-Campus</button>`:''}</div>${activeEntity?`<button type="button" id="studio-paint-btn" class="${timetableStudio.paintMode?'primary':''}">✎ Paint Availability${timetableStudio.paintMode?' (ON)':''}</button>`:''}</div>`+
    (timetableStudio.mode==='classroom'&&data.buildings.length>1?`<div class="studio-building-pills"><button type="button" class="chip ${!timetableStudio.building?'is-active':''}" data-studio-bldg="">All Buildings (${data.classrooms.length})</button>${data.buildings.map(b=>`<button type="button" class="chip ${timetableStudio.building===b.name?'is-active':''}" data-studio-bldg="${esc(b.name)}">${esc(b.name)}</button>`).join('')}</div>`:'')+
    (timetableStudio.mode==='instructor'&&data.departments.length>1?`<div class="studio-building-pills"><label style="min-width:210px">Department<select id="studio-dept-filter"><option value="">All departments (${data.instructors.length})</option>${data.departments.map(d=>`<option value="${esc(d.abbreviation)}" ${timetableStudio.department===d.abbreviation?'selected':''}>${esc(d.abbreviation)} · ${esc(d.name)}</option>`).join('')}</select></label></div>`:'')+
    `<div class="filter-bar studio-selectors"><div class="studio-stepper-wrap">${selectControl('timetable-classroom','Classroom',roomList.map(r=>[r.code,`${r.code} (${r.capacity} seats · ${r.building})`]),timetableFilters.classroom,'All classrooms')}${timetableStudio.mode==='classroom'&&roomList.length>1?'<div class="studio-step-btns"><button type="button" data-studio-step="-1" title="Previous classroom">◀</button><button type="button" data-studio-step="1" title="Next classroom">▶</button></div>':''}</div><div class="studio-stepper-wrap">${selectControl('timetable-instructor','Teaching staff',instList.map(p=>[staffName(p),`${staffName(p)} · ${p.department}`]),timetableFilters.instructor,'All teaching staff')}${timetableStudio.mode==='instructor'&&instList.length>1?'<div class="studio-step-btns"><button type="button" data-studio-step="-1" title="Previous instructor">◀</button><button type="button" data-studio-step="1" title="Next instructor">▶</button></div>':''}</div><div class="studio-stepper-wrap">${selectControl('timetable-course','Courses',courseList.map(c=>[c.code,c.code+' · '+c.name]),timetableFilters.course,'All enabled courses')}${timetableStudio.mode==='course'&&courseList.length>1?'<div class="studio-step-btns"><button type="button" data-studio-step="-1" title="Previous course">◀</button><button type="button" data-studio-step="1" title="Next course">▶</button></div>':''}</div></div></div></section>`+
    `<div class="timetable-summary"><span><b>${sessions.filter(isScheduled).length}</b> scheduled sessions</span><span><b>${sessions.filter(s=>!isScheduled(s)).length}</b> awaiting a time</span><label class="weekend-switch"><input id="show-weekends" type="checkbox" ${timetableView.weekends?'checked':''}> Show weekends</label><button id="clear-timetable-focus" type="button">Clear filters</button><button id="print-timetable">Print timetable</button></div>`+
    `<div class="timetable-studio-grid"><section class="panel"><div class="section-heading"><h2>${esc(activeRoom?activeRoom.code+' · Classroom Schedule':activePerson?staffName(activePerson)+' · Instructor Schedule':timetableFilters.course?timetableFilters.course+' · Course Schedule':'The teaching week')}</h2><small>${timetableStudio.paintMode?'Click any :40 slot to cycle Available → Preferred → Unavailable':'08:40–19:30 · click a block to edit or click an empty slot to assign'}</small></div>${weeklyCalendar(sessions.filter(isScheduled),{entity:activeEntity,card:s=>sessionCard(s,{hideClassroom:Boolean(activeRoom),hideInstructor:Boolean(activePerson),roomCapacity:activeRoom?.capacity||0}),weekends:timetableView.weekends,selectedSession,paintMode:timetableStudio.paintMode})}</section>${renderTimetableEditorPanel(allPool,activeRoom,activePerson,activeEntity)}</div>`+
    panel('Awaiting a time',(sessions.some(s=>!isScheduled(s))?`<p><button type="button" class="primary" data-open-fit-all>Find ways to fit unplaced sessions →</button></p>`:'')+(sessions.filter(s=>!isScheduled(s)).sort((a,b)=>compareRecords({code:a.course,name:data.courses[a.courseIndex].name},{code:b.course,name:data.courses[b.courseIndex].name},proposalSort.timetable||'code')).map(s=>`<div class="unscheduled-row"><div><strong>${esc(s.name)}</strong><small>${esc(s.instructor)} · ${esc(s.classroom||'No room')} · ${s.demand} students</small></div><div class="actions"><button type="button" class="tag" data-studio-pick="${esc(sessionKey(s))}">Place in studio</button><a class="tag" href="#courses/edit/${s.courseIndex}">Edit course →</a></div></div>`).join('')||'<p>All created sessions have an assigned time. Catalogue entries without sections are not scheduled offerings.</p>'),true);

  main.querySelector('#timetable-classroom').onchange=event=>{
    timetableFilters.classroom=event.target.value;
    if(event.target.value){timetableStudio.mode='classroom';timetableStudio.showAllCampus=false;timetableFilters.instructor='';timetableFilters.course='';}
    timetableStudio.selectedKey='';timetableStudio.targetSlot=null;render();
  };
  main.querySelector('#timetable-instructor').onchange=event=>{
    timetableFilters.instructor=event.target.value;
    if(event.target.value){timetableStudio.mode='instructor';timetableStudio.showAllCampus=false;timetableFilters.classroom='';timetableFilters.course='';}
    timetableStudio.selectedKey='';timetableStudio.targetSlot=null;render();
  };
  main.querySelector('#timetable-course').onchange=event=>{
    timetableFilters.course=event.target.value;
    if(event.target.value){timetableStudio.mode='course';timetableStudio.showAllCampus=false;timetableFilters.classroom='';timetableFilters.instructor='';}
    timetableStudio.selectedKey='';timetableStudio.targetSlot=null;render();
  };
  main.querySelector('#show-weekends').onchange=event=>{timetableView.weekends=event.target.checked;render();};
  main.querySelector('#print-timetable').onclick=()=>window.print();
  main.querySelector('#clear-timetable-focus').onclick=()=>{
    timetableFilters={course:'',instructor:'',classroom:''};
    timetableStudio.showAllCampus=true;timetableStudio.selectedKey='';timetableStudio.targetSlot=null;timetableStudio.paintMode=false;render();
  };
  main.querySelector('#studio-dept-filter')?.addEventListener('change',e=>{
    timetableStudio.department=e.target.value;
    const match=data.instructors.filter(p=>!timetableStudio.department||p.department===timetableStudio.department);
    if(match.length)timetableFilters.instructor=staffName(match[0]);
    render();
  });
  main.querySelector('#studio-paint-btn')?.addEventListener('click',()=>{
    timetableStudio.paintMode=!timetableStudio.paintMode;
    timetableStudio.targetSlot=null;
    render();
  });
  main.querySelectorAll('[data-studio-mode]').forEach(btn=>btn.onclick=()=>{
    const m=btn.dataset.studioMode;
    timetableStudio.selectedKey='';timetableStudio.targetSlot=null;timetableStudio.paintMode=false;
    if(m==='all'){timetableStudio.showAllCampus=true;timetableFilters={course:'',instructor:'',classroom:''};render();return;}
    timetableStudio.showAllCampus=false;timetableStudio.mode=m;timetableFilters={course:'',instructor:'',classroom:''};
    if(m==='classroom'&&roomList.length)timetableFilters.classroom=(roomList.find(r=>allPool.some(s=>s.classroom===r.code))||roomList[0]).code;
    if(m==='instructor'&&instList.length)timetableFilters.instructor=staffName(instList.find(p=>allPool.some(s=>s.instructor===staffName(p)))||instList[0]);
    if(m==='course'&&courseList.length)timetableFilters.course=(courseList.find(c=>[...c.sections,...c.labs].some(isScheduled))||courseList[0]).code;
    render();
  });
  main.querySelectorAll('[data-studio-bldg]').forEach(btn=>btn.onclick=()=>{
    timetableStudio.building=btn.dataset.studioBldg;
    const rooms=data.classrooms.filter(r=>!timetableStudio.building||r.building===timetableStudio.building);
    if(rooms.length){timetableFilters.classroom=(rooms.find(r=>allPool.some(s=>s.classroom===r.code))||rooms[0]).code;timetableFilters.instructor='';timetableFilters.course='';}
    render();
  });
  main.querySelectorAll('[data-studio-step]').forEach(btn=>btn.onclick=()=>{
    const dir=Number(btn.dataset.studioStep);
    if(timetableStudio.mode==='classroom'&&roomList.length){
      const i=Math.max(0,roomList.findIndex(r=>r.code===timetableFilters.classroom));
      timetableFilters.classroom=roomList[(i+dir+roomList.length)%roomList.length].code;
    }else if(timetableStudio.mode==='instructor'&&instList.length){
      const i=Math.max(0,instList.findIndex(p=>staffName(p)===timetableFilters.instructor));
      timetableFilters.instructor=staffName(instList[(i+dir+instList.length)%instList.length]);
    }else if(timetableStudio.mode==='course'&&courseList.length){
      const i=Math.max(0,courseList.findIndex(c=>c.code===timetableFilters.course));
      timetableFilters.course=courseList[(i+dir+courseList.length)%courseList.length].code;
    }
    timetableStudio.selectedKey='';timetableStudio.targetSlot=null;render();
  });
  main.querySelectorAll('[data-session-key]').forEach(card=>card.onclick=e=>{
    e.preventDefault();
    timetableStudio.selectedKey=card.dataset.sessionKey;
    timetableStudio.targetSlot=null;
    timetableStudio.paintMode=false;
    render();
  });
  main.querySelectorAll('[data-studio-pick]').forEach(btn=>btn.onclick=()=>{
    timetableStudio.selectedKey=btn.dataset.studioPick;
    timetableStudio.targetSlot=null;
    render();
  });
  main.querySelector('[data-studio-deselect]')?.addEventListener('click',()=>{timetableStudio.selectedKey='';render();});
  main.querySelector('[data-studio-clear-slot]')?.addEventListener('click',()=>{timetableStudio.targetSlot=null;render();});
  main.querySelector('[data-studio-unplace]')?.addEventListener('click',()=>{
    if(!selectedSession)return;
    if(!studioCommit(selectedSession,workspace=>{
      const rec=sessionRecord(workspace,selectedSession);
      rec.blocks=teachingBlockCount(rec.start,rec.end)||rec.blocks||1;
      Object.assign(rec,{day:'',start:'',end:''});
      // An additional meeting is either fully placed or fully empty, room included.
      if(selectedSession.meetingIndex)rec.classroom='';
    }))return;
    const saved=persist();timetableStudio.selectedKey='';render();
    if(saved)notify(`Unplaced ${sessionLabel(selectedSession)}. Undo is available.`);
  });
  main.querySelector('#studio-edit-form')?.addEventListener('submit',e=>{
    e.preventDefault();
    if(!selectedSession)return;
    const fd=new FormData(e.target);
    const [start,end]=String(fd.get('slot')||'').split('|');
    const day=String(fd.get('day')||'');
    const classroom=String(fd.get('classroom')||'');
    const instructor=String(fd.get('instructor')||'');
    const fixedTime=fd.has('fixedTime');
    if(!start||!end||!day){notify('Choose a day and a time slot.');return;}
    if(!studioCommit(selectedSession,workspace=>{
      const rec=sessionRecord(workspace,selectedSession);
      Object.assign(rec,{day,start,end,classroom,fixedTime,blocks:teachingBlockCount(start,end)||rec.blocks});
      if(!selectedSession.meetingIndex){rec.instructor=instructor;}
      else{
        const parent=sessionRecord(workspace,{...selectedSession,meetingIndex:0});
        if(parent)parent.instructor=instructor;
      }
    }))return;
    const saved=persist();render();
    if(saved)notify(`Saved ${sessionLabel(selectedSession)} → ${day.slice(0,3)} ${start}–${end}${classroom?' · '+classroom:''}.`);
  });
  main.querySelector('#studio-place-slot-form')?.addEventListener('submit',e=>{
    e.preventDefault();
    if(!timetableStudio.targetSlot)return;
    const key=new FormData(e.target).get('sessionKey');
    const target=allPool.find(s=>sessionKey(s)===key);
    if(!target)return;
    const dur=unplacedMeetingDuration(target);
    const {day,start}=timetableStudio.targetSlot;
    const end=clock(minutes(start)+dur);
    if(!studioCommit(target,workspace=>{
      const rec=sessionRecord(workspace,target);
      rec.day=day;rec.start=start;rec.end=end;
      if(activeRoom)rec.classroom=activeRoom.code;
      if(activePerson&&!target.meetingIndex)rec.instructor=staffName(activePerson);
    }))return;
    const saved=persist();timetableStudio.targetSlot=null;timetableStudio.selectedKey=sessionKey(target);render();
    if(saved)notify(`Placed ${sessionLabel(target)} on ${day} ${start}–${end}.`);
  });
  main.querySelectorAll('.proposal-empty-slot').forEach(slot=>slot.onclick=()=>{
    const day=slot.dataset.slotDay,start=slot.dataset.slotStart,hour=Number(slot.dataset.slotHour);
    if(timetableStudio.paintMode&&activeEntity){
      const dayIndex=days.map(d=>d.toUpperCase()).indexOf(day);
      if(dayIndex<0||Number.isNaN(hour))return;
      checkpoint();
      const states=['Available','Preferred','Unavailable'];
      activeEntity.availability||={};
      const k=`${dayIndex}-${hour}`;
      activeEntity.availability[k]=states[(states.indexOf(activeEntity.availability[k]||'Available')+1)%3];
      const saved=persist();render();
      if(saved)notify(`${day.slice(0,3)} ${start}: ${activeEntity.availability[k]}`);
      return;
    }
    if(selectedSession&&slot.classList.contains('slot-drop-ok')){
      const dur=isScheduled(selectedSession)?(minutes(selectedSession.end)-minutes(selectedSession.start)):unplacedMeetingDuration(selectedSession);
      const end=clock(minutes(start)+dur);
      if(!studioCommit(selectedSession,workspace=>Object.assign(sessionRecord(workspace,selectedSession),{day,start,end})))return;
      const saved=persist();render();
      if(saved)notify(`Moved ${sessionLabel(selectedSession)} to ${day.slice(0,3)} ${start}–${end}.`);
      return;
    }
    if(!selectedSession&&!slot.querySelector('small:not(.slot-pref-tag)')){
      timetableStudio.targetSlot={day,start};render();
    }
  });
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

const originalPlanningPage=planningPage;
planningPage=function(){
  const route=currentRoute();
  if(route==='planning/counterfactual'){counterfactualPage();return;}
  if(route==='planning/session'){
    originalPlanningPage();
    main.querySelector('.page-heading')?.insertAdjacentHTML('afterend',planningSubnav('session'));
    return;
  }
  scheduleReviewPage();
};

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
  if(event.target.closest('[data-generate-schedule]')){generateScheduleCandidate();return;}
  if(event.target.closest('[data-repair-schedule]')){
    scheduleSettings.stage='repair';
    generateScheduleCandidate();
    return;
  }
  const disruptionFilterBtn=event.target.closest('[data-disruption-filter]');
  if(disruptionFilterBtn){
    scheduleSettings.disruptionFilter=disruptionFilterBtn.dataset.disruptionFilter;
    render();
    return;
  }
  if(event.target.closest('[data-fit-all-schedule]')){
    if(currentRoute()!=='exam-allocation'){generateFitAllCandidate();return;}
  }
  if(event.target.closest('[data-compare-fit-ways]')){
    computeFitWaysComparison(scheduleSettings.stage,scheduleSettings.seatWeight);
    render();
    return;
  }
  const previewWayBtn=event.target.closest('[data-preview-fit-way]');
  if(previewWayBtn){
    const idx=Number(previewWayBtn.dataset.previewFitWay);
    const chosen=fitWaysComparison?.options?.[idx];
    if(chosen){
      scheduleReview=chosen.review;
      if(currentRoute()!=='planning')location.hash='planning';
      render();
      main.querySelector('#schedule-changes')?.focus();
    }
    return;
  }
  const quickRelaxBtn=event.target.closest('[data-quick-relax]');
  if(quickRelaxBtn){
    const key=quickRelaxBtn.dataset.quickRelax;
    scheduleSettings.relax||={};
    Object.keys(RELAX_OPTION_LABELS).forEach(k=>{scheduleSettings.relax[k]=(k===key);});
    generateScheduleCandidate();
    return;
  }
  const inspectBtn=event.target.closest('[data-inspect-session]');
  if(inspectBtn){
    inspectedWorkspaceSession=inspectBtn.dataset.inspectSession;
    render();
    document.querySelector('#workspace-inspect-section')?.focus();
    return;
  }
  if(event.target.closest('[data-open-fit-all]')){
    location.hash='planning';
    render();
    const sharedFit=main.querySelector('button');
    const sharedRedirect=[...main.querySelectorAll('button')].find(b=>b.textContent.includes('Fit all shared sessions'));
    if(sharedRedirect){sharedRedirect.click();return;}
    generateFitAllCandidate();
    return;
  }
  if(event.target.closest('[data-apply-schedule-review]')){applyScheduleReview();return;}
  if(event.target.closest('[data-discard-schedule-review]')){scheduleReview=null;render();return;}
  if(event.target.closest('[data-export-uni-csv]')){exportUniversitySpreadsheetCsv();return;}
  if(event.target.closest('[data-export-dept-csv]')){exportDepartmentIntakeCsv();return;}
  if(event.target.closest('[data-export-schedule-csv]')){exportScheduleCsv();return;}
  const pinBtn=event.target.closest('[data-pin-session]');
  if(pinBtn){
    const session=allSessions().find(s=>sessionKey(s)===pinBtn.dataset.pinSession);
    if(!session)return;
    const record=sessionRecord(data,session);
    checkpoint();record.fixedTime=record.fixedTime!==true;scheduleReview=null;
    const saved=persist();render();
    if(saved)notify(record.fixedTime?'Meeting time fixed.':'Meeting time unlocked.');
    return;
  }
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
  if(event.target.matches('#workspace-inspect-section')){
    inspectedWorkspaceSession=event.target.value;
    render();
    document.querySelector('#workspace-inspect-section')?.focus();
    return;
  }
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
