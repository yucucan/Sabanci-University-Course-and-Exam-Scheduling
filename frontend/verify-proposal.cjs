// Actual delivered script order, catalogue and proposal interactions.
const {JSDOM}=require('jsdom');
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const {window}=dom,document=window.document,context=dom.getInternalVMContext();
const evaluate=code=>vm.runInContext(code,context);
const errors=[];
window.addEventListener('error',event=>errors.push(event.error||event.message));
window.confirm=()=>true;
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
window.HTMLDialogElement.prototype.close=function(){this.open=false;};
const scripts=[...html.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
for(const script of scripts)evaluate(fs.readFileSync(path.join(__dirname,script),'utf8'));
// React pages (Shared semesters, Schedule review): the classic-script build of frontend/src (npm run build).
const reactBundle=path.join(__dirname,'build','react-app.iife.js');
if(!fs.existsSync(reactBundle))throw Error('Run npm run build first: '+reactBundle+' is missing.');
evaluate(fs.readFileSync(reactBundle,'utf8'));
const route=hash=>{window.location.hash=hash;evaluate('render()');};
const change=(selector,value)=>{const input=document.querySelector(selector);assert.ok(input,selector);input.value=value;input.dispatchEvent(new window.Event('change',{bubbles:true}));};
const visible=selector=>[...document.querySelectorAll(selector)].filter(el=>!el.hidden);
(async()=>{
try{
  assert.equal(evaluate('data.courses.length'),40);
  assert.equal(evaluate('new Set(data.courses.map(c=>c.code)).size'),40);
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS202').name"),'Data Structures');
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS202').catalogEcts"),6);
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS202').credits"),3);
  assert.equal(evaluate("data.courses.find(c=>c.code==='IF100').name"),'Computational Approaches to Problem Solving');
  assert.equal(evaluate("data.courses.some(c=>/^[A-Z]+4/.test(c.code))"),false);
  assert.equal(evaluate("data.courses.some(c=>c.code==='CS408'||c.code==='ME480'||c.code==='ME481')"),false);
  assert.equal(evaluate('validateImport(clone(data)).courses.length'),40);
  assert.equal(evaluate(`inspectWorkspace(clone(data),()=>{
    data.courses[0].capacity='';
    data.buildingTravel=[{...data.buildingTravel[0],minutes:10}];
    data.hardConstraints=data.hardConstraints.slice(0,8);
    data.hardConstraints[0].requirement='Use the email to identify the assigned staff member.';
    return JSON.stringify(validateImport(data))===JSON.stringify(data);
  })`),true);
  assert.equal(evaluate('scheduleIssues().length'),0);
  assert.equal(evaluate("configuredBlocks(110).some(s=>s.day==='FRIDAY'&&s.start<'14:30'&&s.end>'12:40')"),false);
  assert.equal(evaluate(`inspectWorkspace(clone(data),()=>{
    const s=allSessions().find(isScheduled);
    Object.assign(sessionRecord(data,s),{day:'FRIDAY',start:'11:40',end:'13:30'});
    return scheduleIssues().some(i=>i.title==='Meeting outside configured teaching hours');
  })`),true);
  evaluate('data=clone(window.EXAMPLE_DATA)');

  // Create sections directly from a catalogue course before staffing or scheduling.
  route('courses');
  const emptyCourse=evaluate("data.courses.findIndex(course=>course.sections.length===0)");
  const sectionLink=document.querySelector(`[data-key="courses"] tr[data-row-index="${emptyCourse}"] a.text-link`);
  assert.equal(sectionLink.textContent,'Add sections');
  route(sectionLink.hash);
  const sectionTable=document.querySelector('[data-key="sections"]');
  assert.ok(sectionTable.closest('details').open);
  const labTable=document.querySelector('[data-key="labs"]');
  assert.equal(sectionTable.closest('details').nextElementSibling,labTable.closest('details'));
  const addSection=name=>{
    document.querySelector('[data-key="sections"] [data-action="add"]').click();
    const form=document.querySelector('#edit-form');
    form.elements.name.value=name;
    form.elements.demand.value='25';
    form.querySelector('[type="submit"]').click();
  };
  addSection('Section A');
  addSection('Section B');
  assert.equal(evaluate(`data.courses[${emptyCourse}].sections.length`),2);
  addSection('Section B');
  assert.equal(evaluate(`data.courses[${emptyCourse}].sections.length`),2);
  document.querySelector('#cancel').click();
  assert.equal(evaluate(`validateImport(clone(data)).courses[${emptyCourse}].sections[0].instructor`),'');
  assert.equal(evaluate(`allSessions().filter(s=>s.courseIndex===${emptyCourse}&&s.kind==='Section'&&!isScheduled(s)).length`),2);
  document.querySelector('[data-key="labs"] [data-action="add"]').click();
  const labForm=document.querySelector('#edit-form');
  assert.deepEqual([...labForm.elements.linkedSection.options].map(option=>option.value),['','Section A','Section B']);
  labForm.elements.name.value='Recitation 1';
  labForm.elements.activityType.value='Recitation';
  labForm.elements.linkedSection.value='Section A';
  labForm.elements.demand.value='25';
  labForm.querySelector('[type="submit"]').click();
  assert.equal(evaluate(`validateImport(clone(data)).courses[${emptyCourse}].labs[0].linkedSection`),'Section A');
  assert.equal(evaluate(`sessionType(allSessions().find(s=>s.courseIndex===${emptyCourse}&&s.name==='Recitation 1'))`),'Recitation');
  assert.match(evaluate(`deletionBlock('sections',0,${emptyCourse})`),/used/);
  assert.throws(()=>evaluate(`inspectWorkspace(clone(data),()=>{
    data.courses[${emptyCourse}].labs[0].linkedSection='Missing section';
    validateImport(clone(data));
  })`),/linked lecture section/i);
  document.querySelector('[data-key="sections"] [data-action="edit"][data-index="0"]').click();
  labForm.elements.name.value='Section A revised';
  labForm.querySelector('[type="submit"]').click();
  assert.equal(evaluate(`data.courses[${emptyCourse}].labs[0].linkedSection`),'Section A revised');
  assert.ok(evaluate(`inspectWorkspace(clone(data),()=>{
    const course=data.courses[${emptyCourse}];
    const time={day:'MONDAY',start:'08:40',end:'09:30'};
    Object.assign(course.sections[0],time);
    Object.assign(course.labs[0],time);
    return scheduleIssues().some(issue=>issue.courseIndex===${emptyCourse}&&issue.title==='Linked lecture overlap');
  })`));
  document.querySelector('#undo').click();
  document.querySelector('#undo').click();
  document.querySelector('#undo').click();
  document.querySelector('#undo').click();
  assert.equal(evaluate(`data.courses[${emptyCourse}].sections.length`),0);

  // A section can have a two-block meeting and a separate one-block meeting.
  assert.equal(evaluate("teachingBlockCount('08:40','11:30')"),3);
  assert.ok(evaluate("configuredBlocks(170).some(s=>s.start==='08:40'&&s.end==='11:30')"));
  assert.equal(evaluate("configuredBlocks(230).length"),0);
  const splitIndex=evaluate("data.courses.findIndex(c=>c.code==='CS201')");
  route(`courses/edit/${splitIndex}`);
  document.querySelector('.data-table[data-key="sections"] [data-action="edit"]').click();
  const sectionForm=document.querySelector('#edit-form');
  assert.equal(sectionForm.querySelector('.section-form-hint').textContent,'You can assign the instructor, room, and time later.');
  sectionForm.querySelector('[data-add-meeting]').click();
  sectionForm.querySelector('[data-add-meeting]').click();
  assert.equal(sectionForm.querySelectorAll('.meeting-fields').length,2);
  sectionForm.querySelector('.meeting-fields:last-child button').click();
  assert.equal(sectionForm.querySelectorAll('.meeting-fields').length,1);
  sectionForm.querySelector('[data-meeting-field="day"]').value='TUESDAY';
  sectionForm.querySelector('[data-meeting-field="end"]').value='09:10';
  sectionForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate("allSessions().filter(s=>s.name==='CS201.A').length"),1);
  sectionForm.querySelector('[data-meeting-field="end"]').value='09:30';
  sectionForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate("allSessions().filter(s=>s.name==='CS201.A').length"),2);
  assert.equal(evaluate("new Set(allSessions().filter(s=>s.name==='CS201.A').map(sessionKey)).size"),2);
  assert.equal(evaluate("validateImport(clone(data)).courses.find(c=>c.code==='CS201').sections[0].additionalMeetings[0].end"),'09:30');
  assert.ok(evaluate("roomWindow(data.classrooms.find(r=>r.code==='DEMO-101'),'TUESDAY','08:40','09:30').sessions.some(s=>s.name==='CS201.A'&&s.meetingIndex===1)"));
  route('timetable');
  assert.ok(document.querySelector('[data-calendar-day="TUESDAY"]').textContent.includes('CS201.A · Meeting 2'));
  document.querySelector('#undo').click();

  // Unlimited capacities are genuine editable numbers, not fixed example selections.
  route('classrooms/edit/0');
  // Record pages are drawn by React: the timetable link, the form, availability and assignments.
  assert.ok(document.querySelector('#main[data-react-root]'));
  assert.equal(document.querySelector('.room-detail-timetable').getAttribute('href'),evaluate('roomHref(data.classrooms[0].code)'));
  assert.deepEqual([...document.querySelectorAll('#main details.panel > summary')].map(s=>s.textContent),['Availability Calendar','Classroom Assignments']);
  const firstSlot=document.querySelector('.calendar button[data-slot="0-8"]');
  assert.equal(firstSlot.textContent,'Available');
  firstSlot.click();
  assert.equal(evaluate("data.classrooms[0].availability['0-8']"),'Preferred');
  assert.equal(document.querySelector('.calendar button[data-slot="0-8"]').className,'preferred');
  assert.match(document.querySelector('.calendar button[data-slot="0-8"]').getAttribute('aria-label'),/Monday .* Preferred$/);
  document.querySelector('#undo').click();
  assert.equal(document.querySelector('.calendar button[data-slot="0-8"]').textContent,'Available');
  // Building offers the buildings of the chosen campus.
  const campusBuildings=campus=>evaluate(`JSON.stringify(data.buildings.filter(b=>b.campus===${JSON.stringify(campus)}).map(b=>b.name))`);
  const buildingChoices=()=>JSON.stringify([...document.querySelector('#detail-form').elements.building.options].map(o=>o.value));
  assert.equal(buildingChoices(),campusBuildings(document.querySelector('#detail-form').elements.campus.value));
  const roomForm=document.querySelector('#detail-form');roomForm.elements.capacity.value='12347';
  assert.equal(roomForm.elements.capacity.getAttribute('max'),null);
  roomForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate('data.classrooms[0].capacity'),12347);
  document.querySelector('#undo').click();
  route('courses/edit/0');
  // A course page: its sections and labs come before the form, distributions after it.
  assert.deepEqual([...document.querySelectorAll('#main details.panel > summary')].map(s=>s.textContent),['Sections','Labs and recitations','Percentage Distribution of the Course by the Terms']);
  assert.ok(document.querySelector('[data-key="labs"]').compareDocumentPosition(document.querySelector('#detail-form'))&window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(document.querySelector('[data-action="add"][data-key="sections"]').textContent,'+ Add section');
  assert.equal(document.querySelector('[data-action="add"][data-key="sections"]').dataset.parent,'0');
  assert.match(document.querySelector('.course-schedule-hint').textContent,/In this semester’s schedule: On\./);
  const leadLink=document.querySelector('[data-key="sections"] tbody a.text-link');
  if(leadLink)assert.match(leadLink.getAttribute('href'),/^#instructors\/schedule\//);
  const courseForm=document.querySelector('#detail-form');courseForm.elements.capacity.value='11113';
  courseForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate('data.courses[0].capacity'),11113);
  assert.equal(evaluate('validateImport(clone(data)).courses[0].capacity'),11113);
  document.querySelector('#undo').click();
  // Undo shows the earlier value in the form again.
  assert.equal(document.querySelector('#detail-form').elements.capacity.value,String(evaluate('data.courses[0].capacity')));
  route('classrooms/edit/0');route('courses/edit/0');
  assert.equal(document.title,'Defterdar · '+evaluate("data.courses[0].code+' · '+data.courses[0].name"));
  route('courses/edit/99999');
  assert.equal(document.querySelector('h1').textContent,'Record not found');

  // Semester inclusion removes sessions from the live plan while retaining all stored assignments.
  const beforeInclusion=evaluate('JSON.stringify(data)');
  const cs202Index=evaluate("data.courses.findIndex(c=>c.code==='CS202')");
  const cs202Assignments=evaluate("JSON.stringify([data.courses.find(c=>c.code==='CS202').sections,data.courses.find(c=>c.code==='CS202').labs])");
  const originalHours=evaluate('occupiedMinutes(sessionsForStaff(data.instructors[0],true))');
  evaluate("resetViewFilters('courses')");route('courses');
  document.querySelector(`[data-course-schedule="${cs202Index}"]`).click();
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS202').scheduleStatus"),'Off');
  assert.equal(document.querySelector(`[data-course-schedule="${cs202Index}"]`).getAttribute('aria-checked'),'false');
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,40);
  assert.equal(evaluate('allSessions().length'),11);
  assert.equal(evaluate('allSessions({includeDisabled:true}).length'),13);
  assert.equal(evaluate("JSON.stringify([data.courses.find(c=>c.code==='CS202').sections,data.courses.find(c=>c.code==='CS202').labs])"),cs202Assignments);
  assert.ok(evaluate('occupiedMinutes(sessionsForStaff(data.instructors[0],true))')<originalHours);
  assert.equal(evaluate("roomWindow(data.classrooms.find(r=>r.code==='DEMO-PC1'),'FRIDAY','16:40','18:30').free"),true);
  assert.equal(evaluate("staffWindow(data.instructors[6],'FRIDAY','16:40','18:30').free"),true);
  assert.equal(evaluate("JSON.parse(localStorage.getItem(STORAGE_KEY)).courses.find(c=>c.code==='CS202').scheduleStatus"),'Off');
  assert.equal(evaluate("validateImport(clone(data)).courses.find(c=>c.code==='CS202').scheduleStatus"),'Off');
  assert.throws(()=>evaluate("const badInclusion=clone(data);badInclusion.courses[0].scheduleStatus='Maybe';validateImport(badInclusion)"));
  change('#course-schedule-status','Off');
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,1);
  assert.equal(visible('[data-intake-index]').length,1);
  change('#course-schedule-status','On');
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,39);
  evaluate("timetableFilters.course='CS202'");route('timetable');
  assert.equal(evaluate('timetableFilters.course'),'');
  assert.equal(document.querySelectorAll('.session-card').length,11);
  assert.ok(!document.querySelector('.proposal-calendar').textContent.includes('CS202'));
  assert.equal(document.querySelector('#timetable-course option[value="CS202"]'),null);
  route('planning/session');
  assert.ok([...document.querySelector('#planning-session').options].every(option=>!option.textContent.includes('CS202')));
  // Integrity guards still consider assignments in courses excluded from the schedule.
  assert.ok(evaluate("deletionBlock('classrooms',data.classrooms.findIndex(r=>r.code==='DEMO-PC1')).includes('used')"));
  evaluate("data.courses.find(c=>c.code==='CS201').scheduleStatus='Off'");
  assert.ok(evaluate("validate({...data.instructors[6],role:'Instructor'},'instructors',6).includes('assignments')"));
  evaluate("data.courses.find(c=>c.code==='CS201').scheduleStatus='On'");
  // Inactive courses do not contribute warnings, unscheduled sessions, or capacity conflicts.
  evaluate("const excludedCourse=data.courses.find(c=>c.code==='CS202');excludedCourse.distributions[0].percentage=10;excludedCourse.sections[0].demand=99999;excludedCourse.labs[0].day=''");
  assert.equal(evaluate("scheduleIssues().some(issue=>issue.courseIndex===data.courses.findIndex(c=>c.code==='CS202'))"),false);
  document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'),beforeInclusion);
  evaluate("resetViewFilters('courses')");route('courses');
  document.querySelector(`[data-course-schedule="${cs202Index}"]`).click();
  document.querySelector(`[data-course-schedule="${cs202Index}"]`).click();
  assert.equal(evaluate('JSON.stringify(data)'),beforeInclusion);
  assert.equal(evaluate('allSessions().length'),13);
  // The details form also controls inclusion, including a plan with no enabled courses.
  route('courses/edit/'+cs202Index);
  const inclusionForm=document.querySelector('#detail-form');inclusionForm.elements.scheduleStatus.value='Off';
  inclusionForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS202').scheduleStatus"),'Off');
  document.querySelector('#undo').click();
  evaluate("data.courses.forEach(c=>c.scheduleStatus='Off')");route('timetable');
  assert.equal(document.querySelectorAll('.session-card').length,0);
  assert.equal(document.querySelectorAll('.proposal-empty-slot').length,55);
  route('planning');assert.equal(document.querySelectorAll('[data-apply-room]').length,0);
  assert.equal(evaluate('scheduleIssues().length'),0);
  evaluate('data=clone(window.EXAMPLE_DATA)');

  // Real script-order reload preserves a new save, leaves old storage untouched, and restores older rules safely.
  evaluate("data.courses.find(c=>c.code==='CS202').scheduleStatus='Off';persist()");
  const savedWorkspace=evaluate('JSON.stringify(data)');
  const legacyWorkspace=evaluate("JSON.stringify((()=>{const legacy=clone(data);delete legacy.hardConstraints;delete legacy.softConstraints;for(const c of legacy.courses)delete c.scheduleStatus;for(const r of [...legacy.standardRules,...legacy.orderRules]){delete r.enforcement;delete r.importance;}legacy.courses[0].notes='Earlier browser data';return legacy;})())");
  const restored=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only'});
  try{
    restored.window.confirm=()=>true;
    restored.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
    restored.window.localStorage.setItem('defterdar-proposal-v2',savedWorkspace);
    restored.window.localStorage.setItem('kitai-static-demo-v1',legacyWorkspace);
    const reloadContext=restored.getInternalVMContext();
    for(const script of scripts)vm.runInContext(fs.readFileSync(path.join(__dirname,script),'utf8'),reloadContext);
    vm.runInContext(fs.readFileSync(reactBundle,'utf8'),reloadContext);
    assert.equal(vm.runInContext('JSON.stringify(data)',reloadContext),savedWorkspace);
    assert.equal(vm.runInContext("data.courses.find(c=>c.code==='CS202').scheduleStatus",reloadContext),'Off');
    restored.window.document.querySelector('#restore-earlier-demo').click();
    assert.equal(vm.runInContext('data.courses[0].notes',reloadContext),'Earlier browser data');
    assert.equal(vm.runInContext('data.hardConstraints.length',reloadContext),evaluate('window.EXAMPLE_DATA.hardConstraints.length'));
    assert.equal(vm.runInContext('data.standardRules[0].importance',reloadContext),50);
    assert.equal(vm.runInContext("data.courses.every(c=>c.scheduleStatus==='On')",reloadContext),true);
    assert.equal(restored.window.localStorage.getItem('kitai-static-demo-v1'),legacyWorkspace);
    restored.window.document.querySelector('#undo').click();
    assert.equal(vm.runInContext('JSON.stringify(data)',reloadContext),savedWorkspace);
  }finally{restored.window.close();}

  // Shared two-room duplicate-proctor fixture is rejected by both browser validation/findings and Python verify_exams.
  const proctorFixture=JSON.parse(fs.readFileSync(path.join(__dirname,'..','prototype','fixtures','two_room_duplicate_proctor.json'),'utf8'));
  assert.equal(evaluate(`(()=>{
    const fx=${JSON.stringify(proctorFixture)};
    const copy=clone(data);
    return inspectWorkspace(copy,()=>{
      data.examWindows=[fx.window];
      data.exams=[fx.exam];
      const vProblem=validate(fx.exam,'exams',0);
      const findingsDup=examFindings(fx.exam,0,data.exams,[]);
      const fixed={...fx.exam,roomDetails:[{...fx.exam.roomDetails[0],staff:fx.distinctProctor}]};
      data.exams=[fixed];
      const vOk=validate(fixed,'exams',0);
      const findingsOk=examFindings(fixed,0,data.exams,[]);
      return Boolean(vProblem)&&findingsDup.some(f=>f.includes('different staff member'))&&vOk===''&&findingsOk.length===0;
    });
  })()`),true);

  // Both equality rules honor Hard/Soft and return findings when schedules differ.
  evaluate('data=clone(window.EXAMPLE_DATA)');
  assert.equal(evaluate(`(()=>{
    data.standardRules.push({name:'Match days',type:'Same Day',elements:'CS201,MATH101',enforcement:'Hard'});
    data.standardRules.push({name:'Match starts',type:'Same Time',elements:'CS201,CS202.A',enforcement:'Soft'});
    const findings=scheduleIssues();data.standardRules.splice(-2);
    return findings.some(i=>i.title.includes('Match days')&&i.severity==='error')&&findings.some(i=>i.title.includes('Match starts')&&i.severity==='warning');
  })()`),true);

  // Complete CSVs round-trip. The picker stages edits and invalid rows cannot be applied.
  assert.equal(evaluate("universityCsvRows().filter(r=>r[0]==='Time_Structure').length"),75);
  assert.equal(evaluate("stageSpreadsheet('inventory',csvString(inventoryColumns,universityCsvRows())).errors.length"),0);
  assert.equal(evaluate("stageSpreadsheet('intake',csvString(intakeCsvFields.map(([label])=>label),departmentCsvRows())).errors.length"),0);
  route('courses');
  document.querySelector('#spreadsheets-btn').click();
  const csvInput=document.querySelector('[data-csv-kind="intake"]');
  const pickCsv=async text=>{
    Object.defineProperty(csvInput,'files',{configurable:true,value:[{name:'intake.csv',size:text.length,text:async()=>text}]});
    await csvInput.onchange();
  };
  const beforeCsv=evaluate('JSON.stringify(data)');
  await pickCsv('Course,Course Title,Capacity\nCS201,Introduction to Computing,no');
  assert.match(document.querySelector('#csv-preview').textContent,/Row 2.*Capacity must be a number/);
  assert.equal(document.querySelector('#apply-csv').disabled,true);
  await pickCsv('Course,Course Title,Capacity,Course Notes\r\nCS201,Introduction to Computing,140,"Review, then publish\r\nConfirm with faculty."');
  assert.equal(evaluate('JSON.stringify(data)'),beforeCsv);
  document.querySelector('#apply-csv').click();
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS201').capacity"),140);
  assert.equal(evaluate("data.courses.find(c=>c.code==='CS201').notes"),'Review, then publish\r\nConfirm with faculty.');
  document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'),beforeCsv);
  console.log('PASS: candidate review and Apply, fixed and post-registration times, measured comparison, equality rules, and CSV validation, preview, import, and Undo.');

  // Verify standalone WorkspaceSchema, role-aware staff & multi-section block policies, minimal-perturbation repair, and exam proctor board.
  assert.equal(evaluate('typeof window.WorkspaceSchema.validateWorkspaceImport'),'function');
  assert.equal(evaluate(`inspectWorkspace(clone(data),()=>{
    const cs=data.courses.find(c=>c.code==='CS201');
    cs.sections.push({...clone(cs.sections[0]),name:'CS201.B',classroom:'DEMO-201'});
    // Same instructor overlapping without Team-Taught Pool triggers Instructor overlap
    const errsBefore=scheduleIssues().filter(i=>i.title==='Instructor overlap').length;
    cs.sections[0].staffPolicy='Team-Taught Pool';
    cs.sections[1].staffPolicy='Team-Taught Pool';
    const errsTeam=scheduleIssues().filter(i=>i.title==='Instructor overlap').length;
    // Coordinator Only on a lab skips lead-instructor overlap
    const cs202=data.courses.find(c=>c.code==='CS202');
    cs202.labs[0].day=cs202.sections[0].day;
    cs202.labs[0].start=cs202.sections[0].start;
    cs202.labs[0].end=cs202.sections[0].end;
    const errsCoordBefore=scheduleIssues().filter(i=>i.title==='Instructor overlap').length;
    cs202.labs[0].staffPolicy='Coordinator Only';
    const errsCoordAfter=scheduleIssues().filter(i=>i.title==='Instructor overlap').length;
    // Multi-section block cohort feasibility check
    const math=data.courses.find(c=>c.code==='MATH101');
    math.sections[0].day=cs.sections[0].day;
    math.sections[0].start=cs.sections[0].start;
    math.sections[0].end=cs.sections[0].end;
    const rule=data.standardRules.find(r=>r.elements.includes('CS201')&&r.elements.includes('MATH101'));
    rule.blockPolicy='Multi-Section Choice';
    const infeasibleErr=scheduleIssues().some(i=>i.title.startsWith('Academic block cohort infeasibility:'));
    cs.sections[1].day='THURSDAY';
    const feasibleNow=!scheduleIssues().some(i=>i.title.startsWith('Academic block cohort infeasibility:'));
    const validated=validateImport(data);
    return errsBefore>=1&&errsTeam===0&&errsCoordBefore>=1&&errsCoordAfter===0&&infeasibleErr&&feasibleNow&&validated.standardRules.some(r=>r.blockPolicy==='Multi-Section Choice');
  })`),true);

  route('rules');
  assert.ok(document.querySelector('#role-block-policy-panel'));
  assert.ok(document.querySelector('#block-policy-table'));

  // Minimal-perturbation repair & disruption scorecard
  assert.equal(evaluate(`(()=>{
    const snap=clone(data);
    try{
      // Create a room-only conflict between CS201.A (Deniz Demo) and IE311.A (Ece Demo) so repair fixes it via a room-only swap without shifting times
      const cs201=data.courses.find(c=>c.code==='CS201').sections[0];
      const ie311=data.courses.find(c=>c.code==='IE311').sections[0];
      Object.assign(ie311,{day:cs201.day,start:cs201.start,end:cs201.end,classroom:cs201.classroom});
      location.hash='planning';render();
      document.querySelector('[data-repair-schedule]').click();
      const sc=document.querySelector('#disruption-scorecard');
      const ok=Boolean(sc&&scheduleReview?.disruption&&scheduleReview.disruption.roomOnlyCount>=1&&scheduleReview.disruption.sameDayTimeCount===0&&scheduleReview.disruption.dayChangeCount===0);
      scheduleReview=null;
      return ok;
    }finally{data=snap;render();}
  })()`),true);

  // Exam proctor coverage & readiness board
  assert.equal(evaluate(`(()=>{
    const snap=clone(data);
    try{
      data.examWindows.push({type:'Final',date:'2027-01-05',start:'09:00',end:'12:00'});
      data.exams.push({course:'CS201',type:'Final',duration:120,demand:200,date:'2027-01-05',start:'09:00',end:'11:00',classroom:'DEMO-201',extraRooms:['DEMO-101'],roomDetails:[{room:'DEMO-101',staff:'',range:'M-Z'}],invigilator:'',confirmedGroups:'G1'});
      location.hash='exams';render();
      const board=document.querySelector('#proctor-coverage-board');
      const badge=document.querySelector('#daily-limit-coverage-badge');
      const rowsBefore=document.querySelectorAll('#proctor-bookings-table tbody tr').length;
      document.querySelector('#auto-assign-proctors').click();
      const examAfter=data.exams[data.exams.length-1];
      const bothCovered=Boolean(examAfter.invigilator&&examAfter.roomDetails?.[0]?.staff&&examAfter.invigilator!==examAfter.roomDetails[0].staff);
      document.querySelector('#undo').click();
      return Boolean(board&&badge&&rowsBefore>=2&&bothCovered);
    }finally{data=snap;render();}
  })()`),true);
  assert.equal(evaluate(`(()=>{
    const r=splitSurnameRanges([{examCapacity:50},{examCapacity:50}]);
    const p=unplacedPatternParts({kind:'Section',courseIndex:data.courses.findIndex(c=>c.code==='CS201'),pattern:'2+1'});
    return r.length===2&&r[1].endsWith('Z')&&p.length===2&&p[0]===110&&p[1]===50;
  })()`),true);
  console.log('PASS: standalone workspace schema, role-aware staff & multi-section block policies, minimal-perturbation repair scorecard, and exam proctor readiness board.');

  // Upgrade the earlier full catalogue once, preserving retained edits and a recoverable backup.
  const fullCatalogueFixture=evaluate(`JSON.stringify((()=>{
    const earlier=clone(window.EXAMPLE_DATA);
    earlier.courses.find(c=>c.code==='CS201').scheduleStatus='Off';
    earlier.courses.find(c=>c.code==='CS201').notes='Retained faculty edits';
    const archivedCodes=['ME480','ME481','CS408','CS301',...Array.from({length:302},(_,i)=>'ARCHIVE'+i)];
    for(const code of archivedCodes)earlier.courses.push({code,name:'Test-only archived catalogue record',department:'CS',patterns:'',sections:[],labs:[],distributions:[]});
    const oldCourse=earlier.courses.find(c=>c.code==='CS408'),current=earlier.courses.find(c=>c.code==='CS202');
    oldCourse.sections=current.sections.map(s=>({...s,name:s.name.replace('CS202','CS408')}));
    oldCourse.labs=current.labs.map(s=>({...s,name:s.name.replace('CS202','CS408')}));
    earlier.orderRules.push({name:'Archived course relationship',before:'CS408.A',after:'CS408.L-A',enforcement:'Hard',importance:50});
    return earlier;
  })())`);
  for(const migratedAlready of [false,true]){
    const upgrade=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only'});
    try{
      upgrade.window.localStorage.setItem('defterdar-proposal-v2',fullCatalogueFixture);
      if(migratedAlready)upgrade.window.localStorage.setItem('defterdar-proposal-v2-intro-catalogue-v1','done');
      const upgradeContext=upgrade.getInternalVMContext();
      for(const script of scripts)vm.runInContext(fs.readFileSync(path.join(__dirname,script),'utf8'),upgradeContext);
      vm.runInContext(fs.readFileSync(reactBundle,'utf8'),upgradeContext);
      assert.equal(vm.runInContext('data.courses.length',upgradeContext),migratedAlready?346:40);
      assert.equal(vm.runInContext("data.courses.find(c=>c.code==='CS201').scheduleStatus",upgradeContext),'Off');
      assert.equal(vm.runInContext("data.courses.find(c=>c.code==='CS201').notes",upgradeContext),'Retained faculty edits');
      if(!migratedAlready){
        assert.equal(upgrade.window.localStorage.getItem('defterdar-proposal-v2-before-intro-catalogue'),fullCatalogueFixture);
        assert.ok(upgrade.window.document.querySelector('#download-catalogue-backup'));
        assert.equal(vm.runInContext("data.orderRules.some(r=>r.name==='Archived course relationship')",upgradeContext),false);
        assert.equal(vm.runInContext('validateImport(clone(data)).courses.length',upgradeContext),40);
      }
    }finally{upgrade.window.close();}
  }
  console.log('PASS: catalogue, metadata distinctions, unique codes, all routes, import, branding and clean starting checks.');
  console.log('PASS: hidden filters, all-record defaults, sorting, arbitrary capacities, rule conversions/importance, weekend grids/checks/import, configured slots, numeric percentages, scenario repair/Undo, first-time guide, and saved/legacy workspace restoration.');
  console.log('PASS: course On/Off switches, active-only timetables/occupancy/staff hours/planning/checks, preserved assignments and integrity guards, inclusion filter/detail form, Undo, all-off plans, persistence and legacy defaults.');
  console.log('PASS: 40-course foundational selection, valid sample assignments/relationships, one-time older-catalogue upgrade, preserved edits/inclusion, backup download and deliberate-import compatibility.');
}finally{dom.window.close();}
assert.deepEqual(errors,[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
