'use strict';
// Record pages (#courses/edit/N, #instructors/edit/N, #classrooms/edit/N) are drawn by React
// (frontend/src/records, via records-bridge.js). These are their models. The details form is saved
// by the workspace's submit handler (app.js), which reads the fields by name.

// The fields of a record form: each schema field with its current value and choices. Building and
// Department offer only the buildings of the chosen campus and the departments of the chosen
// faculty (`choicesBy`, by the value of `dependsOn`), as syncSelectors does for classic forms.
const RECORD_FIELD_DEPENDENCIES=[['campus','building','buildings','campus','name'],['faculty','department','departments','faculty','abbreviation']];
function recordFieldsModel(key,record={},parent){
  const names=new Set(schemas[key].map(spec=>spec.key));
  return schemas[key].map(spec=>{
    const value=record[spec.key]??spec.default??'';
    const field={key:spec.key,label:spec.label,type:spec.type,required:!spec.optional};
    if(spec.type==='select'){
      const selected=spec.multiple?(Array.isArray(value)?value:[]):value?[String(value)]:[];
      field.multiple=Boolean(spec.multiple);
      field.value=spec.multiple?selected:String(value);
      field.empty=spec.optional&&!spec.multiple?(spec.emptyLabel||'None assigned'):null;
      field.options=[...new Set([...options(spec.options,parent),...selected])]
        .map(v=>({value:v,label:typeof optionLabel==='function'?optionLabel(spec.options,v):v}));
      const dependency=RECORD_FIELD_DEPENDENCIES.find(([from,to])=>to===spec.key&&names.has(from));
      if(dependency){
        const [from,,source,parentProp,valueProp]=dependency;
        field.dependsOn=from;
        field.choicesBy={};
        for(const row of data[source])(field.choicesBy[row[parentProp]]||=[]).push(row[valueProp]);
      }
    }else{
      field.value=value===null?'':String(value);
      if(spec.type==='number')Object.assign(field,{min:spec.min??0,max:spec.max,step:spec.step||1});
    }
    return field;
  });
}

// The weekly availability grid of a staff member or a classroom: one row per teaching block.
function availabilityModel(key,index){
  const record=data[key][index],use40=usesSabanciBlocks();
  return Array.from({length:11},(_,i)=>i+8).map(hour=>{
    const label=use40?`${String(hour).padStart(2,'0')}:40–${String(hour+1).padStart(2,'0')}:30`:`${String(hour).padStart(2,'0')}:00`;
    return {label,cells:days.map((day,j)=>{const slot=j+'-'+hour;return {day,slot,state:record.availability?.[slot]||'Available'};})};
  });
}
// Available → Preferred → Unavailable → Available.
function cycleAvailability(key,index,slot){
  const record=data[key]?.[index];if(!record)return;
  checkpoint();
  const states=['Available','Preferred','Unavailable'];
  record.availability||={};
  record.availability[slot]=states[(states.indexOf(record.availability[slot]||'Available')+1)%3];
  persist();
}

// A record page; `tables` holds the search and column order of a course's lists. Courses list their sections, labs and term distributions (with links to the
// teaching staff named in them); staff and classrooms show their availability and assignments, and
// staff the constraints that name them.
function recordPageModel(key,index,tables={}){
  const record=data[key]?.[index];
  if(!record)return {key,index,missing:true};
  const model={
    key,index,missing:false,listTitle:titles[key],
    title:key==='instructors'?record.name+' '+record.surname:record.code+' · '+record.name,
    description:key==='courses'?'Faculty intake attributes, alternative weekly patterns (e.g., 2+2 or 3+1), enrollment distributions, and section assignments.':'Edit details and scheduling preferences.',
    fields:recordFieldsModel(key,record),
    // Changes whenever the record does, so the form shows the saved values again (after Undo, say).
    version:JSON.stringify(record)
  };
  if(key==='courses'){
    const staffLink=(session,column)=>{
      const person=column==='instructor'?data.instructors.find(p=>staffName(p)===session.instructor)
        :assistantFields.some(([field])=>field===column)?data.instructors.find(p=>p.email===session[column]):null;
      return person?{href:staffHref(person),text:staffName(person)}:null;
    };
    model.enabled=courseIsEnabled(record);
    model.children=Object.fromEntries(['sections','labs','distributions'].map(child=>[child,
      {...recordTableModel(child,{...tables[child],parent:index,link:child==='distributions'?null:staffLink}),...tables[child]}]));
    return model;
  }
  model.availability=availabilityModel(key,index);
  if(key==='instructors'){
    model.href=staffHref(record);
    model.assignments=sessionsForStaff(record).map(s=>({name:s.name,courseIndex:s.courseIndex,role:staffAssignment(record,s),
      time:isScheduled(s)?s.day+' '+s.start+'–'+s.end:'Not scheduled',classroom:s.classroom||''}));
    model.constraints=['hardConstraints','softConstraints'].flatMap(rules=>data[rules].flatMap((rule,i)=>
      Array.isArray(rule.staffEmails)&&rule.staffEmails.includes(record.email)?[{key:rules,index:i,name:rule.name,hard:rules==='hardConstraints'}]:[]));
  }else{
    model.href=roomHref(record.code);
    model.assignments=allSessions().filter(s=>s.classroom===record.code)
      .map(s=>({name:s.name,instructor:s.instructor||'',classroom:s.classroom,demand:s.demand??''}));
  }
  return model;
}
