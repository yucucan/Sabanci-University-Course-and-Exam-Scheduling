import { data, days } from './app.ts';
import { attendsLecture, BLOCK_TEAM_RULE, blockPairConflict, blockRows, calendarsMeet, coursesInGroup, isScheduled, lecturesOutOfReach, minTravelMinutes, minutes, sessionCodes, sessionRecord, teachingBlockCount, usesFortyBlocks, workbookBlockPolicy } from './workspace.ts';
import { sessionKey } from './occupancy.ts';
import { givenTogether, leadConflictsChecked, leadPairConflictsChecked, mostHours, sessionStaff, sharedStaff, teachingOn } from './staff.ts';
import { checkBlockCohortFeasibility } from './planning.ts';
import type { Classroom, Course, Instructor } from '../../../shared/workspace';
import { type Issue } from '../issues.ts';
import { breakMinutes, dayInWeek } from './university.ts';
import { t, tDay, tOption } from '../i18n.ts';

import type { Session } from './workspace.ts';


/** Every time of the week that a class can have: so many teaching hours in a row (as in rule C2), or as long as one that keeps to no hours. */
function configuredBlocks(length: { hours: number } | { minutes: number }) {
  const blocks: {day: string, start: string, end: string}[] = [];
  const standard = usesFortyBlocks();
  for (const day of days) {
    const slots = data.timeStructure.filter(s => s.day === day && (!standard || teachingBlockCount(s.start,s.end)===1)).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 0; i < slots.length; i++) {
      for (let j = i; j < slots.length; j++) {
        if (j > i && minutes(slots[j].start) - minutes(slots[j - 1].end) > breakMinutes()) break;
        const more = 'hours' in length ? length.hours - (j - i + 1) : length.minutes - (minutes(slots[j].end) - minutes(slots[i].start));
        if (more === 0) blocks.push({day:day.toUpperCase(), start:slots[i].start, end:slots[j].end});
        if (more <= 0) break;
      }
    }
  }
  return blocks;
}

/** A session's fields that say how long its meetings are. */
type PatternFields = Pick<Session, 'kind' | 'pattern' | 'courseIndex' | 'blocks'>;
/** The hours of each meeting, from the pattern of the class or its course. */
function unplacedPatternParts(session: PatternFields): number[] {
  const pattern=session.kind==='Lab'?session.pattern:(session.pattern||data.courses[session.courseIndex]?.patterns);
  for(const alternative of String(pattern||'').split(',')){
    const parts=alternative.trim().split('+');
    if(parts.every(part=>/^\d$/.test(part.trim()))){
      const nums=parts.map(Number).filter(Boolean);
      if(nums.length)return nums;
    }
  }
  return [2];
}

/** The length of a meeting, placed or not. */
function meetingLength(session: PatternFields & { day?: string; start?: string; end?: string }): { hours: number } | { minutes: number } {
  if (isScheduled(session)) {
    const hours = teachingBlockCount(session.start, session.end);
    return hours ? { hours } : { minutes: minutes(session.end!) - minutes(session.start!) };
  }
  return { hours: session.blocks && Number.isInteger(session.blocks) && session.blocks >= 1 ? session.blocks : unplacedPatternParts(session)[0] };
}

// That a group has no combination left is one fault, whichever of its courses the text blames.
const issueIdentity = (issue: Issue): string => JSON.stringify(issue.title.startsWith('Academic block cohort infeasibility') ? issue.title
  : [issue.courseIndex, issue.title, issue.description, issue.text?.params.day]);
/** The hard conflicts that were not there before. Two that read the same are two: one more of them is new. */
export function addedErrors(before: Issue[], after: Issue[]): Issue[] {
  const known = new Map<string, number>();
  const hard = (list: Issue[]) => list.filter((i) => i.severity === 'error');
  for (const i of hard(before)) known.set(issueIdentity(i), (known.get(issueIdentity(i)) || 0) + 1);
  return hard(after).filter((i) => {
    const left = known.get(issueIdentity(i)) || 0;
    known.set(issueIdentity(i), left - 1);
    return left <= 0;
  });
}

/** A placed session with its minutes, cohorts and academic blocks worked out once. */
type IndexedSession = Session & { key: string; startMin: number; endMin: number; cohorts: string[]; blocks: Set<string> };
/** The academic blocks a section belongs to through any of its codes. */
const blocksOf = (s: Session, blocksByCourse: Map<string, Set<string>>): Set<string> =>
  new Set(sessionCodes(s).flatMap(code => [...(blocksByCourse.get(code) || [])]));
/** Someone who assists one of two overlapping sessions and teaches or assists the other; '' when nobody does. */
function sharedAssistant(a: Session, b: Session, leads: Map<string, { email: string }>): string {
  const assistants = (s: Session) => [s.teachingAssistant, s.learningAssistant].filter(Boolean) as string[];
  const team = (s: Session) => [...assistants(s), ...(leadConflictsChecked(s) ? [leads.get(s.instructor || '')?.email || ''] : [])];
  return assistants(a).find(email => team(b).includes(email)) || assistants(b).find(email => team(a).includes(email)) || '';
}
function buildFastPlacementIndex(sessions: Session[]) {
  const scheduled = sessions.filter(isScheduled);
  const byDay = new Map<string, IndexedSession[]>();
  const roomByCode = new Map(data.classrooms.map(r => [r.code, r]));
  const instructorByName = new Map(data.instructors.map(p => [p.name + ' ' + p.surname, p]));
  // Groups of courses taken together can be switched off on the Rules page.
  const together = (data.modelInputs?.rules as { together?: boolean } | undefined)?.together !== false;
  const cohortsByCourse = data.courses.map(c =>
    (together && c.distributions || []).filter(d => d.percentage >= 50).map(d => `${d.department}:${d.term}`)
  );
  const blocksByCourse = new Map<string, Set<string>>(), coursesByBlock = new Map<string, Set<string>>();
  for (const { block, course } of together ? blockRows() : []) {
    coursesByBlock.set(block, (coursesByBlock.get(block) || new Set()).add(course));
    if (!blocksByCourse.has(course)) blocksByCourse.set(course, new Set());
    blocksByCourse.get(course)!.add(block);
  }
  for (const s of scheduled) {
    if (!byDay.has(s.day)) byDay.set(s.day, []);
    byDay.get(s.day)!.push({
      ...s,
      key: sessionKey(s),
      startMin: minutes(s.start),
      endMin: minutes(s.end),
      cohorts: cohortsByCourse[s.courseIndex] || [],
      blocks: blocksOf(s, blocksByCourse)
    } as IndexedSession);
  }
  const lectures = scheduled.filter(s => s.kind === 'Section');
  const lecturesByBlock = new Map([...coursesByBlock].map(([block, courses]) => [block, coursesInGroup(courses, lectures)]));
  const teaching = new Map<Instructor, Session[]>();
  for (const s of scheduled) for (const person of sessionStaff(s)) teaching.set(person, [...(teaching.get(person) || []), s]);
  const hardStdRules = (data.standardRules || [])
    .filter(r => r.enforcement !== 'Soft' && (together || r.type !== 'Different Time'))
    .map(r => ({...r, tokens: r.elements.split(',').map(v => v.trim()).filter(Boolean)}));
  const hardOrdRules = (data.orderRules || [])
    .filter(r => r.enforcement !== 'Soft')
    .map(r => ({
      ...r,
      beforeTokens: r.before.split(',').map(v => v.trim()).filter(Boolean),
      afterTokens: r.after.split(',').map(v => v.trim()).filter(Boolean)
    }));
  const dayOrder = new Map(days.map((d) => [d.toUpperCase(), dayInWeek(d)]));
  return {scheduled: scheduled as IndexedSession[], byDay, roomByCode, instructorByName, cohortsByCourse, blocksByCourse, coursesByBlock, lecturesByBlock, teaching, hardStdRules, hardOrdRules, dayOrder};
}

type PlacementIndex = ReturnType<typeof buildFastPlacementIndex>;
function probeSessionSlotFast(s: Session, slot: {day: string, start: string, end: string}, availRooms: Classroom[], idx: PlacementIndex): {freeRooms: Classroom[], rule: string, detail: string} {
  const selfKey = sessionKey(s);
  const startMin = minutes(slot.start), endMin = minutes(slot.end);
  const here = {...s, ...slot};
  const sameDay = (idx.byDay.get(slot.day) || []).filter(o => o.key !== selfKey && calendarsMeet(here, o));
  const selfCohorts = idx.cohortsByCourse[s.courseIndex] || [];
  const selfBlocks = blocksOf(s, idx.blocksByCourse);

  for (const o of sameDay) {
    if (startMin < o.endMin && o.startMin < endMin) {
      if (s.instructor && o.instructor === s.instructor && leadPairConflictsChecked(s, o)) {
        return {freeRooms: [], rule: 'Instructor overlap', detail: t('notice.evOverlapFor', { a: s.name, b: o.name, person: s.instructor || '' })};
      }
      const shared = givenTogether(s, o) ? '' : sharedAssistant(s, o, idx.instructorByName);
      if (shared) {
        return {freeRooms: [], rule: 'Teaching staff overlap', detail: t('notice.evOverlapFor', { a: s.name, b: o.name, person: shared })};
      }
      if (attendsLecture(s, o) || attendsLecture(o, s)) {
        return {freeRooms: [], rule: 'Linked lecture overlap', detail: t('notice.evOverlapOn', { a: s.name, b: o.name, day: tDay(slot.day) })};
      }
      for (const blk of selfBlocks) {
        if (o.blocks.has(blk)) {
          if (!blockPairConflict(workbookBlockPolicy(blk), s, o)) continue;
          return {freeRooms: [], rule: `Academic block violation: ${blk}`, detail: t('notice.evOverlapsIn', { a: s.name, b: o.name, block: blk })};
        }
      }
      if (o.courseIndex !== s.courseIndex) {
        if (selfCohorts.length && selfCohorts.some(ch => o.cohorts.includes(ch))) {
          return {freeRooms: [], rule: 'Student cohort clash (same department & term)', detail: t('notice.evOverlapsOn', { a: s.name, b: o.name, day: tDay(slot.day) })};
        }
      }
    }
  }

  for (const rule of idx.hardStdRules) {
    if (!rule.tokens.includes(s.course) && !rule.tokens.includes(s.name)) continue;
    const bp = rule.blockPolicy || 'All-Pairs';
    for (const o of idx.scheduled) {
      if (o.key === selfKey || !calendarsMeet(here, o)) continue;
      if (!rule.tokens.some(t => (t === s.course || t === s.name) && rule.tokens.some(ot => ot !== t && (ot === o.course || ot === o.name)))) continue;
      if (rule.type === 'Different Time' && (bp === 'Off' || bp === 'Soft (Weighted)')) continue;
      if (rule.type === 'Different Time' && bp === 'Lectures Only' && (s.kind !== 'Section' || o.kind !== 'Section')) continue;
      if (rule.type === 'Different Time' && bp === 'Multi-Section Choice') continue;
      const ov = slot.day === o.day && startMin < minutes(o.end) && minutes(o.start) < endMin;
      if (
        (rule.type === 'Same Time' && (slot.day !== o.day || slot.start !== o.start)) ||
        (rule.type === 'Same Day' && slot.day !== o.day) ||
        (rule.type === 'Different Day' && slot.day === o.day) ||
        (rule.type === 'Different Time' && ov)
      ) {
        return {freeRooms: [], rule: `Rule violation: ${rule.name}`, detail: t('notice.evConflictsWith', { a: s.name, b: o.name, type: tOption(rule.type) })};
      }
    }
  }

  const slotDayIdx = idx.dayOrder.get(slot.day) ?? 0;
  for (const rule of idx.hardOrdRules) {
    const isBefore = rule.beforeTokens.includes(s.course) || rule.beforeTokens.includes(s.name);
    const isAfter = rule.afterTokens.includes(s.course) || rule.afterTokens.includes(s.name);
    if (!isBefore && !isAfter) continue;
    for (const o of idx.scheduled) {
      if (o.key === selfKey || !calendarsMeet(here, o)) continue;
      const oDayIdx = idx.dayOrder.get(o.day) ?? 0;
      if (isBefore && (rule.afterTokens.includes(o.course) || rule.afterTokens.includes(o.name))) {
        if (slotDayIdx > oDayIdx || (slotDayIdx === oDayIdx && endMin > minutes(o.start))) {
          return {freeRooms: [], rule: `Sequence rule violation: ${rule.name}`, detail: t('notice.evFinishBefore', { a: s.name, b: o.name })};
        }
      }
      if (isAfter && (rule.beforeTokens.includes(o.course) || rule.beforeTokens.includes(o.name))) {
        if (oDayIdx > slotDayIdx || (oDayIdx === slotDayIdx && minutes(o.end) > startMin)) {
          return {freeRooms: [], rule: `Sequence rule violation: ${rule.name}`, detail: t('notice.evFinishBefore', { a: o.name, b: s.name })};
        }
      }
    }
  }

  const others = idx.scheduled.filter(o => o.key !== selfKey);
  if ((data.modelInputs?.rules as { unavailability?: boolean } | undefined)?.unavailability !== false) for (const person of sessionStaff(s)) {
    const today = teachingOn(person, [...(idx.teaching.get(person) || []).filter(o => sessionKey(o) !== selfKey), here], slot.day);
    if (mostHours(today) > person.max) return {freeRooms: [], rule: 'Daily teaching limit exceeded', detail: ''};
  }
  // Rules about a choice of lectures: none may become impossible that is possible without this class.
  if (s.kind === 'Section') for (const [block, courses] of idx.coursesByBlock) {
    if (![BLOCK_TEAM_RULE, 'Multi-Section Choice'].includes(workbookBlockPolicy(block))) continue;
    const inside = idx.lecturesByBlock.get(block)!;
    if (!inside.has(s.course) && !coursesInGroup(courses, [here]).size) continue;
    const pool = others.filter(o => o.kind === 'Section' && (inside.has(o.course) || o.course === s.course)), known = lecturesOutOfReach(courses, pool).map(f => f.multi + '|' + f.single);
    if (lecturesOutOfReach(courses, [...pool, here]).some(f => !known.includes(f.multi + '|' + f.single))) return {freeRooms: [], rule: `Academic block violation: ${block}`, detail: ''};
  }
  for (const rule of idx.hardStdRules) {
    if (rule.type !== 'Different Time' || rule.blockPolicy !== 'Multi-Section Choice' || !rule.tokens.includes(s.course) && !rule.tokens.includes(s.name)) continue;
    const small = {...data, courses: data.courses.map((c, i) => (i === s.courseIndex ? structuredClone(c) : c))};
    Object.assign(sessionRecord(small, s), slot);
    if (!checkBlockCohortFeasibility(small, rule.tokens).feasible && checkBlockCohortFeasibility(data, rule.tokens).feasible) return {freeRooms: [], rule: `Academic block cohort infeasibility: ${rule.name}`, detail: ''};
  }

  const freeRooms: Classroom[] = [];
  let firstRoomRule = '', firstRoomDetail = '';
  for (const rm of availRooms) {
    let blocked = false;
    for (const o of sameDay) {
      if (o.classroom === rm.code) {
        if (startMin < o.endMin && o.startMin < endMin) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Classroom overlap'; firstRoomDetail = `${rm.code} occupied by ${o.name}.`; }
          break;
        }
        const gapMin = endMin <= o.startMin ? o.startMin - endMin : startMin - o.endMin;
        if (gapMin < (rm.gap || 0)) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Classroom turnaround gap violation'; firstRoomDetail = `${rm.code} needs ${rm.gap} min gap with ${o.name}.`; }
          break;
        }
      }
      if (!(startMin < o.endMin && o.startMin < endMin)) {
        const oRoom = idx.roomByCode.get(o.classroom || '');
        const travelReq = minTravelMinutes(rm, oRoom);
        const gapMin = endMin <= o.startMin ? o.startMin - endMin : startMin - o.endMin;
        const person = travelReq > 0 && gapMin < travelReq && sharedStaff(s, o)[0];
        if (person) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Unreachable consecutive buildings (travel time)'; firstRoomDetail = `${person} needs ${travelReq} min travel to/from ${o.name}.`; }
          break;
        }
      }
    }
    if (!blocked) freeRooms.push(rm);
  }
  return {freeRooms, rule: firstRoomRule || 'Competing placement', detail: firstRoomDetail || t('notice.allRoomsOccupied')};
}

// Room type a session needs. A lab keeps the type of its current room; an unplaced lab
// takes the type used by the other labs of the same course, so it is not moved into a
// lecture room just because its room was cleared.
function sessionRoomRequirement(kind: Session['kind'], record: {classroom?: string} | null | undefined, course: Course | null | undefined, classrooms: Classroom[] = data.classrooms): string | undefined {
  if (kind !== 'Lab') return course?.classRequirements;
  const typeOf = (code: string | undefined) => code ? classrooms.find(r => r.code === code)?.type : undefined;
  const own = typeOf(record?.classroom);
  if (own) return own;
  for (const lab of course?.labs || []) {
    const t = typeOf(lab.classroom) || (lab.additionalMeetings || []).map(m => typeOf(m.classroom)).find(Boolean);
    if (t) return t;
  }
  return '';
}

export {
  configuredBlocks, unplacedPatternParts, meetingLength, buildFastPlacementIndex,
  probeSessionSlotFast, sessionRoomRequirement,
};

