import { afterRender, clone, data, downloadJson, esc, main, notify, persistLocally, render, setData, workspaceHooks } from './app.ts';
import { checkpointLocally, undoHistory, validateImport } from './workspace.ts';
import { setScheduleReview } from './schedule-review.ts';
import { setExamReview } from './exams.ts';
import { feedbackKey } from './feedback.ts';
import type { Workspace } from '../../../shared/workspace';
import type { HistoricalArchive, Job, ReviewedRun, Revision, RunSettings, TermSummary } from '../semesters/types.ts';
import type { SemesterSnapshot, SharedSemester } from './shared-session.ts';
import { t } from '../i18n.ts';

/** A reply of the planner API (server/planner.ts); each action answers with its own fields. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ApiReply = Record<string, any>;
/** An edit waiting to be saved: the state, the revision it was made on, and its operation id. */
interface Draft { operation: string; revision: number | null | undefined; state: Workspace }

// The open shared semester, for the React pages (src/semesters, Schedule review, exams): its
// snapshot, subscribe and actions. The DOM checks reach it as window.DefterdarShared.
const sharedSemester = {} as SharedSemester;
window.DefterdarShared = sharedSemester;

(() => {
  const localPersist = persistLocally;
  const undoButton = document.querySelector<HTMLButtonElement>('#undo')!;
  const exportButton = document.querySelector<HTMLButtonElement>('#export')!;
  const localUndo = undoButton.onclick!;
  const localCheckpoint = checkpointLocally;
  let ownRevisions: number[] = [];
  workspaceHooks.checkpoint = function () {
    if (!term) localCheckpoint();
  };
  const badge = document.createElement('a');
  badge.href = '#semesters';
  badge.setAttribute('aria-live', 'polite');
  document.querySelector('header small')!.after(badge);
  let user: SemesterSnapshot['user'],
    term: string | null | undefined,
    revision: number | null | undefined,
    baseline: Workspace | null | undefined,
    localState: Workspace | null | undefined,
    role: SemesterSnapshot['role'],
    savedName = '',
    pending: Draft | null | undefined,
    saving = false;
  let initialized = false;
  let choosingAccount = false;
  let session: Promise<void> | undefined,
    terms: TermSummary[] = [],
    jobs: Job[] = [],
    revisions: Revision[] = [],
    historicalArchive: HistoricalArchive | null = null,
    report: ReviewedRun | null = null,
    comparison: ReviewedRun | null = null,
    message = '',
    error = '',
    refreshTimer: ReturnType<typeof setTimeout> | undefined;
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
  const key = () => 'semester-draft:' + user!.id + ':' + term;
  function status(value: string) {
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
  async function api(action: string, fields: object = {}): Promise<ApiReply> {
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
    function identify(rows: { _id?: string }[]) {
      for (const row of rows) row._id ||= feedbackKey();
    }
    for (const rows of Object.values(data)) if (Array.isArray(rows)) identify(rows);
    for (const c of data.courses) for (const rows of [c.sections, c.labs, c.distributions]) identify(rows);
  }
  function sameValue(a: any, b: any): boolean {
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
        setData(clone(baseline!));
        pending = null;
        sessionStorage.removeItem(key());
        status('Saved revision ' + revision);
      }
    } catch (e) {
      error = (e as Error).message;
      status('Unsaved draft · open Shared semesters');
    } finally {
      saving = false;
      if (again) void flush();
      else render();
    }
  }
  workspaceHooks.persist = function () {
    if (!term) return localPersist();
    if (role !== 'viewer' && saving && pending && !error) {
      // Keep editing while the previous save is on its way; the newest state is sent right after it.
      assignIds();
      pending = { operation: feedbackKey(), revision: pending.revision, state: clone(data) };
      remember();
      return false;
    }
    if (role === 'viewer' || saving || pending) {
      setData(clone((pending?.state || baseline)!));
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
    setScheduleReview(null);
    setExamReview(null);
    ownRevisions = [];
    undoHistory.length = 0;
    undoButton.disabled = true;
  }
  async function open(id: string) {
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
    setData(clone(snapshot.state as Workspace));
    clearReview();
    ownRevisions = keptRevisions;
    report = comparison = null;
    sessionStorage.setItem('active-semester', id);
    try {
      pending = JSON.parse(sessionStorage.getItem(key()) || 'null');
    } catch {
      pending = null;
    }
    if (pending) setData(clone(pending.state));
    status(pending ? 'Unsaved draft' : 'Saved revision ' + revision);
    generation++;
    await lists();
  }
  function leave() {
    if (saving || pending) throw Error('Resolve the pending save before leaving.');
    term = null;
    setData(localState || data);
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
    const statusDot = term
      ? '<span class="db-dot is-live" aria-hidden="true"></span>' + esc(t('shared.postgresqlLive'))
      : '<span class="db-dot" aria-hidden="true"></span>' + esc(t('shared.postgresqlReady'));
    const switcher =
      terms.length > 0
        ? '<select id="header-db-semester" aria-label="Switch database semester">' +
          '<option value=""' + (!term ? ' selected' : '') + '>' + esc(t('shared.localBrowserWorkspace')) + '</option>' +
          terms
            .map(
              (entry) =>
                '<option value="' +
                esc(entry.id) +
                '" ' +
                (entry.id === term ? 'selected' : '') +
                '>' +
                esc(entry.name) +
                '</option>',
            )
            .join('') +
          '</select>'
        : '';
    const archiveLink =
      !current() && historicalArchive?.terms?.length
        ? '<a class="db-archive-pill" href="#semesters">' + esc(t('shared.bannerwebTerms')) + '</a>'
        : '';
    dbHeaderBar.innerHTML = '<span class="db-pill">' + statusDot + '</span>' + switcher + archiveLink;
    const sel = dbHeaderBar.querySelector<HTMLSelectElement>('#header-db-semester');
    if (sel) {
      sel.onchange = () => {
        const nextId = sel.value;
        if (busy || saving || pending) {
          sel.value = term || '';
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
        .catch((e: Error) => {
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
  const listeners = new Set<() => void>();
  let pollNote = '';
  function snapshot(): SemesterSnapshot {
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
        const finished = result.jobs.some((j: Job) =>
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
      pollNote = 'Could not refresh run status (' + (e as Error).message + '). Retrying…';
      if (current() && stamp === generation) {
        schedulePoll();
        emit();
      }
    } finally {
      refreshing = false;
    }
  }
  async function act(action: string, formData?: FormData | null, id?: string) {
    // Actions that read a form are only sent with one (src/semesters).
    const form = formData!;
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
      const email = form.get('email') as string;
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
        report = run as ReviewedRun;
        comparison = null;
      } else comparison = run as ReviewedRun;
      return;
    }
    if (action === 'export') {
      downloadJson('semester-draft.json', {
        ...data,
        _semester: {
          name: savedName,
          revision: pending!.revision,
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
      setData(clone(latest.state as Workspace));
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
      await open((action === 'open' ? form.get('id') : action === 'open-id' ? id : term) as string);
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
      const fields: Record<string, unknown> =
        action === 'create'
          ? {
              name: form.get('name'),
              operation: feedbackKey(),
              state: form.has('copy')
                ? data
                : Object.fromEntries(
                    (
                      window.WorkspaceSchema?.WORKSPACE_TABLE_KEYS ||
                      Object.keys(window.EXAMPLE_DATA).filter((k) => Array.isArray(window.EXAMPLE_DATA[k as keyof Workspace]))
                    ).map((k) => [k, []]),
                  ),
            }
          : { invite: (form.get('invite') as string).trim() };
      const starter = form.get('starter') as File | null;
      if (action === 'create' && starter?.size) {
        if (form.has('copy')) throw Error('Choose either the current workspace or a JSON file.');
        const file = starter;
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
      await open(term!);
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
      const baseSettings: RunSettings = source.settings || {};
      const nextRelax: Record<string, unknown> = { ...(baseSettings.relaxations || {}) };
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
      const { engine: _engine, ...baseSettings }: RunSettings = source.settings || {};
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
      let upload: string | undefined,
        settings: Record<string, unknown> = {};
      if (action === 'import') {
        const file = form.get('book') as File;
        if (!file.size || file.size > 2_000_000) throw Error('Choose a workbook up to 2 MB.');
        upload = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve((r.result as string).split(',')[1]);
          r.onerror = () => reject(Error('Could not read the workbook.'));
          r.readAsDataURL(file);
        });
      } else {
        const relaxations: Record<string, unknown> = {};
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
          weights = JSON.parse((form.get('weights') as string | null) || '{}');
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
  async function handle(action: string, form?: FormData | null, id?: string) {
    if (busy || saving) return;
    busy = true;
    main.setAttribute('aria-busy', 'true');
    main.inert = true;
    emit();
    try {
      await act(action, form, id);
    } catch (e) {
      error = (e as Error).message;
      if (!current()) notify(error);
    } finally {
      busy = false;
      main.inert = false;
      main.removeAttribute('aria-busy');
      render();
    }
  }
  Object.assign(sharedSemester, {
    // The local server is there (shared semesters can be used), not a file or a test page.
    online: isHttpHost,
    snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    handle,
    inspect(section: string) {
      inspectedSection = section;
      emit();
    },
    rerender: () => render(),
  });
  undoButton.onclick = function (event) {
    if (!term) return localUndo.call(this, event);
    if (!pending && ownRevisions.length) void handle('undo', null, String(ownRevisions.at(-1)));
  };
  const exportLocal = exportButton.onclick!;
  exportButton.onclick = function (event) {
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
  afterRender(function () {
    updateHeaderBar();
    if (current()) {
      document.title = 'Defterdar · Shared semesters';
      init();
      syncPoll();
      emit();
    }
    if (term && role === 'viewer')
      main
        .querySelectorAll<HTMLButtonElement>(
          '[data-action="add"],[data-action="edit"],[data-action="delete"],[data-action="availability"],button[type="submit"]',
        )
        // React pages disable their own controls for viewers.
        .forEach((b) => {
          if (!b.closest('[data-react-root]')) b.disabled = true;
        });
    for (const id of ['#import', '#reset', '#spreadsheets-btn']) {
      const control = document.querySelector<HTMLButtonElement>(id);
      if (control) control.disabled = Boolean(term && role === 'viewer');
    }
    if (term)
      undoButton.disabled =
        Boolean(pending) || role === 'viewer' || !ownRevisions.length;
    if (saving) main.inert = true;
    else if (!busy) main.inert = false;
  });
  let previous: string | null = null;
  try {
    previous = sessionStorage.getItem('active-semester');
  } catch {}
  if (previous || (isHttpHost && !localOnly)) {
    // Opening a database semester replaces the workspace: block edits until it has loaded.
    const workspace = document.querySelector<HTMLElement>('#workspace')!;
    workspace.inert = true;
    init();
    session!.finally(() => {
      workspace.inert = false;
    });
  } else if (isHttpHost) {
    init();
  }
  render();
})();

export { sharedSemester };
