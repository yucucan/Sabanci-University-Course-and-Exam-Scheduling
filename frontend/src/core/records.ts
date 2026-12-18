import { courseIsEnabled, data, days, options, persist, rowsFor, schemas, titles } from './app.ts';
import { allSessions, checkpoint, isScheduled, recordTableModel, usesSabanciBlocks } from './workspace.ts';
import { roomHref } from './occupancy.ts';
import { assistantFields, optionLabel, sessionsForStaff, staffAssignment, staffHref, staffName } from './staff.ts';
import type { Classroom, Constraint, Instructor, RecordKey, TableKey } from '../../../shared/workspace';
import type { FormRecord } from './app.ts';
import type { AvailabilityRow, CoursePage, RecordDialogModel, RecordField, RecordPageModel, RoomPage, StaffPage } from './record-models.ts';
import type { RecordTableOptions } from './workspace.ts';
import { expose } from './expose.ts';

// Record pages (#courses/edit/N, #instructors/edit/N, #classrooms/edit/N) are drawn by React
// (frontend/src/records), which works them out from these models. The details form is saved
// by the workspace's submit handler (app.ts), which reads the fields by name.

// The fields of a record form: each schema field with its current value and choices. Building and
// Department offer only the buildings of the chosen campus and the departments of the chosen
// faculty (`choicesBy`, by the value of `dependsOn`).
const RECORD_FIELD_DEPENDENCIES: [string, string, TableKey, string, string][]=[['campus','building','buildings','campus','name'],['faculty','department','departments','faculty','abbreviation']];
// In the record dialog (`dialog`), a required number starts at 0.
function recordFieldsModel(key: RecordKey, record: FormRecord={}, parent?: number, {dialog=false}={}): RecordField[]{
  const names=new Set(schemas[key].map(spec=>spec.key));
  return schemas[key].map(spec=>{
    const value=record[spec.key]??spec.default??(dialog&&spec.type==='number'&&!spec.optional?0:'');
    const field: RecordField={key:spec.key,label:spec.label,type:spec.type,required:!spec.optional,value:''};
    if(spec.type==='select'){
      const selected=spec.multiple?(Array.isArray(value)?value:[]):value?[String(value)]:[];
      field.multiple=Boolean(spec.multiple);
      field.value=spec.multiple?selected:String(value);
      field.empty=spec.optional&&!spec.multiple?(spec.emptyLabel||'None assigned'):null;
      field.options=[...new Set([...options(spec.options,parent),...selected])]
        .map(v=>({value:v,label:typeof spec.options==='string'?optionLabel(spec.options,v):v}));
      const dependency=RECORD_FIELD_DEPENDENCIES.find(([from,to])=>to===spec.key&&names.has(from));
      if(dependency){
        const [from,,source,parentProp,valueProp]=dependency;
        field.dependsOn=from;
        const choicesBy: Record<string, string[]>=field.choicesBy={};
        for(const row of data[source] as FormRecord[])(choicesBy[row[parentProp]]||=[]).push(row[valueProp]);
      }
    }else{
      field.value=value===null?'':String(value);
      if(spec.type==='number')Object.assign(field,{min:spec.min??0,max:spec.max,step:spec.step||1});
    }
    return field;
  });
}

// The weekly availability grid of a staff member or a classroom: one row per teaching block.
function availabilityModel(key: 'instructors' | 'classrooms', index: number): AvailabilityRow[]{
  const record=data[key][index],use40=usesSabanciBlocks();
  return Array.from({length:11},(_,i)=>i+8).map(hour=>{
    const label=use40?`${String(hour).padStart(2,'0')}:40–${String(hour+1).padStart(2,'0')}:30`:`${String(hour).padStart(2,'0')}:00`;
    return {label,cells:days.map((day,j)=>{const slot=j+'-'+hour;return {day,slot,state:record.availability?.[slot]||'Available'};})};
  });
}
// Available → Preferred → Unavailable → Available.
function cycleAvailability(key: 'instructors' | 'classrooms', index: number, slot: string){
  const record: Instructor | Classroom | undefined=data[key]?.[index];if(!record)return;
  checkpoint();
  const states=['Available','Preferred','Unavailable'];
  const availability=record.availability||={};
  availability[slot]=states[(states.indexOf(availability[slot]||'Available')+1)%3] as typeof availability[string];
  persist();
}

// A record page; `tables` holds the search and column order of a course's lists. Courses list their sections, labs and term distributions (with links to the
// teaching staff named in them); staff and classrooms show their availability and assignments, and
// staff the constraints that name them.
function recordPageModel(key: string, index: number, tables: Partial<Record<string, {query?: string, sort?: string}>>={}): RecordPageModel{
  if(key!=='courses'&&key!=='instructors'&&key!=='classrooms')return {key,index,missing:true};
  const record: FormRecord | undefined=data[key]?.[index];
  if(!record)return {key,index,missing:true};
  const model={
    index,missing:false as const,listTitle:titles[key],
    title:key==='instructors'?record.name+' '+record.surname:record.code+' · '+record.name,
    description:key==='courses'?'Faculty intake attributes, alternative weekly patterns (e.g., 2+2 or 3+1), enrollment distributions, and section assignments.':'Edit details and scheduling preferences.',
    fields:recordFieldsModel(key,record),
    // Changes whenever the record does, so the form shows the saved values again (after Undo, say).
    version:JSON.stringify(record)
  };
  if(key==='courses'){
    const staffLink=(session: FormRecord,column: string)=>{
      const person=column==='instructor'?data.instructors.find(p=>staffName(p)===session.instructor)
        :assistantFields.some(([field])=>field===column)?data.instructors.find(p=>p.email===session[column]):null;
      return person?{href:staffHref(person),text:staffName(person)}:null;
    };
    const table=(child: 'sections' | 'labs' | 'distributions')=>{
      const options: RecordTableOptions={...tables[child],parent:index,link:child==='distributions'?null:staffLink};
      return {...recordTableModel(child,options),query:'',sort:'',...tables[child]};
    };
    const page: CoursePage={key,...model,enabled:courseIsEnabled(record),
      children:{sections:table('sections'),labs:table('labs'),distributions:table('distributions')}};
    return page;
  }
  const availability=availabilityModel(key,index);
  if(key==='instructors'){
    const person=record as Instructor;
    const page: StaffPage={key,...model,availability,href:staffHref(person),
      assignments:sessionsForStaff(person).map(s=>({name:s.name,courseIndex:s.courseIndex,role:staffAssignment(person,s),
        time:isScheduled(s)?s.day+' '+s.start+'–'+s.end:'Not scheduled',classroom:s.classroom||''})),
      constraints:(['hardConstraints','softConstraints'] as const).flatMap(rules=>(data[rules] as Constraint[]).flatMap((rule,i)=>
        Array.isArray(rule.staffEmails)&&rule.staffEmails.includes(person.email)?[{key:rules,index:i,name:rule.name,hard:rules==='hardConstraints'}]:[]))};
    return page;
  }
  const page: RoomPage={key,...model,availability,href:roomHref(record.code),
    assignments:allSessions().filter(s=>s.classroom===record.code)
      .map(s=>({name:s.name,instructor:s.instructor||'',classroom:s.classroom!,demand:s.demand??''}))};
  return page;
}

// The Add / Edit dialog of any record (the [data-action] buttons, app.ts). Sections and labs also
// take extra weekly meetings; an exam being edited takes extra rooms with their proctors and surname
// ranges (a new exam is placed by Allocate rooms and times instead); a constraint links teaching
// staff through a picker.
function recordDialogModel(key: RecordKey, index?: number, parent?: number): RecordDialogModel{
  const adding=index===undefined,record: FormRecord=adding?{}:rowsFor(key,parent)[index]||{};
  const model: RecordDialogModel={key,index,parent,adding,title:titles[key],hint:null,
    fields:recordFieldsModel(key,record,parent,{dialog:true}),staffPicker:false};
  if(['sections','labs'].includes(key)){
    model.hint={className:'section-form-hint',text:'You can assign the instructor, room, and time later.'};
    model.meetings={list:record.additionalMeetings||[],days,rooms:options('classroomCodes')};
  }
  if(key==='exams'){
    if(adding){
      model.fields=model.fields.filter(field=>!['date','start','end','classroom'].includes(field.key));
      model.hint={className:'exam-form-hint',text:'After saving, open Allocate rooms and times to place the exam. If the preferred classroom type is unavailable, the allocator can use another suitable room.'};
    }else{
      model.hint={className:'exam-form-hint',text:'To return this exam to automatic allocation, clear the assigned date, times, and classroom.'};
      model.examRooms={rooms:data.classrooms.map(room=>room.code),extra:record.extraRooms||[],details:record.roomDetails||[],
        staff:data.instructors.map(person=>({email:person.email,name:staffName(person)}))};
    }
  }
  model.staffPicker=['hardConstraints','softConstraints'].includes(key);
  return model;
}


export { RECORD_FIELD_DEPENDENCIES, recordFieldsModel, availabilityModel, cycleAvailability, recordPageModel, recordDialogModel };
// For the scripts and checks that still read these as globals.
expose({ RECORD_FIELD_DEPENDENCIES, recordFieldsModel, availabilityModel, cycleAvailability, recordPageModel, recordDialogModel });
