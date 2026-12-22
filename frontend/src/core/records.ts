import { NO_EMAIL, data, days, options, rowsFor, schemas, titles } from './app.ts';


import { optionLabel } from './staff.ts';
import type { RecordKey, TableKey } from '../../../shared/workspace';
import type { FormRecord } from './app.ts';
import type { RecordDialogModel, RecordField } from './record-models.ts';

import type { MessageKey } from '../i18n.ts';


// Record pages (#courses/edit/N, #instructors/edit/N, #classrooms/edit/N) are drawn by React
// (frontend/src/records), which works them out from these models. The details form is saved
// by the workspace's submit handler (app.ts), which reads the fields by name.

// The fields of a record form: each schema field with its current value and choices. Building and
// Department offer only the buildings of the chosen campus and the departments of the chosen
// faculty (`choicesBy`, by the value of `dependsOn`).
const RECORD_FIELD_DEPENDENCIES: [string, string, TableKey, string, string][]=[['campus','building','buildings','campus','name'],['faculty','department','departments','faculty','abbreviation']];
// In the record dialog (`dialog`), a required number starts at 0.
const NONE_ASSIGNED: MessageKey='records.noneAssigned';

function recordFieldsModel(key: RecordKey, record: FormRecord={}, parent?: number, {dialog=false}={}): RecordField[]{
  const names=new Set(schemas[key].map(spec=>spec.key));
  return schemas[key].map(spec=>{
    const value=record[spec.key]??spec.default??(dialog&&spec.type==='number'&&!spec.optional?0:'');
    const field: RecordField={key:spec.key,label:spec.label,type:spec.type,required:!spec.optional,value:''};
    if(spec.type==='select'){
      const selected=spec.multiple?(Array.isArray(value)?value:[]):value?[String(value)]:[];
      field.multiple=Boolean(spec.multiple);
      field.value=spec.multiple?selected:String(value);
      field.empty=spec.optional&&!spec.multiple?(spec.emptyLabel||NONE_ASSIGNED):null;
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

// The fields most people fill in; the rest wait under "More details". A record not listed shows them all.
const MAIN: Partial<Record<RecordKey, string[]>>={
  courses:['code','department'],
  sections:['name','demand','instructor','classroom','day','start','end'],
  labs:['name','activityType','demand','linkedSection','instructor','classroom','day','start','end'],
  instructors:['name','surname','department','email'],
  classrooms:['code','capacity','building','type'],
};
const HEADINGS: Partial<Record<RecordKey, [MessageKey, MessageKey]>>={
  courses:['records.addCourse','records.editCourse'],sections:['records.addASection','records.editSection'],labs:['records.addLab','records.editLab'],
  instructors:['records.addPerson','records.editPerson'],classrooms:['records.addClassroom','records.editClassroom'],
  campuses:['records.addCampus','records.editCampus'],buildings:['records.addBuilding','records.editBuilding'],
  faculties:['records.addFaculty','records.editFaculty'],departments:['records.addDepartment','records.editDepartment'],
  classroomTypes:['records.addClassroomType','records.editClassroomType'],campusTravel:['records.addTravel','records.editTravel'],
  buildingTravel:['records.addTravel','records.editTravel'],campusBuildingTravel:['records.addTravel','records.editTravel'],
};

// The Add / Edit dialog of any record (the [data-action] buttons, app.ts). Sections and labs also
// take extra weekly meetings.
function recordDialogModel(key: RecordKey, index?: number, parent?: number): RecordDialogModel{
  const adding=index===undefined,record: FormRecord=adding?{}:rowsFor(key,parent)[index]||{};
  const heading=HEADINGS[key];
  const model: RecordDialogModel={key,index,parent,adding,title:heading?heading[adding?0:1]:titles[key],hint:null,
    fields:recordFieldsModel(key,record,parent,{dialog:true})};
  const main=MAIN[key];
  for(const field of model.fields){
    // A campus or faculty is only a question when there are several.
    if(main)field.more=!main.includes(field.key)&&!(['campus','faculty'].includes(field.key)&&(field.options?.length||0)>1);
    if(key==='instructors'&&field.key==='email'&&String(field.value).endsWith(NO_EMAIL))field.value='';
    if(adding&&key==='classrooms'&&field.key==='capacity')field.value='';
  }
  if(['sections','labs'].includes(key)){
    if(adding)model.hint='records.youCanAssignTheInstructor';
    model.meetings={list:record.additionalMeetings||[],days,rooms:options('classroomCodes')};
  }
  return model;
}


export {
  RECORD_FIELD_DEPENDENCIES, recordFieldsModel, recordDialogModel,
};

