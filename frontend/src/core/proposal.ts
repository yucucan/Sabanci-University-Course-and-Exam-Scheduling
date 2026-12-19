/* Defterdar proposal experience. UI state is separate from saved academic records. */
import { STORAGE_KEY, clone, courseIsEnabled, data, days, f, foldSearch, main, notify, persist, render, schemas, setData, validate } from './app.ts';
import { allSessions, checkpoint, clock, compareRecords, configuredTeachingStarts, isScheduled, minutes, sessionLabel, sessionType, teachingBlockCount, usesSabanciBlocks, validateImport, validateTeachingPlacement } from './workspace.ts';
import { layoutEvents, planningView, roomWindow, scheduledSessions, sessionKey, slotOccupancy, timeBounds } from './occupancy.ts';
import { leadConflictsChecked, scheduleIssues, staffName, staffWindow } from './staff.ts';
import { intakeColumns, intakeRegisterModel, normalizePlanningData, planningStages } from './planning.ts';
import { buildFastPlacementIndex, issueIdentity, probeSessionSlotFast, setScheduleReview, unplacedMeetingDuration } from './schedule-review.ts';
import { exportDepartmentIntakeCsv, exportScheduleCsv, exportUniversitySpreadsheetCsv, openSpreadsheetModal } from './spreadsheet-io.ts';
import { examIsAssigned } from './exams.ts';
import type { Course, Workspace } from '../../../shared/workspace';
import type { Issue } from '../IssueCard.tsx';
import { num, t, tDay } from '../i18n.ts';
import type { FormRecord } from './app.ts';
import type { Session } from './workspace.ts';
import type { Relax } from './schedule-review.ts';
import type { MessageKey } from '../i18n.ts';
import { expose } from './expose.ts';

// Upgrade the earlier full-catalogue example once at load; explicit imports remain unrestricted.
function trimEarlierCatalogue(workspace: Workspace): Workspace | null{
  if(!Array.isArray(workspace.courses)||workspace.courses.length<=40)return null;
  const selected=new Set((window.SABANCI_CATALOG||[]).map(course=>course.code));
  const storedCodes=new Set(workspace.courses.map(course=>course.code));
  if(![...selected].every(code=>storedCodes.has(code))||!['ME480','ME481','CS408','CS301'].every(code=>storedCodes.has(code)))return null;
  if(Array.isArray(workspace.exams)&&workspace.exams.some(exam=>!selected.has(exam?.course)))return null;
  const next=clone(workspace);
  next.courses=next.courses.filter(course=>selected.has(course.code));
  const elements=new Set(next.courses.flatMap(course=>[course.code,...course.sections.map(s=>s.name),...course.labs.map(s=>s.name)]));
  const retained=(values: unknown)=>typeof values==='string'&&values.split(',').every(value=>elements.has(value.trim()));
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
      setData(introCatalogue);
      if(persist())try{localStorage.setItem(INTRO_CATALOGUE_REVISION,'done');}catch(_){}
    }catch(_){
      // Preserve the earlier saved workspace when a backup cannot be written.
      notify('The catalogue backup could not be saved. Your existing catalogue is still open.');
    }
  }else{
    try{localStorage.setItem(INTRO_CATALOGUE_REVISION,'done');}catch(_){}
  }
}

schemas.courses.find(s=>s.key==='patterns')!.optional=true;
schemas.courses.push({...f('catalogEcts','courses.catalogueEcts','number'),optional:true,step:'any'});
intakeColumns.splice(3,0,['courses.catalogueEcts',c=>c.catalogEcts]);
const timetableView={weekends:false};
let timetableFilters={course:'',instructor:'',classroom:''};

function resetViewFilters(page: string){
  if(page==='timetable')timetableFilters={course:'',instructor:'',classroom:''};
  if(page==='planning')planningView.requiredType='';
  // The list pages' filters are React's (frontend/src/viewState.ts).
  window.dispatchEvent(new CustomEvent('defterdar-reset-view',{detail:page}));
}
function currentRoute(): string{return (location.hash.slice(1)||'dashboard');}

// The courses that pass the Courses list's filters (frontend/src/courses/view.ts): search, subject,
// open status, In schedule and the capacity range.
/** The Courses list's filters and order (frontend/src/courses/view.ts). */
interface CourseFilters { query?: string; department?: string; status?: string; scheduleStatus?: string; min?: string | number; max?: string | number; sort?: string }
function filteredCourseIndices(view: CourseFilters={}){
  const courseView={query:'',department:'',status:'',scheduleStatus:'',min:'',max:'',...view};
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
// chosen order (`view.sort`), the table's columns, and the faculty intake register for the same
// courses.
const courseListColumns=['code','name','scheduleStatus','department','catalogEcts','credits','openStatus','patterns','capacity','plannedSections'];
function courseListModel(view: CourseFilters={}){
  const sort=view.sort||'code',matches=filteredCourseIndices(view);
  const columns=courseListColumns.map(key=>({key,label:key==='scheduleStatus'?'rules.inSchedule':schemas.courses.find(spec=>spec.key===key)!.label}));
  const rows=matches.map(index=>data.courses[index]).sort((a,b)=>compareRecords(a,b,sort)).map(course=>{
    const index=data.courses.indexOf(course);
    return {index,code:course.code,name:course.name,sections:course.sections.length,enabled:courseIsEnabled(course),
      cells:Object.fromEntries(courseListColumns.map(key=>[key,(course as FormRecord)[key]??'']))};
  });
  return {
    total:data.courses.length,sort,columns,rows,
    departments:data.departments.map(d=>({value:d.abbreviation,label:d.abbreviation+' · '+d.name})),
    register:intakeRegisterModel(matches)
  };
}

const timetableStudio={mode:'classroom' as 'classroom' | 'instructor' | 'course',building:'',department:'',selectedKey:'',paintMode:false,
  targetSlot:null as {day: string, start: string} | null,showAllCampus:false};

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
function studioCommit(session: Pick<Session, 'kind' | 'courseIndex' | 'sessionIndex'>, mutate: (workspace: Workspace) => void): boolean{
  const kind=session.kind==='Lab'?'labs':'sections';
  const hardBefore=new Set(scheduleIssues().filter(i=>i.severity==='error').map(issueIdentity));
  const live=data;
  let problem='',added: Issue[]=[];
  setData(clone(live));
  try{
    mutate(data);
    const record=data.courses[session.courseIndex]?.[kind]?.[session.sessionIndex];
    problem=record?(validate(record,kind,session.sessionIndex,session.courseIndex)||validateTeachingPlacement(record,kind)):'The session no longer exists.';
    if(!problem){
      added=scheduleIssues().filter(i=>i.severity==='error'&&!hardBefore.has(issueIdentity(i)));
      const closed=added.find(i=>i.title==='Meeting outside configured teaching hours');
      if(closed)problem=closed.description;
    }
  }finally{setData(live);}
  if(problem){notify('Not saved: '+problem);return false;}
  if(added.length&&!confirm(`This change adds ${added.length} hard conflict${added.length===1?'':'s'}, for example ${added[0].title}: ${added[0].description}\n\nSave it anyway?`))return false;
  checkpoint();
  mutate(data);
  return true;
}
function studioSlotDropMap(selectedSession: Session | null, displayedDays: string[], slots: number[], availabilityOffset?: number){
  const map=new Map<string, string>();
  if(!selectedSession)return map;
  const dur=isScheduled(selectedSession)?(minutes(selectedSession.end)-minutes(selectedSession.start)):unplacedMeetingDuration(selectedSession);
  const selfKey=sessionKey(selectedSession);
  const room=data.classrooms.find(r=>r.code===selectedSession.classroom);
  const inst=data.instructors.find(p=>staffName(p)===selectedSession.instructor);
  const configured=usesSabanciBlocks()?configuredTeachingStarts():null;
  const index=buildFastPlacementIndex(allSessions());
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
function sessionCardModel(s: Session,{hideClassroom=false,hideInstructor=false,roomCapacity=0}={}){
  const line1=hideClassroom
    ?t('timetable.seatsCount',{n:`${s.demand}${roomCapacity?'/'+roomCapacity:''}`})+(!hideInstructor&&s.instructor?' · '+s.instructor:'')
    :`${s.classroom||'No room'} · ${s.demand} students`;
  return {
    key:sessionKey(s),lab:s.kind==='Lab',selected:timetableStudio.selectedKey===sessionKey(s),
    time:`${s.start} – ${s.end}${s.kind==='Lab'?' · '+sessionType(s):''}`,
    label:sessionLabel(s),course:data.courses[s.courseIndex].name,line1,
    line2:(hideClassroom||hideInstructor)?'':(s.instructor||'Unassigned'),href:`#courses/edit/${s.courseIndex}`
  };
}

// The geometry of a weekly calendar: days, :40 teaching slots (closed, preferred, or a drop target
// for the selected session), unavailable hours of the focused room or person, and laid-out sessions.
interface CalendarOptions {
  entity?: {availability?: Record<string, string>} | null;
  weekends?: boolean;
  selectedSession?: Session | null;
  paintMode?: boolean;
}
function calendarModel(sessions: Session[],{entity=null,weekends=true,selectedSession=null,paintMode=false}: CalendarOptions={}){
  const displayedDays=weekends||sessions.some(s=>['SATURDAY','SUNDAY'].includes(s.day))?days:days.slice(0,5);
  const bounds=timeBounds(sessions),slots: number[]=[],availabilityOffset=usesSabanciBlocks()?40:0;
  for(let time=bounds.start;time<bounds.end;time+=60)slots.push(time);
  const rowHeight=64,height=(bounds.end-bounds.start)/60*rowHeight,y=(time: number)=>(time-bounds.start)/60*rowHeight;
  const configured=availabilityOffset?configuredTeachingStarts():null;
  const dropMap=selectedSession&&!paintMode?studioSlotDropMap(selectedSession,displayedDays,slots,availabilityOffset):null;
  const order=(a: Session,b: Session)=>compareRecords({code:a.course,name:data.courses[a.courseIndex].name},{code:b.course,name:data.courses[b.courseIndex].name},'code');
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
            top:y(time),height:Math.min(60,bounds.end-time)/60*rowHeight,label:t(closed?'timetable.closedToTeachingSlot':'timetable.teachingSlot',{day:tDay(day),time:clock(time)})};
        }),
        unavailable:entity?Object.entries(entity.availability||{}).filter(([key,value])=>value==='Unavailable'&&Number(key.split('-')[0])===dayIndex).flatMap(([key])=>{
          const start=Number(key.split('-')[1])*60+availabilityOffset,top=Math.max(bounds.start,start),end=Math.min(bounds.end,start+(availabilityOffset?50:60));
          return end>top?[{key,top:y(top),height:(end-top)/60*rowHeight}]:[];
        }):[],
        events:layoutEvents(sessions.filter(s=>s.day===upper).sort(order)).map(({session,lane,columns})=>({
          session,lane,columns,top:y(minutes(session.start)),height:(minutes(session.end)-minutes(session.start))/60*rowHeight
        }))
      };
    })
  };
}

const scheduleSettings={stage:'initial',seatWeight:70,surgePercent:0,capacityDay:'',capacitySlot:'',disruptionFilter:'',
  relax:{splitOversizedSections:false,unlockFixedTimes:false,softRulesAndCohorts:false,relaxTravelAndGap:false,allowRoomOverflow:false,ignoreUnavailability:false} as Required<Relax>};

function computeScheduleMetrics(precomputedIssues: Issue[] | null=null){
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


// The Overview (#dashboard) is drawn by React (frontend/src/overview). This is
// its model: the headline numbers, a weekday room-load grid, the KPI cards, the first schedule
// findings, the planning cycle, and notices about earlier workspaces kept in this browser.
const OVERVIEW_DAYS=[['MONDAY','Mon'],['TUESDAY','Tue'],['WEDNESDAY','Wed'],['THURSDAY','Thu'],['FRIDAY','Fri']];
const OVERVIEW_SLOTS=[['08:40','10:30'],['10:40','12:30'],['13:40','15:30'],['15:40','17:30']];
const WORKSPACE_BACKUPS: {suffix: string, id: string, filename: string, title: MessageKey, button: MessageKey}[]=[
  {suffix:'-before-intro-catalogue',id:'download-catalogue-backup',filename:'defterdar-before-intro-catalogue.json',
    title:'courses.yourCatalogueWasReducedTo',button:'courses.downloadEarlierCatalogueBackup'},
  {suffix:'-before-fall2026',id:'download-demo-backup',filename:'defterdar-before-fall2026.json',
    title:'courses.theDemonstrationWorkspaceWasReplaced',button:'courses.downloadEarlierWorkspace'}
];
/** A KPI card of the Overview: its label, figure, link and note. */
interface OverviewStat {label: MessageKey, value: string | number, href: string, note: string, pct?: number, tone: string}
const LEGACY_WORKSPACE_KEY='kitai-static-demo-v1';
const storedItem=(key: string)=>{try{return localStorage.getItem(key);}catch(_){return null;}};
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
  const pct=(part: number,whole: number)=>whole?Math.round(part/whole*100):0;
  return {
    sessions:sessions.length,scheduled:scheduled.length,rooms:data.classrooms.length,seats,
    exams:data.exams.length,allocatedExams:data.exams.filter(examIsAssigned).length,
    load:{days:OVERVIEW_DAYS.map(([,short])=>short),rows,peak},
    stats:([
      {label:'overview.activeCourses',value:enabledCourses+' / '+data.courses.length,href:'courses',note:t('overview.teachingSessionsCount',{n:num(sessions.length)}),pct:pct(enabledCourses,data.courses.length),tone:''},
      {label:'overview.bookedSeatFill',value:m.seatFillPct+'%',href:'planning/counterfactual',note:t('overview.unusedSeatHoursCount',{n:num(m.wastedSeatHours)}),pct:Math.min(100,Math.max(0,m.seatFillPct)),tone:'is-emerald'},
      {label:'overview.classroomsLabs',value:data.classrooms.length,href:'classrooms',note:t('overview.seatsInAll',{n:num(seats)}),tone:''},
      {label:'common.scheduleChecks',value:issues.length,href:'issues',note:m.hardErrors?(m.hardErrors===1?t('overview.oneHardConflict'):t('overview.hardConflictsCount',{n:num(m.hardErrors)})):t('overview.noHardConflicts'),
        tone:m.hardErrors?'is-crimson':'is-emerald'}
    ] satisfies OverviewStat[]) as OverviewStat[],
    checks:{total:issues.length,unplaced:m.unplacedSessions,hardErrors:m.hardErrors,top:issues.slice(0,5).map((issue,key)=>({...issue,key}))},
    stages:planningStages.map(([title,owner,text])=>({title,owner,text})),
    legacyWorkspace:Boolean(storedItem(LEGACY_WORKSPACE_KEY)),
    backups:WORKSPACE_BACKUPS.filter(b=>storedItem(STORAGE_KEY+b.suffix))
  };
}
// The workspace an older version of this page kept in this browser, after confirmation (Undo restores).
function restoreLegacyWorkspace(){
  const legacy=storedItem(LEGACY_WORKSPACE_KEY);if(!legacy)return;
  try{const restored=validateImport(JSON.parse(legacy));if(!confirm('Restore the earlier browser workspace here? Use Undo to recover the current workspace.'))return;checkpoint();setData(restored);const saved=persist();render();if(saved)notify('Earlier workspace restored. Undo is available.');}catch(error){notify('Earlier data could not be restored: '+(error as Error).message);}
}
function downloadWorkspaceBackup(suffix: string){
  const backup=storedItem(STORAGE_KEY+suffix),entry=WORKSPACE_BACKUPS.find(b=>b.suffix===suffix);if(!backup||!entry)return;
  const url=URL.createObjectURL(new Blob([backup],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=entry.filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function loadPresentationExample(skipConfirm=false){
  if(typeof window.sharedSemesterName==='function'&&window.sharedSemesterName()){
    notify('The practice scenario replaces the whole workspace. Switch to the local browser workspace first.');return;
  }
  if(!skipConfirm&&!confirm('Load the illustrative manual-scheduling conflict scenario? This populates room overflows, wasted hall capacity, an unreachable building transition, a same-term cohort clash, and an unplaced high-capacity section. Undo restores your current workspace.'))return;
  // The scenario is written for the demonstration catalogue (IE311, DEMO-102, …), not the Fall 2026 data.
  checkpoint();setData(clone(window.SABANCI_DEMO_DATA||window.EXAMPLE_DATA));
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
  setScheduleReview(null);
  const saved=persist();
  if(!['planning','issues','timetable','occupancy'].includes(currentRoute().split('/')[0]))location.hash='planning';
  render();
  if(saved)notify('Conflict scenario loaded. Generate candidate placements in Schedule review.');
}

document.addEventListener('click',event=>{
  const target=event.target as Element | null;
  if(!target?.closest)return;
  if(target.closest('[data-trigger-demo-scenario]')){loadPresentationExample();return;}
  if(target.closest('#spreadsheets-btn,[data-open-spreadsheets]')){openSpreadsheetModal();return;}
  if(target.closest('[data-export-uni-csv]')){exportUniversitySpreadsheetCsv();return;}
  if(target.closest('[data-export-dept-csv]')){exportDepartmentIntakeCsv();return;}
  if(target.closest('[data-export-schedule-csv]')){exportScheduleCsv();return;}
  const courseSwitch=target.closest<HTMLElement>('[data-course-schedule]');
  if(courseSwitch){
    const index=Number(courseSwitch.dataset.courseSchedule),course=data.courses[index];if(!course)return;
    checkpoint();course.scheduleStatus=courseIsEnabled(course)?'Off':'On';
    const saved=persist();render();
    const replacement=main.querySelector<HTMLElement>(`[data-course-schedule="${index}"]`);if(replacement&&!replacement.closest('tr')?.hidden)replacement.focus({preventScroll:true});
    notify(saved?`${course.code} is ${course.scheduleStatus} for this semester’s schedule. Assignments are kept.`:'Change is in memory only. Export data to keep it.');
  }
  const nav=target.closest<HTMLAnchorElement>('#sidebar nav a');
  if(nav){
    event.preventDefault();const page=nav.hash.slice(1);resetViewFilters(page);
    if(location.hash!==nav.hash)location.hash=nav.hash;else render();
  }
});

render();


function setTimetableFilters(value: typeof timetableFilters) {
  timetableFilters = value;
  return value;
}

export { trimEarlierCatalogue, INTRO_CATALOGUE_REVISION, introMigrationPending, timetableView, timetableFilters, resetViewFilters, currentRoute, filteredCourseIndices, courseListColumns, courseListModel, timetableStudio, studioBrowserAutoFocus, studioCommit, studioSlotDropMap, sessionCardModel, calendarModel, scheduleSettings, computeScheduleMetrics, OVERVIEW_DAYS, OVERVIEW_SLOTS, WORKSPACE_BACKUPS, LEGACY_WORKSPACE_KEY, storedItem, overviewModel, restoreLegacyWorkspace, downloadWorkspaceBackup, loadPresentationExample, setTimetableFilters };
// For the scripts and checks that still read these as globals.
expose({ trimEarlierCatalogue, INTRO_CATALOGUE_REVISION, timetableView, resetViewFilters, currentRoute, filteredCourseIndices, courseListColumns, courseListModel, timetableStudio, studioBrowserAutoFocus, studioCommit, studioSlotDropMap, sessionCardModel, calendarModel, scheduleSettings, computeScheduleMetrics, OVERVIEW_DAYS, OVERVIEW_SLOTS, WORKSPACE_BACKUPS, LEGACY_WORKSPACE_KEY, storedItem, overviewModel, restoreLegacyWorkspace, downloadWorkspaceBackup, loadPresentationExample, setTimetableFilters }, {
  introMigrationPending: [() => introMigrationPending, (value) => { introMigrationPending = value; }],
  timetableFilters: [() => timetableFilters, (value) => { timetableFilters = value; }],
});
