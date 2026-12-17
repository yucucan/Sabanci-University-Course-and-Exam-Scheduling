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
  // The Shared semesters page is drawn by React (frontend/src/semesters). This module keeps the
  // semester session, saving and run polling, and hands React a snapshot of that state.
  const listeners = new Set();
  let pollNote = '';
  function snapshot() {
    return {
      initialized,
      error,
      message,
      user,
      choosingAccount,
      loginEmail,
      terms,
      term,
      savedName,
      role,
      revision,
      pending: Boolean(pending),
      saving,
      busy,
      jobs,
      revisions,
      report,
      comparison,
      historicalArchive,
      inspectedSection,
      pollNote,
    };
  }
  function emit() {
    for (const listener of listeners) listener();
  }
  function syncPoll() {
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
        }
        pollNote = '';
        syncPoll();
        emit();
      }
    } catch (e) {
      // Keep the page as it is and retry with a growing delay.
      pollFailures++;
      pollNote = 'Could not refresh run status (' + e.message + '). Retrying…';
      if (current() && stamp === generation) {
        schedulePoll();
        emit();
      }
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
      // The team model has no relaxation ladder: fit-all always runs the built-in search.
      const { engine: _engine, ...baseSettings } = source.settings || {};
      await api('enqueue', {
        operation: feedbackKey(),
        revision,
        kind: source.kind,
        settings: {
          ...baseSettings,
          seconds: Math.min(120, Math.max(20, Number(baseSettings.seconds || 30))),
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
          fitAll: !engine && form.has('fitAll'),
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
    emit();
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
  let reactHost;
  function mountPage() {
    const react = window.DefterdarReact;
    if (!react) {
      // The React bundle (build/react-app.js) loads after the classic scripts and renders again.
      main.innerHTML =
        heading('Shared semesters', 'Invite planners, edit semester records, and review scheduling runs.') +
        '<p role="status">Loading…</p>';
      return;
    }
    if (!reactHost) {
      reactHost = document.createElement('div');
      reactHost.id = 'semesters-root';
      reactHost.dataset.reactRoot = '';
      react.mountSemesters(reactHost);
    }
    main.replaceChildren(reactHost);
  }
  window.DefterdarShared = {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    handle,
    inspect(section) {
      inspectedSection = section;
      emit();
    },
    rerender: () => render(),
  };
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
      mountPage();
      init();
      syncPoll();
      emit();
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
