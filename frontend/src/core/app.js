/* Plain JavaScript: no server, database, framework, or installation required. */
import { expose } from './expose.js';

const STORAGE_KEY = 'defterdar-proposal-v2';
const clone = value => JSON.parse(JSON.stringify(value));
let data = clone(window.EXAMPLE_DATA);
// A saved workspace keeps every table of the example; workbook inputs (modelInputs) are an object, not a table.
function savedWorkspaceFits(saved,example){
 if(!saved||typeof saved!=='object'||Array.isArray(saved))return false;
 return Object.keys(example).every(k=>Array.isArray(example[k])
  ?Array.isArray(saved[k])
  :saved[k]===undefined||(saved[k]!==null&&typeof saved[k]==='object'&&!Array.isArray(saved[k])));
}
try { const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); if (savedWorkspaceFits(saved,data)) data=saved; } catch (_) {}
const main = document.querySelector('#main');
const dialog = document.querySelector('#editor');
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const foldSearch = value => String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i').toLowerCase();
const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const courseIsEnabled = course => course.scheduleStatus !== 'Off';
const field = (key,label,type='text',options=null) => ({key,label,type,options});
const f = field;
const schemas = {
 campuses:[f('name','Campus name')], buildings:[f('name','Building name'),f('campus','Campus','select','campuses')],
 faculties:[f('name','Faculty name')],departments:[f('name','Department name'),f('abbreviation','Abbreviation'),f('faculty','Faculty','select','faculties')],
 buildingScores:[f('department','Department','select','departmentCodes'),f('building','Building','select','buildings'),f('score','Score','number')],
 classroomTypes:[f('name','Classroom type')],courseTypes:[f('name','Course type')],
 timeStructure:[f('day','Day','select',days),f('start','Start time','time'),f('end','End time','time')],
 campusTravel:[f('from','From campus','select','campuses'),f('to','To campus','select','campuses'),f('minutes','Minimum minutes','number')],
 buildingTravel:[f('from','From building','select','buildings'),f('to','To building','select','buildings'),f('minutes','Minimum minutes','number')],
 campusBuildingTravel:[f('from','From campus','select','campuses'),f('to','To building','select','buildings'),f('minutes','Minimum minutes','number')],
 instructors:[f('name','Name'),f('surname','Surname'),f('email','Email','email'),f('faculty','Faculty','select','faculties'),f('department','Department','select','departmentCodes'),f('min','Min working hours per day','number'),f('max','Max working hours per day','number')],
 classrooms:[f('code','Code'),f('name','Name'),f('capacity','Capacity','number'),f('type','Type','select','classroomTypes'),f('campus','Campus','select','campuses'),f('building','Building','select','buildings'),f('gap','Minimum minutes between classes','number')],
 courses:[f('code','Course code'),f('name','Course name'),f('department','Department','select','departmentCodes'),f('patterns','Patterns (comma separated)')],
 standardRules:[f('name','Rule name'),f('type','Rule type','select',['Same Time','Different Time','Same Day','Different Day']),f('elements','Course / section elements (comma separated)')],
 orderRules:[f('name','Rule name'),f('before','Before elements (comma separated)'),f('after','After elements (comma separated)')],
 sections:[
  f('name','Section name'),f('demand','Expected students','number'),
  {...f('instructor','Instructor','select','instructorNames'),optional:true,emptyLabel:'Unassigned'},
  {...f('classroom','Classroom','select','classroomCodes'),optional:true,emptyLabel:'Unassigned'},
  {...f('day','Day','select',days.map(d=>d.toUpperCase())),optional:true,emptyLabel:'Unassigned'},
  {...f('start','Start time','time'),optional:true},{...f('end','End time','time'),optional:true}
 ],
 labs:[
  f('name','Lab / recitation name'),{...f('activityType','Activity type','select',['Lab','Recitation']),optional:true,default:'Lab',emptyLabel:'Use default (Lab)'},
  {...f('linkedSection','Linked lecture section','select','courseSections'),optional:true,emptyLabel:'Entire course'},
  {...f('instructor','Instructor','select','instructorNames'),optional:true,emptyLabel:'Unassigned'},
  {...f('classroom','Classroom','select','classroomCodes'),optional:true,emptyLabel:'Unassigned'},
  f('demand','Expected students','number'),f('scheduleType','Schedule type','select',['Weekly','Biweekly']),
  {...f('pattern','Pattern'),optional:true},
  {...f('day','Day','select',days.map(d=>d.toUpperCase())),optional:true,emptyLabel:'Unassigned'},
  {...f('start','Start time','time'),optional:true},{...f('end','End time','time'),optional:true}
 ],
 exams:[
  f('course','Course','select','courseCodes'),f('type','Exam type','select',['Midterm','Final']),
  {...f('duration','Duration (minutes)','number'),min:1,default:120},f('demand','Expected students','number'),
  {...f('preferredClassroomType','Preferred classroom type','select','classroomTypes'),optional:true,emptyLabel:'No preference'},
  {...f('invigilator','Invigilator','select','staffEmails'),optional:true,emptyLabel:'Unassigned'},
  {...f('date','Assigned date','date'),optional:true},{...f('start','Assigned start','time'),optional:true},
  {...f('end','Assigned end','time'),optional:true},
  {...f('classroom','Assigned classroom','select','classroomCodes'),optional:true,emptyLabel:'Unassigned'}
 ],
 examWindows:[f('type','Exam type','select',['Midterm','Final']),f('date','Date','date'),f('start','Earliest start','time'),f('end','Latest finish','time')],
 distributions:[f('term','Term','number'),f('department','Department','select','departmentCodes'),f('percentage','Percentage','number')]
};
const titles={campuses:'Campuses',buildings:'Buildings',faculties:'Faculties',departments:'Departments',buildingScores:'Score Building',classroomTypes:'Classroom Types',courseTypes:'Course Types',timeStructure:'Time Structure',campusTravel:'Campus to Campus',buildingTravel:'Building to Building',campusBuildingTravel:'Campus to Building',instructors:'Instructors',classrooms:'Classrooms',courses:'Courses',standardRules:'Standard Rules',orderRules:'Order Rules',sections:'Sections',labs:'Labs and recitations',distributions:'Percentage Distribution of the Course by the Terms'};
schemas.classrooms.push({...f('examCapacity','Exam seats','number'),optional:true},{...f('equipment','Equipment (semicolon separated)'),optional:true});
schemas.exams.push({...f('confirmedGroups','Confirmed student or cohort IDs (comma separated)'),optional:true});
schemas.instructors.push({...f('accessRoomType','Accessibility room type request','select','classroomTypes'),optional:true,emptyLabel:'No preference'});
for(const key of ['sections','labs'])schemas[key].push({...f('fromDate','First teaching date','date'),optional:true},{...f('toDate','Last teaching date','date'),optional:true});
schemas.labs.push({...f('weekAnchor','Week containing first biweekly meeting','date'),optional:true});
let activeEdit = null;
titles.exams='Exam';
titles.examWindows='Exam window';
function notify(message){
 // A modal dialog sits in the browser's top layer, above the toast: show the message inside it.
 const open=document.querySelector('dialog[open]');
 if(open&&open.id==='editor'&&open.dataset.reactRoot!==undefined)open.dispatchEvent(new CustomEvent('defterdar-error',{detail:message}));
 else if(open){
  let note=open.querySelector('.dialog-error');
  if(!note){note=document.createElement('p');note.className='dialog-error';note.setAttribute('role','alert');const head=open.querySelector('.dialog-heading');if(head)head.after(note);else open.prepend(note);}
  note.textContent=message;note.hidden=false;
  clearTimeout(notify.dialogTimer);notify.dialogTimer=setTimeout(()=>{note.hidden=true;},6000);
 }
 const t=document.querySelector('#toast');t.textContent=message;t.style.display='block';clearTimeout(notify.timer);notify.timer=setTimeout(()=>t.style.display='none',3000);}
// An open shared semester (shared.js) saves to the server instead: it sets workspaceHooks.persist,
// and workspaceHooks.checkpoint for Undo (checkpoint, workspace.js).
const workspaceHooks={persist:null,checkpoint:null};
function persist(){return workspaceHooks.persist?workspaceHooks.persist():persistLocally();}
function persistLocally(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(data));return true;}catch(_){notify('Changes are in memory only. Export data to keep them.');return false;}}
function options(source,parent){if(Array.isArray(source))return source;if(source==='teachingAssistantEmails')return data.instructors.filter(p=>staffRole(p)==='Teaching Assistant').map(p=>p.email);if(source==='learningAssistantEmails')return data.instructors.filter(p=>staffRole(p)==='Learning Assistant').map(p=>p.email);if(source==='courseSections')return (data.courses[parent]?.sections||[]).map(r=>r.name);if(source==='departmentCodes')return data.departments.map(r=>r.abbreviation);if(source==='instructorNames')return data.instructors.map(r=>r.name+' '+r.surname);if(source==='classroomCodes')return data.classrooms.map(r=>r.code);if(source==='courseCodes')return data.courses.map(r=>r.code);if(source==='staffEmails')return data.instructors.map(r=>r.email);return (data[source]||[]).map(r=>r.name);}
function rowsFor(key,parent){return parent===undefined?data[key]:data.courses[parent][key];}
function panel(title,content,open=false){return `<details class="panel" ${open?'open':''}><summary>${esc(title)}</summary><div class="panel-content">${content}</div></details>`;}
function heading(title,description){return `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div></div>`;}
// The record dialog is drawn by React (frontend/src/records/RecordDialog.jsx; src/records/dialogState.js
// replaces this function). It is saved by the submit handler below.
// Add and Edit open the record dialog. React draws it (src/records/dialogState.js sets editHooks.open).
const editHooks={open:null};
function edit(key,index,parent){activeEdit={key,index,parent};if(editHooks.open)editHooks.open(key,index,parent);else dialog.showModal();}
// The app's frame for the current route: the sidebar and the workspace margin. React draws #main
// (react-shell.js wraps this) and names the tab. The older route #exams/allocate is renamed, and
// the planning fields are filled in for workspaces saved, restored or imported before they existed.
// Run around render(): shared semesters (shared.js), the React app (react-shell.js) and the sidebar
// (ui-enhancements.js) add their own steps, in that order.
const renderHooks={before:[],after:[]};
function beforeRender(hook){renderHooks.before.push(hook);}
function afterRender(hook){renderHooks.after.push(hook);}
function render(){
  for(const hook of renderHooks.before)hook();
  if(location.hash==='#exams/allocate')history.replaceState(null,'','#exam-allocation');
  if(typeof normalizePlanningData==='function')normalizePlanningData(data);
  const page=location.hash.slice(1).split('/')[0]||'dashboard';
  document.querySelectorAll('nav a').forEach(a=>{
    const selected=a.hash==='#'+page;
    a.classList.toggle('active',selected);
    if(selected)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  document.querySelector('#sidebar').hidden=page==='login';
  document.querySelector('#workspace').style.marginLeft=page==='login'?'0':'';
  document.querySelector('#workspace').classList.toggle('login-workspace',page==='login');
  for(const hook of renderHooks.after)hook();
}
function readFormFields(form,key){
 return Object.fromEntries(schemas[key].map(spec=>{
  if(spec.multiple){
   const select=form.elements[spec.key];
   return [spec.key,select.disabled?[]:Array.from(select.selectedOptions,option=>option.value)];
  }
  const value=form.elements[spec.key]?.value??'';
  return [spec.key,spec.type==='number'&&value!==''?Number(value):value.trim()];
 }));
}
// A record's problems before a save or JSON import, checked in turn: these basics, its fields and
// references (workspace.js), staff (staff.js) and planning values (planning.js).
function validate(record,key,index,parent){return validateBasics(record,key)||validateRecordFields(record,key,index,parent)||validateStaffRecord(record,key,index,parent)||validatePlanningRecord(record,key)||'';}
function validateBasics(record,key){if(key==='instructors'&&record.min>record.max)return 'Minimum working hours must not exceed maximum.';if(key==='distributions'&&record.percentage>100)return 'Percentage must be between 0 and 100.';if(key==='timeStructure'&&record.start>=record.end)return 'End time must be later than start time.';if(key==='classrooms'&&!data.buildings.some(b=>b.name===record.building&&b.campus===record.campus))return 'Choose a building belonging to the selected campus.';return '';}
document.addEventListener('submit',e=>{e.preventDefault();let ctx=e.target.id==='edit-form'?activeEdit:e.target.id==='detail-form'?{key:e.target.dataset.key,index:Number(e.target.dataset.index)}:null;if(!ctx)return;const {key,index,parent}=ctx,record=readForm(e.target,key),error=validate(record,key,index,parent)||(typeof validateTeachingPlacement==='function'?validateTeachingPlacement(record,key):'');if(error){notify(error);return;}const rows=rowsFor(key,parent);
 const identity=recordIdentity(key,record);
 if(identity&&rows.some((row,i)=>i!==index&&recordIdentity(key,row)===identity)){
  notify('A record with this identifier already exists.');return;
 }
 if(typeof checkpoint==='function')checkpoint();
 if(index===undefined){if(key==='courses')Object.assign(record,{sections:[],labs:[],distributions:[]});rows.push(record);}else{const old=rows[index];if(typeof renameReferences==='function')renameReferences(key,old,record,parent);if(key==='instructors'||key==='classrooms'){const from=key==='instructors'?old.name+' '+old.surname:old.code,to=key==='instructors'?record.name+' '+record.surname:record.code,prop=key==='instructors'?'instructor':'classroom';data.courses.forEach(c=>[...c.sections,...c.labs].forEach(s=>{if(s[prop]===from)s[prop]=to;}));}rows[index]={...old,...record};}const saved=persist();dialog.close();render();if(saved)notify('Changes saved');});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;const key=b.dataset.key,index=b.dataset.index===undefined?undefined:Number(b.dataset.index),parent=b.dataset.parent===undefined?undefined:Number(b.dataset.parent);if(b.dataset.action==='add'||b.dataset.action==='edit')edit(key,index,parent);if(b.dataset.action==='delete'){if(typeof deletionBlock==='function'){const reason=deletionBlock(key,index,parent);if(reason){notify(reason);return;}}if(!confirm('Delete this record? You can undo this change.'))return;if(typeof checkpoint==='function')checkpoint();rowsFor(key,parent).splice(index,1);const saved=persist();render();if(saved)notify('Record deleted');}});
document.addEventListener('input',e=>{if(!e.target.matches('.search')||e.target.closest('[data-react-root]'))return;const wrapper=e.target.closest('.data-table'),q=foldSearch(e.target.value);let count=0;wrapper.querySelectorAll('tbody tr').forEach(row=>{row.hidden=!foldSearch(row.textContent).includes(q);if(!row.hidden)count++;});wrapper.querySelector('.row-count').textContent=count+' matching records';});
document.querySelector('#reset').onclick=()=>{const shared=typeof window.sharedSemesterName==='function'?window.sharedSemesterName():'';if(confirm(shared?`Replace the shared semester "${shared}" with the default data for every planner? Undo change in Shared semesters can restore it.`:'Replace the current workspace with the default data? Use Undo to recover your previous records.')){if(typeof checkpoint==='function')checkpoint();data=clone(window.EXAMPLE_DATA);const saved=persist();render();if(saved)notify('Default data restored');}};
function downloadJson(filename,value){
 const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
 const link=document.createElement('a');
 link.href=url;
 link.download=filename;
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.querySelector('#export').onclick=()=>downloadJson('defterdar-data.json',data);
window.addEventListener('hashchange',()=>render());render();

function setData(value) {
  data = value;
  return value;
}

export { editHooks, STORAGE_KEY, clone, data, savedWorkspaceFits, main, dialog, esc, foldSearch, days, courseIsEnabled, field, f, schemas, titles, activeEdit, notify, workspaceHooks, persist, persistLocally, options, rowsFor, panel, heading, edit, renderHooks, beforeRender, afterRender, render, readFormFields, validate, validateBasics, downloadJson, setData };
// For the scripts and checks that still read these as globals.
expose({ editHooks, STORAGE_KEY, clone, savedWorkspaceFits, main, dialog, esc, foldSearch, days, courseIsEnabled, field, f, schemas, titles, notify, workspaceHooks, persist, persistLocally, options, rowsFor, panel, heading, edit, renderHooks, beforeRender, afterRender, render, readFormFields, validate, validateBasics, downloadJson, setData }, {
  data: [() => data, (value) => { data = value; }],
  activeEdit: [() => activeEdit, (value) => { activeEdit = value; }],
});
