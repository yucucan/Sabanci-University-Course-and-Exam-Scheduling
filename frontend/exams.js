'use strict';

let examReview=null;
let avoidExamTeachingConflicts=true;
const examRelaxSettings={splitAcrossRooms:false,allowSameCourseParallel:false,rescheduleAssigned:false,allowSeatOverflow:false,ignoreUnavailability:false};
const EXAM_RELAX_LABELS={
  splitAcrossRooms:'Split large exams across multiple rooms (up to 4 rooms)',
  allowSameCourseParallel:'Allow parallel exam sittings of the same course in separate rooms',
  rescheduleAssigned:'Allow rescheduling already-assigned exams to free windows/rooms',
  allowSeatOverflow:'Allow exam seat capacity overflow when total room seats fall short',
  ignoreUnavailability:'Allow overriding classroom or invigilator unavailable slots'
};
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

// Students shared between exams: the exam workbook's shared_students pairs and the
// confirmed student/cohort IDs. Same rules as the Python checker (X3: at most 2 exams a
// day per confirmed group; X7: no two overlapping exams that share students).
function examCohortLabel(exam){return exam.sourceExam||exam.course;}
function examCohortIndex(){
  const groups=new Map();
  const add=(key,ids)=>{if(!groups.has(key))groups.set(key,new Set());for(const id of ids)groups.get(key).add(String(id));};
  for(const [key,ids] of Object.entries(data.modelInputs?.confirmedExamGroups||{}))if(Array.isArray(ids))add(key,ids);
  for(const exam of data.exams||[])add(examCohortLabel(exam),String(exam.confirmedGroups||'').split(',').map(id=>id.trim()).filter(Boolean));
  const pairs=new Set();
  for(const row of data.modelInputs?.exam?.tables?.shared_students||[])if(Number(row.shared_students)>0){
    pairs.add(row.exam_a+'\n'+row.exam_b);pairs.add(row.exam_b+'\n'+row.exam_a);
  }
  const none=new Set();
  const groupsOf=exam=>groups.get(examCohortLabel(exam))||none;
  return {
    groupsOf,
    shareStudents(a,b){
      if(pairs.has(examCohortLabel(a)+'\n'+examCohortLabel(b)))return true;
      const other=groupsOf(b);
      for(const group of groupsOf(a))if(other.has(group))return true;
      return false;
    },
    overDailyLimit(exam,sameDate){
      for(const group of groupsOf(exam))if(sameDate.filter(other=>groupsOf(other).has(group)).length>=2)return true;
      return false;
    }
  };
}
// Keep a proctor already chosen for this room when the exam is moved, unless that person
// is busy with an overlapping exam.
function keptRoomProctor(exam,roomCode,primary,overlappingExams){
  const staff=primary?'':((exam.roomDetails||[]).find(d=>d?.room===roomCode)?.staff||'');
  if(!staff||staff===exam.invigilator||overlappingExams.some(other=>examProctors(other).includes(staff)))return '';
  return staff;
}

function examFindings(exam,index,exams,teaching=[],cohorts=examCohortIndex()){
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
    if(cohorts.shareStudents(exam,other))shared.push('students');
    if(shared.length)findings.push(`Overlaps ${other.course} ${other.type.toLowerCase()} (${shared.join(', ')}).`);
  }
  const sameDay=exams.filter((other,otherIndex)=>otherIndex!==index&&examIsAssigned(other)&&other.date===exam.date);
  for(const group of cohorts.groupsOf(exam)){
    const count=1+sameDay.filter(other=>cohorts.groupsOf(other).has(group)).length;
    if(count>2)findings.push(`Student group ${group} has ${count} exams on ${exam.date} (limit 2).`);
  }
  return findings;
}

function diagnoseExamFit(){
  const unallocated=[];
  const teaching=avoidExamTeachingConflicts?examTeachingSessions():[];
  const totalCampusSeats=data.classrooms.reduce((s,r)=>s+examSeats(r),0);
  const maxSingleRoom=Math.max(0,...data.classrooms.map(examSeats));
  const cohorts=examCohortIndex();
  data.exams.forEach((exam,index)=>{
    const assigned=examIsAssigned(exam);
    const findings=assigned?examFindings(exam,index,data.exams,teaching,cohorts):[];
    if(assigned&&!findings.length)return;
    const windows=data.examWindows.filter(w=>w.type===exam.type&&minutes(w.end)-minutes(w.start)>=exam.duration);
    let way='';
    if(!windows.length)way=`Add a ${exam.type} window at least ${exam.duration} min long under Exams.`;
    else if(exam.demand>maxSingleRoom&&exam.demand<=totalCampusSeats)way=`Needs ${exam.demand} seats (largest single room: ${maxSingleRoom}; total rooms: ${totalCampusSeats}). Enable "Split large exams across multiple rooms" or click "Fit all exams".`;
    else if(exam.demand>totalCampusSeats)way=`Needs ${exam.demand} seats (all classrooms combined hold ${totalCampusSeats}). Enable "Split large exams" + "Allow exam seat capacity overflow" or click "Fit all exams".`;
    else if(avoidExamTeachingConflicts&&exam.type==='Final')way='Blocked by weekly class overlap or room/proctor contention. Clear "Avoid clashes with weekly classes" for finals or click "Fit all exams".';
    else way='Use "Generate allocations" or "Fit all exams" to reassign open windows/rooms or relax unavailability.';
    unallocated.push({
      examLabel:`${exam.course} · ${exam.type} (${exam.demand} students)`,
      problem:assigned?findings.join('; '):'Awaiting room and time',
      way
    });
  });
  return unallocated;
}

function splitSurnameRanges(picked){
  if(!picked||picked.length<=1)return [];
  const totalSeats=Math.max(1,picked.reduce((s,r)=>s+Math.max(1,examSeats(r)),0));
  const letters='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let cursor=0;
  return picked.map((rm,idx)=>{
    const startIdx=Math.min(25,cursor);
    if(idx===picked.length-1){
      cursor=26;
      return `${letters[startIdx]}–Z`;
    }
    const share=Math.max(1,Math.round(Math.max(1,examSeats(rm))/totalSeats*26));
    const endIdx=Math.min(25-(picked.length-1-idx),Math.max(startIdx,startIdx+share-1));
    cursor=endIdx+1;
    return startIdx===endIdx?letters[startIdx]:`${letters[startIdx]}–${letters[endIdx]}`;
  });
}

function buildExamReview(avoidTeaching, relaxOptions=null){
  const relax=relaxOptions?{...relaxOptions}:{};
  const anyRelax=Object.values(relax).some(Boolean);
  const effAvoidTeaching=relax.disableAvoidTeaching?false:avoidTeaching;
  const windows=[...data.examWindows].sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start));
  const rooms=[...data.classrooms].sort((a,b)=>examSeats(a)-examSeats(b)||a.code.localeCompare(b.code));
  const cohorts=examCohortIndex();
  const staff=new Map(data.instructors.map(person=>[person.email,person]));
  const teaching=effAvoidTeaching?examTeachingSessions():[];
  const occupied=new Map();
  const reserve=exam=>{
    if(!occupied.has(exam.date))occupied.set(exam.date,[]);
    occupied.get(exam.date).push(exam);
  };
  if(!relax.rescheduleAssigned)data.exams.filter(examIsAssigned).forEach(reserve);
  const queue=data.exams.flatMap((exam,index)=>(examIsAssigned(exam)&&!relax.rescheduleAssigned)?[]:[{
    exam,index,
    windows:windows.filter(window=>window.type===exam.type&&minutes(window.end)-minutes(window.start)>=exam.duration),
    rooms:rooms.filter(room=>examSeats(room)>=exam.demand)
  }]).sort((a,b)=>a.windows.length*Math.max(1,a.rooms.length)-b.windows.length*Math.max(1,b.rooms.length)||
    b.exam.duration-a.exam.duration||b.exam.demand-a.exam.demand);

  const placements=[],unallocated=[],constraintChanges=[];
  const deadline=performance.now()+1800;
  for(const item of queue){
    const {exam,index}=item;
    const preferredRooms=exam.preferredClassroomType
      ?item.rooms.filter(room=>room.type===exam.preferredClassroomType):[];
    const roomOrder=preferredRooms.length
      ?[...preferredRooms,...item.rooms.filter(room=>room.type!==exam.preferredClassroomType)]:item.rooms;
    let assignment,roomType,usedException=null;
    const canTryMultiOrOverflow=Boolean(relax.splitAcrossRooms||relax.allowSeatOverflow);
    if(item.windows.length&&(item.rooms.length||canTryMultiOrOverflow)){
      search: for(const window of item.windows){
        const dayIndex=examDayIndex(window.date);
        const dayTeaching=teaching.filter(session=>session.day===days[dayIndex].toUpperCase()&&teachingActiveOn(session,window.date));
        const sameDate=occupied.get(window.date)||[];
        if(cohorts.overDailyLimit(exam,sameDate))continue;
        const latest=minutes(window.end)-exam.duration;
        for(let start=minutes(window.start);start<=latest;start+=window.officialPeriod||window.workbookPeriod?1440:examStartStep){
          if(performance.now()>=deadline)break search;
          const slot={date:window.date,start:clock(start),end:clock(start+exam.duration)};
          const overlappingExams=sameDate.filter(other=>examOverlap(slot,other));
          const sameCourseClash=overlappingExams.some(other=>other.course===exam.course);
          if((sameCourseClash&&!relax.allowSameCourseParallel)||overlappingExams.some(other=>
            exam.invigilator&&examProctors(other).includes(exam.invigilator)||cohorts.shareStudents(exam,other)))continue;
          const invigUnavail=unavailableHours(staff.get(exam.invigilator),dayIndex,slot.start,slot.end).length>0;
          if(invigUnavail&&!relax.ignoreUnavailability)continue;
          const overlappingClasses=dayTeaching.filter(session=>examOverlap(slot,session));
          if(overlappingClasses.some(session=>session.course===exam.course||session.staffEmails.includes(exam.invigilator)))continue;
          const singleRoom=(assignment?preferredRooms:roomOrder).find(room=>
            !overlappingExams.some(other=>examRoomList(other).includes(room.code))&&
            !overlappingClasses.some(session=>session.classroom===room.code)&&
            (relax.ignoreUnavailability||!unavailableHours(room,dayIndex,slot.start,slot.end).length));
          if(singleRoom){
            assignment={...slot,classroom:singleRoom.code,extraRooms:[],roomDetails:[]};
            roomType=singleRoom.type;
            if(invigUnavail||unavailableHours(singleRoom,dayIndex,slot.start,slot.end).length){
              usedException={constraint:'Unavailable slot override',change:`Placed ${exam.course} ${exam.type} during unavailable window`,scope:`${slot.date} ${slot.start}–${slot.end} (${singleRoom.code})`};
            }else usedException=null;
            if(!preferredRooms.length||singleRoom.type===exam.preferredClassroomType)break search;
          }else if(!assignment&&canTryMultiOrOverflow){
            const freePool=[...rooms]
              .filter(room=>
                !overlappingExams.some(other=>examRoomList(other).includes(room.code))&&
                !overlappingClasses.some(session=>session.classroom===room.code)&&
                (relax.ignoreUnavailability||!unavailableHours(room,dayIndex,slot.start,slot.end).length))
              .sort((a,b)=>(Number(b.type===exam.preferredClassroomType)-Number(a.type===exam.preferredClassroomType))||examSeats(b)-examSeats(a));
            if(!freePool.length)continue;
            const picked=[];
            let covered=0;
            const maxRooms=relax.splitAcrossRooms?4:1;
            for(const rm of freePool.slice(0,maxRooms)){
              picked.push(rm);
              covered+=examSeats(rm);
              if(covered>=exam.demand)break;
            }
            if(covered>=exam.demand||relax.allowSeatOverflow){
              const ranges=splitSurnameRanges(picked);
              assignment={
                ...slot,
                classroom:picked[0].code,
                extraRooms:picked.slice(1).map(r=>r.code),
                roomDetails:picked.length>1
                  ?picked.map((r,rIdx)=>({room:r.code,staff:keptRoomProctor(exam,r.code,rIdx===0,overlappingExams),range:ranges[rIdx]||''}))
                  :[]
              };
              roomType=picked[0].type;
              if(picked.length>1&&covered>=exam.demand){
                usedException={constraint:'Multi-room exam split',change:`Split ${exam.demand} students across ${picked.length} rooms (${covered} exam seats)${sameCourseClash?' (parallel sitting)':''}`,scope:`${exam.course} ${exam.type}: ${picked.map(r=>r.code).join(', ')}`};
              }else if(covered<exam.demand){
                usedException={constraint:'Exam seat capacity overflow',change:`Seated ${exam.demand} students in ${covered} available exam seats (+${exam.demand-covered} overflow)`,scope:`${exam.course} ${exam.type}: ${picked.map(r=>r.code).join(', ')}`};
              }
              break search;
            }
          }
        }
      }
    }
    if(assignment){
      placements.push({index,exam,assignment,roomType});
      if(usedException)constraintChanges.push(usedException);
      reserve({...exam,...assignment});
    }else{
      const reason=!item.windows.length?`Add a ${exam.type.toLowerCase()} window at least ${exam.duration} minutes long.`:
        !item.rooms.length&&!canTryMultiOrOverflow?`No classroom seats ${exam.demand} students.`:
        performance.now()>=deadline?'The search reached its time limit. Narrow the allowed windows or apply the available allocations and try again.':
        'No available room and time found. Try adding a window, splitting across rooms, or relaxing constraints.';
      unallocated.push({exam,reason});
    }
  }
  const activeRelaxLabels=[];
  if(relax.disableAvoidTeaching&&avoidTeaching)activeRelaxLabels.push('Allow scheduling finals during weekly class hours');
  for(const [k,lbl] of Object.entries(EXAM_RELAX_LABELS))if(relax[k])activeRelaxLabels.push(lbl);
  return {baseline:JSON.stringify(data),placements,unallocated,constraintChanges,activeRelaxLabels,anyRelax};
}

function buildFitAllExamReview(avoidTeaching){
  const ladder=[
    null,
    {splitAcrossRooms:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true,disableAvoidTeaching:true,rescheduleAssigned:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true,disableAvoidTeaching:true,rescheduleAssigned:true,allowSeatOverflow:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true,disableAvoidTeaching:true,rescheduleAssigned:true,allowSeatOverflow:true,ignoreUnavailability:true}
  ];
  let best=null;
  for(const step of ladder){
    const rev=buildExamReview(avoidTeaching,step);
    if(!best||rev.unallocated.length<best.unallocated.length||(rev.unallocated.length===best.unallocated.length&&rev.constraintChanges.length<best.constraintChanges.length)){
      best=rev;
    }
    if(rev.unallocated.length===0)break;
  }
  best.fitAllMode=true;
  return best;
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
  const {placements,unallocated,constraintChanges=[],activeRelaxLabels=[]}=review;
  return `<h3 tabindex="-1" id="exam-review-title">Allocation preview</h3>
    <p>${placements.length} proposed · ${unallocated.length} awaiting allocation</p>
    ${activeRelaxLabels.length?`<div class="notice"><strong>Best exam scenario — hypothetical relaxation / multi-room preview (${activeRelaxLabels.length} option(s)):</strong><ul>${activeRelaxLabels.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>${constraintChanges.length?`<div class="table-wrap"><table class="exam-constraint-changes"><thead><tr><th>Rule / capacity option</th><th>Change</th><th>Scope</th></tr></thead><tbody>${constraintChanges.map(c=>`<tr><td>${esc(c.constraint)}</td><td>${esc(c.change)}</td><td>${esc(c.scope)}</td></tr>`).join('')}</tbody></table></div>`:''}</div>`:''}
    ${placements.length?`<div class="table-wrap"><table><thead><tr><th scope="col">Exam</th><th scope="col">Date</th><th scope="col">Time</th><th scope="col">Classroom</th></tr></thead>
      <tbody>${placements.map(({exam,assignment,roomType})=>`<tr><td>${esc(exam.course)} · ${esc(exam.type)}</td><td>${esc(assignment.date)}</td><td>${esc(assignment.start)}–${esc(assignment.end)}</td><td>${esc([assignment.classroom,...(assignment.extraRooms||[])].filter(Boolean).join(', '))}${exam.preferredClassroomType&&exam.preferredClassroomType!==roomType?`<small>Preferred ${esc(exam.preferredClassroomType)} · assigned ${esc(roomType)}</small>`:''}</td></tr>`).join('')}</tbody></table></div>`:''}
    ${unallocated.length?`<h4>Awaiting allocation</h4><ul class="exam-findings">${unallocated.map(({exam,reason})=>`<li><strong>${esc(exam.course)} · ${esc(exam.type)}</strong> — ${esc(reason)}</li>`).join('')}</ul>`:''}
    ${placements.length?'<div class="dialog-actions"><button type="button" class="primary" id="apply-exam-review">Apply allocations</button></div>':''}`;
}

function examAllocationPage(){
  if(examReview&&examReview.baseline!==JSON.stringify(data))examReview=null;
  const unassigned=data.exams.filter(exam=>!examIsAssigned(exam)).length;
  const examDiag=diagnoseExamFit();
  main.innerHTML=heading('Allocate rooms and times','Generate and review proposed placements for midterms and finals.')+
    `<a class="back" href="#exams">← Exam list and windows</a>
     <section class="panel"><div class="section-heading"><h2>Allocation review</h2><span>${unassigned} awaiting allocation</span></div><div class="panel-content">
       <p>The search fills unassigned exams using room capacity, room and invigilator availability, and conflicts with other exams.</p>
       ${unassigned&&!data.examWindows.length?'<p>Add allowed exam windows on the Exams page before generating allocations.</p>':''}
       <label class="weekend-switch"><input type="checkbox" id="exam-avoid-classes" ${avoidExamTeachingConflicts?'checked':''}> Avoid clashes with weekly classes</label>
       <details class="relax-details"><summary>Exam multi-room &amp; constraint relaxations (to fit all exams)</summary><div class="relax-controls">${Object.entries(EXAM_RELAX_LABELS).map(([k,lbl])=>`<label><input type="checkbox" data-exam-relax="${k}" ${examRelaxSettings[k]?'checked':''}> ${esc(lbl)}</label>`).join('')}</div></details>
       <div class="toolbar"><button type="button" class="primary" id="generate-exam-review" ${(unassigned||examRelaxSettings.rescheduleAssigned)&&data.examWindows.length?'':'disabled'}>Generate allocations</button><button type="button" id="fit-all-exams-btn" data-fit-all-schedule ${examDiag.length&&data.examWindows.length?'':'disabled'}>Fit all exams (split rooms or relax constraints)</button></div>
       ${examReview?examReviewMarkup(examReview):(examDiag.length?`<div id="exam-fit-diagnostics"><h3>Unallocated or conflicting exams &amp; ways to fit (${examDiag.length})</h3><div class="table-wrap"><table><thead><tr><th>Exam</th><th>Problem</th><th>Possible way to fit</th></tr></thead><tbody>${examDiag.map(r=>`<tr><td>${esc(r.examLabel)}</td><td>${esc(r.problem)}</td><td>${esc(r.way)}</td></tr>`).join('')}</tbody></table></div></div>`:'')}
     </div></section>`;
  main.querySelector('#exam-avoid-classes').onchange=event=>{
    avoidExamTeachingConflicts=event.target.checked;
    examReview=null;
    render();
    main.querySelector('#exam-avoid-classes').focus();
  };
  main.querySelectorAll('[data-exam-relax]').forEach(box=>{
    box.onchange=()=>{
      examRelaxSettings[box.dataset.examRelax]=box.checked;
      examReview=null;
      render();
    };
  });
  main.querySelector('#generate-exam-review').onclick=()=>{
    const activeRelax=Object.values(examRelaxSettings).some(Boolean)?{...examRelaxSettings}:null;
    examReview=buildExamReview(avoidExamTeachingConflicts,activeRelax);
    render();
    main.querySelector('#exam-review-title').focus();
  };
  const fitAllBtn=main.querySelector('#fit-all-exams-btn');
  if(fitAllBtn)fitAllBtn.onclick=()=>{
    examReview=buildFitAllExamReview(avoidExamTeachingConflicts);
    render();
    main.querySelector('#exam-review-title')?.focus();
  };
  const apply=main.querySelector('#apply-exam-review');
  if(apply)apply.onclick=applyExamReview;
}

const proctorBoardState={uncoveredOnly:true,date:'',roleFilter:''};

function collectExamRoomBookings(){
  const bookings=[];
  data.exams.forEach((exam,examIndex)=>{
    if(!examIsAssigned(exam))return;
    const rooms=examRoomList(exam);
    let remaining=exam.demand;
    rooms.forEach((roomCode,roomIdx)=>{
      const room=data.classrooms.find(r=>r.code===roomCode);
      const cap=room?examSeats(room):0;
      const lastRoom=roomIdx===rooms.length-1;
      const seated=lastRoom?remaining:Math.min(remaining,cap||remaining);
      remaining=Math.max(0,remaining-seated);
      const isPrimary=roomIdx===0;
      const detail=(exam.roomDetails||[]).find(d=>d.room===roomCode);
      const assignedEmail=isPrimary?(exam.invigilator||''):(detail?.staff||'');
      bookings.push({
        examIndex,
        exam,
        roomCode,
        building:room?.building||'',
        seats:cap,
        seated,
        isPrimary,
        assignedEmail,
        range:detail?.range||''
      });
    });
  });
  return bookings.sort((a,b)=>a.exam.date.localeCompare(b.exam.date)||a.exam.start.localeCompare(b.exam.start)||a.exam.course.localeCompare(b.exam.course)||a.roomCode.localeCompare(b.roomCode));
}

function computeProctorWorkloadMap(){
  const load=new Map(data.instructors.map(p=>[p.email,{duties:0,minutes:0}]));
  for(const exam of data.exams){
    if(!examIsAssigned(exam))continue;
    const dur=minutes(exam.end)-minutes(exam.start);
    for(const email of examProctors(exam)){
      const entry=load.get(email);
      if(entry){entry.duties++;entry.minutes+=dur;}
    }
  }
  return load;
}

function eligibleProctorsForBooking(booking,teaching,workloadMap,roleFilter=''){
  const {exam,examIndex,assignedEmail}=booking;
  const dayIndex=examDayIndex(exam.date);
  const sameTimeExams=data.exams.filter((other,idx)=>idx!==examIndex&&examIsAssigned(other)&&other.date===exam.date&&examOverlap(exam,other));
  const busyInExams=new Set([
    ...examProctors(exam).filter(e=>e!==assignedEmail),
    ...sameTimeExams.flatMap(examProctors)
  ]);
  const dayClasses=teaching.filter(s=>s.day===days[dayIndex].toUpperCase()&&teachingActiveOn(s,exam.date)&&examOverlap(exam,s));
  const busyInClasses=new Set(dayClasses.flatMap(s=>s.staffEmails));

  return data.instructors
    .filter(p=>!roleFilter||(roleFilter==='assistants'?staffRole(p)!=='Instructor':staffRole(p)==='Instructor'))
    .map(person=>{
      const unavail=unavailableHours(person,dayIndex,exam.start,exam.end).length>0;
      const examClash=busyInExams.has(person.email);
      const classClash=busyInClasses.has(person.email);
      const w=workloadMap.get(person.email)||{duties:0,minutes:0};
      return {
        person,
        duties:w.duties,
        hours:w.minutes/60,
        eligible:!unavail&&!examClash&&!classClash,
        reason:examClash?'Overlapping exam duty':classClash?'Weekly class overlap':unavail?'Unavailable slot':''
      };
    })
    .sort((a,b)=>Number(b.eligible)-Number(a.eligible)||a.duties-b.duties||a.hours-b.hours||staffName(a.person).localeCompare(staffName(b.person)));
}

function assignBookingProctor(examIndex,roomCode,staffEmail){
  const exam=data.exams[examIndex];
  if(!exam||!examIsAssigned(exam))return false;
  if(roomCode===exam.classroom){
    exam.invigilator=staffEmail||'';
  }else{
    exam.roomDetails=Array.isArray(exam.roomDetails)?[...exam.roomDetails]:[];
    const idx=exam.roomDetails.findIndex(d=>d.room===roomCode);
    if(idx>=0){
      exam.roomDetails[idx]={...exam.roomDetails[idx],staff:staffEmail||''};
      if(!exam.roomDetails[idx].staff&&!exam.roomDetails[idx].range)exam.roomDetails.splice(idx,1);
    }else if(staffEmail){
      exam.roomDetails.push({room:roomCode,staff:staffEmail,range:''});
    }
  }
  return true;
}

function autoAssignUncoveredProctors(){
  const bookings=collectExamRoomBookings().filter(b=>!b.assignedEmail&&(!proctorBoardState.date||b.exam.date===proctorBoardState.date));
  if(!bookings.length){notify('No uncovered room bookings match the current filter.');return;}
  const teaching=avoidExamTeachingConflicts?examTeachingSessions():[];
  const historyBefore=undoHistory.length;
  checkpoint();
  let assignedCount=0;
  for(const booking of bookings){
    const workloadMap=computeProctorWorkloadMap();
    const candidates=eligibleProctorsForBooking(booking,teaching,workloadMap,proctorBoardState.roleFilter).filter(c=>c.eligible);
    if(!candidates.length)continue;
    assignBookingProctor(booking.examIndex,booking.roomCode,candidates[0].person.email);
    assignedCount++;
  }
  if(!assignedCount){
    // Drop only the snapshot this call added (shared semesters keep no local snapshots).
    if(undoHistory.length>historyBefore)undoHistory.pop();
    document.querySelector('#undo').disabled=!undoHistory.length;
    notify('No conflict-free staff were available for the uncovered bookings.');
    return;
  }
  const saved=persist();
  render();
  if(saved)notify(`Assigned proctors to ${assignedCount} room booking(s). Use Undo to restore.`);
}

function renderProctorCoverageBoard(){
  const bookings=collectExamRoomBookings();
  const uncoveredCount=bookings.filter(b=>!b.assignedEmail).length;
  const coveredCount=bookings.length-uncoveredCount;
  const workloadMap=computeProctorWorkloadMap();
  const activeDuties=[...workloadMap.values()].filter(v=>v.duties>0);
  const maxDuties=activeDuties.length?Math.max(...activeDuties.map(v=>v.duties)):0;
  const totalProctorHours=(activeDuties.reduce((s,v)=>s+v.minutes,0)/60).toFixed(1);
  const confirmedMap=data.modelInputs?.confirmedExamGroups||{};
  const sharedPairsCount=data.modelInputs?.exam?.tables?.shared_students?.length||0;
  const cohortCoveredExams=data.exams.filter(e=>Boolean((e.confirmedGroups&&e.confirmedGroups.trim())||(confirmedMap[e.sourceExam||e.course]?.length))).length;
  const cohortPct=data.exams.length?Math.round(cohortCoveredExams/data.exams.length*100):100;
  const dates=[...new Set(bookings.map(b=>b.exam.date))].sort();
  if(proctorBoardState.date&&!dates.includes(proctorBoardState.date))proctorBoardState.date='';
  const effectiveUncoveredOnly=proctorBoardState.uncoveredOnly&&uncoveredCount>0;
  const filtered=bookings.filter(b=>(!effectiveUncoveredOnly||!b.assignedEmail)&&(!proctorBoardState.date||b.exam.date===proctorBoardState.date));
  const teaching=avoidExamTeachingConflicts?examTeachingSessions():[];
  const visible=filtered.slice(0,60);

  return `<section class="panel" id="proctor-coverage-board"><div class="section-heading"><div><span class="eyebrow">PROCTORING &amp; READINESS</span><h2>Exam proctor coverage &amp; readiness board</h2></div><span class="tag" id="daily-limit-coverage-badge">Daily-limit student cohort data: ${cohortCoveredExams}/${data.exams.length} exams (${cohortPct}%)${sharedPairsCount?` · ${sharedPairsCount} shared-enrollment pairs`:''}</span></div><div class="panel-content">
    <div class="stats">
      <div class="stat"><span>Room bookings covered</span><strong>${coveredCount} / ${bookings.length}</strong><small>${uncoveredCount} room sitting(s) need a proctor</small></div>
      <div class="stat"><span>Staff proctoring load</span><strong>${activeDuties.length} active</strong><small>${totalProctorHours} proctor-hrs · max ${maxDuties} sitting(s)/person</small></div>
      <div class="stat"><span>2-exams/day cohort coverage</span><strong>${cohortPct}%</strong><small>${cohortCoveredExams===data.exams.length&&data.exams.length?'All exams carry student/cohort IDs':'Supply confirmedGroups for full individual student checks'}</small></div>
    </div>
    ${bookings.length?`<div class="toolbar">
      <label class="weekend-switch"><input type="checkbox" id="proctor-uncovered-only" ${proctorBoardState.uncoveredOnly?'checked':''}> Uncovered room bookings only (${uncoveredCount})</label>
      <label>Date <select id="proctor-date-filter"><option value="">All dates (${dates.length})</option>${dates.map(d=>`<option value="${esc(d)}" ${proctorBoardState.date===d?'selected':''}>${esc(d)}</option>`).join('')}</select></label>
      <label>Staff pool <select id="proctor-role-filter"><option value="" ${proctorBoardState.roleFilter===''?'selected':''}>All teaching staff</option><option value="assistants" ${proctorBoardState.roleFilter==='assistants'?'selected':''}>Assistants (TA / LA) only</option><option value="instructors" ${proctorBoardState.roleFilter==='instructors'?'selected':''}>Instructors only</option></select></label>
      <button type="button" class="primary" id="auto-assign-proctors" ${uncoveredCount?'':'disabled'}>Auto-assign uncovered proctors</button>
    </div>
    ${visible.length?`<p class="muted">Showing ${visible.length} of ${filtered.length} matching room sitting(s). Staff options are filtered by availability, class schedule, and overlapping exam duties, ordered from lowest to highest proctoring load.</p>
    <div class="table-wrap"><table id="proctor-bookings-table"><thead><tr><th>Exam</th><th>Date &amp; time</th><th>Room &amp; seats</th><th>Assign proctor (conflict-free first)</th><th>Free staff</th></tr></thead><tbody>${visible.map(b=>{
      const cands=eligibleProctorsForBooking(b,teaching,workloadMap,proctorBoardState.roleFilter);
      const freeList=cands.filter(c=>c.eligible);
      const curPerson=data.instructors.find(p=>p.email===b.assignedEmail);
      return `<tr><td><strong>${esc(b.exam.course)}</strong> · ${esc(b.exam.type)}</td><td>${esc(b.exam.date)} · ${esc(b.exam.start)}–${esc(b.exam.end)}</td><td><strong>${esc(b.roomCode)}</strong> (${b.seated}/${b.seats} seats${b.isPrimary?' · primary':' · split'})</td><td><select data-proctor-booking="${b.examIndex}" data-proctor-room="${esc(b.roomCode)}" aria-label="Proctor for ${esc(b.exam.course)} in ${esc(b.roomCode)}"><option value="">Unassigned</option>${curPerson&&!freeList.some(c=>c.person.email===curPerson.email)?`<option value="${esc(curPerson.email)}" selected>${esc(staffName(curPerson))} (current)</option>`:''}${freeList.map(c=>`<option value="${esc(c.person.email)}" ${b.assignedEmail===c.person.email?'selected':''}>${esc(staffName(c.person))} · ${esc(staffRole(c.person))} (${c.duties} duty, ${c.hours.toFixed(1)}h)</option>`).join('')}</select></td><td>${freeList.length} available</td></tr>`;
    }).join('')}</tbody></table></div>`:'<p>All room bookings in this filter have assigned proctors.</p>'}`:'<p>Allocate exam rooms and times first to assign room proctors here.</p>'}
  </div></section>`;
}

function examsPage(){
  const exams=data.exams;
  const unassigned=exams.filter(exam=>!examIsAssigned(exam)).length;
  main.innerHTML=heading('Exam scheduling','Manage midterms, finals, and the windows when they can be scheduled.')+
    `<section class="panel"><div class="section-heading"><h2>Exams</h2><span>${unassigned} awaiting allocation</span></div><div class="panel-content">${table('exams')}</div></section>
     <section class="panel"><div class="section-heading"><h2>Allowed exam windows</h2><a href="#exam-allocation">Allocate rooms and times →</a></div><div class="panel-content">
       <p>Add a date and time window for each midterm or final exam period. The search tries starts every ${examStartStep} minutes from the beginning of each window.</p>
       <button id="fall-final-periods">Add Fall 2026 final periods</button>${table('examWindows')}</div></section>`+
    renderProctorCoverageBoard();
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
      const list=codes.length?codes:[''];
      for(const [codeIndex,code] of list.entries()){
        const room=data.classrooms.find(r=>r.code===code),capacity=room?examSeats(room):0;
        // The last room carries any overflow so the rows add up to the exam's demand.
        const assigned=codeIndex===list.length-1?remaining:Math.min(remaining,capacity);remaining-=assigned;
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
  const cohorts=examCohortIndex();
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
    const findings=examFindings(exam,index,exams,teaching,cohorts);
    const cell=row.insertCell(row.cells.length-1);
    cell.innerHTML=findings.length?`<ul class="exam-findings">${findings.map(finding=>`<li>${esc(finding)}</li>`).join('')}</ul>`:
      examIsAssigned(exam)?'No findings':'Awaiting allocation';
    row.parentElement.append(row);
  }
  const uncovBox=main.querySelector('#proctor-uncovered-only');
  if(uncovBox)uncovBox.onchange=event=>{proctorBoardState.uncoveredOnly=event.target.checked;render();};
  const dateSel=main.querySelector('#proctor-date-filter');
  if(dateSel)dateSel.onchange=event=>{proctorBoardState.date=event.target.value;render();};
  const roleSel=main.querySelector('#proctor-role-filter');
  if(roleSel)roleSel.onchange=event=>{proctorBoardState.roleFilter=event.target.value;render();};
  const autoBtn=main.querySelector('#auto-assign-proctors');
  if(autoBtn)autoBtn.onclick=autoAssignUncoveredProctors;
  main.querySelectorAll('[data-proctor-booking]').forEach(sel=>{
    sel.onchange=event=>{
      const examIdx=Number(sel.dataset.proctorBooking),roomCode=sel.dataset.proctorRoom;
      checkpoint();
      assignBookingProctor(examIdx,roomCode,event.target.value);
      const saved=persist();
      render();
      if(saved)notify(event.target.value?`Assigned proctor for ${roomCode}.`:`Cleared proctor for ${roomCode}.`);
    };
  });
}
