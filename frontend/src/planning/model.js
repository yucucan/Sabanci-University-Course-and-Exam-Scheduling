import { classic } from '../classic.js';

// Schedule review (#planning), Capacity comparison (#planning/counterfactual), Room comparison
// (#planning/session) and the "ways to fit everything" panel (also on Schedule checks). The
// scheduling engine stays in schedule-review.js; these shape it for the pages, and `planning`
// holds the pages' changes. Each change calls render(), so the pages work their views out again.

// The shared semester open in this browser, when there is one (frontend/src/core/shared.js).
function sharedTerm() {
  const s = window.DefterdarShared?.snapshot?.();
  return s?.term ? s : null;
}

function issueView(issue) {
  return { severity: issue.severity, title: issue.title, description: issue.description, courseIndex: issue.courseIndex };
}

function fitView() {
  const diag = classic.diagnoseWorkspaceFit();
  if (!diag.problemRows.length) return { empty: true };
  const knownLabels = new Set(classic.allSessions().map(classic.sessionLabel));
  const inspectable = diag.problemRows.filter((r) => knownLabels.has(r.session));
  const selected = inspectable.find((r) => r.session === classic.inspectedWorkspaceSession) || inspectable[0];
  if (selected) classic.inspectedWorkspaceSession = selected.session;
  const inputHash = classic.workspaceInputHash(classic.data);
  const ways = classic.fitWaysComparison && classic.fitWaysComparison.inputHash === inputHash ? classic.fitWaysComparison : null;
  return {
    empty: false,
    summary: diag.summary,
    unplacedCount: diag.unplacedCount,
    errorCount: diag.errorCount,
    rows: diag.problemRows,
    inspectable: inspectable.map((r) => ({ session: r.session, course: r.course, problem: r.problem })),
    evidence: selected ? classic.inspectWorkspaceSection(selected.session) : null,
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
  const sessions = classic.allSessions();
  const metrics = classic.computeScheduleMetrics();
  const review = classic.scheduleReview;
  const fresh = Boolean(review && review.baseline === JSON.stringify(classic.data));
  const shared = sharedTerm();
  return {
    sessions: sessions.map((s) => ({
      key: classic.sessionKey(s),
      label: classic.sessionLabel(s),
      courseIndex: s.courseIndex,
      placement: classic.placementText(s),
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
      stage: classic.scheduleSettings.stage,
      seatWeight: classic.scheduleSettings.seatWeight,
      relax: { ...(classic.scheduleSettings.relax || {}) },
      disruptionFilter: classic.scheduleSettings.disruptionFilter || '',
    },
    relaxLabels: classic.RELAX_OPTION_LABELS,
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
    online: Boolean(window.DefterdarShared?.online),
  };
}

// Capacity comparison: saved before/after measurements and free room capacity by type.
const MEASURES = [
  ['Booked seat fill', 'seatFillPct', '%'],
  ['Unused booked capacity', 'wastedSeatHours', ' seat-hours'],
  ['Sections over capacity', 'overflowSections', ''],
  ['Unplaced sessions', 'unplacedSessions', ''],
  ['Travel and turnaround findings', 'travelViolations', ''],
  ['Cohort and rule findings', 'cohortClashes', ''],
  ['Building preference score', 'avgBuildingScore', ' / 100'],
];
function capacityView() {
  const current = classic.computeScheduleMetrics();
  const comparison = classic.scheduleComparison;
  const daySlots = classic.data.timeStructure.filter((slot) => !classic.scheduleSettings.capacityDay || slot.day === classic.scheduleSettings.capacityDay);
  const blocks = [...new Set(daySlots.map((slot) => `${slot.start}–${slot.end}`))].sort();
  if (!blocks.includes(classic.scheduleSettings.capacitySlot)) classic.scheduleSettings.capacitySlot = '';
  const slots = daySlots
    .filter((slot) => !classic.scheduleSettings.capacitySlot || `${slot.start}–${slot.end}` === classic.scheduleSettings.capacitySlot)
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
    days: classic.days,
    blocks,
    day: classic.scheduleSettings.capacityDay,
    block: classic.scheduleSettings.capacitySlot,
    surge: classic.scheduleSettings.surgePercent,
    capacities: classic.roomTypeCapacity(slots),
  };
}

// Room comparison: rooms for one session, ranked by seat fit and building preference
// (roomCandidates in occupancy.js, with the staff checks of staff.js), best first; the page can
// order them otherwise.
function roomsView() {
  const sessions = classic.allSessions();
  const session = sessions.find((s) => classic.sessionKey(s) === classic.planningView.session) || sessions.find(classic.isScheduled);
  if (session) classic.planningView.session = classic.sessionKey(session);
  const candidates = session ? classic.roomCandidates(session, classic.planningView.requiredType, classic.planningView.spaceWeight) : [];
  const rows = candidates.map((c) => ({
    code: c.room.code,
    href: classic.roomHref(c.room.code),
    type: classic.roomTitle(c.room.type),
    capacity: c.room.capacity,
    building: c.room.building,
    seatScore: c.seatScore,
    buildingPreference: c.buildingPreference,
    score: c.score,
    reasons: c.reasons,
    current: Boolean(session && c.room.code === session.classroom),
  }));
  return {
    sessions: sessions.map((s) => ({ key: classic.sessionKey(s), label: `${s.name} · ${s.day || 'No day'} ${s.start || ''}` })),
    types: classic.data.classroomTypes.map((t) => ({ value: t.name, label: classic.roomTitle(t.name) })),
    session: session && {
      key: classic.sessionKey(session),
      name: session.name,
      day: session.day,
      start: session.start,
      end: session.end,
      demand: session.demand,
      classroom: session.classroom,
      scheduled: classic.isScheduled(session),
    },
    requiredType: classic.planningView.requiredType,
    weight: classic.planningView.spaceWeight,
    rows,
    suitable: rows.filter((r) => !r.reasons.length).length,
  };
}

function focusChanges() {
  document.querySelector('#schedule-changes')?.focus();
}

function sharedRun(fields) {
  const form = new FormData();
  form.set('kind', 'courses');
  form.set('seconds', '30');
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  location.hash = 'semesters';
  return window.DefterdarShared.handle('run', form);
}

function generate() {
  if (sharedTerm()) return void sharedRun({ avoidTeaching: 'on' });
  classic.generateScheduleCandidate();
  focusChanges();
}
function repair() {
  if (sharedTerm()) return void sharedRun({ repairMode: 'on' });
  classic.scheduleSettings.stage = 'repair';
  generate();
}
function fitAll() {
  if (sharedTerm()) return void sharedRun({ fitAll: 'on', avoidTeaching: 'on' });
  classic.generateFitAllCandidate();
  focusChanges();
}

export const planning = {
  view: reviewView,
  fit: fitView,
  setStage(stage) {
    classic.scheduleSettings.stage = stage;
    classic.scheduleReview = null;
    classic.render();
  },
  setSeatWeight(weight) {
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
      classic.notify('Enter a whole percentage from 0 to 100.');
      classic.render();
      return;
    }
    classic.scheduleSettings.seatWeight = weight;
    classic.scheduleReview = null;
    classic.render();
  },
  setRelax(key, on) {
    (classic.scheduleSettings.relax ||= {})[key] = on;
    classic.scheduleReview = null;
    classic.render();
  },
  generate,
  repair,
  fitAll,
  quickRelax(key) {
    classic.scheduleSettings.relax ||= {};
    for (const k of Object.keys(classic.RELAX_OPTION_LABELS)) classic.scheduleSettings.relax[k] = k === key;
    classic.generateScheduleCandidate();
    focusChanges();
  },
  filter(value) {
    classic.scheduleSettings.disruptionFilter = value;
    classic.render();
  },
  apply: () => classic.applyScheduleReview(),
  discard() {
    classic.scheduleReview = null;
    classic.render();
  },
  togglePin(key) {
    const session = classic.allSessions().find((s) => classic.sessionKey(s) === key);
    if (!session) return;
    const record = classic.sessionRecord(classic.data, session);
    classic.checkpoint();
    record.fixedTime = record.fixedTime !== true;
    classic.scheduleReview = null;
    const saved = classic.persist();
    classic.render();
    if (saved) classic.notify(record.fixedTime ? 'Meeting time fixed.' : 'Meeting time unlocked.');
  },
  inspect(session) {
    classic.inspectedWorkspaceSession = session;
    classic.render();
    document.querySelector('#workspace-inspect-section')?.focus();
  },
  compareWays() {
    classic.computeFitWaysComparison(classic.scheduleSettings.stage, classic.scheduleSettings.seatWeight);
    classic.render();
  },
  previewWay(index) {
    const chosen = classic.fitWaysComparison?.options?.[index];
    if (!chosen) return;
    classic.scheduleReview = chosen.review;
    if (classic.currentRoute() !== 'planning') location.hash = 'planning';
    classic.render();
    focusChanges();
  },
  // "Find ways to fit" buttons on Overview, Timetable and Schedule checks (data-open-fit-all).
  openFitAll() {
    location.hash = 'planning';
    const shared = sharedTerm();
    if (shared && shared.role !== 'viewer' && !shared.pending) return void sharedRun({ fitAll: 'on', avoidTeaching: 'on' });
    classic.generateFitAllCandidate();
    focusChanges();
  },
  capacity: capacityView,
  setCapacity(field, value) {
    if (field === 'surge') classic.scheduleSettings.surgePercent = Number(value);
    else classic.scheduleSettings[field === 'day' ? 'capacityDay' : 'capacitySlot'] = value;
    classic.render();
  },
  rooms: roomsView,
  setRooms(field, value) {
    if (field === 'weight') {
      if (!Number.isInteger(value) || value < 0 || value > 100) {
        classic.notify('Enter a whole percentage between 0 and 100.');
        classic.render();
        return false;
      }
      classic.planningView.spaceWeight = value;
    } else classic.planningView[field] = value;
    classic.render();
    return true;
  },
  applyRoom: (code) => classic.applyRoomCandidate(code),
  exportCsv: () => classic.exportScheduleCsv(),
  openSpreadsheets: () => classic.openSpreadsheetModal(),
  loadPractice: () => classic.loadPresentationExample(),
};

// "Find ways to fit" buttons on Overview, Timetable and Schedule checks.
document.addEventListener('click', (event) => {
  if (event.target.closest('[data-open-fit-all]')) planning.openFitAll();
});
