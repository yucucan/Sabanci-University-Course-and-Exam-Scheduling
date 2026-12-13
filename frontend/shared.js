'use strict';
(() => {
  const localPersist = persist,
    localRender = render;
  const localUndo = document.querySelector('#undo').onclick;
  const localCheckpoint = checkpoint;
  let ownRevisions = [];
  checkpoint = function () {
    if (!term) localCheckpoint();
  };
  const badge = document.createElement('a');
  badge.href = '#semesters';
  badge.setAttribute('aria-live', 'polite');
  document.querySelector('header small').after(badge);
  let user,
    term,
    revision,
    baseline,
    localState,
    role,
    savedName,
    pending,
    saving = false;
  let initialized = false;
  let choosingAccount = false;
  let session,
    terms = [],
    jobs = [],
    revisions = [],
    historicalArchive = null,
    report,
    comparison,
    message = '',
    error = '',
    refreshTimer;
  let refreshing = false,
    generation = 0,
    loginEmail = '',
    inspectedSection = '',
    busy = false;
  let pollFailures = 0;
  // ?storage=local keeps the browser workspace: no database semester is opened automatically.
  const localOnly = (() => {
    try {
      return new URLSearchParams(location.search).get('storage') === 'local';
    } catch {
      return false;
    }
  })();
  // Lets the topbar's Import and Restore actions say that they replace a shared semester.
  window.sharedSemesterName = () => (term ? savedName : '');
  const isJsdomEnv = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
  const isHttpHost =
    !isJsdomEnv &&
    typeof fetch === 'function' &&
    typeof location !== 'undefined' &&
    /^https?:$/i.test(location.protocol || '');
  const dbHeaderBar = document.createElement('div');
  dbHeaderBar.id = 'db-header-bar';
  dbHeaderBar.className = 'db-header-bar';
  dbHeaderBar.hidden = true;
  document.querySelector('header > div')?.append(dbHeaderBar);
  const current = () => location.hash.split('/')[0] === '#semesters';
  const key = () => 'semester-draft:' + user.id + ':' + term;
  function status(value) {
    badge.textContent = term ? savedName + ' · ' + value : '';
  }
  function remember() {
    if (!pending) return;
    try {
      sessionStorage.setItem(key(), JSON.stringify(pending));
    } catch {
      status('Draft in memory · export before leaving');
    }
  }
  async function api(action, fields = {}) {
    if (typeof fetch !== 'function' || location.protocol === 'file:')
      throw Error('Run npm start and open the local website to use shared semesters.');
    const res = await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, term, ...fields }),
    });
    let value;
    try {
      value = await res.json();
    } catch {
      throw Error('Shared semesters are unavailable on this host.');
    }
    if (!res.ok) throw Error(value.error || 'The request failed.');
    return value;
  }
  function assignIds() {
    function identify(rows) {
      for (const row of rows) row._id ||= feedbackKey();
    }
    for (const rows of Object.values(data)) if (Array.isArray(rows)) identify(rows);
    for (const c of data.courses) for (const rows of [c.sections, c.labs, c.distributions]) identify(rows);
  }
  function sameValue(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
  }
  async function flush() {
    if (!pending || saving) return;
    saving = true;
    const draft = pending;
    let again = false;
    try {
      status('Saving');
      const saved = await api('save', draft);
      revision = saved.revision;
      baseline = saved.state;
      ownRevisions.push(saved.operationRevision ?? saved.revision);
      if (ownRevisions.length > 20) ownRevisions.shift();
      error = '';
      if (pending !== draft) {
        // Edits made while this save was in flight: send them next. They were made on top of the
        // draft, so when the saved state is exactly the draft (nobody else changed anything) they
        // start from the new revision; otherwise they keep the draft's base and the server merges
        // them like any other concurrent change. Starting from the old base when the draft is
        // already saved would make a field edited twice (Available, Preferred, Unavailable) look
        // like a conflict with the first save.
        if (sameValue(saved.state, draft.state)) pending.revision = saved.revision;
        again = true;
        remember();
        status('Saving');
      } else {
        data = clone(baseline);
        pending = null;
        sessionStorage.removeItem(key());
        status('Saved revision ' + revision);
      }
    } catch (e) {
      error = e.message;
      status('Unsaved draft · open Shared semesters');
    } finally {
      saving = false;
      if (again) void flush();
      else render();
    }
  }
  persist = function () {
    if (!term) return localPersist();
    if (role !== 'viewer' && saving && pending && !error) {
      // Keep editing while the previous save is on its way; the newest state is sent right after it.
      assignIds();
      pending = { operation: feedbackKey(), revision: pending.revision, state: clone(data) };
      remember();
      return false;
    }
    if (role === 'viewer' || saving || pending) {
      data = clone(pending?.state || baseline);
      notify(
        role === 'viewer'
          ? 'This semester is read-only.'
          : 'Resolve the pending save in Shared semesters before editing.',
      );
      queueMicrotask(render);
      return false;
    }
    assignIds();
    pending = { operation: feedbackKey(), revision, state: clone(data) };
    remember();
    void flush();
    return false;
  };
  function clearReview() {
    scheduleReview = null;
    examReview = null;
    ownRevisions = [];
    undoHistory.length = 0;
    document.querySelector('#undo').disabled = true;
  }
  async function open(id) {
    if (saving || pending) throw Error('Resolve the pending save before switching semesters.');
    const snapshot = await api('open', { term: id });
    if (!term) localState = clone(data);
    const sameTerm = term === id;
    const keptRevisions = sameTerm ? ownRevisions.filter((r) => r <= snapshot.revision) : [];
    term = id;
    revision = snapshot.revision;
    role = snapshot.role;
    savedName = snapshot.name;
    baseline = snapshot.state;
    data = clone(baseline);
    clearReview();
    ownRevisions = keptRevisions;
    report = comparison = null;
    sessionStorage.setItem('active-semester', id);
    try {
      pending = JSON.parse(sessionStorage.getItem(key()) || 'null');
    } catch {
      pending = null;
    }
    if (pending) data = clone(pending.state);
    status(pending ? 'Unsaved draft' : 'Saved revision ' + revision);
    generation++;
    await lists();
  }
  function leave() {
    if (saving || pending) throw Error('Resolve the pending save before leaving.');
    term = null;
    data = localState || data;
    localState = null;
    baseline = null;
    jobs = [];
    revisions = [];
    report = comparison = null;
    clearReview();
    status('');
    sessionStorage.removeItem('active-semester');
    generation++;
  }
  async function lists() {
    if (!term) return;
    const id = term;
    const [runs, history] = await Promise.all([api('runs'), api('history')]);
    if (id === term) {
      jobs = runs.jobs;
      revisions = history.history;
    }
  }
  async function initialize() {
    const [s, hist] = await Promise.all([
      api('session'),
      fetch('/api/historical-semesters')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    historicalArchive = hist;
    const archiveBadge = document.getElementById('badge-semesters');
    if (archiveBadge) {
      const count = hist?.terms?.length || 0;
      archiveBadge.textContent = String(count);
      archiveBadge.hidden = !count;
    }
    user = s.user;
    if (user) {
      terms = (await api('list')).terms;
      let id = null;
      try {
        id = sessionStorage.getItem('active-semester');
      } catch {}
      if (id && terms.some((t) => t.id === id)) {
        await open(id);
      } else {
        try {
          sessionStorage.removeItem('active-semester');
        } catch {}
        if (!current() && !localOnly && terms.length > 0) {
          await open(terms[0].id);
        }
      }
    }
  }
  function updateHeaderBar() {
    if (!isHttpHost || !initialized || !dbHeaderBar) return;
    if (error && !user) {
      dbHeaderBar.hidden = true;
      return;
    }
    dbHeaderBar.hidden = false;
    const statusDot = term ? '<span class="db-dot is-live" aria-hidden="true"></span>PostgreSQL Live' : '<span class="db-dot" aria-hidden="true"></span>PostgreSQL Ready';
    const switcher =
      terms.length > 0
        ? '<select id="header-db-semester" aria-label="Switch database semester">' +
          '<option value=""' + (!term ? ' selected' : '') + '>Local browser workspace</option>' +
          terms
            .map(
              (t) =>
                '<option value="' +
                esc(t.id) +
                '" ' +
                (t.id === term ? 'selected' : '') +
                '>' +
                esc(t.name) +
                '</option>',
            )
            .join('') +
          '</select>'
        : '';
    const archiveLink =
      !current() && historicalArchive?.terms?.length
        ? '<a class="db-archive-pill" href="#semesters">83 BannerWeb terms →</a>'
        : '';
    dbHeaderBar.innerHTML = '<span class="db-pill">' + statusDot + '</span>' + switcher + archiveLink;
    const sel = dbHeaderBar.querySelector('#header-db-semester');
    if (sel) {
      sel.onchange = (ev) => {
        const nextId = ev.target.value;
        if (busy || saving || pending) {
          ev.target.value = term || '';
          notify(pending ? 'Resolve the pending save in Shared semesters first.' : 'Wait for the current operation to finish.');
          return;
        }
        if (nextId && nextId !== term) void handle('open-id', null, nextId);
        else if (!nextId && term) void handle('leave');
      };
    }
  }
  function init() {
    if (!session) {
      session = initialize()
        .catch((e) => {
          error = e.message;
        })
        .finally(() => {
          initialized = true;
          updateHeaderBar();
          if (current() || term) render();
        });
    }
  }
  function rows(items) {
    if (!items?.length) return '<p>No records.</p>';
    const cols = [...new Set(items.flatMap((item) => Object.keys(item)))];
    return (
      '<div class="table-wrap"><table><thead><tr>' +
      cols.map((k) => '<th>' + esc(k) + '</th>').join('') +
      '</tr></thead><tbody>' +
      items
        .map((item) => '<tr>' + cols.map((k) => '<td>' + esc(item[k]) + '</td>').join('') + '</tr>')
        .join('') +
      '</tbody></table></div>'
    );
  }
  const button = (action, label, attrs = '') =>
    '<button type="button" data-sem="' + action + '" ' + attrs + '>' + esc(label) + '</button>';
  function sectionEvidenceInspector(run) {
    const r = run.report || {},
      diag = r.diagnostics,
      cards = diag?.sectionEvidence || [],
      cert = diag?.certifiedSummary,
      stale = revision !== run.revision;
    if (!cards.length && !cert?.minTotalOmitted) return '';
    let out = '';
    if (stale) {
      out +=
        '<div class="notice"><strong>Stale evidence warning:</strong> Semester inputs are now at revision ' +
        esc(String(revision)) +
        ', while these bounds and blockers were computed on revision ' +
        esc(String(run.revision)) +
        ' (input hash <code>' +
        esc(diag?.inputHash || r.provenance?.inputHash || '') +
        '</code>). Re-run preview to recompute after input or rule edits.</div>';
    }
    if (cert?.minTotalOmitted > 0) {
      out +=
        '<details open class="relax-details"><summary>Certified combinatorial capacity bounds (upper bound: ' +
        esc(String(cert.upperBoundPlaced)) +
        ' / ' +
        esc(String(cert.totalSections)) +
        ' sections, at least ' +
        esc(String(cert.minTotalOmitted)) +
        ' omitted)</summary>' +
        '<p><strong>Proof scope (revision ' +
        esc(String(run.revision)) +
        ', input hash <code>' +
        esc(diag?.inputHash || '') +
        '</code>):</strong> Disjoint counting bounds establish that at least <strong>' +
        esc(String(cert.minTotalOmitted)) +
        '</strong> section(s) cannot fit simultaneously under the supplied inputs and strict rules' +
        (cert.meetsCertifiedUpperBound
          ? ' — this run achieved the exact certified upper bound of <strong>' +
            esc(String(cert.placedSections)) +
            '</strong> placed sections.'
          : '.') +
        ' Counting bounds do <strong>not</strong> select which specific named section must be omitted.</p>' +
        (cert.disjointBounds?.length
          ? '<ul>' +
            cert.disjointBounds
              .map(
                (b) =>
                  '<li><strong>' +
                  esc(b.scope) +
                  ' (at least ' +
                  esc(String(b.minOmitted)) +
                  ' omitted):</strong> ' +
                  esc(b.arithmetic) +
                  '</li>',
              )
              .join('') +
            '</ul>'
          : '') +
        '</details>';
    }
    if (!cards.length) return out;
    const preferred =
      cards.find((c) => c.section === inspectedSection) ||
      cards.find((c) => c.course.startsWith('SPS 101')) ||
      cards[0];
    inspectedSection = preferred.section;
    const ruleSummary = Object.entries(preferred.eliminationCounts?.byRule || {})
      .map(([rule, cnt]) => esc(rule) + ': ' + esc(String(cnt)))
      .join(' · ');
    const canAct = role !== 'viewer' && !stale && run.kind === 'courses';
    out +=
      '<details open class="relax-details evidence-inspector"><summary>Why wasn’t this section placed? · Section &amp; policy evidence (' +
      esc(String(cards.length)) +
      ' unplaced)</summary>' +
      '<div class="evidence-picker"><label>Select unplaced section <select data-sem-inspect-section>' +
      cards
        .map(
          (c) =>
            '<option value="' +
            esc(c.section) +
            '"' +
            (c.section === preferred.section ? ' selected' : '') +
            '>' +
            esc(c.section + ' · ' + c.course + ' (' + c.activityType + ') — ' + c.tierLabel.split('·')[0].trim()) +
            '</option>',
        )
        .join('') +
      '</select></label></div>' +
      '<div class="evidence-card">' +
      '<p><span class="tag">' +
      esc(preferred.tierLabel) +
      '</span> <span class="tag">' +
      esc(
        preferred.sectionInevitable
          ? 'Individually impossible under current inputs'
          : preferred.canFitWithoutMovingOthers
            ? 'Semester can fit +1 section now'
            : 'Could replace another placed section (not individually inevitable)',
      ) +
      '</span></p>' +
      '<div class="table-wrap"><table><tbody>' +
      '<tr><th>Section &amp; type</th><td>' +
      esc(preferred.section + ' · ' + preferred.course + ' · ' + preferred.activityType) +
      ' (demand ' +
      esc(String(preferred.demand)) +
      ', needs ' +
      esc(String(preferred.neededSeats)) +
      ' seats, parts: ' +
      esc((preferred.partLengths || []).join('+') + ' block(s)') +
      ', ' +
      esc(preferred.dateRange) +
      ')</td></tr>' +
      '<tr><th>Linked activities</th><td>' +
      esc(preferred.linkedActivities) +
      '</td></tr>' +
      '<tr><th>Imported instructor &amp; role</th><td><strong>' +
      esc(preferred.instructor) +
      '</strong> — ' +
      esc(preferred.instructorRoleNote) +
      '</td></tr>' +
      '<tr><th>Academic blocks</th><td>' +
      esc(preferred.academicBlocks?.length ? preferred.academicBlocks.join(', ') : 'None') +
      '</td></tr>' +
      '<tr><th>Eligible rooms</th><td>' +
      esc(String(preferred.eligibleRooms?.count ?? 0)) +
      ' compatible room(s) (max ' +
      esc(String(preferred.eligibleRooms?.maxCompatibleCapacity ?? 0)) +
      ' seats, type: ' +
      esc(preferred.eligibleRooms?.requiredType || 'Any') +
      (preferred.eligibleRooms?.sampleRooms?.length
        ? ' · e.g. ' + esc(preferred.eligibleRooms.sampleRooms.join(', '))
        : '') +
      ')</td></tr>' +
      '<tr><th>What this establishes</th><td>' +
      esc(preferred.verdict) +
      ' <em>(' +
      esc(preferred.proofScope) +
      ')</em></td></tr>' +
      '<tr><th>What this does NOT establish</th><td>' +
      esc(preferred.whatItDoesNotEstablish) +
      '</td></tr>' +
      '<tr><th>Decision needed</th><td><strong>' +
      esc(preferred.decisionNeeded) +
      '</strong></td></tr>' +
      '</tbody></table></div>' +
      '<p><strong>Candidate time-window breakdown (Part ' +
      esc(String((preferred.inspectedPartIndex ?? 0) + 1)) +
      ', ' +
      esc(String(preferred.inspectedPartBlocks ?? 1)) +
      ' block(s)):</strong> ' +
      esc(String(preferred.eliminationCounts?.totalGridWindows ?? 0)) +
      ' grid windows · ' +
      esc(String(preferred.eliminationCounts?.selfValidWindows ?? 0)) +
      ' self-feasible · ' +
      esc(String(preferred.eliminationCounts?.openWindows ?? 0)) +
      ' open now' +
      (ruleSummary ? ' (' + ruleSummary + ')' : '') +
      '</p>' +
      (preferred.candidateWindows?.length
        ? '<details><summary>Inspect all ' +
          esc(String(preferred.candidateWindows.length)) +
          ' candidate time windows &amp; eliminating rules</summary><div class="table-wrap"><table><thead><tr><th>Window</th><th>Status</th><th>Rule</th><th>Blocking assignment or open rooms</th></tr></thead><tbody>' +
          preferred.candidateWindows
            .map(
              (w) =>
                '<tr><td>' +
                esc(w.window) +
                '</td><td>' +
                esc(w.status) +
                '</td><td>' +
                esc(w.rule) +
                '</td><td>' +
                esc(w.detail) +
                '</td></tr>',
            )
            .join('') +
          '</tbody></table></div></details>'
        : '') +
      (canAct
        ? '<p>' +
          (preferred.instructorRoleStatus === 'uncertain_coordinator'
            ? button(
                'preview-scope',
                'Preview hypothetical: non-lecture coordinator / TA role',
                'data-id="' + esc(run.id + ':coordinator') + '"',
              )
            : '') +
          (preferred.academicBlocks?.length
            ? button(
                'preview-scope',
                'Preview hypothetical: multi-section block choice',
                'data-id="' + esc(run.id + ':blocks_choice') + '"',
              )
            : '') +
          '<a class="button" href="#courses">Verify course &amp; instructor records →</a></p>'
        : '') +
      '</div></details>';
    return out;
  }
  function diagnosticsView(run) {
    const r = run.report || {},
      diag = r.diagnostics,
      rel = r.relaxationReport,
      totalItems = r.metrics?.sections ?? r.metrics?.exams ?? 0,
      placedItems = r.metrics?.placed ?? 0,
      budgetSec = r.provenance?.configuredBudgetSeconds ?? run.settings?.seconds ?? 30;
    let out = '';
    if (rel?.activeRelaxations?.length) {
      const strictUnp = rel.strictBaselineUnplaced;
      const startUnp = rel.unplacedWithStartingSettings;
      const comparisonLine =
        strictUnp !== null && strictUnp !== undefined
          ? '<p><strong>Side-by-side comparison:</strong> Strict baseline placed <strong>' +
            esc(String(totalItems - strictUnp)) +
            '/' +
            esc(String(totalItems)) +
            '</strong> (' +
            esc(String(strictUnp)) +
            ' unplaced, 0 exceptions) vs. <strong>Best scenario found within ' +
            esc(String(budgetSec)) +
            ' seconds</strong> placing <strong>' +
            esc(String(placedItems)) +
            '/' +
            esc(String(totalItems)) +
            '</strong> (' +
            esc(String(rel.totalExceptions ?? 0)) +
            ' audited exceptions). <em>Hypothetical relaxation preview — not approved university policy.</em></p>'
          : startUnp !== undefined
            ? '<p><strong>Unplaced with your starting settings:</strong> <strong>' +
              esc(String(startUnp)) +
              '</strong> (no separate strict baseline was run because starting settings already relaxed rules). Final preview placed <strong>' +
              esc(String(placedItems)) +
              '/' +
              esc(String(totalItems)) +
              '</strong> within ' +
              esc(String(budgetSec)) +
              ' seconds. <em>Hypothetical relaxation preview — not approved university policy.</em></p>'
            : '<p><em>Hypothetical relaxation preview — not approved university policy.</em></p>';
      out +=
        '<details open class="relax-details"><summary>Hypothetical constraint changes &amp; exceptions (' +
        esc(String(rel.totalExceptions ?? 0)) +
        ' exception(s))</summary>' +
        comparisonLine +
        '<h3>Rules changed in this preview</h3><ul>' +
        rel.activeRelaxations.map((label) => '<li>' + esc(label) + '</li>').join('') +
        '</ul><h3>Audited rule exceptions</h3>' +
        (rel.exceptions?.length
          ? rows(rel.exceptions)
          : '<p>No rule exceptions were required in the final placement.</p>') +
        (diag?.strictUnplacedGroups?.length
          ? '<details><summary>Sessions unplaced under strict baseline (' +
            esc(String(strictUnp ?? diag.strictUnplacedGroups.length)) +
            ')</summary>' +
            rows(diag.strictUnplacedGroups) +
            '</details>'
          : diag?.startingUnplacedGroups?.length
            ? '<details><summary>Sessions unplaced with your starting settings (' +
              esc(String(startUnp ?? diag.startingUnplacedGroups.length)) +
              ')</summary>' +
              rows(diag.startingUnplacedGroups) +
              '</details>'
            : '') +
        '</details>';
    }
    out += sectionEvidenceInspector(run);
    if (diag?.unplacedGroups?.length) {
      out +=
        '<details open class="relax-details"><summary>Grouped unplaced summary &amp; hypothetical ways to fit (' +
        esc(String(diag.unplacedCount ?? diag.unplacedGroups.length)) +
        ' unplaced)</summary><p>' +
        esc(diag.summary || '') +
        '</p>' +
        rows(diag.unplacedGroups) +
        (diag.waysToFitAll?.length
          ? '<h3>Possible policy / input changes to preview</h3><ul>' +
            diag.waysToFitAll.map((w) => '<li>' + esc(w) + '</li>').join('') +
            '</ul>'
          : '') +
        (role !== 'viewer' && revision === run.revision && ['courses', 'exams'].includes(run.kind)
          ? '<p>' +
            button(
              'fit-all',
              'Best scenario within 30s (preview hypothetical relaxations)',
              'class="primary" data-id="' + esc(run.id) + '"',
            ) +
            '</p>'
          : '') +
        '</details>';
    }
    return out;
  }
  function reportView(run) {
    if (!run) return '';
    const r = run.report || {};
    return (
      '<section class="panel"><div class="panel-content"><h2>Run review</h2><p>' +
      esc(run.kind) +
      ' · revision ' +
      run.revision +
      ' · ' +
      esc(run.status) +
      '</p>' +
      rows(Object.entries(r.metrics || {}).map(([metric, value]) => ({ metric, value }))) +
      '<p>' +
      esc(
        [
          r.method,
          r.coverage,
          r.version,
          r.searchAttempts ? r.searchAttempts + ' search attempt(s)' : '',
          r.elapsedSeconds !== undefined ? r.elapsedSeconds + ' seconds' : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ) +
      '</p>' +
      (r.disruption
        ? '<details open class="relax-details"><summary>Disruption scorecard (' +
          esc(String(r.disruption.unchangedMeetings)) +
          ' unchanged · ' +
          esc(String(r.disruption.roomOnlyChanges)) +
          ' room-only · ' +
          esc(String(r.disruption.sameDayTimeShifts)) +
          ' same-day shift · ' +
          esc(String(r.disruption.dayChanges)) +
          ' day change · ' +
          esc(String(r.disruption.newlyPlacedMeetings)) +
          ' newly placed)</summary>' +
          rows([
            { category: 'Unchanged meetings (exact day, time & room)', count: r.disruption.unchangedMeetings },
            { category: 'Room-only swaps (same day & time, different room)', count: r.disruption.roomOnlyChanges },
            { category: 'Same-day time shifts (same day, shifted hours)', count: r.disruption.sameDayTimeShifts },
            { category: 'Day changes (moved to another weekday)', count: r.disruption.dayChanges },
            { category: 'Newly placed meetings', count: r.disruption.newlyPlacedMeetings },
            { category: 'Displaced meetings', count: r.disruption.displacedMeetings },
            { category: 'Affected teaching staff', count: (r.disruption.affectedInstructors || []).length },
            { category: 'Affected departments', count: (r.disruption.affectedDepartments || []).join(', ') || 'None' },
          ]) +
          '</details>'
        : '') +
      diagnosticsView(run) +
      (r.provenance
        ? '<details><summary>Run provenance &amp; input traceability (input hash ' +
          esc(r.provenance.inputHash || '') +
          ')</summary>' +
          rows(
            Object.entries(r.provenance).map(([field, value]) => ({
              field,
              value: value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''),
            })),
          ) +
          '</details>'
        : '') +
      (r.teamModel
        ? '<details open><summary>Team model · ' +
          esc(
            (r.teamModel.solver === 'highs'
              ? 'solved with HiGHS (no full Gurobi licence on this computer)'
              : 'solved with ' + (r.teamModel.solver || 'no solver')) +
              (typeof r.teamModel.gap === 'number'
                ? ' · Stage 1 gap ' + (100 * r.teamModel.gap).toFixed(2) + '%'
                : r.teamModel.solver
                  ? ' · Stage 1 gap unknown (no lower bound yet; a longer run can improve this timetable)'
                  : ''),
          ) +
          '</summary>' +
          rows(
            [
              ['Objective (team model weights)', r.teamModel.objective],
              ['Stage 1 objective', r.teamModel.stage1],
              ['Solve time (seconds)', r.teamModel.seconds],
              ['Block check: every student can get a clash-free set of sections', r.teamModel.blocksFeasible ? 'yes' : 'no'],
              ...Object.entries(r.teamModel.soft || {}).map(([k, v]) => ['Soft rule · ' + k, v]),
              ...Object.entries(r.teamModel.weights || {}).map(([k, v]) => ['Weight · ' + k, v]),
            ].map(([measure, value]) => ({ measure, value: value ?? '' })),
          ) +
          (r.teamModel.notes?.length ? '<p>' + r.teamModel.notes.map(esc).join('<br>') + '</p>' : '') +
          '</details>'
        : '') +
      (r.roomStage
        ? '<details><summary>Room optimization · ' +
          esc(r.roomStage.status) +
          '</summary>' +
          rows(Object.entries(r.roomStage).map(([measure, value]) => ({ measure, value }))) +
          '</details>'
        : '') +
      (r.weights
        ? '<details><summary>Scenario weights</summary>' +
          rows(Object.entries(r.weights).map(([weight, value]) => ({ weight, value }))) +
          '</details>'
        : '') +
      (r.comparisons?.length
        ? '<details><summary>Workbook references and generated scenario</summary>' +
          rows(r.comparisons) +
          '</details>'
        : '') +
      (r.changes?.length
        ? '<details><summary>Proposed changes (' +
          r.changes.length +
          ')</summary>' +
          rows(r.changes) +
          '</details>'
        : '') +
      (r.allocations?.length
        ? '<details><summary>Room assignments and proctor coverage</summary>' +
          rows(r.allocations) +
          '</details>'
        : '') +
      (r.findings?.length || r.violations?.length
        ? '<details' +
          (r.violations?.length || !r.diagnostics?.unplacedGroups?.length ? ' open' : '') +
          '><summary>Findings (' +
          ((r.violations?.length || 0) + (r.findings?.length || 0)) +
          ')</summary><ul>' +
          [...(r.violations || []), ...(r.findings || [])].map((f) => '<li>' + esc(f) + '</li>').join('') +
          '</ul></details>'
        : '') +
      (run.status === 'ready' && role !== 'viewer'
        ? revision === run.revision
          ? button('apply', 'Apply reviewed result')
          : '<p>This preview uses an older revision. Generate a new run to apply changes.</p>'
        : '') +
      '</div></section>'
    );
  }
  function comparisonView() {
    if (!comparison || !report) return '';
    const a = report.report?.metrics || {},
      b = comparison.report?.metrics || {};
    return (
      '<h3>Scenario comparison · revision ' +
      report.revision +
      '</h3>' +
      rows(
        [...new Set([...Object.keys(a), ...Object.keys(b)])].map((metric) => ({
          metric,
          selected: a[metric],
          comparison: b[metric],
          difference:
            typeof a[metric] === 'number' && typeof b[metric] === 'number' ? a[metric] - b[metric] : '',
        })),
      )
    );
  }
  function page() {
    const options = terms
      .map(
        (t) =>
          '<option value="' +
          esc(t.id) +
          '" ' +
          (t.id === term ? 'selected' : '') +
          '>' +
          esc(t.name) +
          ' · ' +
          esc(t.role) +
          '</option>',
      )
      .join('');
    let html = heading(
      'Shared semesters',
      'Invite planners, edit semester records, and review scheduling runs.',
    );
    if (!initialized) {
      main.innerHTML = html + '<p role="status">Opening the local database…</p>';
      return;
    }
    if (error) html += '<p class="notice" role="alert">' + esc(error) + '</p>';
    if (message) html += '<p class="notice" role="status">' + esc(message) + '</p>';
    if (user === undefined && error) {
      main.innerHTML = html;
      return;
    }
    if (!user || choosingAccount) {
      html +=
        '<section class="panel"><div class="panel-content"><h2>Sign in</h2><form data-sem-form="login"><label>Email <input name="email" type="email" autocomplete="email" required value="' +
        esc(loginEmail) +
        '"></label> ' +
        (loginEmail
          ? '<label>Sign-in code <input name="code" autocomplete="one-time-code" inputmode="numeric" required></label> '
          : '') +
        '<button class="primary">' +
        (loginEmail ? 'Sign in' : 'Get sign-in code') +
        '</button></form>' +
        (loginEmail ? button('restart', 'Use another email') : '') +
        (choosingAccount ? button('cancel-login', 'Continue with local planner') : '') +
        '</div></section>';
    } else {
      html +=
        '<p>' +
        esc(user.email) +
        ' ' +
        (user.local ? button('choose-account', 'Use a planner account') : button('logout', 'Sign out')) +
        '</p><section class="panel"><div class="panel-content"><h2>Semester access</h2>' +
        (terms.length
          ? '<form data-sem-form="open"><label>Semester <select name="id">' +
            options +
            '</select></label> <button>Open semester</button></form>'
          : '') +
        '<form data-sem-form="create"><label>New semester <input name="name" required maxlength="120"></label> <label><input type="checkbox" name="copy"> Copy current workspace</label> <label>Or choose workspace JSON <input type="file" name="starter" accept=".json,application/json"></label> <button>Create semester</button></form>' +
        (historicalArchive?.terms?.length
          ? '<form data-sem-form="import-historical" class="historical-import-form"><label>Historical BannerWeb archive (1999–2026) <select name="termCode">' +
            historicalArchive.terms
              .map(
                (ht) =>
                  '<option value="' +
                  esc(ht.term) +
                  '">' +
                  esc(ht.term + ' · ' + ht.label.replace(' (View only)', '') + ' (' + ht.courses + ' courses, ' + ht.sections + ' sections)') +
                  '</option>',
              )
              .join('') +
            '</select></label> <button class="primary">Load historical semester into database</button>' +
            (historicalArchive.benchmarkSummary
              ? '<small class="muted">Verified across ' +
                esc(String(historicalArchive.benchmarkSummary.filesVerified)) +
                ' historical files · the scheduler placed ' +
                esc(String(historicalArchive.benchmarkSummary.strictPlacementRatePct)) +
                '% of past sections with ' +
                esc(String(historicalArchive.benchmarkSummary.totalHardViolations)) +
                ' conflicts · avg solver time ' +
                esc(String(historicalArchive.benchmarkSummary.avgStrictSolveMsPerSemester)) +
                ' ms/term.</small>'
              : '') +
            '</form>'
          : '') +
        '<form data-sem-form="join"><label>Invitation code <input name="invite" required></label> <button>Join semester</button></form></div></section>';
    }
    if (term && !choosingAccount) {
      html +=
        '<section class="panel"><div class="panel-content"><h2>' +
        esc(savedName) +
        '</h2><p>' +
        esc(role) +
        ' · revision ' +
        revision +
        '</p>' +
        (pending
          ? button('retry', 'Retry save') +
            button('export', 'Download draft') +
            button('discard', 'Discard draft and reload')
          : button('reload', 'Refresh semester') + button('leave', 'Return to local workspace')) +
        (role === 'owner'
          ? '<form data-sem-form="invite"><label>Invite as <select name="role"><option>editor</option><option>viewer</option></select></label> <button>Create invitation code</button></form>'
          : '') +
        '</div></section>';
      if (role !== 'viewer' && !pending)
        html +=
          '<section class="panel"><div class="panel-content"><h2>Import or schedule</h2>' +
          '<form data-sem-form="import"><label>Workbook (course, exam, team model or university room list) <input type="file" name="book" accept=".xlsx" required></label> <button>Preview workbook</button></form>' +
          '<form data-sem-form="run"><label>Schedule <select name="kind"><option value="courses">Courses</option><option value="exams">Exams</option></select></label> ' +
          '<label>Course scheduler <select name="engine"><option value="builtin">Built-in search (fast)</option><option value="team">Team model · comet_sighted (Gurobi, or HiGHS without a licence)</option></select></label> ' +
          '<label>Search seconds <input name="seconds" type="number" min="1" max="900" value="30" required></label> <label>Course seat margin (%) <input name="capacityMargin" type="number" min="0" max="100" value="0"></label> ' +
          '<label><input name="freezeTimes" type="checkbox"> Freeze current course times</label> <label><input name="repairMode" type="checkbox"> Repair published schedule (minimal disruption)</label> <label><input name="avoidTeaching" type="checkbox" checked> Avoid teaching during exams</label> <label><input name="reschedule" type="checkbox"> Reallocate assigned exams</label> ' +
          '<label><input name="fitAll" type="checkbox"> Fit all sessions (find minimum constraint relaxations)</label>' +
          '<details><summary>Constraint relaxations (to fit unplaced sessions)</summary><div class="relax-controls">' +
          '<label>Academic blocks <select name="rel_academicBlocks"><option value="lectures_single">Team model rule (sections every block student must attend stay apart; each multi-section course keeps a free section)</option><option value="strict">Stricter (every section, recitation &amp; lab apart)</option><option value="soft">Soft (allow overlaps with penalty)</option></select></label> ' +
          '<label><input name="rel_nonLectureStaff" type="checkbox"> TA-staffed labs, recitations &amp; discussions</label> ' +
          '<label><input name="rel_teamLectures" type="checkbox"> Allow published team-taught parallel lectures</label> ' +
          '<label><input name="rel_unlockFixedTimes" type="checkbox"> Unlock fixed/frozen times if needed</label> ' +
          '<label><input name="rel_sameDayParts" type="checkbox"> Allow split meetings on same day</label> ' +
          '<label><input name="rel_hardRulesToSoft" type="checkbox"> Treat hard relationship &amp; travel rules as soft</label> ' +
          '<label><input name="rel_allowOverflow" type="checkbox"> Allow room capacity overflow</label> ' +
          '<label><input name="rel_ignoreUnavailability" type="checkbox"> Override unavailable calendar slots as last resort</label> ' +
          '<label><input name="rel_examSoftConflicts" type="checkbox"> Exams: allow shared-student or &gt;2/day group exceptions</label> ' +
          '<label><input name="rel_examAllowOverflow" type="checkbox"> Exams: allow exam seat capacity overflow</label>' +
          '</div></details>' +
          '<details><summary>Scenario weights</summary><label>Weight overrides (JSON) <textarea name="weights" rows="2" placeholder=\'{"unplaced":1000}\'></textarea></label><p>Courses use unplaced, moved, room_change, empty_seats, morning_rec, instructor_pref, preferred_calendar, room_request, accessibility and soft_rule. The team model also uses faculty_hour, order, samecode, spread_lec and spread_other. Exams use unplaced, same_day, next_day, grading and room.</p></details> <button class="primary">Generate preview</button></form></div></section>';
      html +=
        '<section class="panel"><div class="panel-content"><h2>Scheduling runs</h2><div id="semester-jobs"></div>' +
        comparisonView() +
        '</div></section>' +
        reportView(report) +
        '<details class="panel"><summary>Revision history</summary><div class="panel-content">' +
        revisions
          .map(
            (r) =>
              '<p>' +
              esc(
                r.revision +
                  ' · ' +
                  r.label +
                  ' · ' +
                  r.email +
                  ' · ' +
                  new Date(r.saved_at).toLocaleString(),
              ) +
              ' ' +
              button('export-revision', 'Download revision', 'data-id="' + r.revision + '"') +
              (r.revision > 1 && role !== 'viewer'
                ? button('undo', 'Undo change', 'data-id="' + r.revision + '"')
                : '') +
              '</p>',
          )
          .join('') +
        '</div></details>';
    }
    main.innerHTML = html;
    jobList();
  }
  function jobList() {
    const box = main.querySelector('#semester-jobs');
    if (!box) return;
    box.innerHTML = jobs.length
      ? jobs
          .map(
            (j) =>
              '<p>' +
              esc(
                j.kind +
                  ' · revision ' +
                  j.revision +
                  ' · ' +
                  j.status +
                  (j.metrics?.placed !== undefined && (j.metrics?.sections || j.metrics?.exams)
                    ? ' · ' + j.metrics.placed + '/' + (j.metrics.sections || j.metrics.exams) + ' placed'
                    : '') +
                  (j.settings?.fitAll ? ' · fit-all' : '') +
                  (j.settings?.engine === 'team' ? ' · team model' : ''),
              ) +
              (j.error ? ' · ' + esc(j.error) : '') +
              ' ' +
              button('review', 'Review', 'data-id="' + esc(j.id) + '"') +
              (report &&
              report.id !== j.id &&
              report.kind === j.kind &&
              report.revision === j.revision &&
              j.metrics
                ? button('compare', 'Compare', 'data-id="' + esc(j.id) + '"')
                : '') +
              (role !== 'viewer' && ['ready', 'queued', 'running'].includes(j.status)
                ? button('cancel', 'Discard run', 'data-id="' + esc(j.id) + '"')
                : '') +
              '</p>',
          )
          .join('')
      : '<p>No runs yet.</p>';
    clearTimeout(refreshTimer);
    if (jobs.some((j) => ['queued', 'running'].includes(j.status))) schedulePoll();
  }
  function schedulePoll() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(pollRuns, pollFailures ? Math.min(30000, 1800 * 2 ** pollFailures) : 1800);
  }
  async function pollRuns() {
    if (!current() || refreshing) return;
    const stamp = generation;
    refreshing = true;
    try {
      const result = await api('runs');
      pollFailures = 0;
      if (current() && stamp === generation) {
        const finished = result.jobs.some((j) =>
          jobs.some(
            (old) =>
              old.id === j.id &&
              ['queued', 'running'].includes(old.status) &&
              !['queued', 'running'].includes(j.status),
          ),
        );
        jobs = result.jobs;
        if (finished) {
          // A run finished: refresh the revision list as well and tell the planner.
          try {
            revisions = (await api('history')).history;
          } catch {}
          notify('A scheduling run finished. Review it under Shared semesters.');
          render();
        } else jobList();
      }
    } catch (e) {
      // Keep the page as it is (no full re-render, which would steal focus); retry with a growing delay.
      pollFailures++;
      const box = current() ? main.querySelector('#semester-jobs') : null;
      if (box) {
        let note = box.querySelector('.poll-status');
        if (!note) {
          note = document.createElement('p');
          note.className = 'poll-status muted';
          box.append(note);
        }
        note.textContent = 'Could not refresh run status (' + e.message + '). Retrying…';
      }
      if (current() && stamp === generation) schedulePoll();
    } finally {
      refreshing = false;
    }
  }
  async function act(action, form, id) {
    error = '';
    message = '';
    if (action === 'choose-account' || action === 'cancel-login') {
      if (pending) throw Error('Resolve the pending save before switching planners.');
      choosingAccount = action === 'choose-account';
      loginEmail = '';
      return;
    }
    if (action === 'restart') {
      loginEmail = '';
      return;
    }
    if (action === 'login') {
      if (pending) throw Error('Resolve the pending save before switching planners.');
      const email = form.get('email');
      const result = await api('login', { email, ...(loginEmail ? { code: form.get('code') } : {}) });
      if (result.sent) {
        loginEmail = email;
        message =
          'Read the code in the terminal running the local app. You can also issue a fresh code in another project terminal with npm run local:code -- followed by your email.';
      } else {
        if (term) leave();
        choosingAccount = false;
        loginEmail = '';
        user = result.user;
        terms = (await api('list')).terms;
      }
      return;
    }
    if (action === 'review' || action === 'compare') {
      const run = await api('run', { job: id });
      if (action === 'review') {
        report = run;
        comparison = null;
      } else comparison = run;
      return;
    }
    if (action === 'export') {
      downloadJson('semester-draft.json', {
        ...data,
        _semester: {
          name: savedName,
          revision: pending.revision,
          draft: true,
          timeZone: 'Europe/Istanbul',
          schemaVersion: 1,
        },
      });
      return;
    }
    if (action === 'export-revision') {
      downloadJson('semester-revision-' + id + '.json', await api('export', { revision: Number(id) }));
      return;
    }
    if (action === 'retry') {
      await flush();
      return;
    }
    if (action === 'discard') {
      if (!confirm('Discard the unsaved draft and reload the server revision?')) return;
      const latest = await api('open');
      pending = null;
      sessionStorage.removeItem(key());
      data = clone(latest.state);
      baseline = latest.state;
      revision = latest.revision;
      clearReview();
      status('Saved revision ' + revision);
      await lists();
      return;
    }
    if (saving || pending) throw Error('Resolve the pending save first.');
    if (action === 'logout') {
      await api('logout');
      leave();
      user = null;
      terms = [];
      await initialize();
      return;
    }
    if (action === 'leave') {
      leave();
      return;
    }
    if (action === 'open' || action === 'reload' || action === 'open-id') {
      await open(action === 'open' ? form.get('id') : action === 'open-id' ? id : term);
      return;
    }
    if (action === 'import-historical') {
      const termCode = String(form.get('termCode') || '').trim();
      if (!/^\d{6}$/.test(termCode)) throw Error('Choose a valid historical BannerWeb semester.');
      const res = await fetch('/api/historical-semesters?term=' + encodeURIComponent(termCode));
      if (!res.ok) throw Error('Could not load historical BannerWeb semester ' + termCode + '.');
      const state = validateImport(await res.json());
      const entry = historicalArchive?.terms?.find((t) => t.term === termCode);
      const name = entry ? `${entry.term} · ${entry.label.replace(' (View only)', '')}` : `BannerWeb ${termCode}`;
      const created = await api('create', { name: name.slice(0, 120), operation: feedbackKey(), state });
      terms = (await api('list')).terms;
      await open(created.term);
      message = `Loaded ${name} into PostgreSQL with real course-derived classroom capacities.`;
      return;
    }
    if (action === 'create' || action === 'join') {
      const fields =
        action === 'create'
          ? {
              name: form.get('name'),
              operation: feedbackKey(),
              state: form.has('copy')
                ? data
                : Object.fromEntries(
                    (
                      window.WorkspaceSchema?.WORKSPACE_TABLE_KEYS ||
                      Object.keys(window.EXAMPLE_DATA).filter((k) => Array.isArray(window.EXAMPLE_DATA[k]))
                    ).map((k) => [k, []]),
                  ),
            }
          : { invite: form.get('invite').trim() };
      if (action === 'create' && form.get('starter')?.size) {
        if (form.has('copy')) throw Error('Choose either the current workspace or a JSON file.');
        const file = form.get('starter');
        if (file.size > 4_000_000) throw Error('Workspace JSON exceeds the 4 MB limit.');
        fields.state = validateImport(JSON.parse(await file.text()));
      }
      const result = await api(action, fields);
      terms = (await api('list')).terms;
      await open(result.term);
      return;
    }
    if (action === 'invite') {
      const result = await api('invite', { role: form.get('role') });
      message = 'Single-use invitation code · ' + result.invite;
      return;
    }
    if (action === 'apply' || action === 'undo') {
      if (
        !confirm(
          action === 'apply'
            ? 'Apply this reviewed result to the shared semester?'
            : 'Undo this revision in the shared semester?',
        )
      )
        return;
      const retained = ownRevisions.filter((n) => n !== Number(id));
      const saved = await api(action, { job: report?.id, target: Number(id), operation: feedbackKey() });
      await open(term);
      ownRevisions =
        action === 'apply' && saved.operationRevision ? [...retained, saved.operationRevision] : retained;
      return;
    }
    if (action === 'cancel') {
      await api('cancel', { job: id });
      report = comparison = null;
      await lists();
      return;
    }
    if (action === 'preview-scope') {
      const [jobId, scope] = String(id || '').split(':');
      const source = jobs.find((j) => j.id === jobId) || report;
      if (!source || source.kind !== 'courses') throw Error('Select a course run first.');
      const baseSettings = source.settings || {};
      const nextRelax = { ...(baseSettings.relaxations || {}) };
      if (scope === 'coordinator') nextRelax.nonLectureStaff = true;
      if (scope === 'blocks_choice') nextRelax.academicBlocks = 'lectures_single';
      await api('enqueue', {
        operation: feedbackKey(),
        revision,
        kind: 'courses',
        settings: {
          ...baseSettings,
          seconds: Math.max(20, Number(baseSettings.seconds || 30)),
          fitAll: false,
          relaxations: nextRelax,
        },
      });
      await lists();
      message = 'Hypothetical policy preview queued for review.';
      return;
    }
    if (action === 'fit-all') {
      const source = jobs.find((j) => j.id === id) || report;
      if (!source || !['courses', 'exams'].includes(source.kind))
        throw Error('Select a course or exam run first.');
      const baseSettings = source.settings || {};
      await api('enqueue', {
        operation: feedbackKey(),
        revision,
        kind: source.kind,
        settings: {
          ...baseSettings,
          seconds: Math.max(20, Number(baseSettings.seconds || 30)),
          fitAll: true,
        },
      });
      await lists();
      message = 'Run queued for review.';
      return;
    }
    if (action === 'import' || action === 'run') {
      let upload,
        settings = {};
      if (action === 'import') {
        const file = form.get('book');
        if (!file.size || file.size > 2_000_000) throw Error('Choose a workbook up to 2 MB.');
        upload = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result.split(',')[1]);
          r.onerror = () => reject(Error('Could not read the workbook.'));
          r.readAsDataURL(file);
        });
      } else {
        const relaxations = {};
        const blockMode = form.get('rel_academicBlocks');
        if (blockMode && blockMode !== 'lectures_single') relaxations.academicBlocks = blockMode;
        for (const k of [
          'nonLectureStaff',
          'teamLectures',
          'unlockFixedTimes',
          'sameDayParts',
          'hardRulesToSoft',
          'allowOverflow',
          'ignoreUnavailability',
          'examSoftConflicts',
          'examAllowOverflow',
        ])
          if (form.has('rel_' + k)) relaxations[k] = true;
        const kind = form.get('kind'),
          engine = kind === 'courses' && form.get('engine') === 'team' ? 'team' : undefined,
          seconds = Number(form.get('seconds')),
          maxSeconds = engine ? 900 : 120;
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > maxSeconds)
          throw Error(
            'Use 1–' + maxSeconds + ' search seconds' + (engine ? ' for the team model.' : ' for the built-in search.'),
          );
        let weights;
        try {
          weights = JSON.parse(form.get('weights') || '{}');
        } catch {
          throw Error('Weight overrides must be JSON, for example {"moved": 20}.');
        }
        if (!weights || typeof weights !== 'object' || Array.isArray(weights))
          throw Error('Weight overrides must be a JSON object, for example {"moved": 20}.');
        settings = {
          ...(engine ? { engine } : {}),
          seconds,
          capacityMargin: Number(form.get('capacityMargin') || 0),
          freezeTimes: form.has('freezeTimes'),
          repairMode: form.has('repairMode'),
          avoidTeaching: form.has('avoidTeaching'),
          reschedule: form.has('reschedule'),
          fitAll: form.has('fitAll'),
          weights,
          ...(Object.keys(relaxations).length ? { relaxations } : {}),
        };
      }
      await api('enqueue', {
        operation: feedbackKey(),
        revision,
        kind: action === 'import' ? 'import' : form.get('kind'),
        settings,
        upload,
      });
      await lists();
      message = 'Run queued for review.';
      return;
    }
  }
  async function handle(action, form, id) {
    if (busy || saving) return;
    busy = true;
    main.setAttribute('aria-busy', 'true');
    main.inert = true;
    try {
      await act(action, form, id);
    } catch (e) {
      error = e.message;
      if (!current()) notify(error);
    } finally {
      busy = false;
      main.inert = false;
      main.removeAttribute('aria-busy');
      render();
    }
  }
  main.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-sem-form]');
    if (form) {
      event.preventDefault();
      void handle(form.dataset.semForm, new FormData(form));
    }
  });
  main.addEventListener('click', (event) => {
    const b = event.target.closest('[data-sem]');
    if (b) void handle(b.dataset.sem, null, b.dataset.id);
  });
  main.addEventListener('change', (event) => {
    const engine = event.target.closest('form[data-sem-form="run"] select[name="engine"]');
    if (engine) {
      // The team model solves a MIP: suggest a budget long enough for HiGHS to find a timetable.
      const seconds = engine.form.elements.seconds;
      if (engine.value === 'team' && Number(seconds.value) < 300) seconds.value = '300';
      if (engine.value !== 'team' && Number(seconds.value) > 120) seconds.value = '30';
    }
    const sel = event.target.closest('[data-sem-inspect-section]');
    if (sel) {
      inspectedSection = sel.value;
      render();
      main.querySelector('[data-sem-inspect-section]')?.focus();
    }
  });
  document.querySelector('#undo').onclick = function (event) {
    if (!term) return localUndo.call(this, event);
    if (!pending && ownRevisions.length) void handle('undo', null, ownRevisions.at(-1));
  };
  const exportLocal = document.querySelector('#export').onclick;
  document.querySelector('#export').onclick = function (event) {
    if (!term) return exportLocal.call(this, event);
    downloadJson('semester-revision-' + revision + '.json', {
      ...data,
      _semester: {
        name: savedName,
        revision,
        draft: Boolean(pending),
        timeZone: 'Europe/Istanbul',
        schemaVersion: 1,
      },
    });
  };
  render = function () {
    localRender();
    updateHeaderBar();
    if (current()) {
      document.title = 'Defterdar · Shared semesters';
      page();
      init();
    } else if (['#planning', '#exam-allocation'].includes(location.hash)) {
      main
        .querySelector('.page-heading')
        ?.insertAdjacentHTML(
          'afterend',
          '<p class="backend-solver-link"><a href="#semesters">Open PostgreSQL scheduling runs, 83 historical semesters, and workbook imports →</a></p>',
        );
      if (term) {
        const exams = location.hash === '#exam-allocation';
        const generate = main.querySelector(exams ? '#generate-exam-review' : '[data-generate-schedule]');
        if (generate) {
          generate.removeAttribute('data-generate-schedule');
          generate.disabled = role === 'viewer' || Boolean(pending);
          generate.textContent = exams
            ? 'Generate shared exam allocation (HiGHS)'
            : 'Generate shared course schedule (HiGHS)';
          generate.onclick = async () => {
            const form = new FormData();
            form.set('kind', exams ? 'exams' : 'courses');
            form.set('seconds', '30');
            if (!exams || main.querySelector('#exam-avoid-classes')?.checked) form.set('avoidTeaching', 'on');
            location.hash = 'semesters';
            await handle('run', form);
          };
        }
        const repairBtn = !exams ? main.querySelector('[data-repair-schedule]') : null;
        if (repairBtn) {
          repairBtn.removeAttribute('data-repair-schedule');
          repairBtn.disabled = role === 'viewer' || Boolean(pending);
          repairBtn.textContent = 'Repair shared schedule (minimal disruption)';
          repairBtn.onclick = async () => {
            const form = new FormData();
            form.set('kind', 'courses');
            form.set('seconds', '30');
            form.set('repairMode', 'on');
            location.hash = 'semesters';
            await handle('run', form);
          };
        }
        const fitBtn = main.querySelector('[data-fit-all-schedule]');
        if (fitBtn) {
          fitBtn.removeAttribute('data-fit-all-schedule');
          fitBtn.disabled = role === 'viewer' || Boolean(pending);
          fitBtn.textContent = exams
            ? 'Fit all shared exams (relax constraints)'
            : 'Fit all shared sessions (relax constraints)';
          fitBtn.onclick = async () => {
            const form = new FormData();
            form.set('kind', exams ? 'exams' : 'courses');
            form.set('seconds', '30');
            form.set('fitAll', 'on');
            if (!exams || main.querySelector('#exam-avoid-classes')?.checked) form.set('avoidTeaching', 'on');
            location.hash = 'semesters';
            await handle('run', form);
          };
        }
      }
    }
    if (term && role === 'viewer')
      main
        .querySelectorAll(
          '[data-action="add"],[data-action="edit"],[data-action="delete"],[data-action="availability"],button[type="submit"]:not([data-sem-form] button)',
        )
        .forEach((b) => (b.disabled = true));
    if (term && role === 'viewer')
      document.querySelector('#fall-final-periods')?.setAttribute('disabled', '');
    for (const id of ['#import', '#reset', '#spreadsheets-btn']) {
      const control = document.querySelector(id);
      if (control) control.disabled = Boolean(term && role === 'viewer');
    }
    if (term)
      document.querySelector('#undo').disabled =
        Boolean(pending) || role === 'viewer' || !ownRevisions.length;
    if (saving) main.inert = true;
    else if (!busy) main.inert = false;
  };
  let previous;
  try {
    previous = sessionStorage.getItem('active-semester');
  } catch {}
  if (previous || (isHttpHost && !localOnly)) {
    // Opening a database semester replaces the workspace: block edits until it has loaded.
    document.querySelector('#workspace').inert = true;
    init();
    session.finally(() => {
      document.querySelector('#workspace').inert = false;
    });
  } else if (isHttpHost) {
    init();
  }
  render();
})();
