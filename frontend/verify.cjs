// Run from the repository root: node frontend/verify.cjs
// Uses the development dependency jsdom; the static website itself has no runtime dependencies.
const {JSDOM} = require('jsdom');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('node:assert/strict');

const dom = new JSDOM(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), {
  url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true
});
const window = dom.window;
const document = window.document;
const context = dom.getInternalVMContext();
const evaluate = code => vm.runInContext(code, context);
window.confirm = () => true;
window.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
window.HTMLDialogElement.prototype.close = function() { this.open = false; };
for (const file of ['data.js', 'app.js', 'workspace.js', 'occupancy.js', 'staff.js', 'planning.js']) {
  evaluate(fs.readFileSync(path.join(__dirname, file), 'utf8'));
}
evaluate("Object.assign(roomView,{day:'MONDAY',start:'09:30',end:'10:30'});Object.assign(staffView,{day:'MONDAY',start:'09:30',end:'10:30'})");
const route = hash => { window.location.hash = hash; evaluate('render()'); };
const change = (selector, value) => {
  const input = document.querySelector(selector);
  input.value = value;
  input.dispatchEvent(new window.Event('change', {bubbles: true}));
};

try {
  // Existing screens and new deep links render without database or network access.
  for (const hash of ['dashboard', 'general', 'instructors', 'courses', 'rules', 'issues',
    'timetable', 'classrooms', 'classrooms/edit/0',
    'courses/edit/0', 'occupancy', 'occupancy/room/TH-101', 'planning']) {
    route(hash);
    assert.ok(document.querySelector('h1'), hash);
  }
  route('occupancy/room/does-not-exist');
  assert.equal(document.querySelector('h1').textContent, 'Classroom not found');
  route('occupancy/room/%E0%A4%A'); // Invalid encoded URL should show a useful empty state.
  assert.equal(document.querySelector('h1').textContent, 'Classroom not found');

  // One of nine rooms is occupied by CS101 on Monday morning in the starting data.
  assert.equal(evaluate("slotOccupancy(data.classrooms, 'MONDAY', '09:30', '10:30').occupied"), 1);
  assert.equal(evaluate("slotOccupancy(data.classrooms, 'MONDAY', '09:30', '10:30').percent"), 11);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '11:20', '12:20').free"), true);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '09:00', '09:30').free"), true);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '11:19', '12:00').occupied"), true);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '09:30', '10:30').seatFill"), 50);

  // Peak demand must not add together sequential classes or double-count rooms.
  evaluate(`data.courses[0].sections.push({...data.courses[0].sections[0], name:'Sequential', start:'11:20', end:'12:20', demand:40})`);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '09:30', '12:20').peakDemand"), 60);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '09:30', '12:20').collision"), false);
  evaluate(`data.courses[0].sections.push({...data.courses[0].sections[0], name:'Conflict', demand:80})`);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '09:30', '10:30').peakDemand"), 140);
  assert.equal(evaluate("roomWindow(data.classrooms[0], 'MONDAY', '09:30', '10:30').collision"), true);
  assert.equal(evaluate("slotOccupancy(data.classrooms, 'MONDAY', '09:30', '10:30').occupied"), 1);
  evaluate('data = clone(window.EXAMPLE_DATA)');

  // An empty but unavailable room cannot be advertised as free.
  evaluate("data.classrooms[1].availability = {'0-9':'Unavailable'}");
  assert.equal(evaluate("roomWindow(data.classrooms[1], 'MONDAY', '09:30', '10:30').free"), false);
  assert.equal(evaluate("roomWindow(data.classrooms[1], 'MONDAY', '09:30', '10:30').blocked"), true);
  assert.equal(evaluate("slotOccupancy(data.classrooms, 'MONDAY', '09:30', '10:30').blocked"), 1);
  evaluate('data = clone(window.EXAMPLE_DATA)');

  // Type and capacity filters affect both views; multiple types form a union.
  evaluate("roomView.types=['Computer Laboratory','Amphitheater']");
  assert.equal(evaluate('roomsInScope().length'), 3);
  evaluate('roomView.minSeats=100');
  assert.equal(evaluate('roomsInScope().length'), 2);
  evaluate("Object.assign(roomView,{types:[],minSeats:0})");
  // The classroom finder is drawn by React (tested in verify-proposal.cjs); here its model.
  const finder = () => evaluate('classroomFinderModel()');
  evaluate("roomView.status = 'occupied'");
  assert.equal(finder().rows.length, 1);
  assert.ok(finder().rows[0].href.startsWith('#occupancy/room/'));
  evaluate("Object.assign(roomView, {status: '', end: '08:00'})");
  assert.equal(finder().valid, false);
  assert.equal(finder().rows.length, 0);
  evaluate("Object.assign(roomView, {end: '10:30', day: ''})");
  assert.equal(finder().rows.length, 9);
  // Search narrows the rooms, and is cleared without losing other filters.
  evaluate("Object.assign(roomView, {day: 'MONDAY', query: 'TH-101', minSeats: 10})");
  assert.equal(finder().rows.length, 1);
  evaluate("roomView.query = ''");
  assert.equal(finder().rows.length, 9);
  evaluate("Object.assign(roomView, {minSeats: 0, day: '', start: '08:40', end: '19:30'})");

  // The heatmap and room pages are drawn by React (tested in verify-proposal.cjs); here their models.
  const monday = evaluate("occupancyModel().rows.flatMap(row => row.cells).find(cell => cell.day === 'MONDAY' && cell.start === '09:30')");
  assert.equal(monday.occupied, 1);
  evaluate(`roomView.selectedSlot = {day: 'MONDAY', start: '09:30', end: ${JSON.stringify(monday.end)}}`);
  assert.equal(evaluate('occupancyModel().inspector.rooms.length'), 9);
  assert.equal(evaluate("occupancyModel().inspector.rooms.filter(room => room.style === 'occupied').length"), 1);
  evaluate('roomView.selectedSlot = null');
  assert.ok(evaluate("roomTimetableModel('TH-101').sessions.some(s => s.name === 'CS101.01')"));
  assert.equal(evaluate("roomTimetableModel('does-not-exist')"), null);

  // No overlapping event is hidden behind another event in a room timetable.
  evaluate("const a=allSessions()[0]; globalThis.placed=layoutEvents([a,{...a,start:'10:00',end:'12:00'},{...a,start:'12:00',end:'13:00'}])");
  assert.equal(evaluate('placed[0].columns'), 2);
  assert.equal(evaluate('placed[1].columns'), 2);
  assert.equal(evaluate('placed[2].columns'), 1);

  // The presentation scenario demonstrates occupancy, capacity, and a valid repair.
  const beforeScenario = evaluate('JSON.stringify(data)');
  evaluate('loadPresentationExample()');
  assert.equal(evaluate("slotOccupancy(data.classrooms,'MONDAY','09:30','10:30').occupied"), 5);
  assert.equal(evaluate('validateImport(clone(data)).courses.length'), 12);
  // Room comparison is drawn by React (tested in verify-proposal.cjs); here the engine behind it.
  evaluate("globalThis.candidates=roomCandidates(allSessions().find(s=>sessionKey(s)===planningView.session),'',planningView.spaceWeight)");
  assert.equal(evaluate("candidates.find(c=>c.room.code==='AH-101').reasons.length"), 0);
  assert.ok(evaluate("candidates.find(c=>c.room.code==='TH-201').reasons.length") > 0);
  assert.equal(evaluate("applyRoomCandidate('TH-201')"), false);
  assert.equal(evaluate("applyRoomCandidate('AH-101')"), true);
  assert.equal(evaluate("data.courses[5].sections[0].classroom"), 'AH-101');
  assert.equal(evaluate("roomWindow(data.classrooms.find(r=>r.code==='TH-201'),'MONDAY','09:30','10:30').free"), true);
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.courses[5].sections[0].classroom'), 'TH-201');
  document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'), beforeScenario);

  // Malformed imports never replace the live workspace, and reference guards survive.
  const beforeImport = evaluate('JSON.stringify(data)');
  assert.throws(() => evaluate('validateImport({})'));
  assert.equal(evaluate('JSON.stringify(data)'), beforeImport);
  assert.ok(evaluate("deletionBlock('classrooms',0)").includes('used'));

  // Teaching-team schedules include optional assistants as well as lead teachers.
  evaluate('data=clone(window.EXAMPLE_DATA)');
  assert.equal(evaluate("data.instructors.filter(p=>staffRole(p)==='Teaching Assistant').length"),2);
  assert.equal(evaluate("data.instructors.filter(p=>staffRole(p)==='Learning Assistant').length"),2);
  assert.equal(evaluate("staffWindow(data.instructors.find(p=>p.email==='deniz.kaya@example.com'),'MONDAY','09:30','10:30').busy"),true);
  assert.equal(evaluate("staffWindow(data.instructors.find(p=>p.email==='deniz.kaya@example.com'),'MONDAY','11:20','12:20').free"),true);
  // The staff pages are drawn by React (tested in verify-proposal.cjs); here their models.
  const deniz = evaluate("staffScheduleModel('deniz.kaya@example.com')");
  assert.equal(evaluate("staffName(staffScheduleModel('deniz.kaya@example.com').person)"), 'Deniz Kaya');
  assert.ok(deniz.assigned.some(s => s.assignment === 'Teaching Assistant' && s.classroom === 'TH-101'));
  route('instructors/schedule/deniz.kaya%40example.com');
  assert.equal(document.querySelector('h1').textContent,'Deniz Kaya');
  route('instructors/schedule/not-found');
  assert.equal(document.querySelector('h1').textContent,'Staff member not found');
  route('instructors/schedule/%E0%A4%A');
  assert.equal(document.querySelector('h1').textContent,'Staff member not found');
  evaluate("staffView.slot={day:'MONDAY',start:'09:30',end:'10:30'}");
  assert.equal(evaluate('staffHeatmapModel().inspector.people.length'),13);
  assert.equal(evaluate("staffHeatmapModel().inspector.people.filter(p=>p.style==='occupied').length"),3);
  evaluate('staffView.slot=null');
  route('instructors');
  assert.equal(document.querySelector('h1').textContent,'Teaching staff');
  assert.ok(evaluate('staffFinderModel().rows[0].href').startsWith('#instructors/schedule/'));
  evaluate("staffView.roles=['Teaching Assistant','Learning Assistant']");
  assert.equal(evaluate('staffFinderModel().rows.length'),4);
  evaluate("staffView.status='busy'");
  assert.equal(evaluate('staffFinderModel().rows.length'),2);
  evaluate("Object.assign(staffView,{start:'10:30',end:'09:30'})");
  assert.equal(evaluate('staffFinderModel().valid'),false);
  evaluate("Object.assign(staffView,{roles:[],day:'MONDAY',start:'09:30',end:'10:30',status:''})");

  // Teacher filters in the existing timetable include assistant assignments.
  evaluate("timetableFilters.instructor='Deniz Kaya'");
  route('timetable');
  assert.ok([...document.querySelectorAll('.session-card')].some(card=>card.textContent.includes('CS101.01')));
  evaluate("timetableFilters.instructor=''");

  // Assignments are optional, constrained by role, and included in delete/rename guards.
  route('courses/edit/0');evaluate("edit('sections',0,0)");
  let staffForm=document.querySelector('#edit-form');
  assert.equal(staffForm.elements.teachingAssistant.required,false);
  assert.ok(staffForm.elements.teachingAssistant.textContent.includes('Deniz Kaya'));
  assert.equal(staffForm.elements.teachingAssistant.options.length,3);
  assert.ok(evaluate("deletionBlock('instructors',data.instructors.findIndex(p=>p.email==='deniz.kaya@example.com'))").includes('used'));
  assert.equal(evaluate("validate({...data.courses[0].sections[0],teachingAssistant:'',learningAssistant:''},'sections')"),'');
  assert.ok(evaluate("validate({...data.courses[0].sections[0],teachingAssistant:'mert.demir@example.com'},'sections')"));
  assert.ok(evaluate("validate({...data.courses[0].sections[0],instructor:'Deniz Kaya'},'sections')").includes('one assignment'));
  const taIndex=evaluate("data.instructors.findIndex(p=>p.email==='deniz.kaya@example.com')");
  evaluate(`edit('instructors',${taIndex})`);
  staffForm=document.querySelector('#edit-form');staffForm.elements.email.value='deniz.new@example.com';
  staffForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate('data.courses[0].sections[0].teachingAssistant'),'deniz.new@example.com');
  assert.ok(evaluate(`validate({...data.instructors[${taIndex}],role:'Instructor'},'instructors',${taIndex})`).includes('Remove'));
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.courses[0].sections[0].teachingAssistant'),'deniz.kaya@example.com');

  // Staff conflicts include cross-role assignments and block room recommendations.
  evaluate("data.courses[1].sections[0].day='MONDAY';data.courses[1].sections[0].start='09:30';data.courses[1].sections[0].end='11:20';data.courses[1].sections[0].teachingAssistant='deniz.kaya@example.com'");
  assert.equal(evaluate("staffWindow(data.instructors.find(p=>p.email==='deniz.kaya@example.com'),'MONDAY','09:30','10:30').collision"),true);
  assert.ok(evaluate("scheduleIssues().some(i=>i.title==='Teaching staff overlap')"));
  assert.equal(evaluate("roomCandidates(allSessions().find(s=>s.name==='CS101.01'),'',70).filter(c=>!c.reasons.length).length"),0);
  evaluate("data=clone(window.EXAMPLE_DATA);data.instructors.find(p=>p.email==='mert.demir@example.com').availability={'0-9':'Unavailable'}");
  assert.equal(evaluate("staffWindow(data.instructors.find(p=>p.email==='mert.demir@example.com'),'MONDAY','09:30','10:30').blocked"),true);
  assert.ok(evaluate("scheduleIssues().some(i=>i.title==='Assistant unavailable')"));

  // Older exports upgrade in memory; imports and assistant examples preserve existing records.
  evaluate('data=clone(window.EXAMPLE_DATA)');
  const legacy=evaluate("JSON.stringify(normalizeStaffData(clone(data)))");
  evaluate("const legacyWorkspace=clone(data);legacyWorkspace.instructors.forEach(p=>delete p.role);legacyWorkspace.courses.forEach(c=>[...c.sections,...c.labs].forEach(s=>{delete s.teachingAssistant;delete s.learningAssistant}));globalThis.upgraded=validateImport(legacyWorkspace)");
  assert.equal(evaluate("upgraded.instructors.every(p=>p.role==='Instructor')"),true);
  assert.equal(evaluate("upgraded.courses[0].sections[0].teachingAssistant"),'');
  assert.equal(evaluate('JSON.stringify(data)'),legacy);
  evaluate("data.instructors=data.instructors.filter(p=>staffRole(p)==='Instructor');data.courses.forEach(c=>[...c.sections,...c.labs].forEach(s=>{s.teachingAssistant='';s.learningAssistant=''}));addAssistantExamples()");
  assert.equal(evaluate('data.instructors.length'),13);
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.instructors.length'),9);
  evaluate('data=clone(window.EXAMPLE_DATA)');
  assert.equal(evaluate('validateImport(clone(data)).instructors.length'),13);

  // Email-derived policies are editable, persisted, undoable, and kept in their group.
  // The Rules page is a React page (checked in verify-proposal.cjs); here its models and the record
  // dialogs, opened with the same [data-action] buttons it draws.
  route('rules');
  const recordAction=(action,key,index)=>{
    const button=document.createElement('button');
    Object.assign(button.dataset,{action,key,...(index===undefined?{}:{index:String(index)})});
    document.body.append(button);button.click();button.remove();
  };
  const planningRuleCounts={hard:evaluate('planningRuleExamples.hardConstraints.length'),soft:evaluate('planningRuleExamples.softConstraints.length')};
  assert.equal(evaluate("constraintGroupModel('hardConstraints').count"),planningRuleCounts.hard);
  assert.equal(evaluate("constraintGroupModel('softConstraints').rules.length"),planningRuleCounts.soft);
  assert.ok(evaluate("constraintGroupModel('hardConstraints').rules.some(r=>r.name.includes('Registration & Add/Drop schedule freeze'))"));
  // By default hard constraints are listed by name and soft ones from highest to lowest importance.
  const softOrder=JSON.parse(evaluate("JSON.stringify(constraintGroupModel('softConstraints').rules.map(r=>r.importance))"));
  assert.deepEqual(softOrder,[...softOrder].sort((a,b)=>b-a));
  const hardOrder=JSON.parse(evaluate("JSON.stringify(constraintGroupModel('hardConstraints').rules.map(r=>r.name))"));
  assert.deepEqual(hardOrder,[...hardOrder].sort((a,b)=>a.localeCompare(b,'en',{numeric:true,sensitivity:'base'})));
  recordAction('add','softConstraints');
  let editor=document.querySelector('#edit-form');
  for(const [key,value] of Object.entries({name:'Example preference',scope:'Example course',requirement:'Use a preferred room when feasible.',importance:'50'}))editor.elements[key].value=value;
  editor.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate('data.softConstraints.length'),planningRuleCounts.soft+1);
  assert.equal(evaluate('JSON.parse(localStorage.getItem(STORAGE_KEY)).softConstraints.length'),planningRuleCounts.soft+1);
  assert.equal(evaluate("constraintGroupModel('softConstraints').count"),planningRuleCounts.soft+1);
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.softConstraints.length'),planningRuleCounts.soft);
  recordAction('edit','hardConstraints',0);
  editor=document.querySelector('#edit-form');
  editor.elements.requirement.value='Test revision <script>bad</script>';
  editor.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate('data.hardConstraints[0].requirement'),'Test revision <script>bad</script>');
  document.querySelector('#undo').click();
  recordAction('delete','softConstraints',0);
  assert.equal(evaluate('data.softConstraints.length'),planningRuleCounts.soft-1);
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.softConstraints.length'),planningRuleCounts.soft);
  // Hard ⇄ Soft keeps the importance; a whole number from 0 to 100; relationships and Undo.
  assert.equal(evaluate("moveConstraint('hardConstraints',0)"),planningRuleCounts.soft);
  assert.equal(evaluate('data.softConstraints.at(-1).importance'),50);
  assert.equal(evaluate(`setConstraintImportance(${planningRuleCounts.soft},'101')`),false);
  assert.equal(evaluate(`setConstraintImportance(${planningRuleCounts.soft},'0')`),true);
  assert.equal(evaluate("moveConstraint('softConstraints',data.softConstraints.length-1)"),planningRuleCounts.hard-1);
  assert.equal(evaluate('data.hardConstraints.at(-1).importance'),0);
  for(let i=0;i<3;i++)document.querySelector('#undo').click();
  assert.equal(evaluate('data.hardConstraints.length'),planningRuleCounts.hard);
  assert.equal(evaluate("relationshipTableModel('standardRules').rows.length"),evaluate('data.standardRules.length'));

  // Faculty metadata preserves unknown numbers as blank; decimal credits round-trip.
  // The Courses list is a React page (checked in verify-proposal.cjs); here its model and the add dialog.
  route('courses');
  assert.equal(evaluate('intakeRegisterModel().columns.length'),19);
  evaluate("edit('courses')");
  assert.equal(document.querySelector('#edit-form [name="plannedSections"]').value,'');
  document.querySelector('#cancel').click();
  // A course's details form (drawn by React in the app; here built from the same field names).
  const intakeForm=document.createElement('form');
  intakeForm.id='detail-form';intakeForm.dataset.key='courses';intakeForm.dataset.index='0';
  intakeForm.innerHTML=evaluate("schemas.courses.map(spec=>inputMarkup(spec,data.courses[0][spec.key])).join('')");
  document.body.append(intakeForm);
  intakeForm.elements.credits.value='2.5';
  intakeForm.elements.plannedSections.value='2';
  intakeForm.elements.classRequirements.value='Computer classroom';
  intakeForm.elements.notes.value='Faculty input';
  intakeForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate('data.courses[0].credits'),2.5);
  assert.equal(evaluate('data.courses[0].capacity'),'');
  assert.equal(evaluate('validateImport(clone(data)).courses[0].credits'),2.5);
  intakeForm.remove();
  assert.throws(()=>evaluate("const badMetadata=clone(data);badMetadata.courses[0].plannedSections=-1;validateImport(badMetadata)"));

  // Old backups gain policy defaults without resetting courses; deliberate empty groups stay empty.
  const beforePolicyImport=evaluate('JSON.stringify(data)');
  evaluate("const oldIntake=clone(data);delete oldIntake.hardConstraints;delete oldIntake.softConstraints;oldIntake.courses.forEach(c=>intakeFields.forEach(spec=>delete c[spec.key]));globalThis.policyUpgrade=validateImport(oldIntake)");
  assert.equal(evaluate('policyUpgrade.hardConstraints.length'),planningRuleCounts.hard);
  assert.equal(evaluate('policyUpgrade.courses[0].credits'),'');
  assert.equal(evaluate('JSON.stringify(data)'),beforePolicyImport);
  assert.equal(evaluate('validateImport({...clone(data),softConstraints:[]}).softConstraints.length'),0);
  assert.throws(()=>evaluate('validateImport({...clone(data),hardConstraints:{}})'));

  // Reload the actual script order with a legacy browser save; preserve the saved course.
  const legacyBrowserSave=evaluate('JSON.stringify(oldIntake)');
  const restoredDom=new JSDOM(fs.readFileSync(path.join(__dirname,'index.html'),'utf8'),{url:'http://localhost/',runScripts:'outside-only'});
  try {
    restoredDom.window.localStorage.setItem('defterdar-proposal-v2',legacyBrowserSave);
    const restoredContext=restoredDom.getInternalVMContext();
    for(const script of ['data.js','app.js','workspace.js','occupancy.js','staff.js','planning.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,script),'utf8'),restoredContext);
    assert.equal(vm.runInContext('data.courses[0].code',restoredContext),evaluate('data.courses[0].code'));
    assert.equal(vm.runInContext('data.hardConstraints.length',restoredContext),planningRuleCounts.hard);
    assert.equal(vm.runInContext('data.courses[0].credits',restoredContext),'');
  } finally { restoredDom.window.close(); }

  assert.equal(evaluate('planningStages.length'),6);
  assert.ok(evaluate('planningStages.some(([title])=>title.startsWith("Faculty review"))'));
  console.log('PASS: routes, occupancy boundaries, peak seat fill, room conflicts, availability, type/capacity/status filters, search, heatmap drill-down, scaled timetable, event layout, recommendations, room assignment, undo, import, and reference guards.');
  console.log('PASS: teaching staff roles, individual schedules, staff heatmap/finder, assistant assignments, cross-role conflicts, assistant availability, rename/delete guards, undo, legacy import, and optional example loading.');
  console.log('PASS: hard/soft policy CRUD, persistence and undo, escaped text, intake fields and decimal credits, optional numeric inputs, legacy imports and browser saves, empty policy groups, and planning workflow.');
} finally {
  dom.window.close();
}
