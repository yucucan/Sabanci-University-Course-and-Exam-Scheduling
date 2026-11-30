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
    report,
    comparison,
    message = '',
    error = '',
    refreshTimer;
  let refreshing = false,
    generation = 0,
    loginEmail = '',
    busy = false;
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
  async function flush() {
    if (!pending || saving) return;
    saving = true;
    const draft = pending;
    try {
      status('Saving');
      const saved = await api('save', draft);
      revision = saved.revision;
      baseline = saved.state;
      ownRevisions.push(saved.operationRevision ?? saved.revision);
      if (ownRevisions.length > 20) ownRevisions.shift();
      data = clone(baseline);
      pending = null;
      sessionStorage.removeItem(key());
      error = '';
      status('Saved revision ' + revision);
    } catch (e) {
      error = e.message;
      status('Unsaved draft · open Shared semesters');
    } finally {
      saving = false;
      render();
    }
  }
  persist = function () {
    if (!term) return localPersist();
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
    term = id;
    revision = snapshot.revision;
    role = snapshot.role;
    savedName = snapshot.name;
    baseline = snapshot.state;
    data = clone(baseline);
    clearReview();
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
    const s = await api('session');
    user = s.user;
    if (user) {
      terms = (await api('list')).terms;
      const id = sessionStorage.getItem('active-semester');
      if (id && terms.some((t) => t.id === id)) await open(id);
      else sessionStorage.removeItem('active-semester');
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
      (r.placementLimit
        ? '<details><summary>Course placement limit · at most ' +
          esc(r.placementLimit.maximumPlaced) + ' sections</summary><p>' +
          'Different courses in one academic block need separate times. Within each course, sections taught by the same instructor also need separate times.</p>' +
          rows(r.placementLimit.evidence) + '</details>'
        : '') +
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
        ? '<details open><summary>Findings</summary><ul>' +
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
          '<form data-sem-form="import"><label>Fall 2026 workbook <input type="file" name="book" accept=".xlsx" required></label> <button>Preview workbook</button></form>' +
          '<form data-sem-form="run"><label>Schedule <select name="kind"><option value="courses">Courses</option><option value="exams">Exams</option></select></label> ' +
          '<label>Search seconds <input name="seconds" type="number" min="1" max="120" value="30" required></label> <label>Course seat margin (%) <input name="capacityMargin" type="number" min="0" max="100" value="0"></label> ' +
          '<label><input name="freezeTimes" type="checkbox"> Freeze current course times</label> <label><input name="avoidTeaching" type="checkbox" checked> Avoid teaching during exams</label> <label><input name="reschedule" type="checkbox"> Reallocate assigned exams</label>' +
          '<details><summary>Scenario weights</summary><label>Weight overrides (JSON) <textarea name="weights" rows="2" placeholder=\'{"unplaced":1000}\'></textarea></label><p>Courses use unplaced, moved, room_change, empty_seats, morning_rec, instructor_pref, preferred_calendar, room_request, accessibility and soft_rule. Exams use unplaced, same_day, next_day, grading and room.</p></details> <button class="primary">Generate preview</button></form></div></section>';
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
              esc(j.kind + ' · revision ' + j.revision + ' · ' + j.status) +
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
    if (jobs.some((j) => ['queued', 'running'].includes(j.status)))
      refreshTimer = setTimeout(async () => {
        if (!current() || refreshing) return;
        const stamp = generation;
        refreshing = true;
        try {
          const result = await api('runs');
          if (current() && stamp === generation) {
            jobs = result.jobs;
            jobList();
          }
        } catch (e) {
          error = e.message;
          render();
        } finally {
          refreshing = false;
        }
      }, 1800);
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
    if (action === 'open' || action === 'reload') {
      await open(action === 'open' ? form.get('id') : term);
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
                : Object.fromEntries(Object.keys(window.EXAMPLE_DATA).map((k) => [k, []])),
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
      } else
        settings = {
          seconds: Number(form.get('seconds')),
          capacityMargin: Number(form.get('capacityMargin') || 0),
          freezeTimes: form.has('freezeTimes'),
          avoidTeaching: form.has('avoidTeaching'),
          reschedule: form.has('reschedule'),
          weights: JSON.parse(form.get('weights') || '{}'),
        };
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
    if (current()) {
      document.title = 'Defterdar · Shared semesters';
      page();
      init();
    } else if (['#planning', '#exam-allocation'].includes(location.hash)) {
      main
        .querySelector('.page-heading')
        ?.insertAdjacentHTML(
          'afterend',
          '<p><a href="#semesters">Open shared scheduling runs and workbook imports →</a></p>',
        );
      if (term) {
        const exams = location.hash === '#exam-allocation';
        const generate = main.querySelector(exams ? '#generate-exam-review' : '[data-generate-schedule]');
        if (generate) {
          generate.removeAttribute('data-generate-schedule');
          generate.disabled = role === 'viewer' || Boolean(pending);
          generate.textContent = exams
            ? 'Generate shared exam allocation'
            : 'Generate shared course schedule';
          generate.onclick = async () => {
            const form = new FormData();
            form.set('kind', exams ? 'exams' : 'courses');
            form.set('seconds', '30');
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
  if (previous) {
    document.querySelector('#workspace').inert = true;
    init();
    session.finally(() => {
      document.querySelector('#workspace').inert = false;
    });
  }
  render();
})();
