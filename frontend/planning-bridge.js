'use strict';
// Schedule review (#planning) and the "ways to fit everything" panel (also on Schedule checks)
// are drawn by React (frontend/src/planning). The scheduling engine stays in schedule-review.js;
// this bridge hands React a view of it and the actions it needs, as window.DefterdarPlanning.
(() => {
  const listeners = new Map();
  let cachedView = null,
    cachedFit = null,
    cachedCapacity = null,
    cachedRooms = null,
    hosts = {},
    islands = [];

  function emit() {
    cachedView = cachedFit = cachedCapacity = cachedRooms = null;
    const run = () => {
      for (const [listener, visible] of listeners) if (visible()) listener();
    };
    // React draws at once, so code that runs right after render() (focus, tests) sees the page.
    if (window.DefterdarReact?.flush) window.DefterdarReact.flush(run);
    else run();
  }

  // The shared semester open in this browser, when there is one (frontend/shared.js).
  function sharedTerm() {
    const s = window.DefterdarShared?.snapshot?.();
    return s?.term ? s : null;
  }

  function issueView(issue) {
    return { severity: issue.severity, title: issue.title, description: issue.description, courseIndex: issue.courseIndex };
  }

  function fitView() {
    if (cachedFit) return cachedFit;
    const diag = diagnoseWorkspaceFit();
    if (!diag.problemRows.length) return (cachedFit = { empty: true });
    const knownLabels = new Set(allSessions().map(sessionLabel));
    const inspectable = diag.problemRows.filter((r) => knownLabels.has(r.session));
    const selected = inspectable.find((r) => r.session === inspectedWorkspaceSession) || inspectable[0];
    if (selected) inspectedWorkspaceSession = selected.session;
    const inputHash = workspaceInputHash(data);
    const ways = fitWaysComparison && fitWaysComparison.inputHash === inputHash ? fitWaysComparison : null;
    cachedFit = {
      empty: false,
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
    return cachedFit;
  }

  function reviewView() {
    if (cachedView) return cachedView;
    const sessions = allSessions();
    const metrics = computeScheduleMetrics();
    const review = scheduleReview;
    const fresh = Boolean(review && review.baseline === JSON.stringify(data));
    const shared = sharedTerm();
    cachedView = {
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
      online: Boolean(window.DefterdarShared?.online),
    };
    return cachedView;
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
    if (cachedCapacity) return cachedCapacity;
    const current = computeScheduleMetrics();
    const comparison = scheduleComparison;
    const daySlots = data.timeStructure.filter((slot) => !scheduleSettings.capacityDay || slot.day === scheduleSettings.capacityDay);
    const blocks = [...new Set(daySlots.map((slot) => `${slot.start}–${slot.end}`))].sort();
    if (!blocks.includes(scheduleSettings.capacitySlot)) scheduleSettings.capacitySlot = '';
    const slots = daySlots
      .filter((slot) => !scheduleSettings.capacitySlot || `${slot.start}–${slot.end}` === scheduleSettings.capacitySlot)
      .sort((a, b) => a.start.localeCompare(b.start));
    cachedCapacity = {
      measures: MEASURES.map(([label, key, unit]) => ({
        label,
        unit,
        before: comparison?.before[key],
        after: comparison?.after[key],
        current: current[key],
      })),
      comparison: comparison && { appliedAt: comparison.appliedAt, disruption: comparison.disruption || null },
      days,
      blocks,
      day: scheduleSettings.capacityDay,
      block: scheduleSettings.capacitySlot,
      surge: scheduleSettings.surgePercent,
      capacities: roomTypeCapacity(slots),
    };
    return cachedCapacity;
  }

  // Room comparison: rooms for one session, ranked by seat fit and building preference
  // (roomCandidates in occupancy.js, with the staff checks of staff.js).
  let roomSort = 'score-desc';
  function roomsView() {
    if (cachedRooms) return cachedRooms;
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
    // Rooms that pass the checks first, then the chosen order.
    if (roomSort !== 'score-desc') rows.sort((a, b) => Number(a.reasons.length > 0) - Number(b.reasons.length > 0) || compareRecords(a, b, roomSort));
    cachedRooms = {
      sessions: sessions.map((s) => ({ key: sessionKey(s), label: `${s.name} · ${s.day || 'No day'} ${s.start || ''}` })),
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
      sort: roomSort,
      rows,
      suitable: rows.filter((r) => !r.reasons.length).length,
    };
    return cachedRooms;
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

  window.DefterdarPlanning = {
    view: reviewView,
    fit: fitView,
    subscribe(listener, visible = () => true) {
      listeners.set(listener, visible);
      return () => listeners.delete(listener);
    },
    setStage(stage) {
      scheduleSettings.stage = stage;
      scheduleReview = null;
      render();
    },
    setSeatWeight(weight) {
      if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
        notify('Enter a whole percentage from 0 to 100.');
        emit();
        return;
      }
      scheduleSettings.seatWeight = weight;
      scheduleReview = null;
      render();
    },
    setRelax(key, on) {
      (scheduleSettings.relax ||= {})[key] = on;
      scheduleReview = null;
      render();
    },
    generate,
    repair,
    fitAll,
    quickRelax(key) {
      scheduleSettings.relax ||= {};
      for (const k of Object.keys(RELAX_OPTION_LABELS)) scheduleSettings.relax[k] = k === key;
      generateScheduleCandidate();
      focusChanges();
    },
    filter(value) {
      scheduleSettings.disruptionFilter = value;
      render();
    },
    apply: () => applyScheduleReview(),
    discard() {
      scheduleReview = null;
      render();
    },
    togglePin(key) {
      const session = allSessions().find((s) => sessionKey(s) === key);
      if (!session) return;
      const record = sessionRecord(data, session);
      checkpoint();
      record.fixedTime = record.fixedTime !== true;
      scheduleReview = null;
      const saved = persist();
      render();
      if (saved) notify(record.fixedTime ? 'Meeting time fixed.' : 'Meeting time unlocked.');
    },
    inspect(session) {
      inspectedWorkspaceSession = session;
      render();
      document.querySelector('#workspace-inspect-section')?.focus();
    },
    compareWays() {
      computeFitWaysComparison(scheduleSettings.stage, scheduleSettings.seatWeight);
      render();
    },
    previewWay(index) {
      const chosen = fitWaysComparison?.options?.[index];
      if (!chosen) return;
      scheduleReview = chosen.review;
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
    setCapacity(field, value) {
      if (field === 'surge') scheduleSettings.surgePercent = Number(value);
      else scheduleSettings[field === 'day' ? 'capacityDay' : 'capacitySlot'] = value;
      render();
    },
    rooms: roomsView,
    setRooms(field, value) {
      if (field === 'sort') roomSort = value;
      else if (field === 'weight') {
        if (!Number.isInteger(value) || value < 0 || value > 100) {
          notify('Enter a whole percentage between 0 and 100.');
          emit();
          return false;
        }
        planningView.spaceWeight = value;
      } else planningView[field] = value;
      render();
      return true;
    },
    applyRoom: (code) => applyRoomCandidate(code),
    exportCsv: () => exportScheduleCsv(),
    openSpreadsheets: () => openSpreadsheetModal(),
    loadPractice: () => loadPresentationExample(),
  };

  // #planning, #planning/counterfactual and #planning/session: one React page each, kept between visits.
  const PAGES = {
    planning: ['planning-root', 'Schedule review', 'Generate candidate placements and review the changes before applying them.'],
    'planning/counterfactual': ['capacity-root', 'Capacity comparison', 'Review saved schedule results and room availability for the current timetable.'],
    'planning/session': ['rooms-root', 'Room comparison', 'Compare room choices for a teaching session and explain the checks behind each one.'],
  };
  planningPage = function () {
    const route = PAGES[currentRoute()] ? currentRoute() : 'planning';
    const [id, title, description] = PAGES[route];
    const react = window.DefterdarReact;
    if (!react) {
      // The React bundle loads after the classic scripts and renders the page again.
      main.innerHTML = heading(title, description) + '<p role="status">Loading…</p>';
      return;
    }
    if (!hosts[route]) {
      const element = document.createElement('div');
      element.id = id;
      element.dataset.reactRoot = '';
      react.mount(route, element);
      hosts[route] = element;
    }
    // Re-inserting the same node would drop focus from the field just committed.
    if (main.childElementCount !== 1 || main.firstElementChild !== hosts[route]) main.replaceChildren(hosts[route]);
  };

  // Other pages (Schedule checks) place the panel as an island that React fills in.
  renderFitDiagnosticsPanel = function (surface = 'planning') {
    return '<div data-react-island="fit-diagnostics" data-surface="' + esc(surface) + '" data-react-root></div>';
  };

  function mountIslands() {
    const react = window.DefterdarReact;
    islands = islands.filter((island) => {
      if (island.element.isConnected) return true;
      island.unmount();
      return false;
    });
    if (!react) return;
    for (const element of document.querySelectorAll('[data-react-island]:not([data-mounted])')) {
      element.dataset.mounted = '';
      islands.push({ element, unmount: react.mountIsland(element.dataset.reactIsland, element, { ...element.dataset }) });
    }
  }

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    mountIslands();
    emit();
  };
  window.addEventListener('defterdar-react-ready', () => render());
})();
