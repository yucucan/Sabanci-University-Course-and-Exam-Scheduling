import { data, days, notify, persist, render } from '../core/app.ts';
import { allSessions, checkpoint, isScheduled, sessionLabel, sessionRecord } from '../core/workspace.ts';
import { applyRoomCandidate, planningView, roomHref, roomTitle, sessionKey } from '../core/occupancy.ts';
import { roomCandidates } from '../core/staff.ts';
import { RELAX_OPTION_LABELS, applyScheduleReview, computeFitWaysComparison, diagnoseWorkspaceFit, fitWaysComparison, generateFitAllCandidate, generateScheduleCandidate, inspectWorkspaceSection, inspectedWorkspaceSession, placementText, roomTypeCapacity, scheduleComparison, scheduleReview, setInspectedWorkspaceSession, setScheduleReview, workspaceInputHash } from '../core/schedule-review.ts';
import type { RelaxFlag } from '../core/schedule-review.ts';
import { exportScheduleCsv, openSpreadsheetModal } from '../core/spreadsheet-io.ts';
import { computeScheduleMetrics, currentRoute, loadPresentationExample, scheduleSettings } from '../core/proposal.ts';
import { sharedSemester } from '../core/shared.ts';
import type { Issue } from '../IssueCard.tsx';
import { t, tDay } from '../i18n.ts';

export type ReviewView = ReturnType<typeof reviewView>;
export type FitView = ReturnType<typeof fitView>;
export type CapacityView = ReturnType<typeof capacityView>;
export type RoomsView = ReturnType<typeof roomsView>;
export type Planning = typeof planning;

// Schedule review (#planning), Capacity comparison (#planning/counterfactual), Room comparison
// (#planning/session) and the "ways to fit everything" panel (also on Schedule checks). The
// scheduling engine stays in schedule-review.ts; these shape it for the pages, and `planning`
// holds the pages' changes. Each change calls render(), so the pages work their views out again.

// The shared semester open in this browser, when there is one (frontend/src/core/shared.ts).
function sharedTerm() {
  const s = sharedSemester.snapshot?.();
  return s?.term ? s : null;
}

function issueView(issue: Issue) {
  return { severity: issue.severity, title: issue.title, description: issue.description, text: issue.text, courseIndex: issue.courseIndex };
}

function fitView() {
  const diag = diagnoseWorkspaceFit();
  if (!diag.problemRows.length) return { empty: true as const };
  const knownLabels = new Set(allSessions().map(sessionLabel));
  const inspectable = diag.problemRows.filter((r) => knownLabels.has(r.session));
  const selected = inspectable.find((r) => r.session === inspectedWorkspaceSession) || inspectable[0];
  if (selected) setInspectedWorkspaceSession(selected.session);
  const inputHash = workspaceInputHash(data);
  const ways = fitWaysComparison && fitWaysComparison.inputHash === inputHash ? fitWaysComparison : null;
  return {
    empty: false as const,
    summary: diag.summary,
    unplacedCount: diag.unplacedCount,
    errorCount: diag.errorCount,
    rows: diag.problemRows,
    inspectable: inspectable.map((r) => ({ session: r.session, course: r.course, problem: r.problem })),
    evidence: selected ? inspectWorkspaceSection(selected.session) : null,
    waysToFitAll: diag.waysToFitAll,
    ways: ways && {
      inputHash: ways.inputHash,
      options: ways.options.map((o) => ({
        id: o.id,
        title: o.title,
        placed: o.placed,
        total: o.total,
        unplaced: o.unplaced,
        unrelaxedHard: o.unrelaxedHard,
        moves: o.moves,
        ruleChanges: o.ruleChanges,
      })),
    },
  };
}

function reviewView() {
  const sessions = allSessions();
  const metrics = computeScheduleMetrics();
  const review = scheduleReview;
  const fresh = Boolean(review && review.baseline === JSON.stringify(data));
  const shared = sharedTerm();
  return {
    sessions: sessions.map((s) => ({
      key: sessionKey(s),
      label: sessionLabel(s),
      courseIndex: s.courseIndex,
      placement: placementText(s),
      demand: s.demand,
      fixed: s.fixedTime === true,
    })),
    metrics: {
      sessions: sessions.length,
      unplaced: metrics.unplacedSessions,
      hardErrors: metrics.hardErrors,
      seatFillPct: metrics.seatFillPct,
      wastedSeatHours: metrics.wastedSeatHours,
    },
    settings: {
      stage: scheduleSettings.stage,
      seatWeight: scheduleSettings.seatWeight,
      relax: { ...(scheduleSettings.relax || {}) },
      disruptionFilter: scheduleSettings.disruptionFilter || '',
    },
    relaxLabels: RELAX_OPTION_LABELS,
    review: review && {
      fresh,
      canApply: Boolean(fresh && (review.changes.length || review.constraintChanges?.length)),
      limitReached: Boolean(review.limitReached),
      changes: review.changes.map((c) => ({
        name: c.name,
        changeType: c.changeType,
        before: c.before,
        after: c.after,
        reason: c.reason,
      })),
      constraintChanges: review.constraintChanges || [],
      activeRelaxLabels: review.activeRelaxLabels || [],
      disruption: review.disruption || null,
      before: { unplaced: review.before.unplacedSessions, hardErrors: review.before.hardErrors },
      after: {
        placed: review.after.scheduledCount,
        total: review.after.totalSessions,
        unplaced: review.after.unplacedSessions ?? 0,
      },
      issues: review.issues.map(issueView),
    },
    fit: review ? null : fitView(),
    // With a shared semester open, Generate, Repair and Fit all queue a run on the server.
    shared: shared && {
      name: shared.savedName,
      editable: shared.role !== 'viewer' && !shared.pending,
    },
    online: Boolean(sharedSemester.online),
  };
}

// Capacity comparison: saved before/after measurements and free room capacity by type.
const MEASURES = [
  ['overview.bookedSeatFill', 'seatFillPct', '%'],
  ['planning.unusedBookedCapacity', 'wastedSeatHours', ' seat-hours'],
  ['planning.sectionsOverCapacity', 'overflowSections', ''],
  ['planning.unplacedSessions', 'unplacedSessions', ''],
  ['planning.travelAndTurnaroundFindings', 'travelViolations', ''],
  ['planning.cohortAndRuleFindings', 'cohortClashes', ''],
  ['planning.buildingPreferenceScore', 'avgBuildingScore', ' / 100'],
] as const;
function capacityView() {
  const current = computeScheduleMetrics();
  const comparison = scheduleComparison;
  const daySlots = data.timeStructure.filter((slot) => !scheduleSettings.capacityDay || slot.day === scheduleSettings.capacityDay);
  const blocks = [...new Set(daySlots.map((slot) => `${slot.start}–${slot.end}`))].sort();
  if (!blocks.includes(scheduleSettings.capacitySlot)) scheduleSettings.capacitySlot = '';
  const slots = daySlots
    .filter((slot) => !scheduleSettings.capacitySlot || `${slot.start}–${slot.end}` === scheduleSettings.capacitySlot)
    .sort((a, b) => a.start.localeCompare(b.start));
  return {
    measures: MEASURES.map(([label, key, unit]) => ({
      label,
      unit,
      before: comparison?.before[key],
      after: comparison?.after[key],
      current: current[key],
    })),
    comparison: comparison && { appliedAt: comparison.appliedAt, disruption: comparison.disruption || null },
    days: days,
    blocks,
    day: scheduleSettings.capacityDay,
    block: scheduleSettings.capacitySlot,
    surge: scheduleSettings.surgePercent,
    capacities: roomTypeCapacity(slots),
  };
}

// Room comparison: rooms for one session, ranked by seat fit and building preference
// (roomCandidates in occupancy.ts, with the staff checks of staff.ts), best first; the page can
// order them otherwise.
function roomsView() {
  const sessions = allSessions();
  const session = sessions.find((s) => sessionKey(s) === planningView.session) || sessions.find(isScheduled);
  if (session) planningView.session = sessionKey(session);
  const candidates = session ? roomCandidates(session, planningView.requiredType, planningView.spaceWeight) : [];
  const rows = candidates.map((c) => ({
    code: c.room.code,
    href: roomHref(c.room.code),
    type: roomTitle(c.room.type),
    capacity: c.room.capacity,
    building: c.room.building,
    seatScore: c.seatScore,
    buildingPreference: c.buildingPreference,
    score: c.score,
    reasons: c.reasons,
    current: Boolean(session && c.room.code === session.classroom),
  }));
  return {
    sessions: sessions.map((s) => ({ key: sessionKey(s), label: `${s.name} · ${s.day ? tDay(s.day) : t('notice.noDay')} ${s.start || ''}` })),
    types: data.classroomTypes.map((t) => ({ value: t.name, label: roomTitle(t.name) })),
    session: session && {
      key: sessionKey(session),
      name: session.name,
      day: session.day,
      start: session.start,
      end: session.end,
      demand: session.demand,
      classroom: session.classroom,
      scheduled: isScheduled(session),
    },
    requiredType: planningView.requiredType,
    weight: planningView.spaceWeight,
    rows,
    suitable: rows.filter((r) => !r.reasons.length).length,
  };
}

function focusChanges() {
  document.querySelector<HTMLElement>('#schedule-changes')?.focus();
}

// The page's stage and options as the fields of a shared run (core/shared.ts). The solver has no
// counterpart for splitting sections, nor for relaxing travel and room gaps alone.
function sharedOptions() {
  const { stage, relax } = scheduleSettings;
  const fields: Record<string, string> = {};
  if (stage === 'postreg') fields.freezeTimes = 'on';
  if (stage === 'repair') fields.repairMode = 'on';
  if (relax.unlockFixedTimes) fields.rel_unlockFixedTimes = 'on';
  if (relax.softRulesAndCohorts) Object.assign(fields, { rel_hardRulesToSoft: 'on', rel_academicBlocks: 'soft' });
  if (relax.allowRoomOverflow) fields.rel_allowOverflow = 'on';
  if (relax.ignoreUnavailability) fields.rel_ignoreUnavailability = 'on';
  const left = (['splitOversizedSections', ...(relax.softRulesAndCohorts ? [] : ['relaxTravelAndGap'])] as RelaxFlag[]).filter((k) => relax[k]);
  if (left.length) notify(t('notice.sharedRunLeavesOut', { options: left.map((k) => RELAX_OPTION_LABELS[k]).join('; ') }));
  return fields;
}

function sharedRun(fields: Record<string, string>) {
  const form = new FormData();
  form.set('kind', 'courses');
  form.set('seconds', '30');
  for (const [k, v] of Object.entries({ ...sharedOptions(), ...fields })) form.set(k, v);
  location.hash = 'semesters';
  return sharedSemester.handle('run', form);
}

function generate() {
  if (sharedTerm()) return void sharedRun({ avoidTeaching: 'on' });
  generateScheduleCandidate();
  focusChanges();
}
function repair() {
  if (sharedTerm()) return void sharedRun({ repairMode: 'on' });
  scheduleSettings.stage = 'repair';
  generate();
}
function fitAll() {
  if (sharedTerm()) return void sharedRun({ fitAll: 'on', avoidTeaching: 'on' });
  generateFitAllCandidate();
  focusChanges();
}

export const planning = {
  view: reviewView,
  fit: fitView,
  setStage(stage: string) {
    scheduleSettings.stage = stage;
    setScheduleReview(null);
    render();
  },
  setSeatWeight(weight: number) {
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
      notify(t('notice.wholePercentFrom'));
      render();
      return;
    }
    scheduleSettings.seatWeight = weight;
    setScheduleReview(null);
    render();
  },
  setRelax(key: string, on: boolean) {
    scheduleSettings.relax[key as RelaxFlag] = on;
    setScheduleReview(null);
    render();
  },
  generate,
  repair,
  fitAll,
  quickRelax(key: string) {
    for (const k of Object.keys(RELAX_OPTION_LABELS) as RelaxFlag[]) scheduleSettings.relax[k] = k === key;
    generateScheduleCandidate();
    focusChanges();
  },
  filter(value: string) {
    scheduleSettings.disruptionFilter = value;
    render();
  },
  apply: () => applyScheduleReview(),
  discard() {
    setScheduleReview(null);
    render();
  },
  togglePin(key: string) {
    const session = allSessions().find((s) => sessionKey(s) === key);
    if (!session) return;
    const record = sessionRecord(data, session);
    checkpoint();
    record.fixedTime = record.fixedTime !== true;
    setScheduleReview(null);
    const saved = persist();
    render();
    if (saved) notify(record.fixedTime ? t('notice.meetingFixed') : t('notice.meetingUnlocked'));
  },
  inspect(session: string) {
    setInspectedWorkspaceSession(session);
    render();
    document.querySelector<HTMLElement>('#workspace-inspect-section')?.focus();
  },
  compareWays() {
    computeFitWaysComparison(scheduleSettings.stage, scheduleSettings.seatWeight);
    render();
  },
  previewWay(index: number) {
    const chosen = fitWaysComparison?.options?.[index];
    if (!chosen) return;
    setScheduleReview(chosen.review);
    if (currentRoute() !== 'planning') location.hash = 'planning';
    render();
    focusChanges();
  },
  // "Find ways to fit" buttons on Overview, Timetable and Schedule checks (data-open-fit-all).
  openFitAll() {
    location.hash = 'planning';
    const shared = sharedTerm();
    if (shared && shared.role !== 'viewer' && !shared.pending) return void sharedRun({ fitAll: 'on', avoidTeaching: 'on' });
    generateFitAllCandidate();
    focusChanges();
  },
  capacity: capacityView,
  setCapacity(field: 'surge' | 'day' | 'block', value: string) {
    if (field === 'surge') scheduleSettings.surgePercent = Number(value);
    else scheduleSettings[field === 'day' ? 'capacityDay' : 'capacitySlot'] = value;
    render();
  },
  rooms: roomsView,
  setRooms(field: 'weight' | 'session' | 'requiredType', value: string | number) {
    if (field === 'weight') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
        notify(t('notice.wholePercentBetween'));
        render();
        return false;
      }
      planningView.spaceWeight = value;
    } else planningView[field] = String(value);
    render();
    return true;
  },
  applyRoom: (code: string) => applyRoomCandidate(code),
  exportCsv: () => exportScheduleCsv(),
  openSpreadsheets: () => openSpreadsheetModal(),
  loadPractice: () => loadPresentationExample(),
};

// "Find ways to fit" buttons on Overview, Timetable and Schedule checks.
document.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('[data-open-fit-all]')) planning.openFitAll();
});
