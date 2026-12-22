/* Additional workspace screens. All records remain local to this browser. */
import type { BlockPolicy, Classroom, Course, Lab, RecordKey, Section, TableKey, Workspace } from '../../../shared/workspace';
import type { Issue } from '../IssueCard.tsx';
import { activeEdit, clone, courseIsEnabled, data, days, dialog, foldSearch, main, notify, options, persist, readFormFields, render, rowsFor, schemas, setData, titles, validate, workspaceHooks } from './app.ts';
import type { FormRecord } from './app.ts';
import { english, getLang, t, type MessageKey } from '../i18n.ts';

// A field's name inside a sentence ("Choose an existing department."), lowercased the language's way.
const lowerLabel = (label: MessageKey): string => t(label).toLocaleLowerCase(getLang());
import { asked } from './confirm.ts';
import { expose } from './expose.ts';
import { later } from './late.ts';

/** One meeting of a section or lab as the timetable and the checks see it: the record (and, for a
 * second meeting, that meeting's day, times and room) with the course and its place in the data. */
export interface Session extends Omit<Section & Partial<Lab>, 'day' | 'start' | 'end'> {
  /** Upper-case day name, or '' when the meeting is not placed. */
  day: string;
  start: string;
  end: string;
  kind: 'Section' | 'Lab';
  course: string;
  courseIndex: number;
  sessionIndex: number;
  /** 1 for the second meeting, and so on; absent for the record's first meeting. */
  meetingIndex?: number;
}
/** Anything with a day and times (a session, a meeting, a time block). */
export interface Timed { day?: string; start?: string; end?: string }
/** A schedule finding; a few name only the course they concern. */
export type WorkspaceIssue = Issue;

const undoHistory: Workspace[] = [];
const undoButton = document.querySelector<HTMLButtonElement>('#undo')!;
function checkpoint() {
  if(workspaceHooks.checkpoint)return workspaceHooks.checkpoint();
  checkpointLocally();
}
function checkpointLocally() {
  undoHistory.push(clone(data));
  if (undoHistory.length > 20) undoHistory.shift();
  undoButton.disabled = false;
}
undoButton.onclick = () => {
  if (!undoHistory.length) return;
  setData(undoHistory.pop()!);
  const saved = persist();
  dialog.close();
  undoButton.disabled = !undoHistory.length;
  render();
  if(saved)notify(t('notice.previousChangeRestored'));
};

// Follow text references when their source record is renamed.
/** A place that names a record by text: `record[prop]` holds its `toProp` (or, with `member`, lists
 * it; with `token`, names it among comma-separated names). */
interface ReferenceLink { record: FormRecord; prop: string; toProp: string; member?: string; token?: string }
function referenceLinks(key: RecordKey, record: FormRecord, parent?: number): ReferenceLink[] {
  const assignments = data.courses.flatMap(c => [...c.sections, ...c.labs]);
  const rules: [FormRecord, string][] = [...data.standardRules.map((r): [FormRecord, string] => [r, 'elements']), ...data.orderRules.flatMap((r): [FormRecord, string][] => [[r,'before'],[r,'after']])];
  const links: ReferenceLink[] = [];
  const add = (rows: FormRecord[], prop: string, from: unknown, toProp: string) => rows.forEach(r => {
    if (r[prop] === from) links.push({record:r,prop,toProp});
  });
  if (key === 'campuses') {
    add([...data.buildings,...data.classrooms], 'campus', record.name, 'name');
    add([...data.campusTravel,...data.campusBuildingTravel], 'from', record.name, 'name');
    add(data.campusTravel, 'to', record.name, 'name');
  }
  if (key === 'buildings') {
    add([...data.classrooms,...data.buildingScores], 'building', record.name, 'name');
    add(data.buildingTravel, 'from', record.name, 'name');
    add([...data.buildingTravel,...data.campusBuildingTravel], 'to', record.name, 'name');
  }
  if (key === 'faculties') add([...data.departments,...data.instructors], 'faculty', record.name, 'name');
  if (key === 'departments') add([...data.instructors,...data.courses,...data.buildingScores,...data.courses.flatMap(c=>c.distributions)], 'department', record.abbreviation, 'abbreviation');
  if (key === 'classroomTypes') {
    add(data.classrooms, 'type', record.name, 'name');
    add(data.instructors,'accessRoomType',record.name,'name');
    add(data.exams||[], 'preferredClassroomType', record.name, 'name');
  }
  if (key === 'instructors') {
    add(assignments, 'instructor', record.name+' '+record.surname, 'fullName');
    add(assignments, 'teachingAssistant', record.email, 'email');
    add(assignments, 'learningAssistant', record.email, 'email');
    add(data.exams||[], 'invigilator', record.email, 'email');
    add((data.exams||[]).flatMap(e=>e.roomDetails||[]),'staff',record.email,'email');
    for(const rule of [...(data.hardConstraints||[]),...(data.softConstraints||[])]){
      if(Array.isArray(rule.staffEmails)&&rule.staffEmails.includes(record.email)){
        links.push({record:rule,prop:'staffEmails',member:record.email,toProp:'email'});
      }
    }
  }
  if (key === 'classrooms') {
    add(assignments.flatMap(session=>[session,...(session.additionalMeetings||[])]), 'classroom', record.code, 'code');
    add(data.exams||[], 'classroom', record.code, 'code');
    add((data.exams||[]).flatMap(e=>e.roomDetails||[]),'room',record.code,'code');
    for(const exam of data.exams||[])if(exam.extraRooms?.includes(record.code))links.push({record:exam,prop:'extraRooms',member:record.code,toProp:'code'});
  }
  if (key === 'courses') add(data.exams||[], 'course', record.code, 'code');
  if (key === 'sections'&&parent!==undefined) add(data.courses[parent].labs, 'linkedSection', record.name, 'name');
  const token = key === 'courses' ? record.code : ['sections','labs'].includes(key) ? record.name : null;
  if (token) rules.forEach(([r,prop]) => {
    if (r[prop].split(',').map((v: string)=>v.trim()).includes(token)) links.push({record:r,prop,token,toProp:key==='courses'?'code':'name'});
  });
  return links;
}
function renameReferences(key: RecordKey, old: FormRecord, next: FormRecord, parent?: number) {
  referenceLinks(key, old, parent).forEach(link => {
    const value=link.toProp==='fullName'?next.name+' '+next.surname:next[link.toProp];
    if(link.member){
      link.record[link.prop]=link.record[link.prop].map((member: string)=>member===link.member?value:member);
      return;
    }
    link.record[link.prop]=link.token?link.record[link.prop].split(',').map((v: string)=>v.trim()===link.token?value:v.trim()).join(', '):value;
  });
  renameModelInputs(key,old,next);
  if(key==='buildings') data.classrooms.filter(r=>r.building===next.name).forEach(r=>r.campus=next.campus);
  if(key==='departments') data.instructors.filter(r=>r.department===next.abbreviation).forEach(r=>r.faculty=next.faculty);
}
// Imported workbook tables (data.modelInputs) name courses, sections and rooms by text too:
// the solvers read academic blocks, fixed times and published meetings from them.
function renameModelInputs(key: RecordKey, old: FormRecord, next: FormRecord){
  const rename=(side: 'course' | 'exam', columns: Record<string, string[]>, from: string, to: string)=>{
    if(!from||from===to)return;
    const tables=data.modelInputs?.[side]?.tables;
    if(!tables)return;
    for(const [table,cols] of Object.entries(columns))for(const row of tables[table]||[])for(const col of cols)if(row[col]===from)row[col]=to;
  };
  if(key==='courses'){
    rename('course',{academic_blocks:['course'],sections:['course']},old.code,next.code);
    // The solver finds a section's academic blocks through its (cross-listed) codes, such as "CS 412/ENS 412".
    if(old.code&&old.code!==next.code)for(const course of data.courses)for(const record of [...course.sections||[],...course.labs||[]])
      if(record.codes)record.codes=String(record.codes).split('/').map(code=>code.trim()===old.code?next.code:code).join('/');
    // Exams without a workbook id are matched by course code.
    if(!(data.exams||[]).some(e=>e.sourceExam===old.code))
      rename('exam',{exams:['exam'],shared_students:['exam_a','exam_b'],model_schedule:['exam']},old.code,next.code);
    const groups=data.modelInputs?.confirmedExamGroups;
    if(groups?.[old.code]&&old.code!==next.code&&!groups[next.code]){
      groups[next.code]=groups[old.code];
      delete groups[old.code];
    }
    const clashWeights=data.modelInputs?.course?.clashWeights;
    if(Array.isArray(clashWeights)&&old.code&&old.code!==next.code){
      const byPair=new Map<string, typeof clashWeights[number]>();
      for(const item of clashWeights){
        const rawA=item.courseA===old.code?next.code:item.courseA;
        const rawB=item.courseB===old.code?next.code:item.courseB;
        if(!rawA||!rawB||rawA===rawB)continue;
        const [courseA,courseB]=rawA.localeCompare(rawB)<=0?[rawA,rawB]:[rawB,rawA];
        const pairKey=`${courseA}::${courseB}`;
        const prev=byPair.get(pairKey);
        if(!prev||item.weight>prev.weight)byPair.set(pairKey,{...item,courseA,courseB});
      }
      data.modelInputs!.course!.clashWeights=[...byPair.values()].sort((a,b)=>a.courseA.localeCompare(b.courseA)||a.courseB.localeCompare(b.courseB));
    }
  }
  if(['sections','labs'].includes(key))
    rename('course',{sections:['section'],fixed_times:['section'],published_meetings:['section'],block_enrollment:['section']},old.name,next.name);
  if(key==='classrooms'){
    rename('course',{rooms:['room'],published_meetings:['room']},old.code,next.code);
    rename('exam',{exam_rooms:['room']},old.code,next.code);
  }
}
function recordIdentity(key: RecordKey, record: FormRecord): string | undefined {
  if(key==='instructors')return record.email;
  if(key==='departments')return record.abbreviation;
  return record.code||record.name;
}
function deletionBlock(key: RecordKey, index: number, parent?: number) {
  const record=rowsFor(key,parent)[index];
  let refs=referenceLinks(key,record,parent).length;
  if(key==='courses') refs += [...record.sections,...record.labs].reduce((sum: number,r: FormRecord)=>sum+referenceLinks('sections',r).length,0);
  return refs ? t('notice.recordInUse', { n: refs }) : '';
}

// Validate fields as well as references before a save or JSON import.
function validateRecordFields(record: FormRecord, key: RecordKey, index?: number, parent?: number): string {
  for(const spec of schemas[key]) {
    const value=record[spec.key];
    if(spec.multiple){
      if(spec.optional&&value===undefined)continue;
      const allowed=new Set(options(spec.options));
      if(!Array.isArray(value)||new Set(value).size!==value.length||value.some(item=>!allowed.has(item))){
        return t('notice.chooseExistingNoDuplicates', { field: lowerLabel(spec.label) });
      }
      continue;
    }
    if(spec.optional&&(value===undefined||value===''))continue;
    if(spec.type==='number'&&(!(spec.step==='any'?Number.isFinite(value):Number.isInteger(value))||value<0))return t(spec.step==='any'?'notice.mustBeNonnegativeNumber':'notice.mustBeNonnegativeWhole', { field: t(spec.label) });
    if(spec.type!=='number'&&(typeof value!=='string'||!value.trim()))return t('notice.isRequired', { field: t(spec.label) });
    if(spec.type==='select'&&!options(spec.options,parent).includes(value))return t('notice.chooseAnExisting', { field: lowerLabel(spec.label) });
    if(spec.type==='time'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return t('notice.mustBeValidTime', { field: t(spec.label) });
    if(spec.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))return t('notice.enterValidEmail');
  }
  if(key==='instructors'&&!data.departments.some(d=>d.abbreviation===record.department&&d.faculty===record.faculty))return t('notice.departmentOfFaculty');
  if(key==='instructors'&&record.max>24)return t('notice.hoursPerDayMax');
  if(key==='classrooms'&&record.capacity<1)return t('notice.capacityAtLeastOne');
  if(key==='distributions'&&record.term<1)return t('notice.termAtLeastOne');
  if(['sections','labs'].includes(key)){
    for(const key of ['fromDate','toDate','weekAnchor'])if(record[key]){
      const date=new Date(record[key]+'T00:00:00Z');
      if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==record[key])return t('notice.validTeachingDates');
    }
    if(record.fromDate&&record.toDate&&record.fromDate>record.toDate)return t('notice.firstDateBeforeLast');
    const time=[record.day,record.start,record.end];
    if(time.some(Boolean)&&!time.every(Boolean))return t('notice.dayStartEndTogether');
    if(time.every(Boolean)&&record.start>=record.end)return t('notice.endAfterStart');
    if((time.every(Boolean)||record.additionalMeetings?.length)&&!record.instructor)return t('notice.instructorBeforeTimes');
    if(time.every(Boolean)&&!record.classroom&&!record.sourceType)return t('notice.classroomForFirstMeeting');
  }
  if(key==='exams'||key==='examWindows'){
    if(key==='exams'){
      if(!Number.isInteger(record.duration)||record.duration<1||record.duration>=1440)return t('notice.durationRange');
      if(record.demand<1)return t('notice.expectedStudentsMin');
      if(record.extraRooms!==undefined&&(!Array.isArray(record.extraRooms)||new Set(record.extraRooms).size!==record.extraRooms.length||record.extraRooms.some((code: string)=>!record.classroom||code===record.classroom||!data.classrooms.some(room=>room.code===code))))return t('notice.distinctRoomsForSitting');
      if(record.roomDetails!==undefined){
        if(!Array.isArray(record.roomDetails))return t('notice.coverageList');
        const seen=new Set(),staff=new Set([record.invigilator]);
        for(const detail of record.roomDetails){
          if(!detail||![record.classroom,...(record.extraRooms||[])].includes(detail.room)||seen.has(detail.room)||typeof detail.range!=='string'||detail.range.length>100)return t('notice.coveragePerRoom');
          if(detail.staff&&(detail.room===record.classroom||staff.has(detail.staff)||!data.instructors.some(p=>p.email===detail.staff)))return t('notice.differentStaffPerRoom');
          seen.add(detail.room);if(detail.staff)staff.add(detail.staff);
        }
      }
      const assignment=[record.date,record.start,record.end,record.classroom];
      if(assignment.every(value=>!value))return '';
      if(!assignment.every(Boolean))return t('notice.examAssignmentTogether');
    }
    const date=new Date(record.date+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(record.date)||!Number.isFinite(date.getTime())||
      date.toISOString().slice(0,10)!==record.date||record.date.startsWith('0000'))return t('notice.validExamDate');
    if(record.start>=record.end)return t('notice.endAfterStart');
    if(key==='exams'&&minutes(record.end)-minutes(record.start)!==record.duration)return t('notice.matchExamDuration');
  }
  if(['standardRules','orderRules'].includes(key)) {
    const known=data.courses.flatMap(c=>[c.code,...c.sections.map(s=>s.name),...c.labs.map(s=>s.name)]);
    for(const prop of key==='standardRules'?['elements']:['before','after']) {
      const tokens: string[]=record[prop].split(',').map((v: string)=>v.trim());
      if(tokens.some(v=>!known.includes(v)))return t('notice.existingCourseNames');
    }
  }
  return '';
}

// Keep paired selectors in sync, including new forms with default selections.
// Imported meetings carry a block count that the solver trusts; recount it after a time edit.
function freshBlocks(meeting: FormRecord, previous: number | undefined){
  if(!isScheduled(meeting))return previous;
  return teachingBlockCount(meeting.start,meeting.end)||(previous===4&&meeting.start.endsWith(':40')&&minutes(meeting.end)-minutes(meeting.start)===230?4:previous);
}
// Reads the dialog's fields (readFormFields, app.ts), then the parts the record dialog draws itself.
function readForm(form: HTMLFormElement, key: RecordKey): FormRecord {
  const record=readFormFields(form,key);
  const extraRooms=form.elements.namedItem('extraRooms') as HTMLSelectElement | null;
  if(key==='exams'&&extraRooms)record.roomDetails=[...form.querySelectorAll<HTMLElement>('[data-coverage-room]')].map(row=>({room:row.dataset.coverageRoom,staff:row.querySelector('select')?.value||'',range:row.querySelector('input')!.value.trim()})).filter(row=>row.staff||row.range);
  if(key==='exams'&&extraRooms)record.extraRooms=record.classroom?[...extraRooms.selectedOptions].map(o=>o.value):[];
  if(['sections','labs'].includes(key)&&activeEdit?.index!==undefined){const old=rowsFor(key,activeEdit.parent)[activeEdit.index];if(old?.sourceType){record.sourceType=old.sourceType;record.blocks=freshBlocks(record,old.blocks);}}
  const meetings=form.querySelector('[data-meetings]');
  if(meetings)record.additionalMeetings=[...meetings.children as HTMLCollectionOf<HTMLElement>].map(row=>{
    const meeting: FormRecord=Object.fromEntries([...row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-meeting-field]')].map(input=>[input.dataset.meetingField,input.value]));
    if(row.dataset.fixedTime==='true')meeting.fixedTime=true;
    // Left without a day: the meeting waits for a time and a room, and keeps its length.
    if(!meeting.day)Object.assign(meeting,{start:'',end:'',classroom:'',fixedTime:false});
    // The meeting as it was saved (frontend/src/records/RecordDialog.tsx), so fields the form does
    // not show are kept.
    const merged={...JSON.parse(row.dataset.meetingSource||'{}'),...meeting};
    if(merged.blocks!==undefined)merged.blocks=freshBlocks(merged,merged.blocks);
    return merged;
  });
  return record;
}

// View sorting changes only the visible rows, preserving their edit/delete indices.
document.addEventListener('click',e=>{
  const button=(e.target as Element | null)?.closest?.<HTMLElement>('[data-sort]');
  // React tables (the Courses list) sort in their own models.
  if(!button||button.closest('[data-react-root]'))return;
  const wrapper=button.closest<HTMLElement>('.data-table')!,key=wrapper.dataset.key as RecordKey;
  const parent=wrapper.dataset.parent===undefined?undefined:Number(wrapper.dataset.parent);
  const records=rowsFor(key,parent),prop=button.dataset.sort!,th=button.closest('th')!;
  const descending=th.getAttribute('aria-sort')==='ascending';
  wrapper.querySelectorAll('th[aria-sort]').forEach(h=>h.setAttribute('aria-sort','none'));
  th.setAttribute('aria-sort',descending?'descending':'ascending');
  const tbody=wrapper.querySelector('tbody')!;
  [...tbody.rows].sort((a,b)=>{
    const x=records[Number(a.dataset.rowIndex)][prop],y=records[Number(b.dataset.rowIndex)][prop];
    return (typeof x==='number'?x-y:String(x).localeCompare(String(y),undefined,{numeric:true}))*(descending?-1:1);
  }).forEach(row=>tbody.append(row));
});

function allSessions({includeDisabled=false}={}): Session[] {
  return data.courses.flatMap((course,courseIndex)=>{
    if(!includeDisabled&&!courseIsEnabled(course))return [];
    const expand=(records: (Section | Lab)[],kind: Session['kind'])=>records.flatMap((record,sessionIndex)=>{
      const session={...record,kind,course:course.code,courseIndex,sessionIndex} as Session;
      return [session,...(record.additionalMeetings||[]).map((meeting,index)=>
        ({...session,...meeting,fixedTime:meeting.fixedTime===true,meetingIndex:index+1}) as Session)];
    });
    return [...expand(course.sections,'Section'),...expand(course.labs,'Lab')];
  });
}
const minutes = (time: string): number => Number(time.slice(0,2))*60+Number(time.slice(3));
const clock = (minute: number): string => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
/** The saved record (or additional meeting) a session stands for, in `workspace`. */
function sessionRecord(workspace: Workspace, session: Pick<Session, 'kind' | 'courseIndex' | 'sessionIndex' | 'meetingIndex'>): FormRecord {
  const course=workspace.courses[session.courseIndex];
  const record: Section | Lab=(session.kind==='Lab'?course.labs:course.sections)[session.sessionIndex];
  return session.meetingIndex?record.additionalMeetings![session.meetingIndex-1]:record;
}
function sessionLabel(session: Pick<Session, 'name' | 'meetingIndex'>){return session.meetingIndex?`${session.name} · Meeting ${session.meetingIndex+1}`:session.name;}
function sessionType(session: Pick<Session, 'kind' | 'activityType'>): string {return session.kind==='Lab'?(session.activityType||'Lab'):session.kind;}
function teachingBlockCount(start: string | undefined, end: string | undefined): number {
  if(!/^(?:[01]\d|2[0-3]):40$/.test(start||'')||!/^(?:[01]\d|2[0-3]):30$/.test(end||''))return 0;
  const elapsed=minutes(end!)-minutes(start!);
  return [50,110,170].includes(elapsed)?(elapsed+10)/60:0;
}
function usesSabanciBlocks(){return data.timeStructure.some(slot=>teachingBlockCount(slot.start,slot.end)===1);}
function configuredTeachingStarts(){
  return new Set(data.timeStructure.filter(slot=>teachingBlockCount(slot.start,slot.end)===1)
    .map(slot=>slot.day.toUpperCase()+'-'+minutes(slot.start)));
}
function unavailableHours(entity: { availability?: Record<string, string> } | null | undefined, dayIndex: number, start: string, end: string): number[] {
  if(!entity?.availability)return [];
  const from=minutes(start),to=minutes(end),offset=usesSabanciBlocks()?40:0;
  const result: number[]=[];
  for(let hour=Math.floor((from-offset)/60);hour<Math.ceil((to-offset)/60);hour++){
    const blockStart=hour*60+offset;
    if(from<blockStart+(offset?50:60)&&to>blockStart&&entity.availability[`${dayIndex}-${hour}`]==='Unavailable')result.push(hour);
  }
  return result;
}
function validateTeachingPlacement(record: FormRecord, key: RecordKey): string {
  const standard=usesSabanciBlocks();
  if(key==='timeStructure'&&standard&&teachingBlockCount(record.start,record.end)!==1)return t('notice.teachingBlockShape');
  return ['sections','labs'].includes(key)?meetingValidation(record,standard):'';
}
function meetingValidation(record: FormRecord, enforceBlocks: boolean): string {
  const windowValid=later.windowValid;
  if(record.additionalMeetings!==undefined&&!Array.isArray(record.additionalMeetings))return t('notice.additionalMeetingsList');
  const meetings: FormRecord[]=record.additionalMeetings||[];
  for(const meeting of meetings){
    if(meeting?.blocks>0&&!meeting.day&&!meeting.start&&!meeting.end&&!meeting.classroom)continue;
    if(!meeting||!isScheduled(meeting)||!windowValid(meeting.start,meeting.end))return t('notice.additionalMeetingTime');
    if(!(record.sourceType&&!meeting.classroom)&&!data.classrooms.some(room=>room.code===meeting.classroom))return t('notice.additionalMeetingRoom');
    if(meeting.fixedTime!==undefined&&typeof meeting.fixedTime!=='boolean')return t('notice.meetingLockBoolean');
  }
  if(enforceBlocks&&[record,...meetings].some(meeting=>isScheduled(meeting)&&!teachingBlockCount(meeting.start,meeting.end)&&!(record.sourceType&&meeting.blocks===4&&meeting.start.endsWith(':40')&&minutes(meeting.end)-minutes(meeting.start)===230)))return t('notice.meetingsFollowBlocks');
  if(enforceBlocks){
    const scheduled=[record,...meetings].filter(isScheduled);
    if(scheduled.some((meeting,index)=>scheduled.slice(index+1).some(other=>
      meeting.day===other.day&&meeting.start<other.end&&other.start<meeting.end)))return t('notice.meetingsSeparateTimes');
  }
  return '';
}
// Two meetings on the same weekday only clash when both are taught in a common week: their teaching
// date ranges overlap and, for biweekly meetings (week anchors), both run that week.
// Mirrors dates_overlap in prototype/semester.py for meetings on the same day.
/** Teaching dates and the biweekly week of the first meeting. */
interface Calendar { scheduleType?: string; day?: string; fromDate?: string; toDate?: string; weekAnchor?: string }
function calendarsMeet(a: Calendar, b: Calendar): boolean {
  const lo=[a.fromDate||'0001-01-01',b.fromDate||'0001-01-01'].sort()[1];
  const hi=[a.toDate||'9999-12-31',b.toDate||'9999-12-31'].sort()[0];
  if(lo>hi)return false;
  // A week anchor may stay on a record that is weekly again: only biweekly meetings skip weeks.
  const anchorOf=(x: Calendar)=>x.scheduleType==='Biweekly'?x.weekAnchor:undefined;
  const anchorA=anchorOf(a),anchorB=anchorOf(b);
  const bounded=Boolean(a.fromDate||a.toDate||b.fromDate||b.toDate);
  if(!bounded&&!anchorA&&!anchorB)return true;
  const dayIndex=days.map(d=>d.toUpperCase()).indexOf(a.day||'');
  if(dayIndex<0||a.day!==b.day)return true;
  const toDay=(iso: string)=>{const t=Date.parse(iso+'T00:00:00Z');return Number.isFinite(t)?Math.floor(t/86400000):NaN;};
  const weekday=(n: number)=>(new Date(n*86400000).getUTCDay()+6)%7; // Monday = 0
  const loDay=toDay(lo),hiDay=toDay(hi);
  if(!Number.isFinite(loDay)||!Number.isFinite(hiDay))return true;
  const first=loDay+((dayIndex-weekday(loDay))%7+7)%7;
  if(first>hiDay)return false;
  if(!anchorA&&!anchorB)return true;
  const activeOn=(x: Calendar,n: number)=>{
    const from=anchorOf(x);
    if(!from)return true;
    const anchor=toDay(from);
    if(!Number.isFinite(anchor))return true;
    return (((n-weekday(n))-(anchor-weekday(anchor)))/7)%2===0;
  };
  if(activeOn(a,first)&&activeOn(b,first))return true;
  return first+7<=hiDay&&activeOn(a,first+7)&&activeOn(b,first+7);
}
/** Whether a lab's students must attend this lecture: the linked one, or a course's only lecture section. */
function attendsLecture(lab: Session, lecture: Session): boolean {
  if(lab.kind!=='Lab'||lecture.kind!=='Section'||lab.courseIndex!==lecture.courseIndex)return false;
  return lab.linkedSection?lab.linkedSection===lecture.name:data.courses[lab.courseIndex].sections.length===1;
}
/** The course codes a section is listed under; academic blocks apply to each of them. */
const sessionCodes = (s: Session): string[] => String(s.codes||s.course).split('/').map(code=>code.trim());
/** Whether a meeting has a day and a start before its end. */
function isScheduled(s: Timed): boolean {return days.map(d=>d.toUpperCase()).includes(s.day||'')&&/^\d\d:\d\d$/.test(s.start||'')&&/^\d\d:\d\d$/.test(s.end||'')&&s.start!<s.end!;}
function minTravelMinutes(roomA: Pick<Classroom, 'code' | 'building' | 'campus'> | null | undefined, roomB: Pick<Classroom, 'code' | 'building' | 'campus'> | null | undefined): number {
  if(!roomA||!roomB||roomA.code===roomB.code)return 0;
  let req=0;
  if(roomA.building&&roomB.building&&roomA.building!==roomB.building){
    for(const t of data.buildingTravel||[]){
      if((t.from===roomA.building&&t.to===roomB.building)||(t.from===roomB.building&&t.to===roomA.building))req=Math.max(req,Number(t.minutes)||0);
    }
  }
  if(roomA.campus&&roomB.campus&&roomA.campus!==roomB.campus){
    for(const t of data.campusTravel||[]){
      if((t.from===roomA.campus&&t.to===roomB.campus)||(t.from===roomB.campus&&t.to===roomA.campus))req=Math.max(req,Number(t.minutes)||0);
    }
    for(const t of data.campusBuildingTravel||[]){
      if((t.from===roomA.campus&&t.to===roomB.building)||(t.from===roomB.campus&&t.to===roomA.building))req=Math.max(req,Number(t.minutes)||0);
    }
  }
  return req;
}
// Academic blocks imported from a workbook. A block without its own policy follows the team model
// rule, as the solver's default run does (prototype/semester.py, academicBlocks "lectures_single").
const BLOCK_TEAM_RULE='Team rule' as const;
type WorkbookBlockPolicy = BlockPolicy | typeof BLOCK_TEAM_RULE;
function workbookBlockPolicy(blockId: string): WorkbookBlockPolicy {
  const policy=data.modelInputs?.course?.blockPolicies?.[blockId];
  return policy&&['All-Pairs','Multi-Section Choice','Lectures Only','Soft (Weighted)','Off'].includes(policy)?policy:BLOCK_TEAM_RULE;
}
// Every block student must attend this session: the course's only lecture, or its only lab/recitation of that type.
function sessionIsSingle(s: Pick<Session, 'courseIndex' | 'kind' | 'activityType' | 'sourceType'>): boolean {
  const course=data.courses[s.courseIndex];
  if(!course)return false;
  if(s.kind==='Section')return course.sections.length===1;
  const type=(r: { activityType?: string; sourceType?: string })=>String(r.activityType||r.sourceType||'Lab').trim().toLowerCase();
  return course.labs.filter(l=>type(l)===type(s)).length===1;
}
function blockPairConflict(policy: WorkbookBlockPolicy, a: Session, b: Session): boolean {
  if(policy==='Off'||policy==='Soft (Weighted)')return false;
  if(policy==='All-Pairs')return true;
  if(policy==='Lectures Only')return a.kind==='Section'&&b.kind==='Section';
  return sessionIsSingle(a)&&sessionIsSingle(b);
}
function workspaceIssues(): WorkspaceIssue[] {
  const sessions=allSessions(),issues: WorkspaceIssue[]=[],use40=usesSabanciBlocks();
  const teachingSlots=configuredTeachingStarts();
  const roomByCode=new Map(data.classrooms.map(r=>[r.code,r]));
  const instByName=new Map(data.instructors.map(p=>[p.name+' '+p.surname,p]));
  const dayNamesUpper=days.map(d=>d.toUpperCase());
  // A finding's description is written from its key and values: in English here, which later checks match on,
  // and in the current language by IssueCard.
  const add=(severity: Issue['severity'],title: string,key: MessageKey,params: Record<string, string | number>,s: { courseIndex: number },category='capacity')=>
    issues.push({severity,title,description:english(key,params),text:{key,params},courseIndex:s.courseIndex,category});
  for(const s of sessions) {
    const room=s.classroom?roomByCode.get(s.classroom):null,instructor=s.instructor?instByName.get(s.instructor):null,course=data.courses[s.courseIndex];
    if(!room&&!(s.sourceType&&!s.classroom))add('error','Missing classroom',s.classroom?'checks.descRefersTo':'checks.descNeedsClassroom',{session:s.name,ref:s.classroom||''},s,'capacity');
    if(!instructor)add('error','Missing instructor',s.instructor?'checks.descRefersTo':'checks.descNeedsInstructor',{session:s.name,ref:s.instructor||''},s,'capacity');
    if(room&&s.demand>room.capacity)add('error','Room capacity overflow','checks.descOverflow',{session:s.name,demand:s.demand,capacity:room.capacity,room:room.code,over:s.demand-room.capacity},s,'capacity');
    if(room&&room.capacity>=180&&s.demand>0&&s.demand<=50&&s.demand/room.capacity<=0.22)add('warning','Under-utilized large classroom (wasted capacity)','checks.descUnderused',{session:s.name,demand:s.demand,capacity:room.capacity,percent:Math.round(s.demand/room.capacity*100),room:room.code,unused:room.capacity-s.demand},s,'waste');
    if(room&&course?.classRequirements&&s.kind==='Section'&&['Computer Laboratory','Science Lab'].includes(course.classRequirements)&&room.type!==course.classRequirements){
      add('warning','Technical room requirement mismatch','checks.descTechMismatch',{session:s.name,requirement:String(course.classRequirements),room:room.code,type:room.type},s,'capacity');
    }
    if(!isScheduled(s)){add('warning','Unplaced session (awaiting time block)','checks.descUnplaced',{session:s.name,demand:s.demand},s,'waste');continue;}
    const blocks=teachingBlockCount(s.start,s.end)||(s.sourceType&&s.blocks===4&&s.start.endsWith(':40')&&minutes(s.end)-minutes(s.start)===230?4:0);
    if(use40&&!blocks)add('warning','Meeting outside teaching block format','checks.descOutsideBlocks',{session:sessionLabel(s)},s,'capacity');
    if(use40&&blocks){
      for(let t=minutes(s.start);t<minutes(s.end);t+=60){
        if(teachingSlots.has(s.day+'-'+t))continue;
        add('error','Meeting outside configured teaching hours','checks.descClosedBlock',{session:sessionLabel(s),day:s.day,time:clock(t)},s,'capacity');
        break;
      }
    }
    const dayIndex=dayNamesUpper.indexOf(s.day);
    const skipLead=!later.leadConflictsChecked(s);
    const entities: [{ availability?: Record<string, string> } | null | undefined, string][]=[[room,'Classroom'],...(skipLead?[]:[[instructor,'Instructor'] as [typeof instructor, string]])];
    for(const [entity,label] of entities) {
      if(!entity)continue;
      const [hour]=unavailableHours(entity,dayIndex,s.start,s.end);
      if(hour!==undefined){
        const slotLabel=use40?`${String(hour).padStart(2,'0')}:40–${String(hour+1).padStart(2,'0')}:30`:`${String(hour).padStart(2,'0')}:00`;
        add('error',`${label} unavailable`,'checks.descUnavailableWindow',{session:sessionLabel(s),slot:slotLabel},s,'capacity');
      }
    }
  }
  const scheduled=sessions.filter(isScheduled);
  const byDay=new Map<string, typeof scheduled>();
  for(const s of scheduled){
    let list=byDay.get(s.day);
    if(!list){list=[];byDay.set(s.day,list);}
    list.push(s);
  }
  for(const dayList of byDay.values()){
    for(let i=0;i<dayList.length;i++)for(let j=i+1;j<dayList.length;j++){
      const a=dayList[i],b=dayList[j];
      if(!calendarsMeet(a,b))continue; // e.g. biweekly labs in alternate weeks, or different parts of term
      if(a.start<b.end&&b.start<a.end){
        if(attendsLecture(a,b)||attendsLecture(b,a))add('error','Linked lecture overlap','checks.descLinkedOverlap',{a:a.name,b:b.name,day:a.day},a,'cohort');
        if(a.classroom&&a.classroom===b.classroom)add('error','Classroom overlap','checks.descRoomOverlap',{a:a.name,b:b.name,room:a.classroom,day:a.day,start:a.start,end:a.end},a,'capacity');
        const pairChecked=later.leadPairConflictsChecked(a,b);
        if(a.instructor&&a.instructor===b.instructor&&pairChecked)add('error','Instructor overlap','checks.descInstructorOverlap',{a:a.name,b:b.name,person:a.instructor,day:a.day},a,'capacity');
        const ca=data.courses[a.courseIndex],cb=data.courses[b.courseIndex];
        if(ca&&cb&&ca!==cb){
          for(const da of ca.distributions||[])for(const db of cb.distributions||[]){
            if(da.department===db.department&&da.term===db.term&&da.percentage>=50&&db.percentage>=50){
              add('error','Student cohort clash (same department & term)','checks.descCohortClash',{a:a.name,b:b.name,day:a.day,start:a.start,end:a.end,department:da.department,term:da.term},a,'cohort');
            }
          }
        }
      }else{
        const first=minutes(a.end)<=minutes(b.start)?a:b,second=first===a?b:a;
        const gapMin=minutes(second.start)-minutes(first.end);
        const roomA=first.classroom?roomByCode.get(first.classroom):null,roomB=second.classroom?roomByCode.get(second.classroom):null;
        if(first.classroom&&first.classroom===second.classroom&&roomA&&gapMin<roomA.gap){
          add('error','Classroom turnaround gap violation','checks.descTurnaround',{room:roomA.code,gap:gapMin,a:first.name,end:first.end,b:second.name,start:second.start,required:roomA.gap},first,'travel');
        }
        const skipTravel=!later.leadConflictsChecked(first)||!later.leadConflictsChecked(second);
        if(first.instructor&&first.instructor===second.instructor&&!skipTravel&&roomA&&roomB){
          const travel=minTravelMinutes(roomA,roomB);
          if(travel>0&&gapMin<travel){
            add('error','Unreachable consecutive buildings (travel time)','checks.descTravel',{person:first.instructor,gap:gapMin,a:first.name,roomA:roomA.code,buildingA:roomA.building,b:second.name,roomB:roomB.code,buildingB:roomB.building,travel},first,'travel');
          }
        }
      }
    }
  }
  for(const rule of data.standardRules||[]){
    const tokens=rule.elements.split(',').map(v=>v.trim()).filter(Boolean);
    const matched=scheduled.filter(s=>tokens.includes(s.course)||tokens.includes(s.name));
    const bPolicy=rule.blockPolicy||'All-Pairs';
    if(rule.type==='Different Time'&&bPolicy==='Off')continue;
    const sev=rule.enforcement==='Soft'||(rule.type==='Different Time'&&bPolicy==='Soft (Weighted)')?'warning':'error';
    if(rule.type==='Different Time'&&bPolicy==='Multi-Section Choice'){
      const cohortCheck=later.checkBlockCohortFeasibility(data,tokens);
      if(!cohortCheck.feasible&&cohortCheck.coursesChecked.length>1){
        const firstIdx=Math.max(0,data.courses.findIndex(c=>cohortCheck.coursesChecked.includes(c.code)));
        add(sev,`Academic block cohort infeasibility: ${rule.name}`,cohortCheck.bottleneckCourses.length?'checks.descNoCombinationBottleneck':'checks.descNoCombinationExists',{courses:cohortCheck.coursesChecked.join(', '),bottleneck:cohortCheck.bottleneckCourses.join(', ')},{courseIndex:firstIdx},'cohort');
      }
      continue;
    }
    for(let i=0;i<matched.length;i++)for(let j=i+1;j<matched.length;j++){
      const a=matched[i],b=matched[j];
      if(!tokens.some(token=>(token===a.course||token===a.name)&&
        tokens.some(other=>other!==token&&(other===b.course||other===b.name))))continue;
      if(!calendarsMeet(a,b))continue;
      if(rule.type==='Different Time'&&bPolicy==='Lectures Only'&&(a.kind!=='Section'||b.kind!=='Section'))continue;
      if(rule.type==='Same Time'&&(a.day!==b.day||a.start!==b.start)){
        add(sev,`Rule violation: ${rule.name}`,'checks.descSameTime',{a:a.name,b:b.name},a,'cohort');
      }
      if(rule.type==='Same Day'&&a.day!==b.day){
        add(sev,`Rule violation: ${rule.name}`,'checks.descSameDay',{a:a.name,b:b.name},a,'cohort');
      }
      if(rule.type==='Different Time'&&a.day===b.day&&a.start<b.end&&b.start<a.end){
        add(sev,`Academic block violation: ${rule.name}`,'checks.descRuleOverlap',{a:a.name,b:b.name,day:a.day,start:a.start,end:a.end,rule:rule.name},a,'cohort');
      }
      if(rule.type==='Different Day'&&a.day===b.day){
        add(sev,`Rule violation: ${rule.name}`,'checks.descDifferentDay',{a:a.name,b:b.name,day:a.day},a,'cohort');
      }
    }
  }
  const academicBlocks=data.modelInputs?.course?.tables?.academic_blocks;
  if(academicBlocks?.length){
    const byBlock=new Map<string, Set<string>>();
    for(const row of academicBlocks){
      const block=String(row.block);
      if(!byBlock.has(block))byBlock.set(block,new Set());
      byBlock.get(block)!.add(String(row.course));
    }
    for(const [blockId,courseSet] of byBlock.entries()){
      const codes=[...courseSet];
      const bPolicy=workbookBlockPolicy(blockId);
      if(bPolicy==='Multi-Section Choice'){
        // A synthetic-cohort search over a sample of section combinations: advice, not a hard rule.
        const cohortCheck=later.checkBlockCohortFeasibility(data,codes);
        if(!cohortCheck.feasible&&cohortCheck.coursesChecked.length>1){
          const firstIdx=Math.max(0,data.courses.findIndex(c=>cohortCheck.coursesChecked.includes(c.code)));
          add('warning',`Academic block cohort infeasibility: ${blockId}`,'checks.descNoCombination',{courses:cohortCheck.bottleneckCourses.join(', ')||cohortCheck.coursesChecked.join(', ')},{courseIndex:firstIdx},'cohort');
        }
      }
      const inBlock=scheduled.filter(s=>sessionCodes(s).some(code=>courseSet.has(code)));
      for(let i=0;i<inBlock.length;i++)for(let j=i+1;j<inBlock.length;j++){
        const a=inBlock[i],b=inBlock[j];
        if(a.course!==b.course&&a.day===b.day&&a.start<b.end&&b.start<a.end&&calendarsMeet(a,b)&&blockPairConflict(bPolicy,a,b)){
          add('error',`Academic block violation: ${blockId}`,'checks.descBlockOverlap',{a:a.name,b:b.name,day:a.day,start:a.start,end:a.end,block:blockId},a,'cohort');
        }
      }
      if(bPolicy===BLOCK_TEAM_RULE||bPolicy==='Multi-Section Choice'){
        // Team rule: a course with several lecture sections keeps one placed section clear of each single-lecture course.
        const lectures=new Map<string, Map<string, typeof scheduled>>();
        for(const s of scheduled)if(s.kind==='Section'&&courseSet.has(s.course)){
          if(!lectures.has(s.course))lectures.set(s.course,new Map());
          const bySection=lectures.get(s.course)!;
          if(!bySection.has(s.name))bySection.set(s.name,[]);
          bySection.get(s.name)!.push(s);
        }
        const count=(code: string)=>data.courses.find(c=>c.code===code&&courseIsEnabled(c))?.sections.length||0;
        for(const [single,singleSections] of lectures)if(count(single)===1){
          const singleMeetings=[...singleSections.values()][0];
          for(const [multi,multiSections] of lectures)if(count(multi)>1){
            const clear=[...multiSections.values()].some(meetings=>!meetings.some(m=>singleMeetings.some(o=>o.day===m.day&&o.start<m.end&&m.start<o.end&&calendarsMeet(o,m))));
            if(!clear)add('error',`Academic block violation: ${blockId}`,'checks.descEveryLectureOverlaps',{multi,single,block:blockId},singleMeetings[0],'cohort');
          }
        }
      }
    }
  }
  for(const rule of data.orderRules||[]){
    const beforeTokens=rule.before.split(',').map(v=>v.trim()),afterTokens=rule.after.split(',').map(v=>v.trim());
    const bList=scheduled.filter(s=>beforeTokens.includes(s.course)||beforeTokens.includes(s.name));
    const aList=scheduled.filter(s=>afterTokens.includes(s.course)||afterTokens.includes(s.name));
    const dayIdx=(d: string)=>days.map(x=>x.toUpperCase()).indexOf(d);
    for(const b of bList)for(const a of aList){
      if(!calendarsMeet(a,b))continue;
      if(dayIdx(a.day)<dayIdx(b.day)||(dayIdx(a.day)===dayIdx(b.day)&&minutes(a.start)<minutes(b.end))){
        add(rule.enforcement==='Soft'?'warning':'error',`Sequence rule violation: ${rule.name}`,'checks.descSequence',{a:a.name,dayA:a.day,startA:a.start,b:b.name,dayB:b.day,startB:b.start},b,'cohort');
      }
    }
  }
  for(const c of data.courses) {
    if(!courseIsEnabled(c))continue;
    const sum=c.distributions.reduce((n,r)=>n+r.percentage,0);
    if(c.distributions.length&&sum!==100)add('warning','Distribution total','checks.descDistribution',{course:c.code,sum},{courseIndex:data.courses.indexOf(c)},'cohort');
  }
  return issues;
}
// A list of records (data[key]) as a React table draws it: the schema's columns, and the rows whose
// text includes `query`, in `sort` order (a column key, -desc for descending; otherwise `order`, or
// the records' own order). `cell(record,key)` can show a column differently; search and sorting use
// what is shown, and a sort by a number column compares numbers.
export interface RecordTableOptions {
  query?: string;
  sort?: string;
  order?: ((a: FormRecord, b: FormRecord) => number) | null;
  cell?: ((record: FormRecord, column: string) => unknown) | null;
  parent?: number;
  link?: ((record: FormRecord, column: string) => { href: string; text?: string } | null | undefined) | null;
}
function recordTableModel(key: RecordKey,{query='',sort='',order=null,cell=null,parent,link=null}: RecordTableOptions={}){
  const columns=schemas[key].map(spec=>({key:spec.key,label:spec.label}));
  // `link(record, column)` may make a cell a link: {href, text}.
  const linked=(record: FormRecord,column: string)=>link?.(record,column)||null;
  const show=(record: FormRecord,column: string): string=>linked(record,column)?.text??String((cell?cell(record,column):undefined)??record[column]??'');
  const q=foldSearch(query.trim()),descending=sort.endsWith('-desc'),prop=sort.replace('-desc','');
  const rows=rowsFor(key,parent).map((record,index)=>({index,record,cells:columns.map(c=>show(record,c.key)),
    links:link?columns.map(c=>linked(record,c.key)?.href||''):null}))
    .filter(row=>!q||foldSearch(row.cells.join(' ')).includes(q));
  if(prop){
    const column=columns.findIndex(c=>c.key===prop);
    rows.sort((a,b)=>{
      const x=a.record[prop],y=b.record[prop];
      const result=typeof x==='number'&&typeof y==='number'?x-y:a.cells[column].localeCompare(b.cells[column],undefined,{numeric:true});
      return result*(descending?-1:1)||a.index-b.index;
    });
  }else if(order)rows.sort((a,b)=>order(a.record,b.record)||a.index-b.index);
  return {key,parent,title:titles[key],columns,total:rowsFor(key,parent).length,rows:rows.map(({index,cells,links})=>({index,cells,links}))};
}

// Orders two records by `sort`: a property, -desc for descending. Hours, capacity, importance
// and score compare as numbers, with blanks last; ties fall back to the code or name.
function compareRecords(a: FormRecord, b: FormRecord, sort: string): number {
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

// General (#general) is drawn by React (frontend/src/general). This is its model: the record
// counts, then the university's lists and the minimum travel times, each with its search and column
// order (`tables`, by key; a list not in it is unfiltered).
const GENERAL_TABLES: TableKey[]=['campuses','buildings','faculties','departments','classroomTypes','courseTypes','timeStructure'];
const TRAVEL_TABLES: TableKey[]=['campusTravel','buildingTravel','campusBuildingTravel'];
function generalModel(tables: Partial<Record<string, { query?: string; sort?: string }>>={}){
  const list=(key: TableKey)=>{const table={query:'',sort:'',...tables[key]};return {...recordTableModel(key,table),...table};};
  return {
    stats:(['campuses','instructors','classrooms','courses'] as const).map(key=>({key,label:titles[key],count:data[key].length,href:key==='campuses'?'general':key})),
    tables:GENERAL_TABLES.map(list),
    travel:TRAVEL_TABLES.map(list)
  };
}

// Schedule checks (#issues) is drawn by React (frontend/src/checks). This is its model: every finding, the counts per category and severity, and the sidebar badge's summary.
function scheduleChecksModel(){
  const issues=later.scheduleIssues(),errors=issues.filter(i=>i.severity==='error').length;
  window.__lastIssuesSummary={len:issues.length,hard:errors};
  const count=(category: string)=>issues.filter(i=>category==='capacity'?i.category==='capacity'||!i.category:i.category===category).length;
  return {
    issues:issues.map((issue,index)=>({...issue,key:index})),
    counts:{capacity:count('capacity'),travel:count('travel'),cohort:count('cohort'),waste:count('waste'),errors,warnings:issues.length-errors,total:issues.length}
  };
}
// Import uses a strict shape check before replacing any existing browser data.
// Checks a parsed JSON file and returns the workspace it holds; throws with the first problem.
function validateImport(input: unknown): Workspace {
  if(window.WorkspaceSchema?.validateWorkspaceImport){
    return window.WorkspaceSchema.validateWorkspaceImport(input,{exampleCourses:window.EXAMPLE_DATA?.courses||[]});
  }
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error(t('notice.expectedWorkspaceObject'));
  // Checked row by row below; until then it is any object.
  let candidate=input as Record<string, any>;
  candidate=later.normalizeStaffData(clone(candidate as Workspace));
  candidate=later.normalizePlanningData(clone(candidate as Workspace));
  const expected: string[]=Object.keys(window.EXAMPLE_DATA);
  for(const key of expected){
    if(!Array.isArray(candidate[key]))throw new Error(t('notice.missingTable', { table: key }));
    if(candidate[key].length>10000)throw new Error(t('notice.tableTooLarge'));
  }
  const saved=data;
  setData(candidate as Workspace);
  try{
    const checkRows=(key: RecordKey,rows: FormRecord[],parent?: number)=>{
      const unique=new Set();
      rows.forEach(r=>{
        if(!r||typeof r!=='object'||Array.isArray(r))throw new Error(t('notice.invalidRecord', { table: key }));
        if(['sections','labs'].includes(key)&&r.fixedTime!==undefined&&typeof r.fixedTime!=='boolean')throw new Error(t('notice.fixedTimeBoolean'));
        if(['sections','labs'].includes(key)){
          const meetingProblem=meetingValidation(r,false);
          if(meetingProblem)throw new Error(t('notice.tableProblem', { table: t(titles[key]), problem: meetingProblem }));
        }
        for(const spec of schemas[key]){
          if(spec.multiple)continue; // validate() checks membership and shape against the imported workspace.
          if(spec.optional&&(r[spec.key]===undefined||r[spec.key]===''))continue;
          if(spec.type==='number'&&(!(spec.step==='any'?Number.isFinite(r[spec.key]):Number.isInteger(r[spec.key]))||r[spec.key]<0))throw new Error(t('notice.invalidField', { table: key, field: t(spec.label) }));
          if(spec.type!=='number'&&typeof r[spec.key]!=='string')throw new Error(t('notice.invalidField', { table: key, field: t(spec.label) }));
        }
        const problem=validate(r,key,undefined,parent);
        if(problem)throw new Error(t('notice.tableProblem', { table: t(titles[key]), problem }));
        const identity=recordIdentity(key,r);
        if(identity){if(unique.has(identity))throw new Error(t('notice.duplicateRecord', { table: key, id: identity }));unique.add(identity);}
        if(r.availability!==undefined){
          if(!r.availability||typeof r.availability!=='object'||Array.isArray(r.availability))throw new Error(t('notice.invalidCalendar'));
          for(const [slot,state]of Object.entries(r.availability))if(!/^[0-6]-([0-9]|1[0-9]|2[0-3])$/.test(slot)||!['Available','Preferred','Unavailable'].includes(state as string))throw new Error(t('notice.invalidCell'));
        }
      });
    };
    // First verify nested tables, which other tables may reference.
    candidate.courses.forEach((c: FormRecord)=>{
      for(const key of ['sections','labs','distributions'])if(!Array.isArray(c[key])||c[key].length>10000)throw new Error(t('notice.invalidCourseTable', { table: key }));
    });
    for(const key of expected)checkRows(key as TableKey,candidate[key]);
    candidate.courses.forEach((c: FormRecord,parent: number)=>(['sections','labs','distributions'] as const).forEach(key=>checkRows(key,c[key],parent)));
  }finally{setData(saved);}
  if(candidate.modelInputs!==undefined){
    if(!candidate.modelInputs||typeof candidate.modelInputs!=='object'||Array.isArray(candidate.modelInputs))throw Error(t('notice.invalidWorkbookInputs'));
    expected.push('modelInputs');
  }
  return Object.fromEntries(expected.map(key=>[key,candidate[key]])) as Workspace;
}
const importFile=document.querySelector<HTMLInputElement>('#import-file')!;
document.querySelector<HTMLButtonElement>('#import')!.onclick=()=>importFile.click();
importFile.onchange=async ()=>{
  const file=importFile.files?.[0];if(!file)return;
  try{
    const shared=typeof window.sharedSemesterName==='function'?window.sharedSemesterName():'';
    // A shared semester is saved through the planner API, which accepts requests up to 4 MB.
    if(file.size>(shared?3.9:5)*1024*1024)throw new Error(shared?t('notice.jsonSharedTooLarge'):t('notice.jsonTooLarge'));
    const next=validateImport(JSON.parse(await file.text()));
    if(!await asked({ text: shared?t('notice.replaceSharedWithImport', { name: shared }):t('notice.replaceWithImport'), action: 'notice.replaceData' }))return;
    checkpoint();setData(clone(next));const saved=persist();location.hash='dashboard';render();if(saved)notify(t('notice.workspaceImported'));
  }catch(error){notify(t('notice.importFailed', { reason: (error as Error).message }));}finally{importFile.value='';}
};
window.addEventListener('hashchange',()=>{if(dialog.open)dialog.close();main.focus({preventScroll:true});});
render();


export { undoHistory, checkpoint, checkpointLocally, referenceLinks, renameReferences, renameModelInputs, recordIdentity, deletionBlock, validateRecordFields, freshBlocks, readForm, allSessions, minutes, clock, sessionRecord, sessionLabel, sessionType, teachingBlockCount, usesSabanciBlocks, configuredTeachingStarts, unavailableHours, validateTeachingPlacement, meetingValidation, calendarsMeet, attendsLecture, sessionCodes, isScheduled, minTravelMinutes, BLOCK_TEAM_RULE, workbookBlockPolicy, sessionIsSingle, blockPairConflict, workspaceIssues, recordTableModel, compareRecords, GENERAL_TABLES, TRAVEL_TABLES, generalModel, scheduleChecksModel, validateImport };
// For the scripts and checks that still read these as globals.
expose({ undoHistory, checkpoint, checkpointLocally, referenceLinks, renameReferences, renameModelInputs, recordIdentity, deletionBlock, validateRecordFields, freshBlocks, readForm, allSessions, minutes, clock, sessionRecord, sessionLabel, sessionType, teachingBlockCount, usesSabanciBlocks, configuredTeachingStarts, unavailableHours, validateTeachingPlacement, meetingValidation, calendarsMeet, isScheduled, minTravelMinutes, BLOCK_TEAM_RULE, workbookBlockPolicy, sessionIsSingle, blockPairConflict, workspaceIssues, recordTableModel, compareRecords, GENERAL_TABLES, TRAVEL_TABLES, generalModel, scheduleChecksModel, validateImport });
