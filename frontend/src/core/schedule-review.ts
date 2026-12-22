import { STORAGE_KEY, clone, courseIsEnabled, data, days, main, notify, persist, render, setData } from './app.ts';
import { allSessions, attendsLecture, blockPairConflict, calendarsMeet, checkpoint, isScheduled, minTravelMinutes, minutes, sessionCodes, sessionLabel, sessionRecord, sessionType, teachingBlockCount, unavailableHours, usesSabanciBlocks, workbookBlockPolicy } from './workspace.ts';
import { overlaps, roomWindow, scheduledSessions, sessionKey } from './occupancy.ts';
import { leadConflictsChecked, leadPairConflictsChecked, scheduleIssues } from './staff.ts';
import type { Classroom, Course, Lab, Section, Workspace } from '../../../shared/workspace';
import { issueDescription, issueTitle, type Issue } from '../IssueCard.tsx';
import { english, t, tDay, tOption, type MessageKey } from '../i18n.ts';

// A row's way to fit: in English, which the recommendations below match on, and as a key and values
// for drawing it in the current language.
const way = (key: MessageKey, params: Record<string, string | number> = {}) => ({ wayToFit: english(key, params), wayText: { key, params } });
import type { FormRecord } from './app.ts';
import type { Session, Timed } from './workspace.ts';
import { expose } from './expose.ts';
import { later } from './late.ts';

/** The measures Schedule review compares before and after (computeScheduleMetrics, proposal.ts). */
export type ScheduleMetrics = ReturnType<typeof later.computeScheduleMetrics>;
/** Which rules a candidate schedule may bend (Schedule review's relaxation options). */
export type RelaxFlag = keyof typeof RELAX_OPTION_LABELS;
export type Relax = Partial<Record<RelaxFlag, boolean>>;
/** Where and when a meeting is held. */
interface Placement { day?: string; start?: string; end?: string; classroom?: string }
/** One session a candidate moves, places or leaves unplaced. */
export interface ScheduleChange { name: string; course: string; changeType: string; before: string; after: string; reason: string }
/** A rule a candidate needed to bend, and where. */
export interface ConstraintChange { constraint: string; change: string; scope: string }
export type Disruption = ReturnType<typeof buildScheduleReview>['disruption'];
/** A candidate schedule; the fit-all search also records how it ranked. */
export type ScheduleReview = ReturnType<typeof buildScheduleReview> & { _score?: number[]; fitAllMode?: boolean };
/** The last applied candidate, kept to compare before and after. */
export interface ScheduleComparison { before: ScheduleMetrics; after: ScheduleMetrics; changes: ScheduleChange[]; disruption: Disruption; appliedAt: string }

const scheduleComparisonKey = STORAGE_KEY + '-schedule-comparison-v1';
let scheduleReview: ScheduleReview | null = null;
let scheduleComparison: ScheduleComparison | null = null;
try { scheduleComparison = JSON.parse(localStorage.getItem(scheduleComparisonKey) as string); } catch (_) {}

/** Runs `inspect` with `workspace` as the data, then puts the data back. */
function inspectWorkspace<T>(workspace: Workspace, inspect: () => T): T {
  const current = data;
  setData(workspace);
  try { return inspect(); } finally { setData(current); }
}

function placement(session: Placement): Placement {
  const {day, start, end, classroom} = session;
  return {day, start, end, classroom};
}

function placementText(session: Placement): string {
  const time = isScheduled(session) ? `${session.day} ${session.start}–${session.end}` : 'Unscheduled';
  return `${time} · ${session.classroom || t('common.noRoom')}`;
}

function configuredBlocks(duration: number) {
  const blocks: {day: string, start: string, end: string}[] = [];
  const standard = usesSabanciBlocks();
  for (const day of days) {
    const slots = data.timeStructure.filter(s => s.day === day && (!standard || teachingBlockCount(s.start,s.end)===1)).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 0; i < slots.length; i++) {
      for (let j = i; j < Math.min(slots.length,i+3); j++) {
        if (j > i && minutes(slots[j].start) - minutes(slots[j - 1].end) !== 10) break;
        const span = minutes(slots[j].end) - minutes(slots[i].start);
        if (span === duration) blocks.push({day:day.toUpperCase(), start:slots[i].start, end:slots[j].end});
        if (span >= duration) break;
      }
    }
  }
  return blocks;
}

/** A session's fields that say how long its meetings are. */
type PatternFields = Pick<Session, 'kind' | 'pattern' | 'courseIndex' | 'blocks'>;
function unplacedPatternParts(session: PatternFields): number[] {
  const pattern=session.kind==='Lab'?session.pattern:(session.pattern||data.courses[session.courseIndex]?.patterns);
  for(const alternative of String(pattern||'').split(',')){
    const parts=alternative.trim().split('+');
    if(parts.every(part=>/^[0-3]$/.test(part.trim()))){
      const nums=parts.map(Number).filter(Boolean);
      if(nums.length)return nums.map(n=>n*60-10);
    }
  }
  return [110];
}

function unplacedMeetingDuration(session: PatternFields): number {
  if (session.blocks && Number.isInteger(session.blocks) && session.blocks >= 1 && session.blocks <= 3) {
    return session.blocks * 60 - 10;
  }
  return unplacedPatternParts(session)[0] || 110;
}

function issueIdentity(issue: Issue): string {
  return JSON.stringify([issue.courseIndex, issue.title, issue.description]);
}

const RELAXABLE_TITLES = {
  softRulesAndCohorts: ['Academic block violation:', 'Rule violation:', 'Sequence rule violation:', 'Student cohort clash', 'Linked lecture overlap'],
  relaxTravelAndGap: ['Unreachable consecutive buildings', 'Classroom turnaround gap violation'],
  allowRoomOverflow: ['Room capacity overflow'],
  ignoreUnavailability: ['Classroom unavailable', 'Instructor unavailable', 'Assistant unavailable']
};

const RELAX_OPTION_LABELS = {
  splitOversizedSections: 'Split oversized sections into parallel sections (preserve room capacity)',
  unlockFixedTimes: 'Unlock fixed/frozen times when needed',
  softRulesAndCohorts: 'Relax hard academic-block, cohort & sequence rules to soft',
  relaxTravelAndGap: 'Relax inter-building travel & room turnaround gaps',
  allowRoomOverflow: 'Allow room capacity overflow in largest classroom',
  ignoreUnavailability: 'Allow overriding staff/room unavailable windows'
};

function isIssueRelaxed(issue: Issue, relax: Relax = {}): boolean {
  if (issue.severity !== 'error') return true;
  for (const [flag, prefixes] of Object.entries(RELAXABLE_TITLES)) {
    if (relax[flag as RelaxFlag] && prefixes.some(prefix => issue.title.startsWith(prefix))) return true;
  }
  return false;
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
  const cohortsByCourse = data.courses.map(c =>
    (c.distributions || []).filter(d => d.percentage >= 50).map(d => `${d.department}:${d.term}`)
  );
  const blocksByCourse = new Map<string, Set<string>>();
  for (const row of data.modelInputs?.course?.tables?.academic_blocks || []) {
    const course = String(row.course);
    if (!blocksByCourse.has(course)) blocksByCourse.set(course, new Set());
    blocksByCourse.get(course)!.add(String(row.block));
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
  const hardStdRules = (data.standardRules || [])
    .filter(r => r.enforcement !== 'Soft')
    .map(r => ({...r, tokens: r.elements.split(',').map(v => v.trim()).filter(Boolean)}));
  const hardOrdRules = (data.orderRules || [])
    .filter(r => r.enforcement !== 'Soft')
    .map(r => ({
      ...r,
      beforeTokens: r.before.split(',').map(v => v.trim()).filter(Boolean),
      afterTokens: r.after.split(',').map(v => v.trim()).filter(Boolean)
    }));
  const dayOrder = new Map(days.map((d, idx) => [d.toUpperCase(), idx]));
  return {scheduled: scheduled as IndexedSession[], byDay, roomByCode, instructorByName, cohortsByCourse, blocksByCourse, hardStdRules, hardOrdRules, dayOrder};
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
      const shared = sharedAssistant(s, o, idx.instructorByName);
      if (shared) {
        return {freeRooms: [], rule: 'Teaching staff overlap', detail: t('notice.evOverlapFor', { a: s.name, b: o.name, person: shared })};
      }
      if (attendsLecture(s, o) || attendsLecture(o, s)) {
        return {freeRooms: [], rule: 'Linked lecture overlap', detail: t('notice.evOverlapOn', { a: s.name, b: o.name, day: tDay(slot.day) })};
      }
      if (o.courseIndex !== s.courseIndex) {
        for (const blk of selfBlocks) {
          if (o.blocks.has(blk)) {
            if (!blockPairConflict(workbookBlockPolicy(blk), s, o)) continue;
            return {freeRooms: [], rule: `Academic block violation: ${blk}`, detail: t('notice.evOverlapsIn', { a: s.name, b: o.name, block: blk })};
          }
        }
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
      if (s.instructor && o.instructor === s.instructor && leadConflictsChecked(s) && leadConflictsChecked(o) && !(startMin < o.endMin && o.startMin < endMin)) {
        const oRoom = idx.roomByCode.get(o.classroom || '');
        const travelReq = minTravelMinutes(rm, oRoom);
        const gapMin = endMin <= o.startMin ? o.startMin - endMin : startMin - o.endMin;
        if (travelReq > 0 && gapMin < travelReq) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Unreachable consecutive buildings (travel time)'; firstRoomDetail = `${s.instructor} needs ${travelReq} min travel to/from ${o.name}.`; }
          break;
        }
      }
    }
    if (!blocked) freeRooms.push(rm);
  }
  return {freeRooms, rule: firstRoomRule || 'Competing placement', detail: firstRoomDetail || t('notice.allRoomsOccupied')};
}

function diagnoseWorkspaceFit(targetWorkspace = data) {
  return inspectWorkspace(targetWorkspace, () => {
    const sessions = allSessions();
    const issues = scheduleIssues();
    const hardIssues = issues.filter(i => i.severity === 'error');
    const unplaced = sessions.filter(s => !isScheduled(s));
    // wayText: the key and values of wayToFit, for drawing it in the current language.
    const problemRows: {session: string, course: string, problem: string, wayToFit: string, wayText?: Issue['text']}[] = [];
    const byDuration = new Map<number, ReturnType<typeof configuredBlocks>>();
    const fastIdx = buildFastPlacementIndex(sessions);
    const dayUpperList = days.map(d => d.toUpperCase());

    const issuesByCourse = new Map<number, Issue[]>();
    for (const i of hardIssues) {
      if (!issuesByCourse.has(i.courseIndex)) issuesByCourse.set(i.courseIndex, []);
      issuesByCourse.get(i.courseIndex)!.push(i);
    }
    const sessionsByCourse = new Map<number, Session[]>();
    for (const s of sessions) {
      if (!sessionsByCourse.has(s.courseIndex)) sessionsByCourse.set(s.courseIndex, []);
      sessionsByCourse.get(s.courseIndex)!.push(s);
    }

    const matchedIssues = new Set<string>();
    for (const s of sessions) {
      const sScheduled = isScheduled(s);
      const cIssues = issuesByCourse.get(s.courseIndex) || [];
      const courseSessions = sessionsByCourse.get(s.courseIndex) || [];
      const sessionErrors = cIssues.filter(i => {
        if (i.description.includes(s.name)) return true;
        return !courseSessions.some(o => i.description.includes(o.name)) && courseSessions[0]?.name === s.name;
      });
      sessionErrors.forEach(e => matchedIssues.add(issueIdentity(e)));
      if (sScheduled && !sessionErrors.length) continue;

      const problemText = !sScheduled
        ? `Unplaced (${s.demand} students)`
        : sessionErrors.map(e => e.title).join('; ');

      const instructor = fastIdx.instructorByName.get(s.instructor || '');
      if (!instructor) {
        problemRows.push({
          session: sessionLabel(s),
          course: s.course,
          problem: problemText,
          ...way('planning.wayAssignInstructor')
        });
        continue;
      }
      if (!data.classrooms.length) {
        problemRows.push({
          session: sessionLabel(s),
          course: s.course,
          problem: problemText,
          ...way('planning.wayAddClassroom')
        });
        continue;
      }

      const duration = sScheduled ? minutes(s.end) - minutes(s.start) : unplacedMeetingDuration(s);
      if (!byDuration.has(duration)) byDuration.set(duration, configuredBlocks(duration));
      const allBlocks = byDuration.get(duration)!;
      if (!allBlocks.length) {
        problemRows.push({
          session: sessionLabel(s),
          course: s.course,
          problem: problemText,
          ...way('planning.wayAddSlots', {duration})
        });
        continue;
      }

      const course = data.courses[s.courseIndex];
      const req = sessionRoomRequirement(s.kind, s, course);
      const reqType = data.classroomTypes.some(t => t.name === req) ? req : '';
      const strictRooms = data.classrooms.filter(r => r.capacity >= s.demand && (!reqType || r.type === reqType));
      const maxCap = Math.max(0, ...data.classrooms.filter(r => !reqType || r.type === reqType).map(r => r.capacity), ...data.classrooms.map(r => r.capacity));

      const cleanOptions: {day: string, start: string, end: string, room: string, seats: number}[] = [];
      const blockedReasons = new Set<string>();
      const candidateSlots = s.fixedTime && sScheduled ? [{day: s.day, start: s.start, end: s.end}] : allBlocks;

      if (strictRooms.length && problemRows.length < 40) {
        for (const slot of candidateSlots) {
          const dIdx = dayUpperList.indexOf(slot.day);
          if (unavailableHours(instructor, dIdx, slot.start, slot.end).length) {
            blockedReasons.add('Instructor unavailable');
            continue;
          }
          const availRooms = strictRooms.filter(rm => !unavailableHours(rm, dIdx, slot.start, slot.end).length);
          if (!availRooms.length) {
            blockedReasons.add('Classroom unavailable');
            continue;
          }
          const res = probeSessionSlotFast(s, slot, availRooms, fastIdx);
          if (res.freeRooms.length) {
            const rm = res.freeRooms[0];
            cleanOptions.push({day: slot.day, start: slot.start, end: slot.end, room: rm.code, seats: rm.capacity});
            if (cleanOptions.length >= 2) break;
          } else if (res.rule) {
            blockedReasons.add(res.rule);
          }
        }
      }

      let fit: ReturnType<typeof way>;
      if (cleanOptions.length) {
        const params: Record<string, string | number> = {};
        cleanOptions.forEach((o, i) => Object.assign(params, {['day' + (i + 1)]: o.day, ['start' + (i + 1)]: o.start, ['end' + (i + 1)]: o.end, ['room' + (i + 1)]: o.room, ['seats' + (i + 1)]: o.seats}));
        fit = way(cleanOptions.length > 1 ? 'planning.wayFitsTwo' : 'planning.wayFitsOne', params);
      } else if (!strictRooms.length) {
        fit = way(reqType ? 'planning.wayShortfallType' : 'planning.wayShortfall', {demand: s.demand, type: reqType || '', max: maxCap});
      } else if (s.fixedTime) {
        fit = way('planning.wayLocked');
      } else if ([...blockedReasons].some(t => t.includes('Academic block') || t.includes('Rule violation') || t.includes('Sequence rule') || t.includes('Student cohort'))) {
        fit = way('planning.wayBlockedRules', {reasons: [...blockedReasons].slice(0, 2).join(', ')});
      } else if ([...blockedReasons].some(t => t.includes('unavailable'))) {
        fit = way('planning.wayBlockedUnavailable');
      } else if ([...blockedReasons].some(t => t.includes('travel') || t.includes('turnaround'))) {
        fit = way('planning.wayBlockedTravel');
      } else {
        fit = way('planning.wayCompeting');
      }

      problemRows.push({
        session: sessionLabel(s),
        course: s.course,
        problem: problemText,
        ...fit
      });
    }

    for (const issue of hardIssues) {
      if (matchedIssues.has(issueIdentity(issue))) continue;
      const courseCode = data.courses[issue.courseIndex]?.code || 'Workspace';
      problemRows.push({
        session: courseCode,
        course: courseCode,
        problem: issue.title,
        ...(isIssueRelaxed(issue, {softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true, ignoreUnavailability: true})
          ? way('planning.wayUseFitAll')
          : {wayToFit: issue.description, wayText: issue.text})
      });
    }

    const ways: string[] = [];
    if (problemRows.some(r => r.wayToFit.startsWith('Fits without changing rules'))) {
      ways.push('Generate a candidate schedule in Schedule review to assign sessions that already have open time and room slots.');
    }
    if (problemRows.some(r => r.wayToFit.includes('Fixed time'))) {
      ways.push('Unlock Fixed time on conflicting sessions (or enable "Unlock fixed times if needed") so locked meetings can shift.');
    }
    if (problemRows.some(r => r.wayToFit.includes('Capacity/type shortfall'))) {
      ways.push('Enable "Allow room capacity overflow" to seat large sections in the largest available classroom, or split high-demand sections.');
    }
    if (problemRows.some(r => r.wayToFit.includes('Soft'))) {
      ways.push('Enable "Relax hard academic-block, cohort & sequence rules to soft" (or convert individual rules under Rules).');
    }
    if (problemRows.length) {
      ways.push('Use "Fit all sessions (find constraint changes)" in Schedule review to preview the minimum constraint relaxations before Apply.');
    }

    return {
      unplacedCount: unplaced.length,
      errorCount: hardIssues.length,
      problemRows,
      waysToFitAll: ways,
      summary: problemRows.length
        ? `${unplaced.length} unplaced ${unplaced.length===1?'session':'sessions'} and ${hardIssues.length} hard ${hardIssues.length===1?'conflict':'conflicts'} found.`
        : 'All active sessions are placed with zero hard schedule errors.'
    };
  });
}

let inspectedWorkspaceSession = '';
let fitWaysComparison: ReturnType<typeof computeFitWaysComparison> | null = null;

function computeFitWaysComparison(stage = later.scheduleSettings.stage, seatWeight = later.scheduleSettings.seatWeight) {
  const inHash = workspaceInputHash(data);
  const strategies: {id: string, title: string, relax: Relax | null}[] = [
    {id: 'strict', title: 'Reassign open times & rooms only (strict rules)', relax: null},
    {id: 'split', title: 'Split oversized sections into parallel sections (strict rules)', relax: {splitOversizedSections: true}},
    {id: 'unlock_soft', title: 'Unlock fixed times & convert blocking Hard rules to Soft', relax: {unlockFixedTimes: true, softRulesAndCohorts: true}},
    {id: 'split_unlock_travel', title: 'Split oversized + unlock fixed + soften rules & travel gaps', relax: {splitOversizedSections: true, unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true}},
    {id: 'all_relax', title: 'Allow room capacity overflow & unavailability overrides (last resort)', relax: {unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true, ignoreUnavailability: true}}
  ];
  const options = strategies.map(item => {
    const effStage = stage === 'postreg' && item.relax ? 'initial' : stage;
    const rev = buildScheduleReview(effStage, seatWeight, item.relax);
    const unrelaxedHard = rev.issues.filter(i => i.severity === 'error' && !isIssueRelaxed(i, item.relax || {})).length;
    return {
      ...item,
      review: rev,
      placed: rev.after.scheduledCount,
      total: rev.after.totalSessions,
      unplaced: rev.after.unplacedSessions,
      unrelaxedHard,
      totalHard: rev.issues.filter(i => i.severity === 'error').length,
      moves: rev.changes.length,
      ruleChanges: rev.constraintChanges.length
    };
  });
  const comparison = {inputHash: inHash, options};
  fitWaysComparison = comparison;
  return comparison;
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

function workspaceInputHash(targetWorkspace: Workspace = data) {
  const clearMeeting = <M extends {fixedTime?: boolean}>(m: M) => m.fixedTime ? m : {...m, day: '', start: '', end: '', classroom: ''};
  const normalizePlacement = (s: Section | Lab) => {
    const base = clearMeeting(s);
    return s.additionalMeetings ? {...base, additionalMeetings: s.additionalMeetings.map(clearMeeting)} : base;
  };
  const coursesNorm = (targetWorkspace.courses || []).map(c => ({
    ...c,
    sections: (c.sections || []).map(normalizePlacement),
    labs: (c.labs || []).map(normalizePlacement)
  }));
  const raw = JSON.stringify({
    courses: coursesNorm,
    instructors: targetWorkspace.instructors,
    classrooms: targetWorkspace.classrooms,
    classroomTypes: targetWorkspace.classroomTypes,
    timeStructure: targetWorkspace.timeStructure,
    standardRules: targetWorkspace.standardRules,
    orderRules: targetWorkspace.orderRules,
    buildingTravel: targetWorkspace.buildingTravel,
    campusTravel: targetWorkspace.campusTravel,
    campusBuildingTravel: targetWorkspace.campusBuildingTravel,
    modelInputs: targetWorkspace.modelInputs || null
  });
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + (i & 255)), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function inspectWorkspaceSection(sectionLabelTarget: string, targetWorkspace: Workspace = data) {
  return inspectWorkspace(targetWorkspace, () => {
    const inHash = workspaceInputHash(data);
    const sessions = allSessions();
    const s = sessions.find(item => sessionLabel(item) === sectionLabelTarget || item.name === sectionLabelTarget);
    if (!s) return null;
    const sScheduled = isScheduled(s);
    const course = data.courses[s.courseIndex];
    const instructor = data.instructors.find(p => p.name + ' ' + p.surname === s.instructor);
    const nonLecCount = sessions.filter(o => o.kind === 'Lab' && o.instructor && o.instructor === s.instructor).length;
    const req = sessionRoomRequirement(s.kind, s, course);
    const reqType = data.classroomTypes.some(t => t.name === req) ? req : '';
    const typeRooms = data.classrooms.filter(r => !reqType || r.type === reqType);
    const strictRooms = typeRooms.filter(r => r.capacity >= s.demand).sort((a, b) => a.capacity - b.capacity);
    const maxCap = Math.max(0, ...typeRooms.map(r => r.capacity), ...data.classrooms.map(r => r.capacity));
    const duration = sScheduled ? minutes(s.end) - minutes(s.start) : unplacedMeetingDuration(s);
    const allBlocks = configuredBlocks(duration);
    const dayUpperList = days.map(d => d.toUpperCase());

    const candidateWindows: {window: string, status: string, rule: string, detail: string}[] = [];
    const byRule: Record<string, number> = {};
    let selfValidWindows = 0;
    let openWindows = 0;

    const fastIdx = buildFastPlacementIndex(sessions);
    for (const slot of allBlocks) {
      const winLabel = `${slot.day} ${slot.start}–${slot.end}`;
      const dIdx = dayUpperList.indexOf(slot.day);
      if (!instructor) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Missing instructor', detail: t('notice.evAssignInstructor')});
      } else if (!typeRooms.length) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'No matching room type', detail: t('notice.evRequiresType', { type: reqType || '' })});
      } else if (!strictRooms.length) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Room capacity shortfall', detail: t('notice.evNeedsSeats', { demand: s.demand, max: maxCap })});
      } else if (s.fixedTime && sScheduled && (slot.day !== s.day || slot.start !== s.start || slot.end !== s.end)) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Fixed time lock', detail: t('notice.evLockedTo', { day: tDay(s.day), start: s.start, end: s.end })});
      } else if (unavailableHours(instructor, dIdx, slot.start, slot.end).length) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Instructor unavailable', detail: t('notice.evMarkedUnavailable', { person: s.instructor || '' })});
      } else {
        const availRooms = strictRooms.filter(rm => !unavailableHours(rm, dIdx, slot.start, slot.end).length);
        if (!availRooms.length) {
          candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Classrooms unavailable', detail: t('notice.evRoomsUnavailable')});
        } else {
          selfValidWindows++;
          const res = probeSessionSlotFast(s, slot, availRooms, fastIdx);
          if (res.freeRooms.length) {
            openWindows++;
            candidateWindows.push({window: winLabel, status: 'open', rule: 'Open', detail: t('notice.evAvailableIn', { rooms: res.freeRooms.slice(0, 3).map(rm => `${rm.code} (${rm.capacity})`).join(', ') })});
          } else {
            candidateWindows.push({window: winLabel, status: 'blocked_by_placed', rule: res.rule, detail: res.detail});
          }
        }
      }
      const lastRule = candidateWindows.at(-1)!.rule;
      byRule[lastRule] = (byRule[lastRule] || 0) + 1;
    }

    const selfEmpty = !instructor || !strictRooms.length || !allBlocks.length || selfValidWindows === 0;
    let tier: string, tierLabel: string, sectionInevitable: boolean, verdict: string, proofScope: string, notEstablished: string, decisionNeeded: string;
    if (selfEmpty) {
      tier = 'tier1_individual_impossible';
      tierLabel = 'Tier 1 · Individually impossible under current inputs';
      sectionInevitable = true;
      verdict = t('notice.evVerdictTier1', { session: sessionLabel(s), windows: allBlocks.length, rooms: strictRooms.length });
      proofScope = t('notice.evScopeTier1', { hash: inHash });
      notEstablished = t('notice.evNotTier1');
      decisionNeeded = t('notice.evDecideTier1', { demand: s.demand, type: reqType || t('notice.evAny'), person: s.instructor || t('notice.evStaff') });
    } else if (openWindows > 0) {
      tier = 'tier3_search_stopped';
      tierLabel = 'Tier 3 · Open placement exists (semester can fit +1 section)';
      sectionInevitable = false;
      verdict = t('notice.evVerdictTier3', { session: sessionLabel(s), n: openWindows });
      proofScope = t('notice.evScopeTier3', { windows: allBlocks.length, hash: inHash });
      notEstablished = t('notice.evNotTier3');
      decisionNeeded = t('notice.evDecideTier3', { session: sessionLabel(s) });
    } else {
      tier = 'tier2_frozen_conflict';
      tierLabel = 'Tier 2 · Blocked while current placements stay fixed (could replace another)';
      sectionInevitable = false;
      verdict = t('notice.evVerdictTier2', { session: sessionLabel(s), n: selfValidWindows });
      proofScope = t('notice.evScopeTier2', { windows: allBlocks.length, hash: inHash });
      notEstablished = t('notice.evNotTier2', { session: sessionLabel(s) });
      decisionNeeded = nonLecCount > 5
        ? t('notice.evDecideCoordinator', { person: s.instructor || '', n: nonLecCount })
        : t('notice.evDecideDisplace', { session: sessionLabel(s) });
    }

    return {
      section: sessionLabel(s),
      course: s.course,
      activityType: sessionType(s),
      demand: s.demand,
      instructor: s.instructor || t('notice.evUnassigned'),
      instructorRoleNote: !instructor
        ? t('notice.evNoInstructor')
        : (s.kind === 'Lab' && nonLecCount > 5
          ? t('notice.evManyNonLecture', { person: s.instructor || '', n: nonLecCount })
          : t('notice.evAssignedStaff')),
      linkedActivities: s.kind === 'Lab' ? (s.linkedSection ? t('notice.evParentLecture', { section: s.linkedSection }) : t('notice.evEntireCourse')) : t('notice.evLectureSection'),
      eligibleRoomsCount: strictRooms.length,
      maxRoomCapacity: maxCap,
      requiredType: reqType || t('notice.evAny'),
      sampleRooms: strictRooms.slice(0, 5).map(r => `${r.code} (${r.capacity})`),
      tier,
      tierLabel,
      sectionInevitable,
      canFitWithoutMovingOthers: openWindows > 0,
      verdict,
      proofScope,
      whatItDoesNotEstablish: notEstablished,
      decisionNeeded,
      totalGridWindows: allBlocks.length,
      selfValidWindows,
      openWindows,
      byRule,
      candidateWindows,
      inputHash: inHash
    };
  });
}

function buildScheduleReview(stage: string, seatWeight: number, relaxOptions: Relax | null | undefined = null) {
  const relax: Relax = relaxOptions ? {...relaxOptions} : {};
  const anyRelax = Object.values(relax).some(Boolean);
  const baseline = clone(data);
  const candidate = clone(data);
  const before = later.computeScheduleMetrics();
  const constraintChanges: ConstraintChange[] = [];
  const splitAddedRecords: {courseIndex: number, course: string, listKey: 'sections' | 'labs', name: string}[] = [];

  if (relax.splitOversizedSections) {
    const validTypes = new Set(candidate.classroomTypes.map(t => t.name));
    candidate.courses.forEach((course, courseIndex) => {
      if (!courseIsEnabled(course)) return;
      for (const [listKey, kind] of [['sections', 'Section'], ['labs', 'Lab']] as const) {
        const list: (Section | Lab)[] = course[listKey] || [];
        const additions: (Section | Lab)[] = [];
        const existingNames = new Set(list.map(item => item.name));
        for (const rec of list) {
          const req = sessionRoomRequirement(kind, rec, course, candidate.classrooms);
          const reqType = req && validTypes.has(req) ? req : '';
          const typeRooms = candidate.classrooms.filter(r => !reqType || r.type === reqType);
          const maxCap = Math.max(0, ...typeRooms.map(r => r.capacity));
          if (!maxCap || rec.demand <= maxCap) continue;
          const partsCount = Math.ceil(rec.demand / maxCap);
          if (partsCount > 4) continue;
          const origDemand = rec.demand;
          const baseShare = Math.floor(origDemand / partsCount);
          let rem = origDemand - baseShare * partsCount;
          rec.demand = baseShare + (rem > 0 ? (rem--, 1) : 0);
          const createdNames = [rec.name];
          for (let p = 2; p <= partsCount; p++) {
            let newName = `${rec.name}-${p}`;
            while (existingNames.has(newName)) newName += 'B';
            existingNames.add(newName);
            const share = baseShare + (rem > 0 ? (rem--, 1) : 0);
            const cloneRec: Section | Lab = {
              ...clone(rec),
              name: newName,
              demand: share,
              day: '',
              start: '',
              end: '',
              fixedTime: false
            } as Section | Lab;
            delete cloneRec._id;
            // Keep the split section's other weekly meetings (2+1 stays 2+1), unplaced.
            cloneRec.additionalMeetings = (rec.additionalMeetings || []).map(m => {
              const copy: FormRecord = {...clone(m), day: '', start: '', end: '', classroom: '', fixedTime: false};
              delete copy._id;
              return copy;
            });
            if (!cloneRec.additionalMeetings.length) delete cloneRec.additionalMeetings;
            additions.push(cloneRec);
            createdNames.push(newName);
            splitAddedRecords.push({courseIndex, course: course.code, listKey, name: newName});
          }
          constraintChanges.push({
            constraint: t('notice.classroomCapacityLimit'),
            change: t('notice.splitIntoParallel', { demand: origDemand, parts: partsCount, max: maxCap }),
            scope: `${createdNames[0]} → ${createdNames.join(', ')}`
          });
        }
        if (additions.length) list.push(...additions);
      }
    });
  }

  const seededMeetings: (Section | Lab)[] = [];
  if (stage !== 'postreg') {
    candidate.courses.forEach(course => {
      if (!courseIsEnabled(course)) return;
      for (const [listKey, kind] of [['sections', 'Section'], ['labs', 'Lab']] as const) {
        (course[listKey] as (Section | Lab)[] || []).forEach((rec, sessionIndex) => {
          if (isScheduled(rec) || rec.additionalMeetings?.length || !rec.instructor) return;
          if (!rec.pattern || !String(rec.pattern).includes('+')) return;
          const partsDurations = inspectWorkspace(candidate, () =>
            unplacedPatternParts({...rec, kind, courseIndex: candidate.courses.indexOf(course)})
          );
          if (partsDurations.length > 1) {
            rec.blocks = Math.round((partsDurations[0] + 10) / 60);
            rec.additionalMeetings = partsDurations.slice(1).map(dur => ({
              blocks: Math.round((dur + 10) / 60),
              day: '',
              start: '',
              end: '',
              classroom: ''
            }));
            seededMeetings.push(rec);
          }
        });
      }
    });
  }

  const originalSessions = allSessions();
  const candidateSessionsToPlace = inspectWorkspace(candidate, allSessions);
  const changes: ScheduleChange[] = [];
  const evaluationLimit = anyRelax ? 9000 : 4500;
  const deadline = performance.now() + (anyRelax ? 4500 : 3000);
  let evaluations = 0;
  const limitReached = () => evaluations >= evaluationLimit || performance.now() >= deadline;
  const unlockedLocks: string[] = [];

  let issues = inspectWorkspace(candidate, () => {
    const byDuration = new Map<number, ReturnType<typeof configuredBlocks>>();
    const issuesBefore = scheduleIssues();
    const affected = new Set([
      ...issuesBefore.map(issue => issue.courseIndex),
      ...candidateSessionsToPlace.filter(s => !isScheduled(s)).map(s => s.courseIndex)
    ]);
    const orderedSessions = [...candidateSessionsToPlace].sort((a, b) =>
      Number(!isScheduled(b)) - Number(!isScheduled(a)) ||
      Number(affected.has(b.courseIndex)) - Number(affected.has(a.courseIndex)) ||
      b.demand - a.demand
    );
    let findings = issuesBefore;
    const passes = anyRelax ? 3 : 2;
    for (let pass = 0; pass < passes; pass++) {
      for (const session of orderedSessions) {
        if (limitReached()) return findings;
        const record = sessionRecord(candidate, session);
        const previous = placement(record);
        const isPlaced = isScheduled(record);
        if (!isPlaced && !session.instructor) continue; // an additional meeting's staff is on its section
        const lockedByStageOrPin = stage === 'postreg' || record.fixedTime === true;
        if (!isPlaced && lockedByStageOrPin && !relax.unlockFixedTimes) continue;
        const room = data.classrooms.find(r => r.code === previous.classroom);
        const department = data.courses[session.courseIndex].department;
        const requirement = sessionRoomRequirement(session.kind, previous, data.courses[session.courseIndex]);
        const requiredType = data.classroomTypes.some(t => t.name === requirement) ? requirement : '';
        let allowedRooms = data.classrooms.filter(r => r.capacity >= session.demand && (!requiredType || r.type === requiredType));
        if (relax.allowRoomOverflow) {
          const overflowRooms = data.classrooms
            .filter(r => !allowedRooms.includes(r) && (!requiredType || r.type === requiredType))
            .sort((a, b) => b.capacity - a.capacity);
          const anyTypeRooms = data.classrooms
            .filter(r => !allowedRooms.includes(r) && !overflowRooms.includes(r))
            .sort((a, b) => b.capacity - a.capacity);
          allowedRooms = [...allowedRooms, ...overflowRooms, ...anyTypeRooms];
        }
        const timeLocked = lockedByStageOrPin && !relax.unlockFixedTimes;
        const duration = isPlaced ? minutes(record.end) - minutes(record.start) : unplacedMeetingDuration(session);
        if (!timeLocked && !byDuration.has(duration)) byDuration.set(duration, configuredBlocks(duration));
        const slots: Placement[] = isPlaced ? [{day:previous.day, start:previous.start, end:previous.end}] : [];
        if (!timeLocked) {
          for (const blk of byDuration.get(duration)!) {
            if (!slots.some(s => s.day === blk.day && s.start === blk.start && s.end === blk.end)) slots.push(blk);
          }
        }
        const existingUnrelaxedHard = new Set(
          findings.filter(i => i.severity === 'error' && !isIssueRelaxed(i, relax)).map(issueIdentity)
        );
        const sessionInHardError = isPlaced && findings.some(i =>
          i.severity === 'error' && (i.description.includes(session.name) || i.courseIndex === session.courseIndex)
        );
        const slotsToTry = (stage === 'repair' && isPlaced && !sessionInHardError)
          ? [{day: previous.day, start: previous.start, end: previous.end}]
          : slots;
        const score = (candPlacement: Placement, selectedRoom: Classroom | undefined, checks: Issue[]): number[] => {
          const movedTime = candPlacement.day !== session.day || candPlacement.start !== session.start || candPlacement.end !== session.end;
          const movedDay = Number(Boolean(session.day && candPlacement.day && candPlacement.day !== session.day));
          const sameDayShift = Number(Boolean(session.day && candPlacement.day === session.day && (candPlacement.start !== session.start || candPlacement.end !== session.end)));
          const brokeLock = Number(lockedByStageOrPin && movedTime);
          const unrelaxedErrors = checks.filter(i => i.severity === 'error' && !isIssueRelaxed(i, relax)).length;
          const relaxedErrors = checks.filter(i => i.severity === 'error' && isIssueRelaxed(i, relax)).length;
          const affinity = data.buildingScores.find(r => r.department === department && r.building === selectedRoom?.building)?.score ?? 0;
          const seatFit = selectedRoom ? Math.min(100, session.demand / Math.max(1, selectedRoom.capacity) * 100) : 0;
          const overflowSeats = selectedRoom ? Math.max(0, session.demand - selectedRoom.capacity) : session.demand;
          const ranking = -(seatFit * seatWeight + affinity * (100 - seatWeight));
          const movedRoom = Number(candPlacement.classroom !== session.classroom);
          const disruptionTier = !isPlaced ? 0 : movedDay ? 3 : sameDayShift ? 2 : movedRoom ? 1 : 0;
          const preferences = stage === 'repair'
            ? [brokeLock, overflowSeats, disruptionTier, movedDay, sameDayShift, movedRoom, ranking]
            : stage === 'review'
              ? [brokeLock, overflowSeats, Number(movedTime), movedRoom, ranking]
              : [brokeLock, overflowSeats, ranking, Number(movedTime), movedRoom];
          return anyRelax
            ? [unrelaxedErrors, Number(!isScheduled(candPlacement)), relaxedErrors, checks.length, ...preferences]
            : stage === 'repair'
              ? [checks.filter(i => i.severity === 'error').length, Number(!isScheduled(candPlacement)), disruptionTier, checks.length, ranking]
              : [checks.filter(i => i.severity === 'error').length, Number(!isScheduled(candPlacement)), checks.length, Number(movedTime), movedRoom, ranking];
        };
        let best = previous, bestFindings = findings, bestScore = score(previous, room, findings);
        for (const slot of slotsToTry) {
          for (const candidateRoom of allowedRooms) {
            if (limitReached()) break;
            const next = {...slot, classroom:candidateRoom.code};
            if (JSON.stringify(next) === JSON.stringify(previous)) continue;
            Object.assign(record, next);
            evaluations++;
            const checks = scheduleIssues();
            if (checks.some(i => i.severity === 'error' && !isIssueRelaxed(i, relax) && !existingUnrelaxedHard.has(issueIdentity(i)))) continue;
            const nextScore = score(next, candidateRoom, checks);
            const firstDifference = nextScore.findIndex((value, index) => value !== bestScore[index]);
            if (firstDifference !== -1 && nextScore[firstDifference] < bestScore[firstDifference]) {
              best = next; bestScore = nextScore; bestFindings = checks;
            }
          }
          if (limitReached()) break;
        }
        Object.assign(record, best);
        if (relax.unlockFixedTimes && record.fixedTime === true && (best.day !== session.day || best.start !== session.start || best.end !== session.end)) {
          record.fixedTime = false;
          unlockedLocks.push(sessionLabel(session));
        }
        findings = bestFindings;
      }
    }
    return findings;
  });

  if (relax.softRulesAndCohorts) {
    let convertedAnyRule = false;
    for (const [key, prefix, label] of [
      ['standardRules', 'Rule violation: ', 'notice.standardRelationship'],
      ['orderRules', 'Sequence rule violation: ', 'notice.orderRelationship']
    ] as const) {
      (candidate[key] as FormRecord[] || []).forEach(rule => {
        if (rule.enforcement === 'Hard' && issues.some(i => i.severity === 'error' && i.title === prefix + rule.name)) {
          rule.enforcement = 'Soft';
          convertedAnyRule = true;
          constraintChanges.push({
            constraint: `${t(label)}: ${rule.name}`,
            change: t('notice.convertedHardToSoft'),
            scope: rule.elements || `${rule.before} → ${rule.after}`
          });
        }
      });
    }
    if (convertedAnyRule) {
      issues = inspectWorkspace(candidate, scheduleIssues);
    }
  }
  if (unlockedLocks.length) {
    constraintChanges.push({
      constraint: t('planning.ruleFixedTimeLock'),
      change: t('notice.unlockedFixedTime'),
      scope: unlockedLocks.join(', ')
    });
  }
  if (anyRelax) {
    for (const issue of issues.filter(i => i.severity === 'error' && isIssueRelaxed(i, relax))) {
      constraintChanges.push({
        constraint: issueTitle(issue.title),
        change: t('notice.allowedAsException'),
        scope: issueDescription(issue)
      });
    }
  }

  for (const rec of seededMeetings) {
    if (Array.isArray(rec.additionalMeetings)) {
      // A part that found no place stays on the section, waiting for a time.
      if (!isScheduled(rec) && !rec.additionalMeetings.some(isScheduled)) {
        delete rec.additionalMeetings;
        delete rec.blocks;
      }
    }
  }

  let unchangedCount = 0, roomOnlyCount = 0, sameDayTimeCount = 0, dayChangeCount = 0, newlyPlacedCount = 0, displacedCount = 0;
  const affectedInstructorsSet = new Set<string>();
  const affectedDepartmentsSet = new Set<string>();

  for (const session of originalSessions) {
    const next = sessionRecord(candidate, session);
    const wasPlaced = isScheduled(session);
    const nowPlaced = isScheduled(next);
    const dept = candidate.courses[session.courseIndex]?.department || '';
    if (JSON.stringify(placement(session)) === JSON.stringify(placement(next))) {
      if (wasPlaced) unchangedCount++;
      continue;
    }
    let changeType = 'Changed';
    if (!wasPlaced && nowPlaced) {
      changeType = 'Newly placed';
      newlyPlacedCount++;
      if (dept) affectedDepartmentsSet.add(dept);
    } else if (wasPlaced && !nowPlaced) {
      changeType = 'Displaced';
      displacedCount++;
      if (session.instructor) affectedInstructorsSet.add(session.instructor);
      if (dept) affectedDepartmentsSet.add(dept);
    } else if (session.day === next.day && session.start === next.start && session.end === next.end) {
      changeType = 'Room only';
      roomOnlyCount++;
      if (dept) affectedDepartmentsSet.add(dept);
    } else if (session.day === next.day) {
      changeType = 'Same-day shift';
      sameDayTimeCount++;
      if (session.instructor) affectedInstructorsSet.add(session.instructor);
      if (dept) affectedDepartmentsSet.add(dept);
    } else {
      changeType = 'Day change';
      dayChangeCount++;
      if (session.instructor) affectedInstructorsSet.add(session.instructor);
      if (dept) affectedDepartmentsSet.add(dept);
    }
    const oldRoom = baseline.classrooms.find(room => room.code === session.classroom);
    const newRoom = candidate.classrooms.find(room => room.code === next.classroom);
    const reason = !wasPlaced ? (newRoom && newRoom.capacity < session.demand ? t('notice.reasonFitWithException') : t('notice.reasonAssignOpen')) :
      oldRoom && oldRoom.capacity < session.demand ? t('notice.reasonMeetCapacity') :
      session.day !== next.day || session.start !== next.start ? t('notice.reasonReduceConflicts') : t('notice.reasonImproveRoomFit');
    changes.push({name:sessionLabel(session), course:session.course, changeType, before:placementText(session), after:placementText(next), reason});
  }
  // The further parts of a pattern such as 2+1, which had no meeting of their own before.
  for (const session of candidateSessionsToPlace) {
    if (!session.meetingIndex) continue;
    const parent = sessionRecord(candidate, {...session, meetingIndex: undefined}) as Section | Lab;
    const next = parent.additionalMeetings?.[session.meetingIndex - 1];
    if (!seededMeetings.includes(parent) || !next || !isScheduled(next)) continue;
    newlyPlacedCount++;
    const dept = candidate.courses[session.courseIndex]?.department;
    if (dept) affectedDepartmentsSet.add(dept);
    changes.push({name: sessionLabel(session), course: session.course, changeType: 'Newly placed',
      before: placementText({day: '', start: '', end: '', classroom: ''}), after: placementText(next), reason: t('notice.reasonAssignOpen')});
  }
  for (const added of splitAddedRecords) {
    const rec = (candidate.courses[added.courseIndex]?.[added.listKey] as (Section | Lab)[] || []).find(r => r.name === added.name);
    if (rec) {
      newlyPlacedCount++;
      changes.push({
        name: rec.name,
        course: added.course,
        changeType: 'Newly placed',
        before: t('notice.newSplitSection', { n: rec.demand }),
        after: placementText(rec),
        reason: t('notice.reasonParallelSplit')
      });
    }
  }
  const disruption = {
    unchangedCount,
    roomOnlyCount,
    sameDayTimeCount,
    dayChangeCount,
    newlyPlacedCount,
    displacedCount,
    affectedInstructors: [...affectedInstructorsSet].sort(),
    affectedDepartments: [...affectedDepartmentsSet].sort()
  };
  const after = inspectWorkspace(candidate, () => later.computeScheduleMetrics());
  const activeRelaxLabels: string[] = [];
  if (relax.splitOversizedSections) activeRelaxLabels.push(RELAX_OPTION_LABELS.splitOversizedSections);
  if (relax.unlockFixedTimes) activeRelaxLabels.push('Unlock fixed/frozen times when needed');
  if (relax.softRulesAndCohorts) activeRelaxLabels.push('Relax hard academic-block, cohort & sequence rules to soft');
  if (relax.relaxTravelAndGap) activeRelaxLabels.push('Relax inter-building travel & room turnaround gaps');
  if (relax.allowRoomOverflow) activeRelaxLabels.push('Allow room capacity overflow in largest classroom');
  if (relax.ignoreUnavailability) activeRelaxLabels.push('Allow overriding staff/room unavailable windows');

  return {
    baseline: JSON.stringify(baseline),
    candidate,
    changes,
    disruption,
    constraintChanges,
    activeRelaxLabels,
    issues,
    before,
    after,
    limitReached: limitReached()
  };
}

function buildFitAllScheduleReview(stage: string, seatWeight: number): ScheduleReview {
  const placeableSessions = allSessions().filter(s => s.instructor && data.instructors.some(p => p.name + ' ' + p.surname === s.instructor));
  const ladder: (Relax | null)[] = [
    null,
    {splitOversizedSections: true},
    {unlockFixedTimes: true, softRulesAndCohorts: true},
    {splitOversizedSections: true, unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true},
    {unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true},
    {splitOversizedSections: true, unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true, ignoreUnavailability: true}
  ];
  let best: ScheduleReview | null = null;
  for (const step of ladder) {
    const candidateReview: ScheduleReview = buildScheduleReview(stage === 'postreg' && step ? 'initial' : stage, seatWeight, step);
    const unrelaxedHard = candidateReview.issues.filter(i => i.severity === 'error' && !isIssueRelaxed(i, step || {})).length;
    const unplacedPlaceable = inspectWorkspace(candidateReview.candidate, () =>
      allSessions().filter(s => s.instructor && data.instructors.some(p => p.name + ' ' + p.surname === s.instructor) && !isScheduled(s)).length
    );
    candidateReview._score = [unplacedPlaceable, unrelaxedHard, candidateReview.constraintChanges.length, candidateReview.issues.length];
    if (!best) best = candidateReview;
    else {
      const bestScore = best._score!, score = candidateReview._score;
      const diff = score.findIndex((v, idx) => v !== bestScore[idx]);
      if (diff !== -1 && score[diff] < bestScore[diff]) best = candidateReview;
    }
    if (placeableSessions.length === 0 || (unplacedPlaceable === 0 && unrelaxedHard === 0)) break;
  }
  best!.fitAllMode = true;
  return best!;
}

function applyScheduleReview() {
  if (!scheduleReview?.changes.length && !scheduleReview?.constraintChanges?.length) return;
  if (scheduleReview.baseline !== JSON.stringify(data)) {
    scheduleReview = null;
    render();
    notify(t('notice.reviewOutdated'));
    return;
  }
  const {candidate, before, after, changes, disruption} = scheduleReview;
  checkpoint();
  setData(candidate);
  const saved = persist();
  scheduleComparison = {before, after, changes, disruption, appliedAt:new Date().toISOString()};
  if (saved) try { localStorage.setItem(scheduleComparisonKey, JSON.stringify(scheduleComparison)); } catch (_) {}
  scheduleReview = null;
  render();
  notify(saved ? t('notice.reviewApplied') : t('notice.reviewAppliedSession'));
}

function generateScheduleCandidate() {
  const settings = later.scheduleSettings;
  const relax = settings.relax && Object.values(settings.relax).some(Boolean)
    ? {...settings.relax}
    : undefined;
  scheduleReview = buildScheduleReview(settings.stage, settings.seatWeight, relax);
  if (later.currentRoute() !== 'planning') location.hash = 'planning';
  render();
  main.querySelector<HTMLElement>('#schedule-changes')?.focus();
}

function generateFitAllCandidate() {
  scheduleReview = buildFitAllScheduleReview(later.scheduleSettings.stage, later.scheduleSettings.seatWeight);
  if (later.currentRoute() !== 'planning') location.hash = 'planning';
  render();
  main.querySelector<HTMLElement>('#schedule-changes')?.focus();
}

function roomTypeCapacity(slots: {day: string, start: string, end: string}[]) {
  const sessionsInScope = scheduledSessions().filter(session=>slots.some(slot=>
    slot.day.toUpperCase()===session.day && overlaps(minutes(slot.start),minutes(slot.end),minutes(session.start),minutes(session.end))));
  return data.classroomTypes.map(type => {
    const rooms = data.classrooms.filter(room => room.type === type.name);
    let roomMinutes = 0, seatMinutes = 0;
    for (const room of rooms) {
      const dayEnds = new Map<string, number>();
      for (const slot of slots) {
        if (!roomWindow(room, slot.day.toUpperCase(), slot.start, slot.end).free) continue;
        const start = Math.max(minutes(slot.start), dayEnds.get(slot.day) || 0);
        const end = minutes(slot.end);
        const freeMinutes = Math.max(0, end - start);
        dayEnds.set(slot.day, Math.max(start,end));
        roomMinutes += freeMinutes;
        seatMinutes += freeMinutes * room.capacity;
      }
    }
    const sessions = sessionsInScope.filter(session => rooms.some(room => room.code === session.classroom));
    const additionalSeats = sessions.reduce((total,session) => {
      const room = rooms.find(room => room.code === session.classroom)!;
      return total + Math.max(0, Math.ceil(session.demand * (100 + later.scheduleSettings.surgePercent) / 100) - room.capacity);
    },0);
    return {type:type.name, rooms:rooms.length, roomHours:Math.round(roomMinutes/6)/10, seatHours:Math.round(seatMinutes/60), additionalSeats};
  });
}

function setScheduleReview(value: ScheduleReview | null) {
  scheduleReview = value;
  return value;
}

function setInspectedWorkspaceSession(value: string) {
  inspectedWorkspaceSession = value;
  return value;
}

export { scheduleComparisonKey, scheduleReview, scheduleComparison, inspectWorkspace, placement, placementText, configuredBlocks, unplacedPatternParts, unplacedMeetingDuration, issueIdentity, RELAXABLE_TITLES, RELAX_OPTION_LABELS, isIssueRelaxed, buildFastPlacementIndex, probeSessionSlotFast, diagnoseWorkspaceFit, inspectedWorkspaceSession, fitWaysComparison, computeFitWaysComparison, sessionRoomRequirement, workspaceInputHash, inspectWorkspaceSection, buildScheduleReview, buildFitAllScheduleReview, applyScheduleReview, generateScheduleCandidate, generateFitAllCandidate, roomTypeCapacity, setScheduleReview, setInspectedWorkspaceSession };
// For the scripts and checks that still read these as globals.
expose({ scheduleComparisonKey, inspectWorkspace, placement, placementText, configuredBlocks, unplacedPatternParts, unplacedMeetingDuration, issueIdentity, RELAXABLE_TITLES, RELAX_OPTION_LABELS, isIssueRelaxed, buildFastPlacementIndex, probeSessionSlotFast, diagnoseWorkspaceFit, computeFitWaysComparison, sessionRoomRequirement, workspaceInputHash, inspectWorkspaceSection, buildScheduleReview, buildFitAllScheduleReview, applyScheduleReview, generateScheduleCandidate, generateFitAllCandidate, roomTypeCapacity, setScheduleReview, setInspectedWorkspaceSession }, {
  scheduleReview: [() => scheduleReview, (value) => { scheduleReview = value; }],
  scheduleComparison: [() => scheduleComparison, (value) => { scheduleComparison = value; }],
  inspectedWorkspaceSession: [() => inspectedWorkspaceSession, (value) => { inspectedWorkspaceSession = value; }],
  fitWaysComparison: [() => fitWaysComparison, (value) => { fitWaysComparison = value; }],
});
