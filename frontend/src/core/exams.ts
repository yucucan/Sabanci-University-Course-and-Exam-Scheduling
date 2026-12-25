import { data, days, notify, persist, render } from './app.ts';
import { allSessions, checkpoint, isScheduled, minutes, unavailableHours } from './workspace.ts';
import { sessionStaff, staffName, staffRole } from './staff.ts';
import type { Classroom, Exam } from '../../../shared/workspace';
import type { Session } from './workspace.ts';
import { examsPerDay, midtermGap } from './university.ts';
import { getLang, t, tOption } from '../i18n.ts';

// An exam type (Midterm, Final) inside a sentence, lowercased the language's way.
const lowerOption = (value: string): string => tOption(value).toLocaleLowerCase(getLang());

/** A sitting's date, times and rooms. */
interface ExamSlot { date: string; start: string; end: string }

/** A weekly class with the emails of its whole teaching team. */
type TeachingSession = Session & { staffEmails: string[] };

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
// The weekly classes an exam must stay clear of. Midterms are held while classes go on. For finals there are
// none, unless the planner said that classes continue (Place exams keeps the answer in modelInputs.rules).
function examTeachingSessions(type: Exam['type']='Final'): TeachingSession[]{
  if(type==='Final'&&!(data.modelInputs?.rules as {classesDuringExams?: boolean}|undefined)?.classesDuringExams)return [];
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
      for(const group of groupsOf(exam))if(sameDate.filter(other=>groupsOf(other).has(group)).length>=examsPerDay())return true;
      return false;
    }
  };
}

/** The assistants who grade an exam as they were entered ('' for none): the count of the form, or else the imported one. */
export function examAssistantsEntered(exam: Exam): string {
  // The exam form saves an untouched count as ''.
  const counts: unknown[] = [exam.taCount, (exam as { assistantCount?: number }).assistantCount];
  return String(counts.find((n) => n !== undefined && n !== null && n !== '') ?? '');
}
export const examAssistants = (exam: Exam): number => Number(examAssistantsEntered(exam));
/** The days for grading an exam of this date: up to the due date, or else the days it needs. Null: neither is known. */
export function examGradingDays(exam: Exam, examDate: string): number | null {
  const deadline = String(data.modelInputs?.exam?.gradingDeadline || '').trim();
  if (deadline) return Math.round((Date.parse(deadline + 'T00:00:00Z') - Date.parse(examDate + 'T00:00:00Z')) / 86400000);
  return Number(exam.minGradingDays ?? 0) || null;
}

function examGradingViolation(exam: Exam, examDate?: string): string | null {
  if (exam.type !== 'Final' || !examDate) return null;
  const ta = examAssistants(exam);
  const minDays = Number(exam.minGradingDays ?? 0);
  const examInputs = data.modelInputs?.exam;
  const deadline = String(examInputs?.gradingDeadline || '').trim();
  const maxLoad = Number(examInputs?.maxGradingLoad ?? 0);
  const availDays = examGradingDays(exam, examDate);
  if (availDays === null) return null; // no due date and no number of days: no daily load to compare
  if (deadline && availDays < 0) return t('notice.examNoGradingDays', { deadline });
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
      findings.push(t('notice.overlapsWeeklyClass', { session: session.name }));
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
    if(count>examsPerDay())findings.push(t('notice.groupExamLimit', { group, count, date: exam.date, limit: examsPerDay() }));
  }
  if(exam.type==='Midterm')for(const [otherIndex,other] of exams.entries()){
    if(otherIndex===index||other.type!=='Midterm'||other.course!==exam.course||!examIsAssigned(other))continue;
    const apart=Math.abs(Date.parse(exam.date+'T00:00:00Z')-Date.parse(other.date+'T00:00:00Z'))/86400000;
    if(apart<midtermGap())findings.push(t('notice.midtermsTooClose', { date: other.date, days: apart, fewest: midtermGap() }));
  }
  const gradingMsg = examGradingViolation(exam, exam.date);
  if (gradingMsg) findings.push(gradingMsg);
  return findings;
}

/** One room of an exam sitting and who proctors it. */
interface RoomBooking {
  examIndex: number; exam: AssignedExam; roomCode: string; building: string; seats: number; seated: number;
  isPrimary: boolean; assignedEmail: string; range: string;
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

export {
  examIsAssigned, examRoomList, examSeats, examOverlap, examDayIndex, examProctors, teachingActiveOn, examTeachingSessions,
  examCohortLabel, examCohortIndex, examGradingViolation, examFindings, computeProctorWorkloadMap, eligibleProctorsForBooking,
  setGradingRule,
};

