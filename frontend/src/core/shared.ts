// The semesters kept on the local server (server/planner.ts): opening, creating one from Excel, saving
// edits as they are made, scheduling runs, undo, and removal. When the page is opened without the
// server (from disk, or in a test page) the workspace stays in this browser instead.
import { afterRender, clone, data, followData, main, notify, persistLocally, render, setData, workspaceHooks } from './app.ts';
import { checkpointLocally, undoHistory, undoLocally } from './workspace.ts';
import type { Workspace } from '../../../shared/workspace';
import type { Job, ReviewedRun, Revision, RunReport, RunSettings, TermSummary } from './semester-types.ts';
import { t } from '../i18n.ts';
import { tFailure, tServer } from '../serverText.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ApiReply = Record<string, any>;
/** An edit waiting to be saved: the state, the revision it was made on, and its operation id. */
interface Draft {
  operation: string; revision: number; state: Workspace;
  /** The save before this one, when the server may have made it although its answer never came. */
  first?: Draft;
}
/** The request may or may not have reached the server. */
class NoAnswer extends Error {}
type RunKind = 'courses' | 'exams';

/** An Excel file being read: into a new semester, or over the open one. */
/** An id for a new record, change or run. Only secure pages have randomUUID. */
const newId = (): string =>
  crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));

export interface Reading {
  mode: 'new' | 'update';
  files: string[];
  status: 'reading' | 'ready' | 'failed';
  error: string;
  /** The semester as the file leaves it, and what the import said about it. */
  state: Workspace | null;
  report: RunReport;
}

export interface SemesterSnapshot {
  /** The server is there: semesters can be created, saved and scheduled. */
  online: boolean;
  /** The first semester has been opened, or there is none. */
  ready: boolean;
  /** Why the semesters could not be opened. */
  error: string;
  /** Signed in with the site password, so there is something to sign out of. */
  cloud: boolean;
  terms: TermSummary[];
  /** The open semester, or null for the workspace of this browser. */
  term: string | null;
  name: string;
  revision: number;
  /** An edit is not saved yet; `saveError` says why when it could not be. */
  pending: boolean;
  saveError: string;
  busy: boolean;
  canUndo: boolean;
  jobs: Job[];
  /** A run has been in the queue for a while: another one is before it, or no solver program is running. */
  waiting: boolean;
  history: Revision[];
  /** Finished runs that wait for a decision. */
  results: Partial<Record<RunKind, ReviewedRun>>;
  reading: Reading | null;
}

const ACTIVE = 'active-semester';
const HIDDEN_RUNS = 'defterdar-hidden-runs';
/** The largest Excel file the server takes. */
export const MAX_BOOK_BYTES = 2_000_000;

const isJsdom = /jsdom/i.test(navigator.userAgent || '');
const online = !isJsdom && typeof fetch === 'function' && /^https?:$/i.test(location.protocol || '');

let ready = !online,
  error = '',
  cloud = false,
  user: { id: string } | null = null,
  terms: TermSummary[] = [],
  term: string | null = null,
  name = '',
  revision = 0,
  baseline: Workspace | null = null,
  pending: Draft | null = null,
  saving = false,
  saveError = '',
  busy = false,
  ownRevisions: number[] = [],
  jobs: Job[] = [],
  history: Revision[] = [],
  results: SemesterSnapshot['results'] = {},
  reading: Reading | null = null,
  draftTerm: string | null = null,
  localState: Workspace | null = null;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

const store = {
  get: (key: string) => {
    try { return sessionStorage.getItem(key); } catch { return null; }
  },
  set: (key: string, value: string) => {
    try { sessionStorage.setItem(key, value); } catch {}
  },
  drop: (key: string) => {
    try { sessionStorage.removeItem(key); } catch {}
  },
};
const draftKey = () => 'semester-draft:' + user!.id + ':' + term;

async function api(action: string, fields: object = {}): Promise<ApiReply> {
  if (!online) throw Error(t('semester.needsServer'));
  let res: Response;
  try {
    res = await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, term, ...fields }),
    });
  } catch {
    throw new NoAnswer(t('semester.noConnection'));
  }
  // The site password ran out: the sign-in page comes back to this one.
  if (res.status === 401) {
    location.assign('/login?next=' + encodeURIComponent('/' + location.hash));
    return new Promise(() => {}); // the page is on its way out: nothing more to say on it
  }
  const value = await res.json().catch(() => null);
  if (!value) throw new NoAnswer(t('semester.noConnection'));
  if (!res.ok) throw Error(tServer(value.error || t('notice.requestFailed')));
  return value;
}

const attempts = new Map<string, string>();
/** A change that must happen once: pressed again after a lost answer, it is the same request, and the server
 *  answers with what it did the first time. `what` names the change. */
async function once(what: string, action: string, fields: object): Promise<ApiReply> {
  const key = [term, action, what].join('|'), operation = attempts.get(key) || newId();
  attempts.set(key, operation);
  try {
    const done = await api(action, { ...fields, operation });
    attempts.delete(key);
    return done;
  } catch (e) {
    if (!(e instanceof NoAnswer)) attempts.delete(key);
    throw e;
  }
}

// --- Saving -------------------------------------------------------------------------------------

function assignIds() {
  const identify = (rows: { _id?: string }[]) => rows.forEach((row) => (row._id ||= newId()));
  for (const rows of Object.values(data)) if (Array.isArray(rows)) identify(rows);
  for (const c of data.courses) for (const rows of [c.sections, c.labs, c.distributions]) identify(rows);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sameValue(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
}
let inFlight: Draft | null = null;
async function flush() {
  if (!pending || saving) return;
  saving = true;
  const draft = pending.first || pending;
  inFlight = draft;
  let again = false;
  emit();
  try {
    const { first: _first, ...request } = draft;
    const saved = await api('save', request);
    if (!pending) return; // given up meanwhile (discardEdits)
    delete pending.first;
    revision = saved.revision;
    baseline = saved.state;
    ownRevisions = [...ownRevisions, saved.operationRevision ?? saved.revision].slice(-20);
    saveError = '';
    if (pending !== draft) {
      // Edits made while this save was in flight go next. They were made on top of the draft: when the
      // saved state is exactly the draft they start from the new revision, otherwise the server merges
      // them. From the old base, a field edited twice would look like a conflict with the first save.
      if (sameValue(saved.state, draft.state)) pending.revision = saved.revision;
      again = true;
      store.set(draftKey(), JSON.stringify(pending));
    } else {
      // Usually the answer is what is on the page already: keeping it spares checking the timetable again.
      if (!sameValue(baseline, data)) followData(clone(baseline!));
      pending = null;
      store.drop(draftKey());
    }
  } catch (e) {
    saveError = (e as Error).message;
    // Refused: the later edits contain it, and go to the server on their own.
    if (!(e instanceof NoAnswer) && pending) delete pending.first;
  } finally {
    saving = false;
    inFlight = null;
    if (again) void flush();
    else render();
  }
}
// The browser asks before it closes a tab with an edit that the server does not have yet: the draft is kept for this tab only.
window.addEventListener('beforeunload', (event) => { if (pending) event.preventDefault(); });
workspaceHooks.checkpoint = () => {
  if (!term) checkpointLocally();
};
// True: the change is on the page and on its way to the server; the top bar shows a save that fails.
workspaceHooks.persist = () => {
  if (!term) return persistLocally();
  if (saveError && pending && !saving) {
    setData(clone(pending.state));
    notify(t('semester.saveFirst'));
    queueMicrotask(render);
    return false;
  }
  assignIds();
  pending = { operation: newId(), revision: pending?.revision ?? revision, state: clone(data), ...(inFlight && { first: inFlight }) };
  store.set(draftKey(), JSON.stringify(pending));
  void flush();
  return true;
};
/** Waits for edits on their way to the server: runs and undo start from the saved semester. */
async function settle() {
  for (let i = 0; saving && i < 300; i++) await new Promise((done) => setTimeout(done, 100));
  if (pending) throw Error(t('semester.saveFirst'));
}

// --- Opening ------------------------------------------------------------------------------------

function clearReviews() {
  undoHistory.length = 0;
}
async function open(id: string) {
  const snapshot = await api('open', { term: id });
  if (!term) localState ??= clone(data);
  const own = term === id ? ownRevisions.filter((r) => r <= snapshot.revision) : [];
  if (term !== id) { jobs = []; results = {}; history = []; }
  term = id;
  revision = snapshot.revision;
  name = snapshot.name;
  baseline = snapshot.state;
  saveError = '';
  ownRevisions = own;
  clearReviews();
  store.set(ACTIVE, id);
  try {
    pending = JSON.parse(store.get(draftKey()) || 'null');
  } catch {
    pending = null;
  }
  setData(clone(pending ? pending.state : snapshot.state));
  if (pending) void flush();
  await followRuns();
}
function leave() {
  term = null;
  name = '';
  pending = null;
  saveError = '';
  if (localState) setData(localState);
  localState = null;
  jobs = [];
  history = [];
  results = {};
  ownRevisions = [];
  clearReviews();
  store.drop(ACTIVE);
}
async function listTerms() {
  terms = (await api('list')).terms;
}
async function start() {
  fetch('/api/health').then((r) => r.json()).then((info) => { cloud = info?.mode === 'cloud'; emit(); }).catch(() => {});
  user = (await api('session')).user;
  await listTerms();
  const saved = store.get(ACTIVE);
  const first = terms.find((entry) => entry.id === saved) || terms[0];
  if (first) await open(first.id);
}

// --- Runs ---------------------------------------------------------------------------------------

const working = (job: Job) => job.status === 'queued' || job.status === 'running';
const hiddenRuns = (): string[] => {
  try { return JSON.parse(localStorage.getItem(HIDDEN_RUNS) || '[]'); } catch { return []; }
};
function hideRun(id: string) {
  try { localStorage.setItem(HIDDEN_RUNS, JSON.stringify([...hiddenRuns(), id].slice(-50))); } catch {}
}
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let polling = false;
let pollFailures = 0;
/** The list of runs could not be read yet, so what runs is not known. */
let unread = false;
/** The run that no solver has taken yet, and since when this page has seen it wait. */
let waiting = { id: '', since: 0 };
const PATIENCE = 12_000;
async function refreshRuns() {
  const id = term;
  if (!id) return;
  unread = true;
  const list: Job[] = (await api('runs', { term: id })).jobs;
  if (id !== term) return;
  const before = jobs;
  // The newest run of each kind waits for a decision when it is finished, or is shown when it failed.
  for (const kind of ['courses', 'exams'] as const) {
    const latest = list.find((job) => job.kind === kind);
    if (latest && ['ready', 'failed'].includes(latest.status) && !hiddenRuns().includes(latest.id)) {
      if (results[kind]?.id !== latest.id) {
        const run = await api('run', { term: id, job: latest.id });
        if (id !== term) return; // another semester was opened meanwhile
        if (hiddenRuns().includes(latest.id)) continue; // it was put away or used meanwhile
        results = { ...results, [kind]: run };
      }
      if (before.some((job) => job.id === latest.id && working(job)))
        notify(t(latest.status === 'failed' ? 'semester.runFailed' : kind === 'courses' ? 'semester.timetableReady' : 'semester.examsReady'));
    } else if (results[kind]) {
      const { [kind]: _done, ...rest } = results;
      results = rest;
    }
  }
  // Last: while a result could not be read, its run still counts as working and is asked for again.
  jobs = list;
  unread = false;
  if (pollFailures) stopPolling(); // the answers come again: no more long pauses
  pollFailures = 0;
  const queued = list.find((job) => job.kind !== 'import' && job.status === 'queued')?.id || '';
  if (queued !== waiting.id) waiting = { id: queued, since: Date.now() };
}
/** After something that worked: a list that cannot be read now is read again soon (poll). */
const followRuns = () => refreshRuns().catch(() => {});
function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = undefined;
}
/** Called after every drawing of the page: a question that is due or on its way stays as it is. */
function poll() {
  if (!term || !unread && !jobs.some((job) => job.kind !== 'import' && working(job))) return stopPolling();
  if (pollTimer || polling) return;
  pollTimer = setTimeout(async () => {
    pollTimer = undefined;
    polling = true;
    try {
      await refreshRuns();
    } catch {
      pollFailures++;
    } finally {
      polling = false;
    }
    render();
  }, Math.min(30_000, 1800 * 2 ** pollFailures));
}

// --- Reading Excel files --------------------------------------------------------------------------

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = () => reject(Error(t('notice.workbookReadFailed')));
    reader.readAsDataURL(file);
  });

/** Imports one file into a semester's current revision and waits for the report. */
async function importBook(target: string, base: number, file: File, job = newId()): Promise<{ job: string; report: RunReport }> {
  if (!/\.xlsx$/i.test(file.name)) throw Error(t('semester.notExcel', { file: file.name }));
  if (!file.size || file.size > MAX_BOOK_BYTES) throw Error(t('semester.fileTooLarge', { file: file.name }));
  await api('enqueue', { term: target, operation: job, revision: base, kind: 'import', settings: {}, upload: await readBase64(file) });
  for (let lost = 0; ; ) {
    await new Promise((done) => setTimeout(done, 700));
    // The file is read on the server, whether or not each question about it arrives.
    const run = await api('run', { term: target, job }).catch((e) => { if (++lost > 5) throw e; });
    if (!run) continue;
    lost = 0;
    if (run.status === 'failed') throw Error(tFailure(run.error) || t('notice.workbookReadFailed'));
    if (run.status === 'cancelled') throw Error(t('notice.workbookReadFailed'));
    if (run.status === 'ready' || run.status === 'applied') return { job, report: run.report || {} };
  }
}
const joinReports = (a: RunReport, b: RunReport): RunReport => ({
  ...a, ...b,
  metrics: { ...a.metrics, ...b.metrics },
  findings: [...(a.findings || []), ...(b.findings || [])],
});
const emptyWorkspace = () =>
  Object.fromEntries(
    (window.WorkspaceSchema?.WORKSPACE_TABLE_KEYS || Object.keys(window.EXAMPLE_DATA).filter((k) => Array.isArray(window.EXAMPLE_DATA[k as keyof Workspace]))).map((k) => [k, []]),
  );

/** Reads the files into a semester that stays out of the list until it is named. */
async function readNew(files: File[]) {
  const mine: Reading = (reading = { mode: 'new', files: files.map((f) => f.name), status: 'reading', error: '', state: null, report: {} });
  emit();
  try {
    const id: string = (await api('create', { name: 'New semester', draft: true, operation: newId(), state: emptyWorkspace() })).term;
    if (reading !== mine) return void (await api('delete', { term: id })); // cancelled meanwhile
    draftTerm = id;
    let base = 1, report: RunReport = {}, state: Workspace | null = null;
    // The course file first: it knows the sections and rooms that the exam file names.
    for (const file of [...files].sort((a, b) => Number(/exam/i.test(a.name)) - Number(/exam/i.test(b.name)))) {
      const read = await importBook(id, base, file);
      const applied = await api('apply', { term: id, job: read.job, operation: newId() });
      base = applied.revision;
      state = applied.state;
      report = joinReports(report, read.report);
    }
    if (reading === mine) reading = { ...mine, status: 'ready', state, report };
  } catch (e) {
    if (reading === mine) reading = { ...mine, status: 'failed', error: (e as Error).message };
  }
  emit();
}
let updateJob = '';
async function readUpdate(file: File) {
  const mine: Reading = (reading = { mode: 'update', files: [file.name], status: 'reading', error: '', state: null, report: {} });
  emit();
  try {
    await settle();
    if (reading !== mine) return;
    const job = (updateJob = newId());
    const read = await importBook(term!, revision, file, job);
    if (reading === mine) reading = { ...mine, status: 'ready', report: read.report };
    else await api('cancel', { job }); // stopped before the server knew of it
  } catch (e) {
    if (reading === mine) reading = { ...mine, status: 'failed', error: (e as Error).message };
  }
  emit();
}
function stopReading() {
  if (reading?.mode === 'new' && draftTerm) void api('delete', { term: draftTerm }).catch(() => {});
  if (reading?.mode === 'update' && updateJob) void api('cancel', { job: updateJob }).catch(() => {});
  draftTerm = null;
  updateJob = '';
  reading = null;
  emit();
}

// --- Actions ------------------------------------------------------------------------------------

/** Runs one action at a time with the page held still; false (with a message) when it fails. */
async function act(work: () => Promise<unknown>): Promise<boolean> {
  if (busy) return false;
  busy = true;
  main.inert = true;
  emit();
  try {
    await work();
    return true;
  } catch (e) {
    notify((e as Error).message);
    return false;
  } finally {
    busy = false;
    main.inert = false;
    render();
  }
}

async function putAway(kind: RunKind) {
  const run = results[kind];
  if (!run) return;
  if (run.status === 'ready') await api('cancel', { job: run.id });
  hideRun(run.id);
  const { [kind]: _dropped, ...rest } = results;
  results = rest;
}

export const semesters = {
  snapshot: (): SemesterSnapshot => ({
    online, ready, error, cloud, terms, term, name, revision, pending: Boolean(pending), saveError, busy,
    canUndo: term ? !pending && !busy && ownRevisions.length > 0 : undoHistory.length > 0,
    jobs, history, results, reading,
    waiting: Boolean(waiting.id) && jobs.some((job) => job.id === waiting.id) && Date.now() - waiting.since > PATIENCE,
  }),
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  open: (id: string) => act(async () => { await settle(); if (id !== term) await open(id); }),
  rename: (id: string, value: string) =>
    act(async () => {
      const next = (await api('rename', { term: id, name: value })).name;
      if (id === term) name = next;
      await listTerms();
    }),
  remove: (id: string) =>
    act(async () => {
      if (id === term) { await settle(); }
      await api('delete', { term: id });
      if (id === term) leave();
      await listTerms();
      if (!term && terms.length) await open(terms[0].id);
      notify(t('semester.deleted'));
    }),
  read: (files: File[], mode: Reading['mode']) => (mode === 'new' ? readNew(files) : readUpdate(files[0])),
  stopReading,
  /** Names the semester that was read, which creates it, and opens it. */
  finishNew: (value: string) =>
    act(async () => {
      await settle();
      const id = draftTerm!;
      await api('rename', { term: id, name: value });
      draftTerm = null;
      reading = null;
      await listTerms();
      await open(id);
      location.hash = 'overview';
    }),
  applyUpdate: () =>
    act(async () => {
      const saved = await once(updateJob, 'apply', { job: updateJob });
      updateJob = '';
      reading = null;
      await open(term!);
      if (saved.operationRevision) ownRevisions.push(saved.operationRevision);
      notify(t('semester.updated'));
    }),
  /** Starts creating a timetable or an exam plan; the page follows it until it is done. */
  run: (kind: RunKind, settings: RunSettings) =>
    act(async () => {
      await settle();
      await putAway(kind);
      await once(JSON.stringify([kind, revision, settings]), 'enqueue', { revision, kind, settings });
      await followRuns();
    }),
  stopRun: (id: string) => act(async () => { await api('cancel', { job: id }); await followRuns(); }),
  /** Keeps the current timetable: the result is put away. */
  drop: (kind: RunKind) => act(() => putAway(kind)),
  applyRun: (kind: RunKind) =>
    act(async () => {
      await settle();
      const job = results[kind]!.id;
      const saved = await once(job, 'apply', { job });
      hideRun(job);
      await open(term!);
      if (saved.operationRevision) ownRevisions.push(saved.operationRevision);
      notify(t(kind === 'courses' ? 'semester.timetableApplied' : 'semester.examsApplied'));
    }),
  /** Takes back the last change made here, or the change that made `target`. */
  async undo(target?: number) {
    if (!term) return undoLocally();
    const undone = target ?? ownRevisions.at(-1);
    if (!undone) return;
    await act(async () => {
      await settle();
      await once(String(undone), 'undo', { target: undone });
      ownRevisions = ownRevisions.filter((r) => r !== undone);
      await open(term!);
      if (location.hash === '#history') await semesters.loadHistory();
      notify(t('notice.previousChangeRestored'));
    });
  },
  async loadHistory() {
    if (!term) return;
    const id = term;
    const list = (await api('history')).history;
    if (id === term) history = list;
    emit();
  },
  retrySave: () => flush(),
  /** Gives up the edits that could not be saved. */
  discardEdits: () =>
    act(async () => {
      store.drop(draftKey());
      pending = null;
      // What is on its way to the server may still arrive there: read the semester after that.
      for (let i = 0; saving && i < 300; i++) await new Promise((done) => setTimeout(done, 100));
      await open(term!);
    }),
  /** Every semester as one file, and back from it. */
  async backup() {
    const list = [];
    for (const entry of terms) list.push({ name: entry.name, state: (await api('open', { term: entry.id })).state });
    return { defterdarBackup: 1, semesters: list };
  },
  restore: (list: { name: string; state: Workspace }[]) =>
    act(async () => {
      await settle();
      let last = '';
      for (const entry of list) last = (await api('create', { name: entry.name, operation: newId(), state: entry.state })).term;
      await listTerms();
      if (last) await open(last);
      notify(t('semester.restored', { n: list.length }));
    }),
};

afterRender(() => {
  poll();
  emit();
});

if (online)
  void start()
    .catch((e: Error) => { error = e.message; })
    .finally(() => {
      ready = true;
      render();
    });
