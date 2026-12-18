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
// Label keys (src/i18n/en.ts) must never reach the page: every one is shown through t().
const labelKeys=new Set([...fs.readFileSync(path.join(__dirname,'src','i18n','en.ts'),'utf8').matchAll(/^  '([^']+)': /gm)].map(m=>m[1]));
const leakedKeys=()=>{
  const texts=[document.body.textContent,...[...document.querySelectorAll('[aria-label],[title],[placeholder]')].flatMap(el=>['aria-label','title','placeholder'].map(a=>el.getAttribute(a)||''))];
  return [...new Set(texts.flatMap(text=>text.match(/\b[a-z]+\.[a-z][A-Za-z0-9]*\b/g)||[]).filter(word=>labelKeys.has(word)))];
};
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
  for(const hash of ['dashboard','general','instructors','classrooms','courses','rules','issues','planning','planning/session','planning/counterfactual','help','timetable','occupancy','occupancy/room/DEMO-101','instructors/schedule/demo.staff.1%40example.com','courses/edit/0','classrooms/edit/0','instructors/edit/0','login']){
    route(hash);assert.ok(document.querySelector('h1'),hash);
    assert.ok(document.title.startsWith('Defterdar'),hash);
    assert.ok(!document.querySelector('#main').textContent.includes('Kitai'),hash);
    assert.doesNotMatch(document.title+' '+document.body.textContent,
      /\b(?:draft|proposal|proposed|prototype)\b|About these examples|Load presentation example/i,hash);
    assert.deepEqual(leakedKeys(),[],hash);
  }
  const feedbackRecords=[];
  let rejectFeedback=false;
  let staticFeedback=false;
  const olderFeedback=Array.from({length:51},(_,index)=>({kind:'bug',summary:'Older bug '+index,details:'Earlier feedback'}));
  window.fetch=async (url,options)=>{
    if(staticFeedback)return {ok:false,status:404};
    if(url==='/api/feedback?all=1')return {ok:true,json:async()=>({entries:[...feedbackRecords,...olderFeedback],complete:true})};
    assert.equal(url,'/api/feedback');
    if(options?.method==='POST'){
      if(rejectFeedback)return {ok:false};
      feedbackRecords.unshift(JSON.parse(options.body));
      return {ok:true};
    }
    return {ok:true,json:async()=>({entries:[...feedbackRecords]})};
  };
  const settleFeedback=()=>new Promise(resolve=>setTimeout(resolve,0));
  route('feedback');
  await settleFeedback();
  assert.equal(document.querySelector('#main h1').textContent,'Improvements and bugs');
  assert.ok(document.querySelector('#sidebar a[href="#feedback"].active'));
  const feedbackForm=document.querySelector('#feedback-form');
  const saveFeedback=(summary,details)=>{
    feedbackForm.elements.summary.value=summary;
    feedbackForm.elements.details.value=details;
    feedbackForm.querySelector('button[type="submit"]').click();
  };
  saveFeedback('   ','Steps to reproduce');
  assert.equal(feedbackRecords.length,0);
  change('#feedback-form select','bug');
  assert.match(document.querySelector('#feedback-details-note').textContent,/steps/);
  rejectFeedback=true;
  saveFeedback('Room filter issue','Steps to reproduce');
  await settleFeedback();
  assert.equal(feedbackForm.elements.summary.value,'Room filter issue');
  rejectFeedback=false;
  saveFeedback('Room filter issue','Steps to reproduce\n<img src=x onerror=alert(1)>');
  await settleFeedback();
  assert.match(document.querySelector('#feedback-details-note').textContent,/scheduling task/);
  saveFeedback('Show archived schedules','Compare against the prior semester.');
  await settleFeedback();
  route('dashboard');
  route('feedback');
  await settleFeedback();
  assert.equal(document.querySelector('#feedback-improvements h3').textContent,'Show archived schedules');
  // The form is drawn by React: what is typed stays through a render (a language change, say).
  assert.ok(document.querySelector('#main[data-react-root]'));
  document.querySelector('#feedback-form').elements.summary.value='Typed before a render';
  evaluate('render()');
  assert.equal(document.querySelector('#feedback-form').elements.summary.value,'Typed before a render');
  document.querySelector('#feedback-form').elements.summary.value='';
  const reportedBug=document.querySelector('#feedback-bugs li');
  assert.equal(reportedBug.querySelector('h3').textContent,'Room filter issue');
  assert.equal(reportedBug.querySelector('img'),null);
  assert.match(reportedBug.querySelector('p').textContent,/\n<img src=x/);
  // The downloads the page starts: each link's file name, and the JSON in the Blob it links to.
  const downloads=[],blobs=new Map();
  const realCreateObjectURL=window.URL.createObjectURL,realRevokeObjectURL=window.URL.revokeObjectURL,realLinkClick=window.HTMLAnchorElement.prototype.click;
  window.URL.createObjectURL=blob=>{const url='blob:http://localhost/'+blobs.size;blobs.set(url,blob);return url;};
  window.URL.revokeObjectURL=()=>{};
  window.HTMLAnchorElement.prototype.click=function(){if(this.download&&blobs.has(this.href))downloads.push({filename:this.download,blob:blobs.get(this.href)});else realLinkClick.call(this);};
  const downloadedEntries=index=>new Promise((resolve,reject)=>{const reader=new window.FileReader();reader.onload=()=>resolve(JSON.parse(reader.result));reader.onerror=reject;reader.readAsText(downloads[index].blob);});
  document.querySelector('#download-feedback').click();
  await settleFeedback();
  assert.equal(downloads[0].filename,'defterdar-feedback.json');
  downloads[0].entries=await downloadedEntries(0);
  assert.equal(downloads[0].entries.length,53);
  assert.deepEqual(Array.from(downloads[0].entries.slice(0,2),entry=>entry.kind),['improvement','bug']);
  staticFeedback=true;
  dom.reconfigure({url:'http://localhost/?storage=local'});
  route('dashboard');
  route('feedback');
  await settleFeedback();
  assert.match(document.querySelector('#feedback-visibility').textContent,/saved in this browser/);
  const localForm=document.querySelector('#feedback-form');
  localForm.elements.summary.value='Offline suggestion';
  localForm.elements.details.value='Make exam filters easier to find.';
  localForm.querySelector('button[type="submit"]').click();
  assert.equal(evaluate('readLocalFeedback().length'),1);
  document.querySelector('#download-feedback').click();
  assert.equal((await downloadedEntries(1))[0].summary,'Offline suggestion');
  Object.assign(window.URL,{createObjectURL:realCreateObjectURL,revokeObjectURL:realRevokeObjectURL});
  window.HTMLAnchorElement.prototype.click=realLinkClick;
  dom.reconfigure({url:'http://localhost/'});

  route('exams');
  assert.equal(document.querySelector('#main h1').textContent,'Exam scheduling');
  assert.ok(document.querySelector('#sidebar a[href="#exams"].active'));
  const examListPanel=document.querySelector('[data-key="exams"]').closest('section');
  assert.ok(examListPanel.nextElementSibling.querySelector('[data-key="examWindows"]'));
  assert.equal(document.querySelector('#generate-exam-review'),null);
  const addExamRecord=(key,values)=>{
    document.querySelector(`[data-action="add"][data-key="${key}"]`).click();
    const form=document.querySelector('#edit-form');
    for(const [key,value] of Object.entries(values))form.elements[key].value=value;
    form.querySelector('[type="submit"]').click();
  };
  const examInput={course:'CS202',type:'Midterm',duration:60,demand:15,invigilator:'demo.staff.1@example.com'};
  document.querySelector('[data-action="add"][data-key="exams"]').click();
  const examForm=document.querySelector('#edit-form');
  assert.equal(examForm.elements.preferredClassroomType.value,'');
  assert.equal(examForm.elements.preferredClassroomType.options.length,evaluate('data.classroomTypes.length+1'));
  for(const name of ['date','start','end','classroom'])assert.equal(examForm.elements.namedItem(name),null);
  document.querySelector('#cancel').click();
  // Editing an exam with rooms shows a coverage row for each extra room.
  const roomedExam=evaluate("data.exams.findIndex(e=>e.classroom)");
  if(roomedExam>=0){
    evaluate(`edit('exams',${roomedExam})`);
    const coverageForm=document.querySelector('#edit-form');
    assert.equal(coverageForm,examForm);
    const extra=coverageForm.elements.extraRooms;
    const other=[...extra.options].find(o=>o.value!==coverageForm.elements.classroom.value);
    other.selected=true;extra.dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.deepEqual([...coverageForm.querySelectorAll('[data-coverage-room]')].map(r=>r.dataset.coverageRoom).slice(-1),[other.value]);
    assert.ok(coverageForm.querySelector(`[data-coverage-room="${other.value}"] select`));
    document.querySelector('#cancel').click();
  }
  // A rejected save shows its reason inside the dialog.
  evaluate("edit('instructors',0)");
  const personForm=document.querySelector('#edit-form');
  personForm.elements.min.value='9';personForm.elements.max.value='2';
  personForm.querySelector('[type="submit"]').click();
  assert.equal(document.querySelector('#editor .dialog-error').textContent,'Minimum working hours must not exceed maximum.');
  assert.equal(document.querySelector('#editor').open,true);
  document.querySelector('#cancel').click();
  evaluate("edit('instructors',0)");
  assert.equal(document.querySelector('#editor .dialog-error'),null);
  assert.equal(document.querySelector('#edit-form').elements.min.value,String(evaluate('data.instructors[0].min')));
  document.querySelector('#close-dialog').click();
  assert.equal(document.querySelector('#editor').open,false);
  addExamRecord('exams',examInput);
  assert.equal(evaluate('data.exams.filter(examIsAssigned).length'),0);
  document.querySelector('[data-action="edit"][data-key="exams"]').click();
  examForm.elements.date.value='2026-11-21';
  examForm.querySelector('[type="submit"]').click();
  assert.equal(evaluate('data.exams[0].date'),'');
  examForm.elements.start.value='09:00';
  examForm.elements.end.value='10:00';
  examForm.elements.classroom.value='DEMO-101';
  examForm.querySelector('[type="submit"]').click();
  addExamRecord('exams',examInput);
  const preferredClassroomType=evaluate('data.classroomTypes[0].name');
  addExamRecord('exams',{...examInput,type:'Final',duration:90,preferredClassroomType});
  addExamRecord('exams',{...examInput,demand:500});
  addExamRecord('examWindows',{type:'Midterm',date:'2026-11-21',start:'09:00',end:'11:00'});
  addExamRecord('examWindows',{type:'Final',date:'2026-12-19',start:'13:00',end:'15:00'});
  const allocationLink=document.querySelector('#sidebar a[href="#exam-allocation"]');
  assert.equal(allocationLink.querySelector('span').textContent,'Allocate rooms and times');
  route(allocationLink.hash);
  assert.equal(document.querySelector('#main h1').textContent,'Allocate rooms and times');
  assert.ok(allocationLink.classList.contains('active'));
  assert.equal(document.querySelector('[data-key="exams"],[data-key="examWindows"]'),null);
  route('exams/allocate');
  assert.equal(window.location.hash,'#exam-allocation');
  document.querySelector('#generate-exam-review').click();
  assert.equal(evaluate('data.exams.filter(examIsAssigned).length'),1);
  assert.match(document.querySelector('#exam-review-title').parentElement.textContent,/2 proposed · 1 awaiting allocation/);
  assert.match(document.querySelector('#exam-review-title').parentElement.textContent,/No classroom seats 500 students/);
  document.querySelector('#apply-exam-review').click();
  assert.deepEqual(JSON.parse(evaluate('JSON.stringify(data.exams.slice(0,3).map(exam=>[exam.date,exam.start,exam.end]))')),[
    ['2026-11-21','09:00','10:00'],['2026-11-21','10:00','11:00'],['2026-12-19','13:00','14:30']
  ]);
  assert.equal(evaluate('JSON.parse(localStorage.getItem(STORAGE_KEY)).exams.filter(examIsAssigned).length'),3);
  // Fit all exams refuses to double-book a busy proctor, then splits a 500-student exam across multiple rooms once a free proctor is set.
  assert.ok(document.querySelector('#exam-fit-diagnostics'));
  document.querySelector('#fit-all-exams-btn').click();
  assert.equal(evaluate('examReview.unallocated.length'),1);
  assert.equal(evaluate(`inspectWorkspace(clone(data),()=>{
    data.exams[3].invigilator='demo.staff.2@example.com';
    const rev=buildFitAllExamReview(true);
    return rev.unallocated.length===0&&rev.placements[0].assignment.extraRooms.length>0;
  })`),true);
  route(document.querySelector('#main a[href="#exams"]').hash);
  assert.match(document.querySelector('[data-key="exams"] tbody').textContent,/2026-12-19.*13:00.*14:30/);
  // Exams are listed by date unless a column is chosen; search; checks; proctor choice; final periods.
  const examDates=()=>[...document.querySelectorAll('[data-key="exams"] tbody tr')].map(row=>row.cells[6].textContent);
  assert.deepEqual(examDates().filter(Boolean),[...examDates().filter(Boolean)].sort());
  document.querySelector('[data-key="exams"] [data-sort="demand"]').click();
  document.querySelector('[data-key="exams"] [data-sort="demand"]').click();
  assert.equal(document.querySelector('[data-key="exams"] tbody tr').cells[3].textContent,'500');
  const examSearch=document.querySelector('[data-key="exams"] .search');
  examSearch.value='Final';examSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(document.querySelectorAll('[data-key="exams"] tbody tr').length,1);
  assert.match(document.querySelector('[data-key="exams"] .row-count').textContent,/^1 of 4 records$/);
  examSearch.value='';examSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(document.querySelectorAll('[data-key="exams"] tbody tr').length,4);
  assert.ok(document.querySelector('#download-exam-allocations'));
  assert.match(document.querySelector('[data-key="exams"] tbody').textContent,/Awaiting allocation/);
  const proctorSelect=document.querySelector('[data-proctor-booking]');
  if(proctorSelect&&proctorSelect.options.length>1){
    const bookingExam=Number(proctorSelect.dataset.proctorBooking),choice=proctorSelect.options[1].value;
    change('[data-proctor-booking]',choice);
    assert.equal(evaluate(`data.exams[${bookingExam}].invigilator`),choice);
    document.querySelector('#undo').click();
  }
  document.querySelector('#fall-final-periods').click();
  assert.equal(evaluate('data.examWindows.length'),42);
  assert.equal(document.querySelectorAll('[data-key="examWindows"] tbody tr').length,42);
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.examWindows.length'),2);
  route('exam-allocation');
  document.querySelector('#exam-avoid-classes').click();
  assert.equal(evaluate('avoidExamTeachingConflicts'),false);
  assert.equal(document.activeElement,document.querySelector('#exam-avoid-classes'));
  document.querySelector('#exam-avoid-classes').click();
  assert.equal(evaluate('avoidExamTeachingConflicts'),true);
  assert.equal(document.querySelectorAll('.backend-solver-link').length,1);
  evaluate('render()');
  assert.equal(document.querySelectorAll('.backend-solver-link').length,1);
  // With a shared semester open the buttons queue server runs; a viewer cannot start them.
  evaluate("globalThis.realSharedSnapshot=window.DefterdarShared.snapshot;window.DefterdarShared.snapshot=()=>({...realSharedSnapshot(),term:'fall',role:'viewer',pending:false});render()");
  assert.equal(document.querySelector('#generate-exam-review').textContent,'Generate shared exam allocation (HiGHS)');
  assert.equal(document.querySelector('#generate-exam-review').disabled,true);
  assert.equal(document.querySelector('#fit-all-exams-btn').textContent,'Fit all shared exams (relax constraints)');
  evaluate("window.DefterdarShared.snapshot=()=>({...realSharedSnapshot(),term:'fall',role:'editor',pending:false});render()");
  assert.equal(document.querySelector('#generate-exam-review').disabled,false);
  evaluate("window.DefterdarShared.snapshot=realSharedSnapshot;render()");
  assert.equal(document.querySelector('#generate-exam-review').textContent,'Generate allocations');
  route('exams');
  assert.equal(evaluate('validateImport(clone(data)).examWindows.length'),2);
  assert.equal(evaluate('validateImport(clone(data)).exams[2].preferredClassroomType'),preferredClassroomType);
  assert.equal(evaluate("validateImport((()=>{const old=clone(data);delete old.exams[0].duration;return old})()).exams[0].duration"),60);
  assert.equal(evaluate("validateImport((()=>{const old=clone(data);delete old.exams;delete old.examWindows;return old})()).examWindows.length"),0);
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.exams.filter(examIsAssigned).length'),1);
  for(let index=0;index<7;index++)document.querySelector('#undo').click();
  assert.equal(evaluate('data.exams.length'),0);
  assert.deepEqual(JSON.parse(evaluate(`JSON.stringify(inspectWorkspace(clone(data),()=>{
    const session=allSessions().find(isScheduled);
    const weekday=days.findIndex(day=>day.toUpperCase()===session.day);
    const date='2026-11-'+(16+weekday);
    const room=data.classrooms.find(room=>room.code===session.classroom);
    room.availability={};
    data.classrooms=[room];
    data.examWindows=[{type:'Midterm',date,start:session.start,end:session.end}];
    data.exams=[{type:'Midterm',course:session.course,demand:1,duration:minutes(session.end)-minutes(session.start)}];
    const conflicts=buildExamReview(true).placements.length;
    const noClasses=buildExamReview(false).placements.length;
    room.availability[weekday+'-'+Number(session.start.slice(0,2))]='Unavailable';
    const unavailable=buildExamReview(false).placements.length;
    return [conflicts,noClasses,unavailable];
  }))`)),[0,1,0]);
  assert.equal(evaluate(`inspectWorkspace(clone(data),()=>{
    const session=allSessions().find(isScheduled);
    const weekday=days.findIndex(day=>day.toUpperCase()===session.day);
    const date='2026-11-'+(16+weekday);
    const room={code:'EXTRA',capacity:100,type:'Classroom',availability:{}};
    data.classrooms=[room];
    const exam={course:session.course,type:'Final',duration:minutes(session.end)-minutes(session.start),demand:1};
    data.examWindows=[{type:'Final',date,start:session.start,end:session.end}];
    data.exams=[exam];
    if(buildExamReview(true).placements.length||buildExamReview(false).placements.length!==1)return false;
    Object.assign(exam,{date,start:session.start,end:session.end,classroom:room.code});
    room.availability[weekday+'-'+Number(exam.start.slice(0,2))]='Unavailable';
    data.examWindows=[];
    const findings=examFindings(exam,0,data.exams,examTeachingSessions()).join(' ');
    return findings.includes('weekly class')&&findings.includes('unavailable')&&findings.includes('allowed exam windows');
  })`),true);
  assert.deepEqual(JSON.parse(evaluate(`JSON.stringify(inspectWorkspace(clone(data),()=>{
    const date='2026-11-16';
    const preferred={code:'LAB',type:'Lab',capacity:40,availability:{'0-8':'Unavailable'}};
    data.classrooms=[{code:'STANDARD',type:'Classroom',capacity:30},preferred];
    data.examWindows=[{type:'Midterm',date,start:'08:40',end:'10:30'}];
    data.exams=[{type:'Midterm',course:'CS202',demand:30,duration:50,preferredClassroomType:'Lab'}];
    const preferredAssignment=buildExamReview(false).placements[0].assignment;
    preferred.capacity=20;
    const fallbackAssignment=buildExamReview(false).placements[0].assignment;
    return [preferredAssignment.classroom,preferredAssignment.start,fallbackAssignment.classroom,fallbackAssignment.start];
  }))`)),['LAB','09:40','STANDARD','08:40']);
  // All list records appear initially; filtering tools are hidden, not applied by default.
  for(const [page,selector,count]of [['instructors','.staff-result',10],['classrooms','.room-result',8],['courses','.data-table[data-key="courses"] tbody tr',40]]){
    evaluate(`resetViewFilters('${page}')`);route(page);
    assert.equal(visible(selector).length,count,page);
    assert.equal(document.querySelector('#view-filter-panel').hidden,true,page);
    assert.equal(document.querySelector('#view-sort-panel').hidden,true,page);
    document.querySelector('[data-toggle-controls="filters"]').click();
    assert.equal(document.querySelector('#view-filter-panel').hidden,false);
    document.querySelector('[data-toggle-controls="filters"]').click();
    assert.equal(document.querySelector('#view-filter-panel').hidden,true);
  }
  route('instructors');
  const staffSearch=document.querySelector('#staff-search');staffSearch.value='ipek';staffSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(visible('.staff-result').length,1);
  assert.ok(visible('.staff-result')[0].textContent.includes('İpek Demo'));
  staffSearch.value='';staffSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(visible('.staff-result').length,10);
  assert.equal(document.querySelector('#staff-day').value,'');
  assert.equal(document.querySelector('#staff-start').value,'08:40');
  assert.equal(document.querySelector('#staff-end').value,'19:30');
  change('#view-sort','hours-desc');
  assert.ok(document.querySelector('.staff-result').textContent.includes('Deniz Demo'));
  change('#view-sort','hours');
  const hours = [...document.querySelectorAll('.staff-result')].map(row=>Number(row.cells[3].textContent.match(/^[\d.]+/)[0]));
  assert.deepEqual(hours,[...hours].sort((a,b)=>a-b));
  change('#view-sort','name-desc');
  const names=[...document.querySelectorAll('.staff-result .room-name strong')].map(el=>el.textContent);
  assert.deepEqual(names,[...names].sort((a,b)=>b.localeCompare(a,'en',{numeric:true,sensitivity:'base'})));
  // "Show in weekly view" opens the block; the inspector follows the sort; a person's schedule links back to the studio.
  change('#staff-day','MONDAY');change('#staff-start','09:40');change('#staff-end','10:30');
  document.querySelector('#staff-show-heatmap').click();
  assert.equal(window.location.hash,'#instructors/occupancy');evaluate('render()');
  assert.equal(document.querySelector('#staff-slot-heading').textContent.replace(/\s/g,''),'MONDAY·09:40–10:30');
  const inspected=[...document.querySelectorAll('#staff-slot-inspector .slot-room strong')].map(el=>el.textContent);
  assert.equal(inspected.length,evaluate('data.instructors.length'));
  assert.deepEqual(inspected,[...inspected].sort((a,b)=>b.localeCompare(a,'en',{numeric:true,sensitivity:'base'})));
  document.querySelector('[data-staff-slot-day="TUESDAY"]').click();
  assert.equal(document.activeElement,document.querySelector('#staff-slot-heading'));
  assert.ok(document.querySelector('#staff-slot-heading').textContent.startsWith('TUESDAY'));
  document.querySelector('[data-staff-role="Teaching Assistant"]').click();
  assert.equal(document.querySelectorAll('#staff-slot-inspector .slot-room').length,evaluate("data.instructors.filter(p=>staffRole(p)==='Teaching Assistant').length"));
  const busyPerson=evaluate("data.instructors.find(p=>sessionsForStaff(p,true).length)");
  route('instructors/schedule/'+encodeURIComponent(busyPerson.email));
  assert.equal(document.querySelector('h1').textContent,busyPerson.name+' '+busyPerson.surname);
  const personCards=[...document.querySelectorAll('.proposal-calendar .session-card')];
  assert.equal(personCards.length,evaluate(`sessionsForStaff(data.instructors.find(p=>p.email===${JSON.stringify(busyPerson.email)}),true).length`));
  assert.ok(personCards.every(card=>card.querySelector('.assignment-role')));
  document.querySelector('#staff-edit-studio-btn').click();
  assert.equal(window.location.hash,'#timetable');evaluate('render()');
  assert.equal(document.querySelector('#timetable-instructor').value,busyPerson.name+' '+busyPerson.surname);
  evaluate("resetViewFilters('timetable');resetViewFilters('instructors')");route('instructors');change('#view-sort','name');
  route('instructors/schedule/nobody%40example.com');
  assert.equal(document.querySelector('h1').textContent,'Staff member not found');
  route('classrooms');
  assert.equal(document.querySelector('#finder-day').value,'');
  assert.equal(document.querySelector('#finder-start').value,'08:40');
  assert.equal(document.querySelector('#finder-end').value,'19:30');
  change('#view-sort','capacity-desc');
  assert.ok(document.querySelector('.room-result').textContent.includes('DEMO-201'));
  change('#room-min-seats','82');
  assert.equal(document.querySelectorAll('.room-result').length,2);
  evaluate("resetViewFilters('classrooms')");route('classrooms');
  change('#finder-status','free');
  assert.ok(document.querySelectorAll('.room-result').length<8);
  document.querySelector('nav a[href="#classrooms"]').click();evaluate('render()');
  assert.equal(document.querySelectorAll('.room-result').length,8);
  // Search applies as you type; "Show this slot in heatmap" opens the block; Delete uses the record dialog flow.
  const finderSearch=document.querySelector('#finder-search');
  finderSearch.value='DEMO-201';finderSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(document.querySelectorAll('.room-result').length,1);
  assert.equal(document.querySelector('#finder-count').textContent,'1 rooms shown');
  finderSearch.value='';finderSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(document.querySelectorAll('.room-result').length,8);
  change('#finder-day','TUESDAY');change('#finder-start','09:40');change('#finder-end','10:30');
  document.querySelector('#show-finder-heatmap').click();
  assert.equal(window.location.hash,'#occupancy');evaluate('render()');
  assert.equal(document.querySelector('#slot-heading').textContent.replace(/\s/g,''),'TUESDAY·09:40–10:30');
  evaluate("resetViewFilters('classrooms')");route('classrooms');
  const spare=evaluate("data.classrooms.findIndex((r,i)=>!deletionBlock('classrooms',i))");
  assert.ok(spare>=0);
  const spareCode=evaluate(`data.classrooms[${spare}].code`);
  document.querySelector(`[data-action="delete"][data-index="${spare}"]`).click();
  assert.equal(evaluate(`data.classrooms.some(r=>r.code===${JSON.stringify(spareCode)})`),false);
  assert.equal(document.querySelectorAll('.room-result').length,7);
  document.querySelector('#undo').click();
  assert.equal(document.querySelectorAll('.room-result').length,8);
  assert.equal(document.querySelector('#view-filter-panel').hidden,true);

  // Course filters support arbitrary capacities, unknown values, keyboard search and sorting.
  evaluate("resetViewFilters('courses')");route('courses');
  const search=document.querySelector('#course-search');search.value='CS202';search.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,1);
  assert.equal(visible('[data-intake-index]').length,1);
  assert.ok(document.querySelector('[data-clear-view]'));
  document.querySelector('[data-clear-view]').click();
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,40);
  change('#course-department','IE');
  const subjectColumn=document.querySelector('[data-sort="department"]').closest('th').cellIndex;
  assert.ok(visible('.data-table[data-key="courses"] tbody tr').every(row=>row.cells[subjectColumn].textContent==='IE'));
  change('#course-department','');change('#course-min','137');
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,1);
  change('#course-min','');change('#view-sort','capacity-desc');
  assert.equal(document.querySelector('.data-table[data-key="courses"] tbody tr').cells[0].textContent,'MATH101');
  change('#course-min','99999');
  assert.equal(visible('.data-table[data-key="courses"] tbody tr').length,0);
  assert.equal(document.querySelector('#courses-empty').textContent,'No courses match these filters. Clear a filter or broaden the capacity range.');
  assert.equal(document.querySelector('.data-table[data-key="courses"] .row-count').textContent,'0 of 40 courses');
  // A refused capacity is undone; a column heading sorts ascending, then descending.
  change('#course-min','');change('#course-max','-3');
  assert.equal(document.querySelector('#course-max').value,'');
  change('#course-min','50');change('#course-max','10');
  assert.equal(document.querySelector('#course-max').value,'');
  assert.equal(document.querySelector('#course-max').value,'');
  change('#course-min','');
  document.querySelector('[data-sort="name"]').click();
  assert.equal(document.querySelector('[data-sort="name"]').closest('th').getAttribute('aria-sort'),'ascending');
  const titles=()=>[...document.querySelectorAll('.data-table[data-key="courses"] tbody tr')].map(row=>row.cells[1].firstChild.textContent);
  assert.deepEqual(titles(),[...titles()].sort((a,b)=>a.localeCompare(b,'en',{numeric:true,sensitivity:'base'})));
  document.querySelector('[data-sort="name"]').click();
  assert.equal(document.querySelector('[data-sort="name"]').closest('th').getAttribute('aria-sort'),'descending');
  assert.equal(document.querySelector('#view-sort').value,'name-desc');
  document.querySelector('[data-sort="credits"]').click();
  assert.equal(document.querySelector('#view-sort').value,'credits');
  assert.match(document.querySelector('#view-sort').selectedOptions[0].textContent,/SU credit|credit/i);
  evaluate("resetViewFilters('courses')");change('#view-sort','code');

  // Rule conversions preserve text and importance, support zero, and participate in Undo/import.
  route('rules');
  const hardCount=evaluate('data.hardConstraints.length'),softCount=evaluate('data.softConstraints.length');
  assert.equal(document.querySelector('[name="source"]'),null);
  assert.equal(evaluate('schemas.hardConstraints.some(s=>s.key===\'source\')'),false);
  const originalRules=evaluate('JSON.stringify([data.hardConstraints,data.softConstraints])');
  const priorities=[...document.querySelectorAll('.soft [data-rule-importance]')].map(input=>Number(input.value));
  assert.deepEqual(priorities,[...priorities].sort((a,b)=>b-a));
  change('[data-constraint-type="hardConstraints"][data-index="0"]','Soft');
  assert.equal(evaluate('data.hardConstraints.length'),hardCount-1);
  assert.equal(evaluate('data.softConstraints.length'),softCount+1);
  assert.equal(evaluate('data.softConstraints.at(-1).importance'),50);
  change(`[data-rule-importance="${softCount}"]`,'0');
  assert.equal(evaluate('data.softConstraints.at(-1).importance'),0);
  change(`[data-rule-importance="${softCount}"]`,'101');
  assert.equal(evaluate('data.softConstraints.at(-1).importance'),0);
  assert.equal(document.querySelector(`[data-rule-importance="${softCount}"]`).value,'0');
  change(`[data-constraint-type="softConstraints"][data-index="${softCount}"]`,'Hard');
  assert.equal(evaluate('data.hardConstraints.at(-1).importance'),0);
  change(`[data-constraint-type="hardConstraints"][data-index="${hardCount-1}"]`,'Soft');
  assert.equal(evaluate('data.softConstraints.at(-1).importance'),0);
  assert.equal(evaluate('validateImport(clone(data)).softConstraints.at(-1).importance'),0);
  for(let i=0;i<4;i++)document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify([data.hardConstraints,data.softConstraints])'),originalRules);
  document.querySelector('[data-convert-rule="standardRules"]').click();
  assert.equal(evaluate('data.standardRules[0].enforcement'),'Soft');
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.standardRules[0].enforcement'),'Hard');
  // Text is shown as text; the Sort list reorders both groups; a duplicate name refuses a move.
  evaluate("checkpoint();data.hardConstraints[0].requirement='Test revision <script>bad</script>';render()");
  assert.ok([...document.querySelectorAll('.hard .constraint-card p')].some(p=>p.textContent.includes('<script>bad</script>')));
  assert.equal(document.querySelectorAll('.constraint-card script').length,0);
  document.querySelector('#undo').click();
  change('#view-sort','name-desc');
  const softNames=[...document.querySelectorAll('.soft .constraint-card h3')].map(h=>h.textContent);
  assert.deepEqual(softNames,[...softNames].sort((a,b)=>b.localeCompare(a,'en',{numeric:true,sensitivity:'base'})));
  change('#view-sort','default');
  evaluate("checkpoint();data.softConstraints.push({...data.hardConstraints[0],importance:10});render()");
  change('[data-constraint-type="hardConstraints"][data-index="0"]','Soft');
  assert.equal(evaluate('data.hardConstraints.length'),hardCount);
  assert.equal(document.querySelector('[data-constraint-type="hardConstraints"][data-index="0"]').value,'Hard');
  document.querySelector('#undo').click();
  assert.equal(evaluate('data.softConstraints.length'),softCount);
  // Academic block policies, batch staff policies, and relationship search and sorting.
  const blockSelect=document.querySelector('[data-std-block-policy]');
  if(blockSelect){
    const blockRule=Number(blockSelect.dataset.stdBlockPolicy);
    change('[data-std-block-policy]','Lectures Only');
    assert.equal(evaluate(`data.standardRules[${blockRule}].blockPolicy`),'Lectures Only');
    assert.equal(document.querySelector('[data-std-block-policy]').value,'Lectures Only');
    document.querySelector('#undo').click();
    assert.equal(evaluate(`data.standardRules[${blockRule}].blockPolicy`),undefined);
  }
  const batch=document.querySelector('[data-batch-staff-policy="reset"]');
  if(batch){
    const courseIdx=Number(batch.dataset.courseIdx);
    document.querySelector(`[data-batch-staff-policy="lecs-team"][data-course-idx="${courseIdx}"],[data-batch-staff-policy="labs-coordinator"][data-course-idx="${courseIdx}"]`).click();
    assert.ok(evaluate(`[...data.courses[${courseIdx}].sections,...data.courses[${courseIdx}].labs].some(s=>s.staffPolicy)`));
    document.querySelector('#undo').click();
  }
  const ruleSearch=document.querySelector('.data-table[data-key="standardRules"] .search');
  const firstRule=evaluate('data.standardRules[0].name');
  ruleSearch.value=firstRule;ruleSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.ok(document.querySelectorAll('.data-table[data-key="standardRules"] tbody tr').length>=1);
  assert.ok([...document.querySelectorAll('.data-table[data-key="standardRules"] tbody tr')].every(row=>row.textContent.includes(firstRule)));
  ruleSearch.value='';ruleSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(document.querySelectorAll('.data-table[data-key="standardRules"] tbody tr').length,evaluate('data.standardRules.length'));
  document.querySelector('.data-table[data-key="standardRules"] [data-sort="name"]').click();
  document.querySelector('.data-table[data-key="standardRules"] [data-sort="name"]').click();
  assert.equal(document.querySelector('.data-table[data-key="standardRules"] [data-sort="name"]').closest('th').getAttribute('aria-sort'),'descending');
  const ruleNames=[...document.querySelectorAll('.data-table[data-key="standardRules"] tbody tr')].map(row=>row.cells[0].textContent);
  assert.deepEqual(ruleNames,[...ruleNames].sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})));
  assert.throws(()=>evaluate('const invalidWeight=clone(data);invalidWeight.softConstraints[0].importance=101;validateImport(invalidWeight)'));
  document.querySelector('[data-action="add"][data-key="hardConstraints"]').click();
  const constraintForm=document.querySelector('#edit-form');
  const staffPicker=constraintForm.querySelector('.constraint-staff-picker');
  const independent=staffPicker.querySelector('input[type="checkbox"]');
  const staffSelect=staffPicker.querySelector('select');
  const addStaff=staffPicker.querySelector('.constraint-staff-add button');
  assert.equal(independent.checked,true);
  assert.equal(staffPicker.querySelector('.constraint-staff-controls').hidden,true);
  independent.click();
  assert.equal(staffSelect.checkValidity(),false);
  const staffOptions=[...staffSelect.options];
  const staffSelected=[
    staffOptions.find(option=>option.textContent.includes(' · Instructor · ')),
    staffOptions.find(option=>option.textContent.includes(' · Teaching Assistant · ')),
    staffOptions.find(option=>option.textContent.includes(' · Learning Assistant · '))
  ];
  const addStaffMember=email=>{
    staffSelect.value=email;
    staffSelect.dispatchEvent(new window.Event('change',{bubbles:true}));
    addStaff.click();
  };
  staffSelected.forEach(option=>addStaffMember(option.value));
  staffPicker.querySelector('[data-remove-staff]').click();
  assert.equal(staffPicker.querySelectorAll('[data-remove-staff]').length,2);
  addStaffMember(staffSelected[0].value);
  assert.equal(staffSelect.checkValidity(),true);
  constraintForm.elements.name.value='Linked staff test';
  constraintForm.elements.scope.value='Teaching team';
  constraintForm.elements.requirement.value='Review this requirement with the teaching team.';
  constraintForm.querySelector('[type="submit"]').click();
  const linkedEmails=staffSelected.map(option=>option.value);
  assert.deepEqual(JSON.parse(evaluate('JSON.stringify(data.hardConstraints.at(-1).staffEmails)')).sort(),linkedEmails.sort());
  const linkedCard=document.querySelector(`[data-constraint-key="hardConstraints"][data-constraint-index="${hardCount}"]`);
  assert.equal(linkedCard.querySelectorAll('.constraint-staff a').length,3);
  change(`[data-constraint-type="hardConstraints"][data-index="${hardCount}"]`,'Soft');
  assert.deepEqual(JSON.parse(evaluate('JSON.stringify(validateImport(clone(data)).softConstraints.at(-1).staffEmails)')).sort(),linkedEmails);
  assert.throws(()=>evaluate("validateImport({...clone(data),hardConstraints:[{...data.hardConstraints[0],staffEmails:['unknown@example.com']}]})"),/existing teaching staff/);
  const linkedStaffIndex=evaluate(`data.instructors.findIndex(person=>person.email===${JSON.stringify(linkedEmails[0])})`);
  assert.ok(evaluate(`referenceLinks('instructors',data.instructors[${linkedStaffIndex}]).some(link=>link.prop==='staffEmails')`));
  assert.ok(evaluate(`inspectWorkspace(clone(data),()=>{
    const person=data.instructors[${linkedStaffIndex}];
    renameReferences('instructors',person,{...person,email:'renamed@example.com'});
    return data.softConstraints.at(-1).staffEmails.includes('renamed@example.com');
  })`));
  route(`instructors/edit/${linkedStaffIndex}`);
  const linkedRuleButton=document.querySelector(`[data-action="edit"][data-key="softConstraints"][data-index="${softCount}"]`);
  assert.equal(linkedRuleButton.textContent,'Linked staff test');
  linkedRuleButton.click();
  assert.deepEqual([...constraintForm.elements.staffEmails.selectedOptions].map(option=>option.value).sort(),linkedEmails);
  const editIndependent=constraintForm.querySelector('.constraint-independent input');
  assert.equal(editIndependent.checked,false);
  editIndependent.click();
  constraintForm.querySelector('[type="submit"]').click();
  assert.equal(evaluate('data.softConstraints.at(-1).staffEmails.length'),0);
  assert.equal(document.querySelector(`[data-action="edit"][data-key="softConstraints"][data-index="${softCount}"]`),null);
  document.querySelector('#undo').click();
  document.querySelector('#undo').click();
  document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify([data.hardConstraints,data.softConstraints])'),originalRules);

  // A full teaching grid starts at :40, shows empty slots, and supports weekends.
  route('timetable');
  assert.equal(document.querySelectorAll('.proposal-day-track').length,5);
  assert.equal(document.querySelectorAll('.proposal-empty-slot').length,55);
  assert.equal(document.querySelector('.proposal-time-axis span').textContent.trim().slice(0,5),'08:40');
  assert.ok(document.querySelector('.proposal-time-axis').textContent.includes('18:40'));
  assert.equal(document.querySelectorAll('.session-card').length,13);
  assert.equal(document.querySelector('#timetable-course').closest('label').firstChild.textContent,'Courses');
  change('#timetable-course','CS202');
  assert.equal(document.querySelectorAll('.session-card').length,2);
  assert.equal(document.querySelectorAll('.proposal-empty-slot').length,55);
  // The studio saves a placement, moves it to a green slot, unplaces it and assigns it again; Undo restores each step.
  const beforeStudio=evaluate('JSON.stringify(data)');
  const studioKey=document.querySelector('.session-card').dataset.sessionKey;
  const studioSession=()=>evaluate(`allSessions().find(s=>sessionKey(s)===${JSON.stringify(studioKey)})`);
  document.querySelector('.session-card').click();
  assert.ok(document.querySelector(`.session-card.is-selected[data-session-key="${studioKey}"]`));
  document.querySelector('#studio-edit-form [name="fixedTime"]').checked=true;
  document.querySelector('#studio-edit-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(studioSession().fixedTime,true);
  const placedAt=studioSession().day+' '+studioSession().start;
  const green=document.querySelector('.slot-drop-ok');assert.ok(green);
  green.click();
  assert.equal(studioSession().day+' '+studioSession().start,green.dataset.slotDay+' '+green.dataset.slotStart);
  assert.notEqual(studioSession().day+' '+studioSession().start,placedAt);
  document.querySelector('[data-studio-unplace]').click();
  assert.equal(evaluate('isScheduled')(studioSession()),false);
  assert.ok(document.querySelector(`[data-studio-pick="${studioKey}"]`));
  assert.equal(document.querySelector('#studio-edit-form'),null);
  const open=[...document.querySelectorAll('.proposal-empty-slot')].find(slot=>!slot.querySelector('small'));
  open.click();
  const assign=document.querySelector('#studio-place-slot-form');assert.ok(assign);
  assign.elements.sessionKey.value=studioKey;
  assign.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(studioSession().day+' '+studioSession().start,open.dataset.slotDay+' '+open.dataset.slotStart);
  assert.ok(document.querySelector('#studio-edit-form'),'the placed session is selected');
  for(let i=0;i<4;i++)document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'),beforeStudio);
  evaluate("timetableStudio.selectedKey=''");
  evaluate("resetViewFilters('timetable');data.courses.find(c=>c.code==='CS202').sections.push({...data.courses.find(c=>c.code==='CS202').sections[0],name:'CS202.makeup',day:'SATURDAY',start:'08:40',end:'10:30'})");
  route('timetable');
  assert.equal(document.querySelectorAll('.proposal-day-track').length,7);
  assert.ok(document.querySelector('[data-calendar-day="SATURDAY"]').textContent.includes('CS202.makeup'));
  assert.ok(evaluate("isScheduled(allSessions().find(s=>s.name==='CS202.makeup'))"));
  evaluate("data.instructors[0].availability={'5-9':'Unavailable'}");
  assert.ok(evaluate("scheduleIssues().some(i=>i.title==='Instructor unavailable'&&i.description.includes('CS202.makeup'))"));
  assert.equal(evaluate('validateImport(clone(data)).courses.length'),40);
  evaluate('data=clone(window.EXAMPLE_DATA)');
  route('general');
  assert.equal(document.querySelector('.data-table[data-key="buildingScores"]'),null);
  assert.ok(evaluate("options(schemas.timeStructure[0].options).includes('Saturday')"));
  assert.ok(evaluate("options(schemas.timeStructure[0].options).includes('Sunday')"));
  // General is drawn by React: every list has a search box and an Add button, in collapsible panels.
  assert.ok(document.querySelector('#main[data-react-root]'));
  assert.equal(document.querySelectorAll('#main .data-table').length,10);
  assert.ok([...document.querySelectorAll('.data-table .toolbar')].every(toolbar=>toolbar.querySelector('input.search')&&toolbar.querySelector('[data-action="add"]')));
  assert.equal(document.querySelector('.stats a.stat[href="#classrooms"] strong').textContent,String(evaluate('data.classrooms.length')));
  assert.ok(document.querySelector('.notice').textContent.startsWith('Planning foundations.'));
  const buildingRows=()=>[...document.querySelectorAll('.data-table[data-key="buildings"] tbody tr')].map(tr=>tr.cells[0].textContent);
  const allBuildings=buildingRows();
  const buildingSearch=document.querySelector('.data-table[data-key="buildings"] input.search');
  buildingSearch.value=allBuildings[1];buildingSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.deepEqual(buildingRows(),[allBuildings[1]]);
  buildingSearch.value='';buildingSearch.dispatchEvent(new window.Event('input',{bubbles:true}));
  document.querySelector('.data-table[data-key="buildings"] [data-sort="name"]').click();
  assert.deepEqual(buildingRows(),[...allBuildings].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})));
  assert.equal(document.querySelector('.data-table[data-key="buildings"] th[aria-sort="ascending"]').textContent.trim().startsWith('Building name'),true);
  document.querySelector('.data-table[data-key="buildings"] [data-sort="name"]').click();
  assert.deepEqual(buildingRows(),[...allBuildings].sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})));
  document.querySelector('[data-action="add"][data-key="faculties"]').click();
  const facultyForm=document.querySelector('#edit-form');
  facultyForm.elements.name.value='Faculty of Testing';
  facultyForm.querySelector('[type="submit"]').click();
  assert.ok([...document.querySelectorAll('.data-table[data-key="faculties"] tbody td')].some(td=>td.textContent==='Faculty of Testing'));
  assert.equal(document.querySelector('.data-table[data-key="faculties"] .row-count').textContent,evaluate('data.faculties.length')+' records');
  document.querySelector('#undo').click();
  assert.ok(![...document.querySelectorAll('.data-table[data-key="faculties"] tbody td')].some(td=>td.textContent==='Faculty of Testing'));
  route('rooms');route('general');
  assert.equal(document.querySelector('.data-table[data-key="buildings"] th[aria-sort="descending"]'),null);

  // Heatmap uses teaching blocks, with weekend cells included only when requested.
  route('occupancy');
  assert.equal(document.querySelectorAll('.heat-cell').length,53);
  assert.equal(document.querySelector('#occupancy-step'),null);
  document.querySelector('#occupancy-weekends').click();
  assert.equal(document.querySelectorAll('.heat-cell').length,75);
  assert.equal(document.querySelector('[data-inspect-day="MONDAY"]').dataset.inspectStart,'08:40');
  assert.equal(document.querySelector('[data-inspect-day="MONDAY"]').dataset.inspectEnd,'09:30');
  evaluate("data.timeStructure.push({day:'Saturday',start:'20:40',end:'21:30'})");route('occupancy');
  assert.ok(document.querySelector('[data-inspect-day="SATURDAY"][data-inspect-start="20:40"]'));
  document.querySelector('[data-inspect-day="SATURDAY"][data-inspect-start="20:40"]').click();
  document.querySelector('#occupancy-weekends').click();
  assert.equal(document.querySelector('#slot-heading'),null);
  assert.equal(document.querySelectorAll('.heat-cell').length,53);
  // Inspecting a block lists every room in scope; scope filters, sorting and the room page follow.
  document.querySelector('[data-inspect-day="MONDAY"][data-inspect-start="08:40"]').click();
  assert.equal(document.activeElement,document.querySelector('#slot-heading'));
  assert.equal(document.querySelectorAll('#slot-inspector .slot-room').length,evaluate('data.classrooms.length'));
  change('#room-min-seats','82');
  assert.equal(document.querySelectorAll('.room-shortcuts>a').length,2);
  assert.equal(document.querySelectorAll('#slot-inspector .slot-room').length,2);
  document.querySelector('#reset-room-filters').click();
  assert.equal(document.querySelectorAll('.room-shortcuts>a').length,evaluate('data.classrooms.length'));
  change('#occupancy-sort','capacity-desc');
  assert.ok(document.querySelector('.room-shortcuts>a').textContent.includes('DEMO-201'));
  change('#occupancy-sort','code');evaluate("resetViewFilters('occupancy')");
  route('occupancy/room/DEMO-101');
  assert.equal(document.querySelector('h1').textContent,evaluate("(r=>r.name&&r.name!==r.code?r.code+' · '+r.name:r.code)(data.classrooms.find(r=>r.code==='DEMO-101'))"));
  assert.equal(document.querySelectorAll('.proposal-day-track').length,5);
  const roomCards=evaluate("scheduledSessions().filter(s=>s.classroom==='DEMO-101').length");
  assert.ok(roomCards>0);
  assert.equal(document.querySelectorAll('.proposal-calendar .session-card').length,roomCards);
  assert.equal(document.querySelectorAll('.proposal-calendar .session-card.is-selected').length,0);
  assert.equal(document.querySelector('#room-switcher').value,'DEMO-101');
  document.querySelector('#room-weekends-toggle').click();
  assert.equal(document.querySelectorAll('.proposal-day-track').length,7);
  document.querySelector('#room-weekends-toggle').click();
  document.querySelector('#room-edit-studio-btn').click();
  assert.equal(window.location.hash,'#timetable');evaluate('render()');
  assert.equal(document.querySelector('#timetable-classroom').value,'DEMO-101');
  evaluate("resetViewFilters('timetable')");
  route('occupancy/room/NOPE');
  assert.equal(document.querySelector('h1').textContent,'Classroom not found');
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

  // Keyboard-entered percentages stay complementary and reject invalid input.
  route('planning/session');change('#planning-seat-weight','23');
  assert.equal(evaluate('planningView.spaceWeight'),23);
  assert.equal(document.querySelector('#planning-building-weight').value,'77');
  change('#planning-building-weight','12');
  assert.equal(document.querySelector('#planning-seat-weight').value,'88');
  assert.equal(document.querySelector('#planning-weight').value,'88');
  change('#planning-seat-weight','101');
  assert.equal(document.querySelector('#planning-seat-weight').value,'88');
  change('#planning-seat-weight','0');
  assert.equal(evaluate('planningView.spaceWeight'),0);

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

  // The new presentation scenario keeps unique catalogue codes and has a repairable conflict.
  const beforeScenario=evaluate('JSON.stringify(data)');evaluate('loadPresentationExample()');
  assert.equal(evaluate('validateImport(clone(data)).courses.length'),40);
  assert.ok(evaluate("scheduleIssues().some(i=>i.title==='Room capacity overflow'&&i.description.includes('IE311.B'))"));
  evaluate("planningView.session=sessionKey(allSessions().find(s=>s.name==='IE311.B'))");route('planning/session');
  const repair=document.querySelector('[data-apply-room="DEMO-103"]');assert.equal(repair.disabled,false);repair.click();
  assert.ok(!evaluate("scheduleIssues().some(i=>i.title==='Room capacity overflow'&&i.description.includes('IE311.B'))"));
  document.querySelector('#undo').click();document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'),beforeScenario);
  route('help');
  assert.equal(document.querySelectorAll('.guide-function').length,10);
  assert.ok(document.querySelector('#main[data-react-root]'));
  assert.equal(document.querySelector('.guide-function a[href="#courses"]').textContent,'Open courses (spreadsheet #2) →');
  assert.match(document.querySelector('.guide-function:nth-child(4)').textContent,/On\/Off switch/);
  assert.equal(document.title,'Defterdar · Defterdar guide');
  route('login');
  assert.equal(document.querySelector('.login h1').textContent,'Welcome to Defterdar');
  assert.equal(document.querySelector('#sidebar').hidden,true);
  route('no-such-page');
  assert.equal(document.querySelector('h1').textContent,'Page not found');
  assert.equal(document.title,'Defterdar · Page not found');
  route('help');
  assert.equal(document.querySelector('#sidebar').hidden,false);
  assert.ok(!document.querySelector('#main').textContent.includes('Customize the files'));
  assert.ok(document.querySelector('#main').textContent.includes('Filters'));
  assert.ok(document.querySelector('#main').textContent.includes('Undo'));
  assert.deepEqual([...document.querySelectorAll('nav a span')].slice(0,2).map(el=>el.textContent),['Overview','General']);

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
    assert.equal(vm.runInContext('data.hardConstraints.length',reloadContext),hardCount);
    assert.equal(vm.runInContext('data.standardRules[0].importance',reloadContext),50);
    assert.equal(vm.runInContext("data.courses.every(c=>c.scheduleStatus==='On')",reloadContext),true);
    assert.equal(restored.window.localStorage.getItem('kitai-static-demo-v1'),legacyWorkspace);
    restored.window.document.querySelector('#undo').click();
    assert.equal(vm.runInContext('JSON.stringify(data)',reloadContext),savedWorkspace);
  }finally{restored.window.close();}

  // Candidate generation is read-only until Apply and respects locked times.
  route('planning');
  evaluate('loadPresentationExample(true)');
  const manualSchedule=evaluate('JSON.stringify(data)');
  const beforeIssues=evaluate('scheduleIssues().length');
  document.querySelector('[data-generate-schedule]').click();
  assert.equal(evaluate('JSON.stringify(data)'),manualSchedule);
  assert.ok(evaluate('scheduleReview.issues.length')<beforeIssues);
  assert.ok(document.querySelectorAll('#schedule-changes tbody tr').length>0);
  document.querySelector('[data-apply-schedule-review]').click();
  assert.ok(evaluate('JSON.stringify(data)')!==manualSchedule);
  assert.equal(evaluate('scheduleComparison.after.seatFillPct'),evaluate('computeScheduleMetrics().seatFillPct'));
  route('planning/counterfactual');
  assert.ok(document.querySelector('#main').textContent.includes('Before changes'));
  assert.ok(document.querySelector('#main').textContent.includes('Free seat-hours'));
  document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'),manualSchedule);
  evaluate("data.courses.find(c=>c.code==='MATH101').sections[0].fixedTime=true");
  assert.equal(evaluate(`(()=>{
    const session=allSessions().find(s=>s.name==='MATH101.A');
    const candidate=buildScheduleReview('initial',70).candidate;
    return sessionRecord(candidate,session).day===session.day && sessionRecord(candidate,session).start===session.start;
  })()`),true);
  assert.equal(evaluate(`(()=>{
    const sessions=allSessions();
    const candidate=buildScheduleReview('postreg',70).candidate;
    return sessions.every(s=>{const next=sessionRecord(candidate,s);return next.day===s.day&&next.start===s.start&&next.end===s.end;});
  })()`),true);

  // Diagnostics and Fit-All preview find minimum constraint changes without mutating live data until Apply.
  evaluate(`(()=>{
    const mathSec=data.courses.find(c=>c.code==='MATH101').sections[0];
    mathSec.fixedTime=true;
    const bigSec=data.courses.find(c=>c.code==='CS201').sections.find(s=>s.name==='CS201.B');
    bigSec.demand=300;
    data.standardRules.push({name:'Separate CS201 and MATH101',type:'Different Day',elements:'CS201,MATH101',enforcement:'Hard',importance:50});
    data.standardRules.push({name:'Keep unrelated hard rule',type:'Different Time',elements:'IE311.A,ENS208.A',enforcement:'Hard',importance:50});
  })()`);
  const beforeFitAll=evaluate('JSON.stringify(data)');
  route('issues');
  assert.ok(document.querySelector('#fit-diagnostics-panel'));
  // Findings, their counts, and the severity filter (kept while the page redraws, reset on leaving).
  const findings=evaluate('scheduleIssues().length'),hardFindings=evaluate("scheduleIssues().filter(i=>i.severity==='error').length");
  assert.ok(findings>hardFindings&&hardFindings>0);
  assert.equal(document.querySelectorAll('#issues-list-body .issue-card').length,findings);
  assert.equal(document.querySelector('[data-issue-sev="error"]').textContent,`Hard conflicts (${hardFindings})`);
  document.querySelector('[data-issue-sev="error"]').click();
  assert.equal(document.querySelectorAll('#issues-list-body .issue-card').length,hardFindings);
  assert.ok([...document.querySelectorAll('#issues-list-body .issue-card')].every(card=>card.classList.contains('error')));
  assert.equal(document.querySelector('[data-issue-sev="error"]').getAttribute('aria-pressed'),'true');
  evaluate('render()');
  assert.equal(document.querySelectorAll('#issues-list-body .issue-card').length,hardFindings);
  document.querySelector('[data-issue-sev="warning"]').click();
  assert.equal(document.querySelectorAll('#issues-list-body .issue-card').length,findings-hardFindings);
  const categoryTotal=[...document.querySelectorAll('[data-check-category] strong')].reduce((n,el)=>n+Number(el.textContent),0);
  assert.ok(categoryTotal<=findings);
  assert.equal(evaluate('window.__lastIssuesSummary.len'),findings);
  route('dashboard');route('issues');
  assert.equal(document.querySelectorAll('#issues-list-body .issue-card').length,findings);
  assert.match(document.querySelector('#fit-diagnostics-panel').textContent,/CS201\.B/);
  assert.match(document.querySelector('#fit-diagnostics-panel').textContent,/Capacity\/type shortfall/);
  // Section inspector distinguishes individual impossibility from open/frozen cases and invalidates hash on input edit.
  assert.equal(evaluate("inspectWorkspaceSection('CS201.B').tier"),'tier1_individual_impossible');
  assert.equal(evaluate("inspectWorkspaceSection('CS201.B').sectionInevitable"),true);
  const hashBeforeEdit=evaluate('workspaceInputHash()');
  evaluate("data.classrooms[0].capacity+=1");
  assert.notEqual(evaluate('workspaceInputHash()'),hashBeforeEdit);
  evaluate("data.classrooms[0].capacity-=1");
  assert.equal(evaluate('workspaceInputHash()'),hashBeforeEdit);
  document.querySelector('[data-inspect-session="CS201.B"]').click();
  assert.equal(document.querySelector('#workspace-inspect-section').value,'CS201.B');
  document.querySelector('[data-compare-fit-ways]').click();
  assert.equal(document.querySelectorAll('.ways-comparison-table tbody tr').length,5);
  route('dashboard');
  assert.ok(document.querySelector('[data-open-fit-all]'));
  // The Overview is drawn by React: one host, the room-load grid, KPI cards, findings and actions.
  assert.ok(document.querySelector('#main[data-react-root]'));
  assert.equal(document.querySelectorAll('.overview-view-tabs a.is-active').length,1);
  assert.equal(document.querySelectorAll('.hero-mini-load .mini-cell').length,20);
  assert.ok(document.querySelectorAll('.stats a.stat').length>=4);
  assert.equal(document.querySelectorAll('.overview-action-grid .overview-action-card').length,4);
  assert.equal(document.querySelectorAll('.planning-workflow .planning-stages li').length,6);
  assert.ok(document.querySelectorAll('.dashboard-columns .issue-card').length<=5);
  assert.equal(document.querySelector('.dashboard-columns .count-badge').textContent,String(evaluate('scheduleIssues().length')));
  evaluate('render()');
  assert.equal(document.querySelectorAll('.planning-workflow').length,1);
  route('timetable');
  assert.ok(document.querySelector('[data-open-fit-all]'));
  route('issues');
  document.querySelector('[data-open-fit-all]').click();
  assert.equal(window.location.hash,'#planning');
  assert.equal(evaluate('JSON.stringify(data)'),beforeFitAll);
  assert.equal(evaluate('scheduleReview.fitAllMode'),true);
  assert.equal(evaluate('scheduleReview.after.unplacedSessions'),0);
  assert.equal(evaluate('scheduleReview.after.overflowSections'),0);
  assert.ok(evaluate('scheduleReview.constraintChanges.length>0'));
  assert.ok(document.querySelectorAll('#schedule-changes .constraint-changes-table tbody tr').length>0);
  assert.equal(document.querySelector('[data-apply-schedule-review]').disabled,false);
  document.querySelector('[data-apply-schedule-review]').click();
  assert.equal(evaluate('computeScheduleMetrics().unplacedSessions'),0);
  assert.equal(evaluate('validateImport(clone(data)).courses.length'),40);
  assert.equal(evaluate("data.standardRules.find(r=>r.name==='Keep unrelated hard rule').enforcement"),'Hard');
  document.querySelector('#undo').click();
  assert.equal(evaluate('JSON.stringify(data)'),beforeFitAll);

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
  // Language switch: the sidebar, header and React pages take their labels from the catalogues by key.
  const langButton=lang=>document.querySelector(`#lang-toggle button[data-lang="${lang}"]`);
  langButton('tr').click();
  assert.equal(window.localStorage.getItem('defterdar-lang'),'tr');
  assert.equal(document.documentElement.lang,'tr');
  assert.equal(document.querySelector('[data-i18n="nav.courses"]').textContent,'Dersler');
  assert.equal(document.getElementById('theme-toggle').textContent,'☾ Koyu');
  route('courses');
  assert.equal(document.querySelector('#main h1').textContent,'Dersler');
  route('occupancy');
  assert.equal(document.querySelector('#main h1').textContent,'Derslik doluluğu');
  assert.match(document.querySelector('#main').textContent,/Pazartesi|Pzt/);
  for(const hash of ['dashboard','general','instructors','instructors/occupancy','classrooms','courses','rules','issues','planning','planning/session','planning/counterfactual','help','timetable','occupancy','exams','exam-allocation','feedback','courses/edit/0','instructors/edit/0']){route(hash);assert.deepEqual(leakedKeys(),[],'tr '+hash);}
  route('occupancy');
  langButton('en').click();
  assert.equal(document.querySelector('[data-i18n="nav.courses"]').textContent,'Courses');
  assert.equal(document.querySelector('#main h1').textContent,'Room occupancy');
  assert.doesNotMatch(document.querySelector('#main').textContent,/Pazartesi|Pzt/);
  console.log('PASS: EN/TR switch: sidebar, header and page labels by key, model-supplied day names, saved choice.');
  console.log('PASS: catalogue, metadata distinctions, unique codes, all routes, import, branding and clean starting checks.');
  console.log('PASS: hidden filters, all-record defaults, sorting, arbitrary capacities, rule conversions/importance, weekend grids/checks/import, configured slots, numeric percentages, scenario repair/Undo, first-time guide, and saved/legacy workspace restoration.');
  console.log('PASS: course On/Off switches, active-only timetables/occupancy/staff hours/planning/checks, preserved assignments and integrity guards, inclusion filter/detail form, Undo, all-off plans, persistence and legacy defaults.');
  console.log('PASS: 40-course foundational selection, valid sample assignments/relationships, one-time older-catalogue upgrade, preserved edits/inclusion, backup download and deliberate-import compatibility.');
}finally{dom.window.close();}
assert.deepEqual(errors,[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
