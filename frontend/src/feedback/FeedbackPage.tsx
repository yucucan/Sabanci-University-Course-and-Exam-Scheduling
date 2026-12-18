import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { t, tText } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';
import { feedback, type FeedbackEntry, type StagedReport } from './model.ts';
import { now } from '../hooks.ts';

type Kind = FeedbackEntry['kind'];
interface Board {
  state: 'loading' | 'ready' | 'error';
  entries: FeedbackEntry[];
}
/** The report form's fields, by name. */
interface ReportFields extends HTMLFormControlsCollection {
  kind: HTMLSelectElement;
  summary: HTMLInputElement;
  details: HTMLTextAreaElement;
}
const fieldsOf = (form: HTMLFormElement) => form.elements as ReportFields;
const message = (error: unknown) => (error instanceof Error ? error.message : '');

// Improvements and bugs (#feedback): a form to suggest a change or report a bug, the recent reports,
// a JSON download of every report, and an import of reports kept in a browser. Reports go to this
// installation's shared board or, offline, stay in this browser (feedback.ts).
//
// The form fields are uncontrolled: what is typed stays in the form until it is sent. Updates that
// follow a request are drawn at once (flushSync), so the page is up to date when the request settles.
const NOTE: Record<Kind, string> = {
  improvement: 'Describe the change and which scheduling task it would help.',
  bug: 'Include the page, steps, and what you expected to happen.',
};

export default function FeedbackPage() {
  // The page is drawn afresh for each visit (App.tsx), so each visit reloads the board and draft.
  const v = { local: feedback.isLocal() };
  const f = feedback;
  const form = useRef<HTMLFormElement>(null);
  const submissionKey = useRef('');
  const loads = useRef(0);
  const [kind, setKind] = useState<Kind>('improvement');
  const [board, setBoard] = useState<Board>({ state: 'loading', entries: [] });
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [status, setStatus] = useState('');

  async function refresh() {
    const load = ++loads.current;
    try {
      const entries = await f.board(v.local);
      if (load === loads.current) now(() => setBoard({ state: 'ready', entries }));
    } catch {
      if (load === loads.current) now(() => setBoard({ state: 'error', entries: [] }));
    } finally {
      if (load === loads.current) now(() => setReady(true));
    }
  }

  // Each visit: the saved draft comes back into the form, and the board is loaded again.
  useLayoutEffect(() => {
    submissionKey.current = f.newKey();
    const draft = v.local ? null : f.readDraft();
    if (draft && form.current) {
      const fields = fieldsOf(form.current);
      fields.kind.value = draft.kind;
      fields.summary.value = draft.summary;
      fields.details.value = draft.details;
      submissionKey.current = draft.key;
      setKind(draft.kind);
    }
    refresh();
  }, [v.local]);

  // A changed report is a new submission; the draft survives a reload.
  function onInput() {
    if (v.local || !form.current) return;
    const fields = fieldsOf(form.current);
    submissionKey.current = f.newKey();
    f.saveDraft({ key: submissionKey.current, kind: fields.kind.value as Kind, summary: fields.summary.value, details: fields.details.value });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy || !form.current) return;
    const fields = fieldsOf(form.current);
    const summary = fields.summary.value.trim();
    const details = fields.details.value.trim();
    if (!summary || !details) {
      setStatus('Enter a summary and details before saving.');
      fields[summary ? 'details' : 'summary'].focus();
      return;
    }
    const entry: FeedbackEntry = { kind: fields.kind.value as Kind, summary, details };
    const done = () => {
      form.current?.reset();
      setKind('improvement');
    };
    if (v.local) {
      const entries = f.saveLocal(entry);
      done();
      setBoard({ state: 'ready', entries });
      setStatus('Feedback saved in this browser.');
      return;
    }
    now(() => {
      setBusy(true);
      setStatus('Submitting feedback…');
    });
    try {
      await f.publish(entry, submissionKey.current);
      submissionKey.current = f.newKey();
      f.clearDraft();
      await refresh();
      now(() => {
        done();
        setStatus('Feedback submitted.');
      });
    } catch (error) {
      now(() => setStatus((message(error) || 'Feedback could not be submitted.') + ' ' + t('feedback.yourTextIsStillIn')));
    } finally {
      now(() => setBusy(false));
    }
  }

  // Reports kept in this browser download at once; the shared board's archive is read page by page.
  async function download() {
    setDownloading(true);
    setStatus('Preparing download…');
    try {
      const entries = v.local ? f.all(true) : await f.all(false);
      f.download(entries);
      now(() => setStatus(`${t('feedback.downloaded')} ${entries.length} ${t('feedback.feedbackEntries')}`));
    } catch {
      now(() => setStatus('The complete feedback list could not be downloaded.'));
    } finally {
      now(() => setDownloading(false));
    }
  }

  const loaded = board.state === 'ready';
  const failed = board.state === 'error';
  const visibility = !loaded
    ? failed
      ? 'Feedback could not be loaded. Retry when the shared service is available.'
      : 'Checking feedback availability…'
    : v.local
      ? 'Reports are saved in this browser. Download them to share with others.'
      : 'Planners using this local installation can read and download your report’s type, summary, details, and date.';
  return (
    <div>
      <PageHeading title="Improvements and bugs" description="Suggest a change, report a bug, or read recent feedback from other testers." />
      <section className="panel">
        <div className="section-heading">
          <h2>{t('feedback.feedback')}</h2>
          <button type="button" id="download-feedback" disabled={!loaded || downloading} onClick={download}>
            {t('feedback.downloadAllFeedbackJson')}
          </button>
        </div>
        <div className="panel-content">
          <form id="feedback-form" ref={form} onSubmit={onSubmit} onInput={onInput}>
            <p id="feedback-visibility">{tText(visibility)}</p>
            <div className="form-grid">
              <label>
                {t('feedback.type')}
                <select name="kind" defaultValue="improvement" disabled={busy} onChange={(e) => setKind(e.target.value as Kind)}>
                  <option value="improvement">{t('feedback.improvement')}</option>
                  <option value="bug">{t('feedback.bug')}</option>
                </select>
              </label>
              <label>
                {t('feedback.summary')}
                <input name="summary" required maxLength={120} disabled={busy} />
              </label>
              <div className="feedback-details">
                <label>
                  {t('common.details')}
                  <textarea name="details" rows={4} required maxLength={2000} aria-describedby="feedback-details-note" disabled={busy} />
                </label>
                <small id="feedback-details-note">{tText(NOTE[kind] || NOTE.improvement)}</small>
              </div>
            </div>
            <div className="dialog-actions">
              <button type="submit" className="primary" aria-describedby="feedback-visibility" disabled={!ready || busy}>
                {loaded && v.local ? t('feedback.saveInThisBrowser') : t('feedback.submitFeedback')}
              </button>
            </div>
            <p id="feedback-status" role="status">
              {tText(status)}
            </p>
          </form>
          {loaded && !v.local && <ImportPanel onPublished={refresh} />}
          <p>
            {t('feedback.roomConflictsAndCapacityWarnings')}{' '}
            <a className="text-link" href="#issues">
              {t('common.scheduleChecks')}
            </a>
            .
          </p>
        </div>
      </section>
      <div className="dashboard-columns" id="feedback-board">
        <Column title="Recent improvements" id="feedback-improvements" board={board} kind="improvement" empty="No improvements submitted yet." />
        <Column title="Recent bug reports" id="feedback-bugs" board={board} kind="bug" empty="No bugs reported yet." />
      </div>
    </div>
  );
}

function Column({ title, id, board, kind, empty }: { title: string; id: string; board: Board; kind: Kind; empty: string }) {
  const records = board.entries.filter((record) => record.kind === kind);
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{tText(title)}</h2>
      </div>
      <div className="panel-content" id={id}>
        {board.state === 'loading' && t('feedback.loading')}
        {board.state === 'error' && t('feedback.feedbackCouldNotBeLoaded')}
        {board.state === 'ready' &&
          (records.length ? (
            <ul className="feedback-entries">
              {records.map((record, i) => (
                <li key={i}>
                  <h3>{record.summary}</h3>
                  <p>{record.details}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">{tText(empty)}</p>
          ))}
      </div>
    </section>
  );
}

// Reports kept in a browser (this one, or a JSON export from another) are checked, previewed, and
// then added to the shared board one at a time; a failed run continues where it stopped.
function ImportPanel({ onPublished }: { onPublished: () => Promise<void> }) {
  const f = feedback;
  const attempt = useRef(0);
  const [staged, setStaged] = useState<StagedReport[]>([]);
  const [position, setPosition] = useState(0);
  const [status, setStatus] = useState('');
  const [publishing, setPublishing] = useState(false);

  async function stage(read: () => unknown) {
    const run = ++attempt.current;
    now(() => {
      setStaged([]);
      setPosition(0);
      setStatus('');
    });
    try {
      const pending = await f.stage(await read());
      if (run !== attempt.current) return;
      now(() => {
        setStaged(pending);
        setStatus(`${pending.length} ${t('feedback.reportsReadyToAddTo')}` + (pending.length > 20 ? ' ' + t('feedback.showingTheFirst20') : ''));
      });
    } catch (error) {
      if (run === attempt.current) now(() => setStatus(message(error)));
    }
  }

  async function publish() {
    now(() => setPublishing(true));
    let done = position;
    try {
      while (done < staged.length) {
        const { entry, key } = staged[done];
        await f.publish(entry, key);
        done++;
      }
      now(() => setStatus(`${t('feedback.shared')} ${done} ${t('feedback.reports')}`));
    } catch (error) {
      now(() => setStatus(`${done} ${t('common.of')} ${staged.length} ${t('feedback.shared2')} ${message(error)} ${t('feedback.retryToContinue')}`));
    } finally {
      now(() => {
        setPosition(done);
        setPublishing(false);
      });
      await onPublished();
    }
  }

  return (
    <details id="feedback-import">
      <summary>{t('feedback.importBrowserFeedback')}</summary>
      <p>{t('feedback.reviewReportsFromThisBrowser')}</p>
      <button type="button" data-read-local="" disabled={publishing} onClick={() => stage(() => f.readLocal())}>
        {t('feedback.previewThisBrowsersReports')}
      </button>
      <label>
        {t('feedback.browserFeedbackJson')}
        <input
          type="file"
          accept=".json,application/json"
          disabled={publishing}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) stage(() => f.readFile(file));
          }}
        />
      </label>
      <ul className="feedback-entries" data-import-preview="">
        {staged.slice(0, 20).map(({ entry }, i) => (
          <li key={i}>
            <strong>
              {entry.kind} · {entry.summary}
            </strong>
            <p>{entry.details}</p>
          </li>
        ))}
      </ul>
      <p role="status">{status}</p>
      <button type="button" data-publish="" disabled={publishing || !staged.length || position === staged.length} onClick={publish}>
        {t('feedback.publishReviewedReports')}
      </button>
    </details>
  );
}
