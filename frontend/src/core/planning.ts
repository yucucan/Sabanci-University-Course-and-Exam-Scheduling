/* Faculty intake and constraint catalogue aligned with Sabancı University scheduling workflow and Project #467 MIP model. */
import { clone, courseIsEnabled, data, f, notify, persist, render, schemas, titles } from './app.ts';
import { BLOCK_TEAM_RULE, calendarsMeet, checkpoint, isScheduled, minutes } from './workspace.ts';

import type { BlockPolicy, Constraint, CourseClashWeight, Lab, Section, SoftConstraint, Workspace } from '../../../shared/workspace';
import type { FieldSpec, FormRecord } from './app.ts';
import type { CohortCheck } from './late.ts';
import { t } from '../i18n.ts';
import { expose } from './expose.ts';

const planningRuleExamples: { hardConstraints: Constraint[]; softConstraints: SoftConstraint[] } = {
  hardConstraints: [
    {name:'Academic conflict blocks (Cross-faculty)', scope:'University-wide · related courses & same-term cohorts', requirement:'Prevent faculty-designated academic conflict blocks and same-department/term compulsory courses from overlapping, evaluated across all faculties simultaneously.'},
    {name:'Instructor hard unavailability', scope:'Teaching staff · unavailable calendar periods', requirement:'Never assign a teaching session to a time block marked Unavailable in the instructor, TA, or LA calendar. Record preferred hours separately from unavailability.'},
    {name:'Inter-building & inter-campus travel time', scope:'Consecutive instructor & cohort sessions', requirement:'Enforce minimum travel minutes between buildings and campuses for consecutive classes so instructors and students can reach the next location within the break.'},
    {name:'Classroom turnaround gap', scope:'All teaching spaces · consecutive classes', requirement:'Preserve each classroom’s minimum turnaround gap between sequential sessions before the next class begins.'},
    {name:'Common academic event blocks', scope:'University-wide · protected hours', requirement:'Protect university-wide common academic event periods from regular course placements across all faculties.'},
    {name:'Confirmed fixed faculty time blocks', scope:'Courses with mandatory fixed slots', requirement:'Lock confirmed mandatory faculty time blocks (sabit zaman talepleri) in Schedule review. Record ordinary time requests as preferences.'},
    {name:'Approved institutional teaching windows', scope:'All course sessions', requirement:'Assign sessions strictly within permitted institutional teaching days and time intervals.'},
    {name:'Classroom capacity & technical attributes', scope:'Each section and lab · Class Reqs', requirement:'Ensure classroom seat capacity meets expected section demand and matches required physical/technical attributes (Lecture Hall, Computer Laboratory, Science Lab).'},
    {name:'Faculty-defined weekly patterns & section counts', scope:'Course intake · alternative patterns (e.g., 2+2, 3+1)', requirement:'Select exactly one approved weekly hour distribution pattern per section (e.g., 2+2 or 3+1) and preserve faculty-defined section counts.'},
    {name:'Registration & Add/Drop schedule freeze', scope:'Published timetable · protected periods', requirement:'Freeze meeting days and times during student course registration and Add/Drop windows; allow post-registration room re-allocation when enrollments shift.'}
  ],
  softConstraints: [
    {name:'Minimize wasted classroom capacity (Seat fit)', scope:'All assigned classrooms · counterfactual efficiency', requirement:'Minimize empty seats in booked classrooms while preventing section overflow, reserving high-capacity halls for high-demand courses.', importance:90},
    {name:'Avoid student cohort clashes (Enrollment distribution)', scope:'Department & term enrollment distributions', requirement:'Minimize time overlaps weighted by each section’s expected enrollment distribution across departments and terms.', importance:85},
    {name:'Department building preference scores', scope:'Faculty & department building affinity', requirement:'Maximize department-specific building preference scores (0–100) when assigning sections to teaching buildings.', importance:75},
    {name:'Instructor preferred teaching hours', scope:'Teaching staff · Preferred calendar slots', requirement:'Reward placements in time blocks marked Preferred by the instructor and balance daily teaching loads between min and max targets.', importance:70},
    {name:'Preferred classroom requests (Faculty intake)', scope:'Faculty intake · Room request column', requirement:'Honor faculty-requested rooms where possible after capacity, technical attributes, availability, and university-wide conflict blocks are satisfied.', importance:65}
  ]
};
const intakeFields: FieldSpec[] = [
  {...f('credits','rules.suCredit','number'), step:'any' as const},
  f('openStatus','rules.openStatus','select',['Not specified','Planned','Open','Closed']),
  f('doubleCodedCourse','rules.doubleCodedCourse'),
  f('specialApproval','rules.specialApproval','select',['Not specified','Required','Not required']),
  {...f('weeklyHours','rules.totalHrsWeek','number'), step:'any' as const},
  f('capacity','field.capacity','number'),
  f('plannedSections','rules.numberOfSections','number'),
  f('sectionCapacity','rules.capacityOfSection','number'),
  f('partOfTerm','rules.partOfTerm'),
  f('notes','rules.courseNotes'),
  f('corequisites','rules.courseCorequisiteRelationship'),
  f('instructorRequest','rules.instructorsFacultyRequest'),
  f('classRequirements','rules.classRequirements'),
  f('correctionStatus','rules.correctionStatus','select',['Not specified','Pending review','Revision requested','Reviewed']),
  f('roomRequest','rules.roomFacultyRequest')
].map((spec): FieldSpec=>({...spec, optional:true, emptyLabel:'courses.notSupplied'}));
schemas.courses[0].label='rules.course';
schemas.courses[1].label='rules.courseTitle';
schemas.courses.find(spec=>spec.key==='patterns')!.label='rules.distributionOfHours';
schemas.courses.push(...intakeFields);
schemas.courses.splice(2,0,{...f('scheduleStatus','rules.inThisSemestersSchedule','select',['On','Off']),default:'On'});
for (const key of ['hardConstraints','softConstraints'] as const) {
  titles[key]=key==='hardConstraints'?'rules.hardConstraints':'rules.softConstraints';
  schemas[key]=[f('name','rules.constraintName'),f('scope','rules.appliesTo'),f('requirement','rules.requirementPreference','textarea')];
  schemas[key].splice(2,0,{...f('staffEmails','common.teachingStaff','select','staffEmails'),multiple:true,optional:true});
  if(key==='softConstraints')schemas[key].push({...f('importance','rules.importance0100','number'),max:100,default:50});
}
for(const key of ['standardRules','orderRules'] as const)schemas[key].push({...f('enforcement','rules.constraintStrength','select',['Hard','Soft']),default:'Hard'},{...f('importance','rules.softImportance0100','number'),max:100,default:50});
schemas.standardRules.push({...f('blockPolicy','rules.blockOverlapPolicy','select',['All-Pairs','Multi-Section Choice','Lectures Only','Soft (Weighted)','Off']),optional:true,default:'All-Pairs',emptyLabel:'rules.allPairsDefault'});

/** `on`: the record it belongs to, for its teaching dates and weeks. */
interface Interval { day: string; start: number; end: number; on: Section | Lab }
function checkBlockCohortFeasibility(workspace: Workspace, tokens: string[]): CohortCheck {
  // A course stands for one of its lectures and one of its practice classes; a class named itself is that class.
  const tokenSet = new Set((tokens || []).map(t => String(t).trim()).filter(Boolean));
  const matchedCourses = (workspace.courses || []).filter(courseIsEnabled).flatMap(c => [
    ...(tokenSet.has(c.code) ? [c] : []),
    ...c.sections.filter(s => tokenSet.has(s.name)).map(s => ({...c, name: s.name, code: s.name, sections: [s], labs: [] as Lab[]})),
    ...c.labs.filter(l => tokenSet.has(l.name)).map(l => ({...c, name: l.name, code: l.name, sections: [] as Section[], labs: [l]})),
  ]);
  const intervalsOf = (rec: Section | Lab): Interval[] => [rec, ...(rec.additionalMeetings || [])]
    .filter(isScheduled)
    .map(m => ({day: m.day!, start: minutes(m.start!), end: minutes(m.end!), on: rec}));
  const intervalsOverlap = (listA: Interval[], listB: Interval[]) =>
    listA.some(a => listB.some(b => a.on !== b.on && a.day === b.day && a.start < b.end && b.start < a.end &&
      calendarsMeet({...a.on, day: a.day}, {...b.on, day: b.day})));

  const courseBundles: {code: string, bundles: {label: string, intervals: Interval[]}[]}[] = [];
  for (const c of matchedCourses) {
    const lecs = c.sections.filter(s => isScheduled(s) || (s.additionalMeetings || []).some(isScheduled));
    const labs = c.labs.filter(l => isScheduled(l) || (l.additionalMeetings || []).some(isScheduled));
    if (!lecs.length && !labs.length) continue;
    // Sections with identical meeting times are interchangeable for a student: keep one of each timing.
    const timing = (ints: Interval[]) => ints.map(i => [i.day, i.start, i.end, i.on.fromDate, i.on.toDate, (i.on as Lab).weekAnchor].join('-')).sort().join('|');
    const distinct = <R extends Section | Lab>(records: R[]) => {
      const seen = new Set<string>();
      return records.filter(r => { const t = timing(intervalsOf(r)); if (seen.has(t)) return false; seen.add(t); return true; });
    };
    const bundles: {label: string, intervals: Interval[]}[] = [];
    if (lecs.length && labs.length) {
      const seen = new Set<string>();
      for (const lec of lecs) {
        const lecInts = intervalsOf(lec);
        const compatLabs = distinct(labs.filter(l => (!l.linkedSection || l.linkedSection === lec.name) && !intervalsOverlap(lecInts, intervalsOf(l))));
        for (const lab of compatLabs) {
          const ints = [...lecInts, ...intervalsOf(lab)];
          const t = timing(ints);
          if (seen.has(t)) continue;
          seen.add(t);
          bundles.push({label: `${lec.name}+${lab.name}`, intervals: ints});
        }
      }
    } else if (lecs.length) {
      for (const lec of distinct(lecs)) bundles.push({label: lec.name, intervals: intervalsOf(lec)});
    } else {
      for (const lab of distinct(labs)) bundles.push({label: lab.name, intervals: intervalsOf(lab)});
    }
    courseBundles.push({code: c.code, bundles});
  }
  const coursesChecked = courseBundles.map(x => x.code);
  if (courseBundles.length <= 1) return {feasible: true, validPathsCount: courseBundles[0]?.bundles.length || 1, coursesChecked, bottleneckCourses: []};
  const emptyCourse = courseBundles.find(x => !x.bundles.length);
  if (emptyCourse) return {feasible: false, validPathsCount: 0, coursesChecked, bottleneckCourses: [emptyCourse.code]};

  courseBundles.sort((a, b) => a.bundles.length - b.bundles.length);
  let validPathsCount = 0;
  let deepestReached = 0;
  let steps = 0;
  const maxPaths = 25, maxSteps = 200000;
  const chosenIntervals: Interval[][] = [];
  function dfs(idx: number) {
    if (idx > deepestReached) deepestReached = idx;
    if (idx === courseBundles.length) {
      validPathsCount++;
      return;
    }
    for (const bundle of courseBundles[idx].bundles) {
      if (++steps > maxSteps) return;
      if (chosenIntervals.some(prev => intervalsOverlap(prev, bundle.intervals))) continue;
      chosenIntervals.push(bundle.intervals);
      dfs(idx + 1);
      chosenIntervals.pop();
      if (validPathsCount >= maxPaths) return;
    }
  }
  dfs(0);
  // Search budget exhausted without an answer: do not report a block as infeasible on a guess.
  if (!validPathsCount && steps > maxSteps) return {feasible: true, validPathsCount: 0, coursesChecked, bottleneckCourses: [], undecided: true};
  const bottleneckCourses = validPathsCount === 0 && deepestReached < courseBundles.length
    ? courseBundles.slice(0, deepestReached + 1).map(x => x.code)
    : [];
  return {feasible: validPathsCount > 0, validPathsCount, coursesChecked, bottleneckCourses};
}

// Fills in what older saved workspaces lack (exam tables, constraint groups, rule strengths, intake
// fields). Imports run it before they are checked, so it only touches what has the expected shape.
function normalizePlanningData(workspace: Workspace): Workspace {
  const loose = workspace as Record<string, any>;
  if(workspace.exams===undefined)workspace.exams=[];
  if(workspace.examWindows===undefined)workspace.examWindows=[];
  if(Array.isArray(workspace.exams))workspace.exams.forEach(exam=>{
    if(!exam||typeof exam!=='object'||Array.isArray(exam)||exam.duration!==undefined)return;
    exam.duration=typeof exam.start==='string'&&typeof exam.end==='string'&&exam.start&&exam.end
      ?minutes(exam.end)-minutes(exam.start):120;
  });
  for (const key of ['hardConstraints','softConstraints'] as const) {
    if(workspace[key]===undefined)loose[key]=clone(planningRuleExamples[key]);
    if(Array.isArray(workspace[key]))loose[key].forEach((rule: FormRecord)=>{
      if(!rule||typeof rule!=='object')return;
      delete rule.source;
      if(key==='softConstraints'&&rule.importance===undefined)rule.importance=50;
    });
  }
  for(const key of ['standardRules','orderRules'] as const)if(Array.isArray(workspace[key]))loose[key].forEach((rule: FormRecord)=>{
    if(!rule||typeof rule!=='object')return;
    if(rule.enforcement===undefined)rule.enforcement='Hard';
    if(rule.importance===undefined)rule.importance=50;
  });
  if(Array.isArray(workspace.courses))loose.courses.forEach((course: FormRecord)=>{
    if(!course||typeof course!=='object')return;
    if(course.scheduleStatus===undefined)course.scheduleStatus='On';
    intakeFields.forEach(spec=>{
      if(course[spec.key]===undefined)course[spec.key]='';
    });
  });
  return workspace;
}
normalizePlanningData(data);
normalizePlanningData(window.EXAMPLE_DATA);

function validatePlanningRecord(record: FormRecord, key: string): string {
  if(key==='courses'&&record.plannedSections!==''&&record.plannedSections!==undefined&&record.plannedSections<1)return t('notice.sectionsAtLeastOne');
  if(['softConstraints','standardRules','orderRules'].includes(key)&&(!Number.isInteger(record.importance)||record.importance<0||record.importance>100))return t('notice.importanceBetween');
  return '';
}



// The Rules page (#rules) is drawn by React (frontend/src/rules). These are
// its models.




/** An academic block on the Rules page: a Different Time rule or a workbook block. */
export interface BlockRow {
  kind: 'standardRule' | 'workbookBlock'; index?: number; id: string; courses: string; policy: string;
  weight: number; options: {value: string, label: string}[]; status: string;
}

function setBlockPolicy(block: Pick<BlockRow, 'kind' | 'index' | 'id'>, value: string){
  checkpoint();
  if(block.kind==='standardRule'){
    const rule=data.standardRules[block.index!],before=rule.blockPolicy;
    if(value==='All-Pairs')delete rule.blockPolicy;else rule.blockPolicy=value as BlockPolicy;
    if(value==='Soft (Weighted)')rule.enforcement='Soft';
    else if(before==='Soft (Weighted)')rule.enforcement='Hard'; // choosing Soft is what had made it soft
  }else{
    data.modelInputs||={};data.modelInputs.course||={};
    const blockPolicies=data.modelInputs.course.blockPolicies||={};
    // Unset means the team rule (the solver's default); every other choice is stored explicitly.
    if(value===BLOCK_TEAM_RULE)delete blockPolicies[block.id];
    else blockPolicies[block.id]=value as BlockPolicy;
  }
  const saved=persist();render();
  if(saved)notify(block.kind==='standardRule'?t('notice.blockPolicyUpdatedQuoted', { id: block.id }):t('notice.blockPolicyUpdated', { id: block.id }));
}


const canonicalPair=(a: string, b: string): [string, string] =>
  a.localeCompare(b)<=0?[a,b]:[b,a];

function clashWeightsModel(){
  const activeCourses=data.courses.filter(courseIsEnabled).map(c=>c.code).sort((a,b)=>a.localeCompare(b));
  const rows: CourseClashWeight[]=[...(data.modelInputs?.course?.clashWeights||[])].sort((a,b)=>
    b.weight-a.weight||a.courseA.localeCompare(b.courseA)||a.courseB.localeCompare(b.courseB));
  return {activeCourses,rows};
}

function prefillClashWeights(): number {
  const enabled=data.courses.filter(courseIsEnabled);
  const enabledSet=new Set(enabled.map(c=>c.code));
  const scores=new Map<string, { courseA: string; courseB: string; weight: number; historicalCount?: number }>();
  const bump=(rawA: string, rawB: string, weight: number, historicalCount?: number)=>{
    if(!rawA||!rawB||rawA===rawB||!enabledSet.has(rawA)||!enabledSet.has(rawB))return;
    const [courseA,courseB]=canonicalPair(rawA,rawB);
    const key=`${courseA}\n${courseB}`;
    const prev=scores.get(key);
    const clamped=Math.max(0,Math.min(100,Math.round(weight)));
    if(!prev||clamped>prev.weight){
      scores.set(key,{courseA,courseB,weight:clamped,historicalCount:historicalCount??prev?.historicalCount});
    }
  };
  for(const row of data.modelInputs?.exam?.tables?.shared_students||[]){
    const n=Number(row.shared_students||0);
    if(n<=0)continue;
    const cA=String(row.exam_a||'').split('/')[0].trim();
    const cB=String(row.exam_b||'').split('/')[0].trim();
    // Scale shared student counts into 0–100 clash weights (100+ shared students => 100).
    bump(cA,cB,Math.min(100,Math.max(10,Math.round(n))),n);
  }
  const byBlock=new Map<string, string[]>();
  for(const row of data.modelInputs?.course?.tables?.academic_blocks||[]){
    const blk=String(row.block||''),crs=String(row.course||'');
    if(!byBlock.has(blk))byBlock.set(blk,[]);
    if(!byBlock.get(blk)!.includes(crs))byBlock.get(blk)!.push(crs);
  }
  for(const codes of byBlock.values()){
    for(let i=0;i<codes.length;i++)for(let j=i+1;j<codes.length;j++)bump(codes[i],codes[j],100);
  }
  for(let i=0;i<enabled.length;i++)for(let j=i+1;j<enabled.length;j++){
    const a=enabled[i],b=enabled[j];
    let overlap=0;
    for(const da of a.distributions||[])for(const db of b.distributions||[]){
      if(da.term===db.term&&da.department===db.department){
        overlap+=Math.min(Number(da.percentage||0),Number(db.percentage||0));
      }
    }
    if(overlap>0)bump(a.code,b.code,Math.min(100,Math.round(overlap)));
  }
  const existing=data.modelInputs?.course?.clashWeights||[];
  const merged=new Map<string, CourseClashWeight>();
  for(const item of existing)merged.set(`${item.courseA}\n${item.courseB}`,item);
  let added=0;
  for(const [key,item] of scores.entries()){
    if(!merged.has(key)){
      merged.set(key,{...item,source:'historical'});
      added++;
    }
  }
  if(!added){notify(t('notice.clashWeightsPrefilled', { n: 0 }));return 0;}
  checkpoint();
  data.modelInputs||={};data.modelInputs.course||={};
  data.modelInputs.course.clashWeights=[...merged.values()];
  const saved=persist();render();
  if(saved)notify(t('notice.clashWeightsPrefilled', { n: added }));
  return added;
}

function setClashWeight(rawA: string, rawB: string, value: string | number): boolean {
  const a=rawA.trim(),b=rawB.trim();
  if(!a||!b||a===b){notify(t('notice.invalidCoursePair'));return false;}
  const num=value===''?NaN:Number(value);
  if(!Number.isInteger(num)||num<0||num>100){notify(t('notice.importanceFrom'));return false;}
  const [courseA,courseB]=canonicalPair(a,b);
  checkpoint();
  data.modelInputs||={};data.modelInputs.course||={};
  const list=data.modelInputs.course.clashWeights||=[];
  const idx=list.findIndex(r=>r.courseA===courseA&&r.courseB===courseB);
  const entry: CourseClashWeight={courseA,courseB,weight:num,source:'manual',historicalCount:idx>=0?list[idx].historicalCount:undefined};
  if(idx>=0)list[idx]=entry;else list.push(entry);
  const saved=persist();render();
  if(saved)notify(t('notice.clashWeightSaved'));
  return true;
}

function removeClashWeight(rawA: string, rawB: string){
  const [courseA,courseB]=canonicalPair(rawA.trim(),rawB.trim());
  const list=data.modelInputs?.course?.clashWeights;
  if(!list?.length)return;
  const next=list.filter(r=>!(r.courseA===courseA&&r.courseB===courseB));
  if(next.length===list.length)return;
  checkpoint();
  data.modelInputs!.course!.clashWeights=next;
  const saved=persist();render();
  if(saved)notify(t('notice.clashWeightRemoved'));
}













export {
  planningRuleExamples, intakeFields, checkBlockCohortFeasibility, normalizePlanningData, validatePlanningRecord,
  setBlockPolicy, clashWeightsModel, prefillClashWeights, setClashWeight, removeClashWeight,
};
// For the modules that load earlier (late.ts).
expose({ checkBlockCohortFeasibility, normalizePlanningData, validatePlanningRecord });
