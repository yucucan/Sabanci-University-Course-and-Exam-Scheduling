import { data, days, notify, persist, render } from './app.ts';
import { allSessions, checkpoint, clock, isScheduled, minutes, recordTableModel, sessionLabel, unavailableHours, undoHistory } from './workspace.ts';
import { sessionStaff, staffName, staffRole } from './staff.ts';
import { downloadCsvFile } from './spreadsheet-io.ts';
import type { Classroom, Exam, ExamRoomDetail, ExamWindow } from '../../../shared/workspace';
import type { Session } from './workspace.ts';
import { getLang, t, tOption, type MessageKey } from '../i18n.ts';

// An exam type (Midterm, Final) inside a sentence, lowercased the language's way.
const lowerOption = (value: string): string => tOption(value).toLocaleLowerCase(getLang());
import { expose } from './expose.ts';

/** The options Allocate rooms and times may bend; the fit-all search can also allow finals in class hours. */
export type ExamRelaxFlag = keyof typeof EXAM_RELAX_LABELS;
export type ExamRelax = Partial<Record<ExamRelaxFlag | 'disableAvoidTeaching', boolean>>;
/** A sitting's date, times and rooms. */
interface ExamSlot { date: string; start: string; end: string }
type ExamAssignment = ExamSlot & { classroom: string; extraRooms: string[]; roomDetails: ExamRoomDetail[] };
/** A weekly class with the emails of its whole teaching team. */
type TeachingSession = Session & { staffEmails: string[] };
interface ExamChange { constraint: string; change: string; scope: string }
/** An allocation preview; the fit-all search marks its own. */
export type ExamReview = ReturnType<typeof buildExamReview> & { fitAllMode?: boolean };

let examReview: ExamReview | null=null;
let avoidExamTeachingConflicts=true;
const examRelaxSettings: Record<ExamRelaxFlag, boolean>={splitAcrossRooms:false,allowSameCourseParallel:false,rescheduleAssigned:false,allowSeatOverflow:false,ignoreUnavailability:false};
const EXAM_RELAX_LABELS={
  splitAcrossRooms:'exams.splitLargeExamsAcrossMultiple',
  allowSameCourseParallel:'exams.allowParallelExamSittingsOf',
  rescheduleAssigned:'exams.allowReschedulingAlreadyAssignedExams',
  allowSeatOverflow:'exams.allowExamSeatCapacityOverflow',
  ignoreUnavailability:'exams.allowOverridingClassroomOrInvigilator'
} satisfies Record<string, MessageKey>;
const examStartStep=15;
/** An exam with a date, times and a room (the other fields are set together). */
type AssignedExam = Exam & ExamSlot & { classroom: string };
const examIsAssigned=(exam: Exam): exam is AssignedExam=>Boolean(exam.date&&exam.start&&exam.end&&exam.classroom);
const examRoomList=(exam: Pick<Exam, 'classroom' | 'extraRooms'>): string[]=>[exam.classroom,...(exam.extraRooms||[])].filter((code): code is string=>Boolean(code));
const examSeats=(room: Classroom): number=>Number.isInteger(room.examCapacity)?room.examCapacity as number:room.capacity;
const examOverlap=(a: {start?: string, end?: string},b: {start?: string, end?: string})=>a.start!<b.end!&&b.start!<a.end!;
const examDayIndex=(date: string)=>(new Date(date+'T00:00:00Z').getUTCDay()+6)%7;

const examProctors=(exam: Pick<Exam, 'invigilator' | 'roomDetails'>): string[]=>[exam.invigilator,...(exam.roomDetails||[]).map(d=>d.staff)].filter((email): email is string=>Boolean(email));
function teachingActiveOn(session: Pick<Session, 'fromDate' | 'toDate' | 'scheduleType' | 'weekAnchor'>, date: string){
  if(session.fromDate&&date<session.fromDate||session.toDate&&date>session.toDate)return false;
  if(session.scheduleType!=='Biweekly'||!session.weekAnchor)return true;
  const monday=(day: string)=>Date.parse(day+'T00:00:00Z')/86400000-examDayIndex(day);
  return (monday(date)-monday(session.weekAnchor))%14===0;
}
function examTeachingSessions(): TeachingSession[]{
  return allSessions().filter(isScheduled).map(session=>({
    ...session,staffEmails:sessionStaff(session).map(person=>person.email)
  }));
}

// Students shared between exams: the exam workbook's shared_students pairs and the
// confirmed student/cohort IDs. Same rules as the Python checker (X3: at most 2 exams a
// day per confirmed group; X7: no two overlapping exams that share students).
function examCohortLabel(exam: Pick<Exam, 'sourceExam' | 'course'>){return exam.sourceExam||exam.course;}
function examCohortIndex(){
  const groups=new Map<string, Set<string>>();
  const add=(key: string,ids: unknown[])=>{if(!groups.has(key))groups.set(key,new Set());for(const id of ids)groups.get(key)!.add(String(id));};
  for(const [key,ids] of Object.entries(data.modelInputs?.confirmedExamGroups||{}))if(Array.isArray(ids))add(key,ids);
  for(const exam of data.exams||[])add(examCohortLabel(exam),String(exam.confirmedGroups||'').split(',').map(id=>id.trim()).filter(Boolean));
  const pairs=new Set<string>();
  for(const row of data.modelInputs?.exam?.tables?.shared_students||[])if(Number(row.shared_students)>0){
    pairs.add(row.exam_a+'\n'+row.exam_b);pairs.add(row.exam_b+'\n'+row.exam_a);
  }
  const none=new Set<string>();
  const groupsOf=(exam: Exam)=>groups.get(examCohortLabel(exam))||none;
  return {
    groupsOf,
    shareStudents(a: Exam,b: Exam){
      if(pairs.has(examCohortLabel(a)+'\n'+examCohortLabel(b)))return true;
      const other=groupsOf(b);
      for(const group of groupsOf(a))if(other.has(group))return true;
      return false;
    },
    overDailyLimit(exam: Exam,sameDate: Exam[]){
      for(const group of groupsOf(exam))if(sameDate.filter(other=>groupsOf(other).has(group)).length>=2)return true;
      return false;
    }
  };
}
// Keep a proctor already chosen for this room when the exam is moved, unless that person
// is busy with an overlapping exam or unavailable (busy).
function keptRoomProctor(exam: Exam, roomCode: string, primary: boolean, overlappingExams: Exam[], busy: (email: string)=>boolean=()=>false){
  const staff=primary?'':((exam.roomDetails||[]).find(d=>d?.room===roomCode)?.staff||'');
  if(!staff||staff===exam.invigilator||overlappingExams.some(other=>examProctors(other).includes(staff))||busy(staff))return '';
  return staff;
}

function examGradingViolation(exam: Exam, examDate?: string): string | null {
  if (exam.type !== 'Final' || !examDate) return null;
  // The exam form saves an untouched count as ''.
  const counts: unknown[] = [exam.taCount, (exam as { assistantCount?: number }).assistantCount];
  const ta = Number(counts.find((n) => n !== undefined && n !== null && n !== '') ?? 0);
  const minDays = Number(exam.minGradingDays ?? 0);
  const examInputs = data.modelInputs?.exam;
  const deadline = String(examInputs?.gradingDeadline || '').trim();
  const maxLoad = Number(examInputs?.maxGradingLoad ?? 0);
  const availDays = deadline
    ? Math.round((Date.parse(deadline + 'T00:00:00Z') - Date.parse(examDate + 'T00:00:00Z')) / 86400000)
    : minDays;
  if (deadline && minDays > 0 && availDays < minDays) {
    return t('notice.examMinGradingDays', { days: availDays, required: minDays, deadline });
  }
  if (maxLoad > 0 && ta > 0 && exam.demand > 0) {
    if (availDays <= 0) return t('notice.examNoGradingDays', { deadline });
    const load = exam.demand / (ta * availDays);
    if (load > maxLoad + 1e-9) {
      return t('notice.examGradingLoadExceeded', { load: load.toFixed(1), max: maxLoad });
    }
  }
  return null;
}

function examFindings(exam: Exam, index: number, exams: Exam[], teaching: TeachingSession[]=[], cohorts=examCohortIndex()): string[]{
  if(!examIsAssigned(exam))return [];
  const findings: string[]=[];
  const codes=examRoomList(exam);
  const rooms=data.classrooms.filter(room=>codes.includes(room.code));
  const capacity=rooms.reduce((sum,r)=>sum+examSeats(r),0);
  if(exam.demand>capacity)findings.push(t('notice.examRoomCapacity', { capacity, demand: exam.demand }));
  if(!data.examWindows.some(window=>window.type===exam.type&&window.date===exam.date&&
    (window.officialPeriod||window.workbookPeriod?window.start===exam.start:window.start<=exam.start)&&exam.end<=window.end))findings.push(t('notice.outsideExamWindows'));
  const dayIndex=examDayIndex(exam.date);
  const proctors=examProctors(exam);
  if(new Set(proctors).size!==proctors.length||(exam.roomDetails||[]).some(d=>d?.staff&&d.room===exam.classroom))findings.push(t('notice.differentStaffPerRoom'));
  if(rooms.some(room=>unavailableHours(room,dayIndex,exam.start,exam.end).length))findings.push(t('notice.classroomIsUnavailable'));
  if(proctors.some(email=>unavailableHours(data.instructors.find(person=>person.email===email),dayIndex,exam.start,exam.end).length))findings.push(t('notice.invigilatorIsUnavailable'));
  for(const session of teaching){
    if(session.day!==days[dayIndex].toUpperCase()||!teachingActiveOn(session,exam.date)||!examOverlap(exam,session))continue;
    if(session.course===exam.course||codes.includes(session.classroom||'')||session.staffEmails.some(email=>proctors.includes(email)))
      findings.push(t('notice.overlapsWeeklyClass', { session: sessionLabel(session) }));
  }
  for(const [otherIndex,other] of exams.entries()){
    if(otherIndex===index||!examIsAssigned(other)||other.date!==exam.date||!examOverlap(exam,other))continue;
    const shared: string[]=[];
    if(examRoomList(other).some(code=>codes.includes(code)))shared.push(t('notice.shareRoom'));
    if(examProctors(other).some(email=>proctors.includes(email)))shared.push(t('notice.shareInvigilator'));
    if(other.course===exam.course)shared.push(t('notice.shareCourse'));
    if(cohorts.shareStudents(exam,other))shared.push(t('notice.shareStudents'));
    if(shared.length)findings.push(t('notice.overlapsExam', { course: other.course, type: lowerOption(other.type), shared: shared.join(', ') }));
  }
  const sameDay=exams.filter((other,otherIndex)=>otherIndex!==index&&examIsAssigned(other)&&other.date===exam.date);
  for(const group of cohorts.groupsOf(exam)){
    const count=1+sameDay.filter(other=>cohorts.groupsOf(other).has(group)).length;
    if(count>2)findings.push(t('notice.groupExamLimit', { group, count, date: exam.date }));
  }
  const gradingMsg = examGradingViolation(exam, exam.date);
  if (gradingMsg) findings.push(gradingMsg);
  return findings;
}

function diagnoseExamFit(){
  const unallocated: {examLabel: string, problem: string, way: string}[]=[];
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
    if(!windows.length)way=t('notice.wayAddExamWindow', { type: tOption(exam.type), duration: exam.duration });
    else if(exam.demand>maxSingleRoom&&exam.demand<=totalCampusSeats)way=t('notice.wayExamSplit', { demand: exam.demand, largest: maxSingleRoom, total: totalCampusSeats });
    else if(exam.demand>totalCampusSeats)way=t('notice.wayExamOverflow', { demand: exam.demand, total: totalCampusSeats });
    else if(avoidExamTeachingConflicts&&exam.type==='Final')way=t('notice.wayExamBlockedFinal');
    else way=t('notice.wayExamGenerate');
    unallocated.push({
      examLabel:`${exam.course} · ${exam.type} (${exam.demand} students)`,
      problem:assigned?findings.join('; '):t('notice.awaitingRoomAndTime'),
      way
    });
  });
  return unallocated;
}

function splitSurnameRanges(picked: Classroom[]): string[]{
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

// kept: assigned exams that found no new place in an earlier pass. They keep their booking, so it is
// reserved before anything else is placed.
function buildExamReview(avoidTeaching: boolean, relaxOptions: ExamRelax | null=null, kept=new Set<Exam>(), deadline=performance.now()+1800){
  const relax: ExamRelax=relaxOptions?{...relaxOptions}:{};
  const anyRelax=Object.values(relax).some(Boolean);
  const effAvoidTeaching=relax.disableAvoidTeaching?false:avoidTeaching;
  const windows=[...data.examWindows].sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start));
  const rooms=[...data.classrooms].sort((a,b)=>examSeats(a)-examSeats(b)||a.code.localeCompare(b.code));
  const cohorts=examCohortIndex();
  const staff=new Map(data.instructors.map(person=>[person.email,person]));
  const teaching=effAvoidTeaching?examTeachingSessions():[];
  const occupied=new Map<string, AssignedExam[]>();
  const reserve=(exam: AssignedExam)=>{
    if(!occupied.has(exam.date))occupied.set(exam.date,[]);
    occupied.get(exam.date)!.push(exam);
  };
  const stays=(exam: Exam)=>examIsAssigned(exam)&&(!relax.rescheduleAssigned||kept.has(exam));
  data.exams.filter(examIsAssigned).filter(stays).forEach(reserve);
  const queue=data.exams.flatMap((exam,index)=>stays(exam)?[]:[{
    exam,index,
    windows:windows.filter(window=>window.type===exam.type&&minutes(window.end)-minutes(window.start)>=exam.duration),
    rooms:rooms.filter(room=>examSeats(room)>=exam.demand)
  }]).sort((a,b)=>a.windows.length*Math.max(1,a.rooms.length)-b.windows.length*Math.max(1,b.rooms.length)||
    b.exam.duration-a.exam.duration||b.exam.demand-a.exam.demand);

  const placements: {index: number, exam: Exam, assignment: ExamAssignment, roomType: string}[]=[];
  const unallocated: {exam: Exam, reason: string}[]=[],constraintChanges: ExamChange[]=[];
  for(const item of queue){
    const {exam,index}=item;
    const preferredRooms=exam.preferredClassroomType
      ?item.rooms.filter(room=>room.type===exam.preferredClassroomType):[];
    const roomOrder=preferredRooms.length
      ?[...preferredRooms,...item.rooms.filter(room=>room.type!==exam.preferredClassroomType)]:item.rooms;
    let assignment: ExamAssignment | undefined,roomType='',usedException: ExamChange | null=null;
    const canTryMultiOrOverflow=Boolean(relax.splitAcrossRooms||relax.allowSeatOverflow);
    if(item.windows.length&&(item.rooms.length||canTryMultiOrOverflow)){
      search: for(const window of item.windows){
        if(examGradingViolation(exam,window.date))continue;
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
          const invigUnavail=unavailableHours(staff.get(exam.invigilator||''),dayIndex,slot.start,slot.end).length>0;
          if(invigUnavail&&!relax.ignoreUnavailability)continue;
          const overlappingClasses=dayTeaching.filter(session=>examOverlap(slot,session));
          if(overlappingClasses.some(session=>session.course===exam.course||session.staffEmails.includes(exam.invigilator||'')))continue;
          const singleRoom=(assignment?preferredRooms:roomOrder).find(room=>
            !overlappingExams.some(other=>examRoomList(other).includes(room.code))&&
            !overlappingClasses.some(session=>session.classroom===room.code)&&
            (relax.ignoreUnavailability||!unavailableHours(room,dayIndex,slot.start,slot.end).length));
          if(singleRoom){
            assignment={...slot,classroom:singleRoom.code,extraRooms:[],roomDetails:[]};
            roomType=singleRoom.type;
            if(invigUnavail||unavailableHours(singleRoom,dayIndex,slot.start,slot.end).length){
              usedException={constraint:t('notice.unavailableSlotOverride'),change:t('notice.placedDuringUnavailable', { course: exam.course, type: tOption(exam.type) }),scope:`${slot.date} ${slot.start}–${slot.end} (${singleRoom.code})`};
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
            const picked: Classroom[]=[];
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
                  ?picked.map((r,rIdx)=>({room:r.code,staff:keptRoomProctor(exam,r.code,rIdx===0,overlappingExams,email=>
                    !relax.ignoreUnavailability&&unavailableHours(staff.get(email),dayIndex,slot.start,slot.end).length>0||overlappingClasses.some(session=>session.staffEmails.includes(email))),range:ranges[rIdx]||''}))
                  :[]
              };
              roomType=picked[0].type;
              if(picked.length>1&&covered>=exam.demand){
                usedException={constraint:t('notice.multiRoomSplit'),change:t('notice.splitAcrossRooms', { demand: exam.demand, rooms: picked.length, seats: covered })+(sameCourseClash?' '+t('notice.parallelSitting'):''),scope:`${exam.course} ${exam.type}: ${picked.map(r=>r.code).join(', ')}`};
              }else if(covered<exam.demand){
                usedException={constraint:t('notice.examSeatOverflow'),change:t('notice.seatedWithOverflow', { demand: exam.demand, seats: covered, over: exam.demand-covered }),scope:`${exam.course} ${exam.type}: ${picked.map(r=>r.code).join(', ')}`};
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
      const reason=!item.windows.length?t('notice.reasonAddWindow', { type: lowerOption(exam.type), duration: exam.duration }):
        !item.rooms.length&&!canTryMultiOrOverflow?t('notice.reasonNoRoomSeats', { demand: exam.demand }):
        performance.now()>=deadline?t('notice.reasonTimeLimit'):
        t('notice.reasonNothingFound');
      unallocated.push({exam,reason});
    }
  }
  const stuck=unallocated.map(({exam})=>exam).filter(examIsAssigned);
  if(stuck.length)return buildExamReview(avoidTeaching,relaxOptions,new Set([...kept,...stuck]),Math.max(deadline,performance.now()+300));
  for(const exam of kept)unallocated.push({exam,reason:t('notice.reasonKeepsBooking')});
  const activeRelaxLabels: MessageKey[]=[];
  if(relax.disableAvoidTeaching&&avoidTeaching)activeRelaxLabels.push('exams.allowSchedulingFinalsDuringWeekly');
  for(const [k,lbl] of Object.entries(EXAM_RELAX_LABELS))if(relax[k as ExamRelaxFlag])activeRelaxLabels.push(lbl);
  return {baseline:JSON.stringify(data),placements,unallocated,constraintChanges,activeRelaxLabels,anyRelax};
}

function buildFitAllExamReview(avoidTeaching: boolean): ExamReview{
  const ladder: (ExamRelax | null)[]=[
    null,
    {splitAcrossRooms:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true,disableAvoidTeaching:true,rescheduleAssigned:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true,disableAvoidTeaching:true,rescheduleAssigned:true,allowSeatOverflow:true},
    {splitAcrossRooms:true,allowSameCourseParallel:true,disableAvoidTeaching:true,rescheduleAssigned:true,allowSeatOverflow:true,ignoreUnavailability:true}
  ];
  let best: ExamReview | null=null;
  for(const step of ladder){
    const rev: ExamReview=buildExamReview(avoidTeaching,step);
    if(!best||rev.unallocated.length<best.unallocated.length||(rev.unallocated.length===best.unallocated.length&&rev.constraintChanges.length<best.constraintChanges.length)){
      best=rev;
    }
    if(rev.unallocated.length===0)break;
  }
  best!.fitAllMode=true;
  return best!;
}

function applyExamReview(){
  if(!examReview?.placements.length)return;
  if(examReview.baseline!==JSON.stringify(data)){
    examReview=null;
    render();
    notify(t('notice.workspaceChangedRegenerate'));
    return;
  }
  checkpoint();
  const {placements}=examReview;
  placements.forEach(({index,assignment})=>Object.assign(data.exams[index],assignment));
  examReview=null;
  const saved=persist();
  render();
  if(saved)notify(t('notice.examsAllocated', { n: placements.length }));
}

// "Allocate rooms and times" (#exam-allocation) is drawn by React (frontend/src/exams), which
// calls this model directly: what awaits allocation, the search options, the preview
// (examReview) or else the exams that cannot fit and ways to fit them.
function examAllocationModel(){
  if(examReview&&examReview.baseline!==JSON.stringify(data))examReview=null;
  const unassigned=data.exams.filter(exam=>!examIsAssigned(exam)).length,windows=data.examWindows.length;
  const review=examReview&&{
    placements:examReview.placements.map(({exam,assignment,roomType})=>({
      label:`${exam.course} · ${exam.type}`,date:assignment.date,start:assignment.start,end:assignment.end,
      rooms:[assignment.classroom,...(assignment.extraRooms||[])].filter(Boolean).join(', '),
      preference:exam.preferredClassroomType&&exam.preferredClassroomType!==roomType?t('notice.preferredAssigned', { preferred: exam.preferredClassroomType, assigned: roomType }):''
    })),
    unallocated:examReview.unallocated.map(({exam,reason})=>({label:`${exam.course} · ${exam.type}`,reason})),
    relaxLabels:examReview.activeRelaxLabels||[],
    constraintChanges:examReview.constraintChanges||[]
  };
  const diagnostics=review?[]:diagnoseExamFit().map(r=>({exam:r.examLabel,problem:r.problem,way:r.way}));
  return {
    unassigned,windows,avoidTeaching:avoidExamTeachingConflicts,
    relax:Object.entries(EXAM_RELAX_LABELS).map(([key,label])=>({key,label,checked:Boolean(examRelaxSettings[key as ExamRelaxFlag])})),
    canGenerate:Boolean((unassigned||examRelaxSettings.rescheduleAssigned)&&windows),
    canFitAll:Boolean((review?diagnoseExamFit().length:diagnostics.length)&&windows),
    review,diagnostics
  };
}
// The search options drop any preview, since it was made with the old ones.
function setExamSearchOption(key: string, on: boolean){
  if(key==='avoidTeaching')avoidExamTeachingConflicts=on;else examRelaxSettings[key as ExamRelaxFlag]=on;
  examReview=null;render();
}
function generateExamReview(){
  const activeRelax=Object.values(examRelaxSettings).some(Boolean)?{...examRelaxSettings}:null;
  examReview=buildExamReview(avoidExamTeachingConflicts,activeRelax);render();
}
function fitAllExams(){
  examReview=buildFitAllExamReview(avoidExamTeachingConflicts);render();
}

const proctorBoardState={uncoveredOnly:true,date:'',roleFilter:''};

/** One room of an exam sitting and who proctors it. */
interface RoomBooking {
  examIndex: number; exam: AssignedExam; roomCode: string; building: string; seats: number; seated: number;
  isPrimary: boolean; assignedEmail: string; range: string;
}
function collectExamRoomBookings(){
  const bookings: RoomBooking[]=[];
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

function eligibleProctorsForBooking(booking: RoomBooking, teaching: TeachingSession[], workloadMap: Map<string, {duties: number, minutes: number}>, roleFilter=''){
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
        reason:examClash?t('notice.overlappingExamDuty'):classClash?t('notice.weeklyClassOverlap'):unavail?t('notice.unavailableSlot'):''
      };
    })
    .sort((a,b)=>Number(b.eligible)-Number(a.eligible)||a.duties-b.duties||a.hours-b.hours||staffName(a.person).localeCompare(staffName(b.person)));
}

function assignBookingProctor(examIndex: number, roomCode: string, staffEmail: string){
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
  if(!bookings.length){notify(t('notice.noUncoveredBookings'));return;}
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
    if(undoHistory.length>historyBefore){undoHistory.pop();document.querySelector<HTMLButtonElement>('#undo')!.disabled=!undoHistory.length;}
    notify(t('notice.noConflictFreeStaff'));
    return;
  }
  const saved=persist();
  render();
  if(saved)notify(t('notice.proctorsAssigned', { n: assignedCount }));
}

// The proctor coverage board under the exam list: coverage, workload and cohort-data stats, and the
// room sittings matching proctorBoardState (the first 60), each with its conflict-free staff.
function proctorBoardModel(){
  const bookings=collectExamRoomBookings();
  const uncovered=bookings.filter(b=>!b.assignedEmail).length;
  const workloadMap=computeProctorWorkloadMap();
  const activeDuties=[...workloadMap.values()].filter(v=>v.duties>0);
  const confirmedMap=data.modelInputs?.confirmedExamGroups||{};
  const cohortCovered=data.exams.filter(e=>Boolean((e.confirmedGroups&&e.confirmedGroups.trim())||(confirmedMap[e.sourceExam||e.course]?.length))).length;
  const dates=[...new Set(bookings.map(b=>b.exam.date))].sort();
  if(proctorBoardState.date&&!dates.includes(proctorBoardState.date))proctorBoardState.date='';
  const uncoveredOnly=proctorBoardState.uncoveredOnly&&uncovered>0;
  const filtered=bookings.filter(b=>(!uncoveredOnly||!b.assignedEmail)&&(!proctorBoardState.date||b.exam.date===proctorBoardState.date));
  const teaching=avoidExamTeachingConflicts?examTeachingSessions():[];
  return {
    ...proctorBoardState,dates,bookings:bookings.length,covered:bookings.length-uncovered,uncovered,
    activeStaff:activeDuties.length,proctorHours:(activeDuties.reduce((n,v)=>n+v.minutes,0)/60).toFixed(1),
    maxDuties:activeDuties.length?Math.max(...activeDuties.map(v=>v.duties)):0,
    exams:data.exams.length,cohortCovered,cohortPct:data.exams.length?Math.round(cohortCovered/data.exams.length*100):100,
    sharedPairs:data.modelInputs?.exam?.tables?.shared_students?.length||0,
    matching:filtered.length,
    rows:filtered.slice(0,60).map(b=>{
      const free=eligibleProctorsForBooking(b,teaching,workloadMap,proctorBoardState.roleFilter).filter(c=>c.eligible);
      const current=data.instructors.find(p=>p.email===b.assignedEmail);
      const options=free.map(c=>({value:c.person.email,label:`${staffName(c.person)} · ${staffRole(c.person)} (${c.duties} duty, ${c.hours.toFixed(1)}h)`}));
      if(current&&!free.some(c=>c.person.email===current.email))options.unshift({value:current.email,label:`${staffName(current)} (current)`});
      return {key:b.examIndex+'/'+b.roomCode,examIndex:b.examIndex,room:b.roomCode,course:b.exam.course,type:b.exam.type,date:b.exam.date,start:b.exam.start,end:b.exam.end,
        seated:b.seated,seats:b.seats,primary:b.isPrimary,assigned:b.assignedEmail,options,free:free.length};
    })
  };
}
function setProctorBoard<K extends keyof typeof proctorBoardState>(field: K, value: (typeof proctorBoardState)[K]){proctorBoardState[field]=value;render();}
function setBookingProctor(examIndex: number, roomCode: string, email: string){
  checkpoint();
  assignBookingProctor(examIndex,roomCode,email);
  const saved=persist();render();
  if(saved)notify(email?t('notice.proctorAssigned', { room: roomCode }):t('notice.proctorCleared', { room: roomCode }));
}

// The exam list (#exams), drawn by React: in date order unless a column is chosen, with the rooms
// and proctors as people read them and each exam's findings.
function examListModel(query='',sort=''){
  type Row = Record<string, any>;
  const teaching=avoidExamTeachingConflicts?examTeachingSessions():[],cohorts=examCohortIndex();
  const table=recordTableModel('exams',{query,sort,
    order:(a: Row,b: Row)=>(a.date||'').localeCompare(b.date||'')||(a.start||'').localeCompare(b.start||'')||a.course.localeCompare(b.course),
    cell:(exam: Row,key: string)=>{
      if(key==='invigilator'){
        const staff=data.instructors.find(person=>person.email===exam.invigilator);
        return exam.extraRooms?.length?`${examProctors(exam).length} of ${examRoomList(exam).length} rooms covered`:staff?staffName(staff):'Unassigned';
      }
      if(key==='classroom'&&exam.extraRooms?.length)return examRoomList(exam).join(', ');
    }});
  return {...table,unassigned:data.exams.filter(exam=>!examIsAssigned(exam)).length,rows:table.rows.map(row=>{
    const exam=data.exams[row.index];
    return {...row,findings:examFindings(exam,row.index,data.exams,teaching,cohorts),assigned:examIsAssigned(exam)};
  })};
}
// The 40 Fall 2026 final periods (4–13 January 2027, four sittings a day), as far as they are missing.
function addFallFinalPeriods(){
  const added: ExamWindow[]=[];
  for(let day=4;day<=13;day++)for(const start of ['09:00','11:50','14:40','17:30']){
    const date='2027-01-'+String(day).padStart(2,'0'),end=clock(minutes(start)+150);
    if(!data.examWindows.some(w=>w.type==='Final'&&w.date===date&&w.start===start&&w.end===end))added.push({type:'Final',date,start,end,officialPeriod:true});
  }
  if(!added.length){notify(t('notice.finalPeriodsExist'));return;}
  checkpoint();data.examWindows.push(...added);persist();render();notify(t('notice.finalPeriodsAdded', { n: added.length }));
}
// One row per exam room: the students it seats (the last room carries any overflow) and its proctor.
function downloadExamAllocationsCsv(){
  const out: (string | number | undefined)[][]=[];
  for(const exam of data.exams){
    let remaining=exam.demand;const codes=examRoomList(exam);
    const list=codes.length?codes:[''];
    for(const [codeIndex,code] of list.entries()){
      const room=data.classrooms.find(r=>r.code===code),capacity=room?examSeats(room):0;
      const assigned=codeIndex===list.length-1?remaining:Math.min(remaining,capacity);remaining-=assigned;
      const detail=(exam.roomDetails||[]).find(d=>d.room===code);
      out.push([exam.sourceExam||exam.course,exam.type,exam.date,exam.start,exam.end,code,assigned,capacity,code===exam.classroom?exam.invigilator:detail?.staff,detail?.range,exam.demand]);
    }
  }
  downloadCsvFile('exam-allocations.csv',['Exam','Type','Date','Start','End','Room','Allocated students','Exam seats','Proctor','Surname range','Total demand'],out);
}


function gradingRuleModel() {
  const examInputs = data.modelInputs?.exam;
  const deadline = String(examInputs?.gradingDeadline || '');
  const maxLoad = examInputs?.maxGradingLoad ?? '';
  const violations = data.exams
    .filter((e) => e.type === 'Final' && examIsAssigned(e))
    .map((e) => ({ label: e.sourceExam || e.course, message: examGradingViolation(e, e.date) }))
    .filter((x): x is { label: string; message: string } => Boolean(x.message));
  return { deadline, maxLoad, violations };
}

function setGradingRule(field: 'gradingDeadline' | 'maxGradingLoad', value: string): boolean {
  const trimmed = String(value ?? '').trim();
  if (field === 'gradingDeadline' && trimmed) {
    const d = new Date(trimmed + 'T00:00:00Z');
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(trimmed) ||
      !Number.isFinite(d.getTime()) ||
      d.toISOString().slice(0, 10) !== trimmed ||
      trimmed.startsWith('0000')
    ) {
      notify(t('notice.invalidGradingDeadline'));
      return false;
    }
  }
  let parsedLoad: number | undefined;
  if (field === 'maxGradingLoad' && trimmed !== '') {
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n <= 0) {
      notify(t('notice.invalidMaxGradingLoad'));
      return false;
    }
    parsedLoad = n;
  }
  checkpoint();
  data.modelInputs ??= {};
  data.modelInputs.exam ??= {};
  if (field === 'gradingDeadline') {
    if (trimmed) data.modelInputs.exam.gradingDeadline = trimmed;
    else delete data.modelInputs.exam.gradingDeadline;
  } else {
    if (parsedLoad !== undefined) data.modelInputs.exam.maxGradingLoad = parsedLoad;
    else delete data.modelInputs.exam.maxGradingLoad;
  }
  const saved = persist();
  render();
  if (saved) notify(t('notice.gradingRuleSaved'));
  return true;
}

function setExamReview(value: ExamReview | null) {
  examReview = value;
  return value;
}

export { examReview, avoidExamTeachingConflicts, examRelaxSettings, EXAM_RELAX_LABELS, examStartStep, examIsAssigned, examRoomList, examSeats, examOverlap, examDayIndex, examProctors, teachingActiveOn, examTeachingSessions, examCohortLabel, examCohortIndex, keptRoomProctor, examGradingViolation, examFindings, diagnoseExamFit, splitSurnameRanges, buildExamReview, buildFitAllExamReview, applyExamReview, examAllocationModel, setExamSearchOption, generateExamReview, fitAllExams, proctorBoardState, collectExamRoomBookings, computeProctorWorkloadMap, eligibleProctorsForBooking, assignBookingProctor, autoAssignUncoveredProctors, proctorBoardModel, setProctorBoard, setBookingProctor, examListModel, addFallFinalPeriods, downloadExamAllocationsCsv, gradingRuleModel, setGradingRule, setExamReview };
// For the scripts and checks that still read these as globals.
expose({ examRelaxSettings, EXAM_RELAX_LABELS, examStartStep, examIsAssigned, examRoomList, examSeats, examOverlap, examDayIndex, examProctors, teachingActiveOn, examTeachingSessions, examCohortLabel, examCohortIndex, keptRoomProctor, examFindings, diagnoseExamFit, splitSurnameRanges, buildExamReview, buildFitAllExamReview, applyExamReview, examAllocationModel, setExamSearchOption, generateExamReview, fitAllExams, proctorBoardState, collectExamRoomBookings, computeProctorWorkloadMap, eligibleProctorsForBooking, assignBookingProctor, autoAssignUncoveredProctors, proctorBoardModel, setProctorBoard, setBookingProctor, examListModel, addFallFinalPeriods, downloadExamAllocationsCsv, setExamReview }, {
  examReview: [() => examReview, (value) => { examReview = value; }],
  avoidExamTeachingConflicts: [() => avoidExamTeachingConflicts, (value) => { avoidExamTeachingConflicts = value; }],
});
