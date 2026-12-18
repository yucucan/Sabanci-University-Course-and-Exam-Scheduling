/* Faculty intake and constraint catalogue aligned with Sabancı University scheduling workflow and Project #467 MIP model. */
import { clone, courseIsEnabled, data, f, notify, persist, render, schemas, titles } from './app.ts';
import { BLOCK_TEAM_RULE, checkpoint, isScheduled, minutes, recordTableModel, workbookBlockPolicy } from './workspace.ts';
import { staffName, staffRole } from './staff.ts';
import type { BlockPolicy, Constraint, Course, Lab, Section, SoftConstraint, Workspace } from '../../../shared/workspace';
import type { FieldSpec, FormRecord } from './app.ts';
import type { CohortCheck } from './late.ts';
import { expose } from './expose.ts';

const planningRuleExamples: { hardConstraints: Constraint[]; softConstraints: SoftConstraint[] } = {
  hardConstraints: [
    {name:'Academic conflict blocks (Cross-faculty)', scope:'University-wide · related courses & same-term cohorts', requirement:'Prevent faculty-designated academic conflict blocks and same-department/term compulsory courses from overlapping, evaluated across all faculties simultaneously.'},
    {name:'Instructor hard unavailability', scope:'Teaching staff · unavailable calendar periods', requirement:'Never assign a teaching session to a time block marked Unavailable in the instructor, TA, or LA calendar. Record preferred hours separately from unavailability.'},
    {name:'Inter-building & inter-campus travel time', scope:'Consecutive instructor & cohort sessions', requirement:'Enforce minimum travel minutes between buildings and campuses for consecutive classes so instructors and students can reach the next location within the break.'},
    {name:'Classroom turnaround gap', scope:'All teaching spaces · consecutive classes', requirement:'Preserve each classroom’s minimum turnaround gap between sequential sessions before the next class begins.'},
    {name:'Common academic event blocks', scope:'University-wide · protected hours', requirement:'Protect university-wide common academic event periods from regular course placements across all faculties.'},
    {name:'Confirmed fixed faculty time blocks', scope:'Courses with mandatory fixed slots', requirement:'Lock confirmed mandatory faculty time blocks (sabit zaman talepleri) in Schedule review. Record ordinary time requests as preferences.'},
    {name:'Approved institutional teaching windows', scope:'All course sessions · 08:40–19:30 structure', requirement:'Assign sessions strictly within permitted institutional teaching days and time intervals (08:40–19:30 slots configured in General).'},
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
  {...f('credits','SU credit','number'), step:'any' as const},
  f('openStatus','Open status','select',['Not specified','Planned','Open','Closed']),
  f('doubleCodedCourse','Double coded course'),
  f('specialApproval','Special approval','select',['Not specified','Required','Not required']),
  {...f('weeklyHours','Total hrs/week','number'), step:'any' as const},
  f('capacity','Capacity','number'),
  f('plannedSections','Number of sections','number'),
  f('sectionCapacity','Capacity of section','number'),
  f('partOfTerm','Part of term'),
  f('notes','Course notes'),
  f('corequisites','Course corequisite relationship'),
  f('instructorRequest','Instructors (faculty request)'),
  f('classRequirements','Class requirements'),
  f('correctionStatus','Correction status','select',['Not specified','Pending review','Revision requested','Reviewed']),
  f('roomRequest','Room (faculty request)')
].map((spec): FieldSpec=>({...spec, optional:true, emptyLabel:'Not supplied'}));
schemas.courses[0].label='Course';
schemas.courses[1].label='Course title';
schemas.courses.find(spec=>spec.key==='patterns')!.label='Distribution of hours';
schemas.courses.push(...intakeFields);
schemas.courses.splice(2,0,{...f('scheduleStatus','In this semester’s schedule','select',['On','Off']),default:'On'});
for (const key of ['hardConstraints','softConstraints'] as const) {
  titles[key]=key==='hardConstraints'?'Hard constraints':'Soft constraints';
  schemas[key]=[f('name','Constraint name'),f('scope','Applies to'),f('requirement','Requirement / preference','textarea')];
  schemas[key].splice(2,0,{...f('staffEmails','Teaching staff','select','staffEmails'),multiple:true,optional:true});
  if(key==='softConstraints')schemas[key].push({...f('importance','Importance (0–100)','number'),max:100,default:50});
}
for(const key of ['standardRules','orderRules'] as const)schemas[key].push({...f('enforcement','Constraint strength','select',['Hard','Soft']),default:'Hard'},{...f('importance','Soft importance (0–100)','number'),max:100,default:50});
schemas.standardRules.push({...f('blockPolicy','Block overlap policy','select',['All-Pairs','Multi-Section Choice','Lectures Only']),optional:true,default:'All-Pairs',emptyLabel:'All-Pairs (default)'});

interface Interval { day: string; start: number; end: number }
function checkBlockCohortFeasibility(workspace: Workspace, tokens: string[]): CohortCheck {
  const tokenSet = new Set((tokens || []).map(t => String(t).trim()).filter(Boolean));
  const matchedCourses = (workspace.courses || []).filter(c =>
    courseIsEnabled(c) && (tokenSet.has(c.code) || c.sections.some(s => tokenSet.has(s.name)) || c.labs.some(l => tokenSet.has(l.name)))
  );
  const intervalsOf = (rec: Section | Lab): Interval[] => [rec, ...(rec.additionalMeetings || [])]
    .filter(isScheduled)
    .map(m => ({day: m.day!, start: minutes(m.start!), end: minutes(m.end!)}));
  const intervalsOverlap = (listA: Interval[], listB: Interval[]) =>
    listA.some(a => listB.some(b => a.day === b.day && a.start < b.end && b.start < a.end));

  const courseBundles: {code: string, bundles: {label: string, intervals: Interval[]}[]}[] = [];
  for (const c of matchedCourses) {
    const lecs = c.sections.filter(s => isScheduled(s) || (s.additionalMeetings || []).some(isScheduled));
    const labs = c.labs.filter(l => isScheduled(l) || (l.additionalMeetings || []).some(isScheduled));
    if (!lecs.length && !labs.length) continue;
    // Sections with identical meeting times are interchangeable for a student: keep one of each timing.
    const timing = (ints: Interval[]) => ints.map(i => i.day + i.start + '-' + i.end).sort().join('|');
    const distinct = <R extends Section | Lab>(records: R[]) => {
      const seen = new Set<string>();
      return records.filter(r => { const t = timing(intervalsOf(r)); if (seen.has(t)) return false; seen.add(t); return true; });
    };
    const bundles: {label: string, intervals: Interval[]}[] = [];
    if (lecs.length && labs.length) {
      // Every lecture timing gets its own share of lab options, so later lectures are never left out.
      const perLecture = Math.max(4, Math.floor(48 / Math.max(1, distinct(lecs).length)));
      const seen = new Set<string>();
      for (const lec of lecs) {
        const lecInts = intervalsOf(lec);
        const compatLabs = distinct(labs.filter(l => (!l.linkedSection || l.linkedSection === lec.name) && !intervalsOverlap(lecInts, intervalsOf(l))));
        let taken = 0;
        for (const lab of compatLabs) {
          const ints = [...lecInts, ...intervalsOf(lab)];
          const t = timing(ints);
          if (seen.has(t)) continue;
          seen.add(t);
          bundles.push({label: `${lec.name}+${lab.name}`, intervals: ints});
          if (++taken >= perLecture) break;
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
  const exampleByCode=new Map<string, FormRecord>((window.EXAMPLE_DATA?.courses||[]).map(c=>[c.code,c]));
  if(Array.isArray(workspace.courses))loose.courses.forEach((course: FormRecord)=>{
    if(!course||typeof course!=='object')return;
    if(course.scheduleStatus===undefined)course.scheduleStatus='On';
    const ref=exampleByCode.get(course.code);
    intakeFields.forEach(spec=>{
      if(course[spec.key]===undefined)course[spec.key]=ref?.[spec.key]??'';
    });
  });
  return workspace;
}
normalizePlanningData(data);
normalizePlanningData(window.EXAMPLE_DATA);

function validatePlanningRecord(record: FormRecord, key: string): string {
  if(key==='courses'&&record.plannedSections!==''&&record.plannedSections!==undefined&&record.plannedSections<1)return 'Number of sections must be at least 1, or left blank until confirmed.';
  if(['softConstraints','standardRules','orderRules'].includes(key)&&(!Number.isInteger(record.importance)||record.importance<0||record.importance>100))return 'Importance must be a whole number between 0 and 100.';
  return '';
}

const planningStages: [string, string, string][]=[
  ['Catalog preparation','Scheduling office + faculties','Share the term course opening, closing, and modification calendar; finalize new catalog entries and course updates.'],
  ['Faculty intake (Spreadsheet #2)','Faculties → internal collection system','Collect course titles, section counts, weekly hour patterns (2+2, 3+1), instructors, double codes, capacities, Class Reqs, and room requests; gather instructor time preferences.'],
  ['Inventory & constraint setup (Spreadsheet #1)','Scheduling office','Load university time structure (08:40–19:30), classroom capacities & attributes, turnaround gaps, inter-building travel matrices, academic conflict blocks, and fixed blocks.'],
  ['Placement and checks','Scheduling office','Review candidate time and room placements. Compare booked capacity and check remaining issues before applying changes.'],
  ['Faculty review (~2 weeks)','Faculties + teaching staff','Share the timetable for the two-week faculty review window. Check requested changes and review their impact on other courses.'],
  ['Publication & post-registration room fit','Scheduling office + faculties','Publish to students. Freeze meeting times during Registration and Add/Drop; review room assignments if actual enrollments shift capacity needs.']
];

// The Rules page (#rules) is drawn by React (frontend/src/rules). These are
// its models.

// Constraint order: by name or importance (missing last), -desc for descending, then by name.
function compareConstraints(a: { name?: string; importance?: number | '' }, b: { name?: string; importance?: number | '' }, sort: string): number {
  const descending=sort.endsWith('-desc'),key=sort.replace('-desc','');
  const byName=String(a.name||'').localeCompare(String(b.name||''),'en',{numeric:true,sensitivity:'base'});
  let result=byName;
  if(key==='importance'){
    const emptyA=a.importance===''||a.importance===undefined,emptyB=b.importance===''||b.importance===undefined;
    if(emptyA!==emptyB)return emptyA?1:-1;
    result=Number(a.importance||0)-Number(b.importance||0);
  }
  return result*(descending?-1:1)||byName;
}
// One group of constraints (hardConstraints or softConstraints) as cards, in `sort` order
// (the Rules page's order: 'default' lists hard ones by name and soft ones by importance, highest first).
function constraintGroupModel(key: 'hardConstraints' | 'softConstraints', sort='default'){
  const groupSort=sort==='default'?(key==='softConstraints'?'importance-desc':'name'):sort;
  const rules=(data[key] as (Constraint & {importance?: number})[]).map((rule,index)=>({
    index,name:rule.name,scope:rule.scope,requirement:rule.requirement,importance:rule.importance,
    staff:Array.isArray(rule.staffEmails)?data.instructors.flatMap((person,personIndex)=>rule.staffEmails!.includes(person.email)?[{index:personIndex,name:staffName(person),role:staffRole(person)}]:[]):[]
  }));
  return {key,title:titles[key],hard:key==='hardConstraints',count:rules.length,rules:rules.sort((a,b)=>compareConstraints(a,b,groupSort))};
}

/** An academic block on the Rules page: a Different Time rule or a workbook block. */
export interface BlockRow {
  kind: 'standardRule' | 'workbookBlock'; index?: number; id: string; courses: string; policy: string;
  options: {value: string, label: string}[]; status: string;
}
// Academic blocks (Different Time standard rules and the workbook's blocks) with their overlap
// policies and synthetic cohort checks, and the courses whose staff policies can be set in batch.
function blockPolicyModel(){
  const policyOpts=['All-Pairs','Multi-Section Choice','Lectures Only'];
  const status=(check: CohortCheck)=>check.coursesChecked.length<=1
    ?`Single scheduled course (${check.coursesChecked[0]||'none scheduled'})`
    :check.feasible
      ?`Feasible (${check.validPathsCount>=25?'25+':check.validPathsCount} conflict-free cohort path${check.validPathsCount===1?'':'s'})`
      :`Infeasible${check.bottleneckCourses.length?' · bottleneck: '+check.bottleneckCourses.join(', '):''}`;
  const blocks: BlockRow[]=[];
  (data.standardRules||[]).forEach((rule,index)=>{
    if(rule.type!=='Different Time')return;
    const tokens=rule.elements.split(',').map(v=>v.trim()).filter(Boolean);
    blocks.push({kind:'standardRule',index,id:rule.name,courses:tokens.join(', '),policy:rule.blockPolicy||'All-Pairs',
      options:policyOpts.map(value=>({value,label:value==='All-Pairs'?'All-Pairs (default)':value})),status:status(checkBlockCohortFeasibility(data,tokens))});
  });
  const academicBlocks=data.modelInputs?.course?.tables?.academic_blocks;
  if(academicBlocks?.length){
    const byBlock=new Map<string, string[]>();
    for(const row of academicBlocks){
      const block=String(row.block),course=String(row.course);
      if(!byBlock.has(block))byBlock.set(block,[]);
      if(!byBlock.get(block)!.includes(course))byBlock.get(block)!.push(course);
    }
    for(const [blockId,codes] of byBlock.entries())blocks.push({kind:'workbookBlock',id:blockId,courses:codes.join(', '),policy:workbookBlockPolicy(blockId),
      options:[BLOCK_TEAM_RULE,...policyOpts].map(value=>({value,label:value===BLOCK_TEAM_RULE?'Team rule (default)':value})),status:status(checkBlockCohortFeasibility(data,codes))});
  }
  const policies=(list: (Section | Lab)[])=>[...new Set(list.map(s=>s.staffPolicy||'Check Conflicts'))].join(', ')||'—';
  const courses=data.courses.map((c,index)=>({c,index})).filter(({c})=>courseIsEnabled(c)&&(c.sections.length>1||c.labs.length>0))
    .map(({c,index})=>({index,code:c.code,sections:c.sections.length,sectionPolicies:policies(c.sections),labs:c.labs.length,labPolicies:policies(c.labs)}));
  return {blocks,courses};
}
function setBlockPolicy(block: Pick<BlockRow, 'kind' | 'index' | 'id'>, value: string){
  checkpoint();
  if(block.kind==='standardRule'){
    const rule=data.standardRules[block.index!];
    if(value==='All-Pairs')delete rule.blockPolicy;else rule.blockPolicy=value as BlockPolicy;
  }else{
    data.modelInputs||={};data.modelInputs.course||={};
    const blockPolicies=data.modelInputs.course.blockPolicies||={};
    // Unset means the team rule (the solver's default); every other choice is stored explicitly.
    if(value===BLOCK_TEAM_RULE)delete blockPolicies[block.id];
    else blockPolicies[block.id]=value as BlockPolicy;
  }
  const saved=persist();render();
  if(saved)notify(block.kind==='standardRule'?`Updated block policy for "${block.id}".`:`Updated block policy for ${block.id}.`);
}
// Batch staff conflict policies for one course: labs-coordinator, lecs-team or reset.
function setCourseStaffPolicies(index: number, mode: string){
  const course=data.courses[index];if(!course)return;
  checkpoint();
  if(mode==='labs-coordinator')course.labs.forEach(l=>{l.staffPolicy='Coordinator Only';});
  else if(mode==='lecs-team')course.sections.forEach(s=>{s.staffPolicy='Team-Taught Pool';});
  else{course.sections.forEach(s=>{delete s.staffPolicy;});course.labs.forEach(l=>{delete l.staffPolicy;});}
  const saved=persist();render();
  if(saved)notify(`Updated staff conflict policies for ${course.code}.`);
}

// A course relationship table (standardRules or orderRules), with each rule's Hard/Soft strength.
function relationshipTableModel(key: 'standardRules' | 'orderRules', query='', sort=''){
  const table=recordTableModel(key,{query,sort});
  return {...table,rows:table.rows.map(row=>({...row,enforcement:data[key][row.index].enforcement}))};
}

// Hard ⇄ Soft for a constraint: it moves to the other group (keeping its importance, 50 if none).
// Refused when the other group has a constraint of the same name. Returns the new index, or -1.
function moveConstraint(key: 'hardConstraints' | 'softConstraints', index: number){
  const record: Constraint & {importance?: number}=data[key]?.[index],target=key==='hardConstraints'?'softConstraints':'hardConstraints';
  if(!record)return -1;
  if(data[target].some((rule: Constraint)=>rule.name===record.name)){notify('A constraint with this name already exists in the other group. Rename it first.');return -1;}
  checkpoint();data[key].splice(index,1);data[target].push({...record,importance:record.importance??50});
  const saved=persist();render();
  if(saved)notify('Constraint strength changed. Undo restores the previous setting.');
  return data[target].length-1;
}
// A soft constraint's importance: a whole number from 0 to 100. Returns false when refused.
function setConstraintImportance(index: number, value: string | number){
  const rule=data.softConstraints[index];if(!rule)return false;
  const number=value===''?NaN:Number(value);
  if(!Number.isInteger(number)||number<0||number>100){notify('Importance must be a whole number from 0 to 100.');return false;}
  if(number===rule.importance)return true;
  checkpoint();rule.importance=number;const saved=persist();render();if(saved)notify('Importance saved');
  return true;
}
// A course relationship's Hard/Soft strength.
function toggleRelationshipStrength(key: 'standardRules' | 'orderRules', index: number){
  const record=data[key]?.[index];if(!record)return;
  checkpoint();record.enforcement=record.enforcement==='Hard'?'Soft':'Hard';
  const saved=persist();render();if(saved)notify('Constraint strength changed. Undo restores the previous setting.');
}

const intakeColumns: [string, (course: Course) => unknown][]=[
  ['Course',c=>c.code],['Course title',c=>c.name],['SU credit',c=>c.credits],['Open status',c=>c.openStatus],
  ['Double coded course',c=>c.doubleCodedCourse],['Special approval',c=>c.specialApproval],['Total hrs/week',c=>c.weeklyHours],
  ['Dist. of hours',c=>c.patterns],['Capacity',c=>c.capacity],['Number of sections',c=>c.plannedSections],
  ['Capacity of section',c=>c.sectionCapacity],['Part of term',c=>c.partOfTerm],['Course notes',c=>c.notes],
  ['Course coreq. rel.',c=>c.corequisites],['Instructors',c=>c.instructorRequest],['Class reqs',c=>c.classRequirements],
  ['Correction status',c=>c.correctionStatus],['Room',c=>c.roomRequest],['In schedule',c=>c.scheduleStatus||'On']
];
// The faculty intake register under the Courses list: one row per course, in catalogue order.
function intakeRegisterModel(indices=data.courses.map((_,index)=>index)){
  return {columns:intakeColumns.map(([label])=>label),rows:indices.map(index=>({index,cells:intakeColumns.map(([,value])=>{
    const cell=value(data.courses[index]);return cell===undefined?'':String(cell);})}))};
}



export { planningRuleExamples, intakeFields, checkBlockCohortFeasibility, normalizePlanningData, validatePlanningRecord, planningStages, compareConstraints, constraintGroupModel, blockPolicyModel, setBlockPolicy, setCourseStaffPolicies, relationshipTableModel, moveConstraint, setConstraintImportance, toggleRelationshipStrength, intakeColumns, intakeRegisterModel };
// For the scripts and checks that still read these as globals.
expose({ planningRuleExamples, intakeFields, checkBlockCohortFeasibility, normalizePlanningData, validatePlanningRecord, planningStages, compareConstraints, constraintGroupModel, blockPolicyModel, setBlockPolicy, setCourseStaffPolicies, relationshipTableModel, moveConstraint, setConstraintImportance, toggleRelationshipStrength, intakeColumns, intakeRegisterModel });
