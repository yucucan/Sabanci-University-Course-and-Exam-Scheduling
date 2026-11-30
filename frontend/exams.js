'use strict';

let examReview=null;
let avoidExamTeachingConflicts=true;
const examStartStep=15;
const examIsAssigned=exam=>Boolean(exam.date&&exam.start&&exam.end&&exam.classroom);
const examRoomList=exam=>[exam.classroom,...(exam.extraRooms||[])].filter(Boolean);
const examSeats=room=>Number.isInteger(room.examCapacity)?room.examCapacity:room.capacity;
const examOverlap=(a,b)=>a.start<b.end&&b.start<a.end;
const examDayIndex=date=>(new Date(date+'T00:00:00Z').getUTCDay()+6)%7;

function examCoverageEditor(form,exam){
  const box=document.createElement('fieldset');box.className='meeting-editor';
  form.querySelector('#fields').append(box);
  const values=new Map((exam.roomDetails||[]).map(d=>[d.room,{...d}]));
  function draw(){
    for(const row of box.querySelectorAll('[data-coverage-room]'))values.set(row.dataset.coverageRoom,{staff:row.querySelector('select')?.value||'',range:row.querySelector('input').value});
    const first=form.elements.classroom.value;
    const rooms=first?[...new Set([first,...Array.from(form.elements.extraRooms.selectedOptions,o=>o.value)])]:[];
    box.hidden=!rooms.length;
    box.innerHTML='<legend>Room coverage</legend>'+rooms.map(code=>{
      const detail=values.get(code)||{};
      const staff=code===first?'Primary room uses the assigned invigilator.':'<label>Proctor <select><option value="">Unassigned</option>'+data.instructors.map(p=>'<option value="'+esc(p.email)+'" '+(detail.staff===p.email?'selected':'')+'>'+esc(staffName(p))+'</option>').join('')+'</select></label>';
      return '<div data-coverage-room="'+esc(code)+'"><strong>'+esc(code)+'</strong> '+staff+'<label>Surname range (optional) <input maxlength="100" value="'+esc(detail.range||'')+'"></label></div>';
    }).join('');
  }
  form.elements.classroom.addEventListener('change',draw);
  form.elements.extraRooms.onchange=draw;draw();
}
const examProctors=exam=>[exam.invigilator,...(exam.roomDetails||[]).map(d=>d.staff)].filter(Boolean);
function teachingActiveOn(session,date){
  if(session.fromDate&&date<session.fromDate||session.toDate&&date>session.toDate)return false;
  if(session.scheduleType!=='Biweekly'||!session.weekAnchor)return true;
  const monday=day=>Date.parse(day+'T00:00:00Z')/86400000-examDayIndex(day);
  return (monday(date)-monday(session.weekAnchor))%14===0;
}
function examTeachingSessions(){
  return allSessions().filter(isScheduled).map(session=>({
    ...session,staffEmails:sessionStaff(session).map(person=>person.email)
  }));
}

function examFindings(exam,index,exams,teaching=[]){
  if(!examIsAssigned(exam))return [];
  const findings=[];
  const codes=examRoomList(exam);
  const rooms=data.classrooms.filter(room=>codes.includes(room.code));
  const capacity=rooms.reduce((sum,r)=>sum+examSeats(r),0);
  if(exam.demand>capacity)findings.push(`Room capacity is ${capacity} for ${exam.demand} students.`);
  if(!data.examWindows.some(window=>window.type===exam.type&&window.date===exam.date&&
    window.start<=exam.start&&exam.end<=window.end))findings.push('Outside the allowed exam windows.');
  const dayIndex=examDayIndex(exam.date);
  const proctors=examProctors(exam);
  if(new Set(proctors).size!==proctors.length||(exam.roomDetails||[]).some(d=>d?.staff&&d.room===exam.classroom))findings.push('Choose a different staff member for each exam room.');
  if(rooms.some(room=>unavailableHours(room,dayIndex,exam.start,exam.end).length))findings.push('Classroom is unavailable.');
  if(proctors.some(email=>unavailableHours(data.instructors.find(person=>person.email===email),dayIndex,exam.start,exam.end).length))findings.push('Invigilator is unavailable.');
  for(const session of teaching){
    if(session.day!==days[dayIndex].toUpperCase()||!teachingActiveOn(session,exam.date)||!examOverlap(exam,session))continue;
    if(session.course===exam.course||codes.includes(session.classroom)||session.staffEmails.some(email=>proctors.includes(email)))
      findings.push(`Overlaps weekly class ${sessionLabel(session)}.`);
  }
  for(const [otherIndex,other] of exams.entries()){
    if(otherIndex===index||!examIsAssigned(other)||other.date!==exam.date||!examOverlap(exam,other))continue;
    const shared=[];
    if(examRoomList(other).some(code=>codes.includes(code)))shared.push('room');
    if(examProctors(other).some(email=>proctors.includes(email)))shared.push('invigilator');
    if(other.course===exam.course)shared.push('course');
    if(shared.length)findings.push(`Overlaps ${other.course} ${other.type.toLowerCase()} (${shared.join(', ')}).`);
  }
  return findings;
}

function buildExamReview(avoidTeaching){
  const windows=[...data.examWindows].sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start));
  const rooms=[...data.classrooms].sort((a,b)=>a.capacity-b.capacity||a.code.localeCompare(b.code));
  const staff=new Map(data.instructors.map(person=>[person.email,person]));
  const teaching=avoidTeaching?examTeachingSessions():[];
  const occupied=new Map();
  const reserve=exam=>{
    if(!occupied.has(exam.date))occupied.set(exam.date,[]);
    occupied.get(exam.date).push(exam);
  };
  data.exams.filter(examIsAssigned).forEach(reserve);
  const queue=data.exams.flatMap((exam,index)=>examIsAssigned(exam)?[]:[{
    exam,index,
    windows:windows.filter(window=>window.type===exam.type&&minutes(window.end)-minutes(window.start)>=exam.duration),
    rooms:rooms.filter(room=>examSeats(room)>=exam.demand)
  }]).sort((a,b)=>a.windows.length*a.rooms.length-b.windows.length*b.rooms.length||
    b.exam.duration-a.exam.duration||b.exam.demand-a.exam.demand);

  const placements=[],unallocated=[];
  const deadline=performance.now()+1200;
  for(const item of queue){
    const {exam,index}=item;
    const preferredRooms=exam.preferredClassroomType
      ?item.rooms.filter(room=>room.type===exam.preferredClassroomType):[];
    const roomOrder=preferredRooms.length
      ?[...preferredRooms,...item.rooms.filter(room=>room.type!==exam.preferredClassroomType)]:item.rooms;
    let assignment,roomType;
    if(item.windows.length&&item.rooms.length){
      search: for(const window of item.windows){
        const dayIndex=examDayIndex(window.date);
        const dayTeaching=teaching.filter(session=>session.day===days[dayIndex].toUpperCase()&&teachingActiveOn(session,window.date));
        const sameDate=occupied.get(window.date)||[];
        const latest=minutes(window.end)-exam.duration;
        for(let start=minutes(window.start);start<=latest;start+=window.officialPeriod||window.workbookPeriod?1440:examStartStep){
          if(performance.now()>=deadline)break search;
          const slot={date:window.date,start:clock(start),end:clock(start+exam.duration)};
          const overlappingExams=sameDate.filter(other=>examOverlap(slot,other));
          if(overlappingExams.some(other=>other.course===exam.course||
            (exam.invigilator&&examProctors(other).includes(exam.invigilator))))continue;
          if(unavailableHours(staff.get(exam.invigilator),dayIndex,slot.start,slot.end).length)continue;
          const overlappingClasses=dayTeaching.filter(session=>examOverlap(slot,session));
          if(overlappingClasses.some(session=>session.course===exam.course||session.staffEmails.includes(exam.invigilator)))continue;
          const room=(assignment?preferredRooms:roomOrder).find(room=>
            !overlappingExams.some(other=>examRoomList(other).includes(room.code))&&
            !overlappingClasses.some(session=>session.classroom===room.code)&&
            !unavailableHours(room,dayIndex,slot.start,slot.end).length);
          if(room){
            assignment={...slot,classroom:room.code};
            roomType=room.type;
            if(!preferredRooms.length||room.type===exam.preferredClassroomType)break search;
          }
        }
      }
    }
    if(assignment){
      placements.push({index,exam,assignment,roomType});
      reserve({...exam,...assignment});
    }else{
      const reason=!item.windows.length?`Add a ${exam.type.toLowerCase()} window at least ${exam.duration} minutes long.`:
        !item.rooms.length?`No classroom seats ${exam.demand} students.`:
        performance.now()>=deadline?'The search reached its time limit. Narrow the allowed windows or apply the available allocations and try again.':
        'No available room and time found. Try adding a window or changing the assigned invigilator.';
      unallocated.push({exam,reason});
    }
  }
  return {baseline:JSON.stringify(data),placements,unallocated};
}

function applyExamReview(){
  if(!examReview?.placements.length)return;
  if(examReview.baseline!==JSON.stringify(data)){
    examReview=null;
    render();
    notify('The workspace changed. Generate allocations again.');
    return;
  }
  checkpoint();
  const {placements}=examReview;
  placements.forEach(({index,assignment})=>Object.assign(data.exams[index],assignment));
  examReview=null;
  const saved=persist();
  render();
  if(saved)notify(`Allocated ${placements.length} exam(s). Use Undo to restore the previous schedule.`);
}

function examReviewMarkup(review){
  const {placements,unallocated}=review;
  return `<h3 tabindex="-1" id="exam-review-title">Allocation preview</h3>
    <p>${placements.length} proposed · ${unallocated.length} awaiting allocation</p>
    ${placements.length?`<div class="table-wrap"><table><thead><tr><th scope="col">Exam</th><th scope="col">Date</th><th scope="col">Time</th><th scope="col">Classroom</th></tr></thead>
      <tbody>${placements.map(({exam,assignment,roomType})=>`<tr><td>${esc(exam.course)} · ${esc(exam.type)}</td><td>${esc(assignment.date)}</td><td>${esc(assignment.start)}–${esc(assignment.end)}</td><td>${esc(assignment.classroom)}${exam.preferredClassroomType&&exam.preferredClassroomType!==roomType?`<small>Preferred ${esc(exam.preferredClassroomType)} · assigned ${esc(roomType)}</small>`:''}</td></tr>`).join('')}</tbody></table></div>`:''}
    ${unallocated.length?`<h4>Awaiting allocation</h4><ul class="exam-findings">${unallocated.map(({exam,reason})=>`<li><strong>${esc(exam.course)} · ${esc(exam.type)}</strong> — ${esc(reason)}</li>`).join('')}</ul>`:''}
    ${placements.length?'<div class="dialog-actions"><button type="button" class="primary" id="apply-exam-review">Apply allocations</button></div>':''}`;
}

function examAllocationPage(){
  if(examReview&&examReview.baseline!==JSON.stringify(data))examReview=null;
  const unassigned=data.exams.filter(exam=>!examIsAssigned(exam)).length;
  main.innerHTML=heading('Allocate rooms and times','Generate and review proposed placements for midterms and finals.')+
    `<a class="back" href="#exams">← Exam list and windows</a>
     <section class="panel"><div class="section-heading"><h2>Allocation review</h2><span>${unassigned} awaiting allocation</span></div><div class="panel-content">
       <p>The search fills unassigned exams using room capacity, room and invigilator availability, and conflicts with other exams.</p>
       ${unassigned&&!data.examWindows.length?'<p>Add allowed exam windows on the Exams page before generating allocations.</p>':''}
       <label class="weekend-switch"><input type="checkbox" id="exam-avoid-classes" ${avoidExamTeachingConflicts?'checked':''}> Avoid clashes with weekly classes</label>
       <p><button type="button" class="primary" id="generate-exam-review" ${unassigned&&data.examWindows.length?'':'disabled'}>Generate allocations</button></p>
       ${examReview?examReviewMarkup(examReview):''}
     </div></section>`;
  main.querySelector('#exam-avoid-classes').onchange=event=>{
    avoidExamTeachingConflicts=event.target.checked;
    examReview=null;
    render();
    main.querySelector('#exam-avoid-classes').focus();
  };
  main.querySelector('#generate-exam-review').onclick=()=>{
    examReview=buildExamReview(avoidExamTeachingConflicts);
    render();
    main.querySelector('#exam-review-title').focus();
  };
  const apply=main.querySelector('#apply-exam-review');
  if(apply)apply.onclick=applyExamReview;
}

function examsPage(){
  const exams=data.exams;
  const unassigned=exams.filter(exam=>!examIsAssigned(exam)).length;
  main.innerHTML=heading('Exam scheduling','Manage midterms, finals, and the windows when they can be scheduled.')+
    `<section class="panel"><div class="section-heading"><h2>Exams</h2><span>${unassigned} awaiting allocation</span></div><div class="panel-content">${table('exams')}</div></section>
     <section class="panel"><div class="section-heading"><h2>Allowed exam windows</h2><a href="#exam-allocation">Allocate rooms and times →</a></div><div class="panel-content">
       <p>Add a date and time window for each midterm or final exam period. The search tries starts every ${examStartStep} minutes from the beginning of each window.</p>
       <button id="fall-final-periods">Add Fall 2026 final periods</button>${table('examWindows')}</div></section>`;
  main.querySelector('#fall-final-periods').onclick=()=>{
    const added=[];
    for(let day=4;day<=13;day++)for(const start of ['09:00','11:50','14:40','17:30']){
      const date='2027-01-'+String(day).padStart(2,'0'),end=clock(minutes(start)+150);
      if(!data.examWindows.some(w=>w.type==='Final'&&w.date===date&&w.start===start&&w.end===end))added.push({type:'Final',date,start,end,officialPeriod:true});
    }
    if(!added.length){notify('All 40 final periods already exist.');return;}
    checkpoint();data.examWindows.push(...added);persist();render();notify('Added '+added.length+' final periods.');
  };
  const exportButton=document.createElement('button');exportButton.textContent='Download exam allocations (CSV)';
  main.querySelector('[data-key="exams"] .toolbar').append(exportButton);
  exportButton.onclick=()=>{
    const out=[];
    for(const exam of exams){
      let remaining=exam.demand;const codes=examRoomList(exam);
      for(const code of codes.length?codes:['']){
        const room=data.classrooms.find(r=>r.code===code),capacity=room?examSeats(room):0;
        const assigned=Math.min(remaining,capacity);remaining-=assigned;
        const detail=(exam.roomDetails||[]).find(d=>d.room===code);
        out.push([exam.sourceExam||exam.course,exam.type,exam.date,exam.start,exam.end,code,assigned,capacity,code===exam.classroom?exam.invigilator:detail?.staff,detail?.range,exam.demand]);
      }
    }
    downloadCsvFile('exam-allocations.csv',['Exam','Type','Date','Start','End','Room','Allocated students','Exam seats','Proctor','Surname range','Total demand'],out);
  };
  const tableElement=main.querySelector('[data-key="exams"] table');
  const headingRow=tableElement.tHead.rows[0];
  headingRow.insertBefore(document.createElement('th'),headingRow.lastElementChild).textContent='Exam checks';
  const invigilatorColumn=schemas.exams.findIndex(field=>field.key==='invigilator');
  const rows=[...tableElement.tBodies[0].rows];
  const teaching=avoidExamTeachingConflicts?examTeachingSessions():[];
  rows.sort((left,right)=>{
    const a=exams[Number(left.dataset.rowIndex)],b=exams[Number(right.dataset.rowIndex)];
    return (a.date||'').localeCompare(b.date||'')||(a.start||'').localeCompare(b.start||'')||a.course.localeCompare(b.course);
  });
  for(const row of rows){
    const index=Number(row.dataset.rowIndex);
    const exam=exams[index];
    const staff=data.instructors.find(person=>person.email===exam.invigilator);
    const proctors=examProctors(exam);
    row.cells[invigilatorColumn].textContent=exam.extraRooms?.length?`${proctors.length} of ${examRoomList(exam).length} rooms covered`:staff?staffName(staff):'Unassigned';
    if(exam.extraRooms?.length){
      const col=schemas.exams.findIndex(field=>field.key==='classroom');
      row.cells[col].textContent=examRoomList(exam).join(', ');
    }
    const findings=examFindings(exam,index,exams,teaching);
    const cell=row.insertCell(row.cells.length-1);
    cell.innerHTML=findings.length?`<ul class="exam-findings">${findings.map(finding=>`<li>${esc(finding)}</li>`).join('')}</ul>`:
      examIsAssigned(exam)?'No findings':'Awaiting allocation';
    row.parentElement.append(row);
  }
}
