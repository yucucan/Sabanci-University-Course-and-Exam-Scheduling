'use strict';
// Schedule review (#planning) and the "ways to fit everything" panel (also on Schedule checks)
// are drawn by React (frontend/src/planning). The scheduling engine stays in schedule-review.js;
// this bridge hands React a view of it and the actions it needs, as window.DefterdarPlanning.
(() => {
  const listeners = new Map();
  let cachedView = null,
    cachedFit = null,
    host,
    islands = [];

  function emit() {
    cachedView = cachedFit = null;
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

  function planningView() {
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
    view: planningView,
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
    exportCsv: () => exportScheduleCsv(),
    openSpreadsheets: () => openSpreadsheetModal(),
    loadPractice: () => loadPresentationExample(),
  };

  scheduleReviewPage = function () {
    const react = window.DefterdarReact;
    if (!react) {
      // The React bundle loads after the classic scripts and renders the page again.
      main.innerHTML =
        heading('Schedule review', 'Generate candidate placements and review the changes before applying them.') +
        '<p role="status">Loading…</p>';
      return;
    }
    if (!host) {
      host = document.createElement('div');
      host.id = 'planning-root';
      host.dataset.reactRoot = '';
      react.mount('planning', host);
    }
    main.replaceChildren(host);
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
