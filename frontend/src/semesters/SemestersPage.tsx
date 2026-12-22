import { handle, useShared } from './store.ts';
import { getLang, t } from '../i18n.ts';
import { tLabel, tServer } from '../serverText.ts';
import RunForm from './RunForm.tsx';
import RunReview, { ComparisonView } from './RunReview.tsx';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { SemesterSnapshot } from '../core/shared-session.ts';
import type { Job } from './types.ts';

type S = { s: SemesterSnapshot };

const submit = (action: string) => (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  void handle(action, new FormData(event.currentTarget));
};

export function Button({ action, id, children, className }: { action: string; id?: string; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={className} onClick={() => void handle(action, null, id)}>
      {children}
    </button>
  );
}

/** A date and time the way the language writes it, without seconds. */
const when = (value: string) => new Date(value).toLocaleString(getLang() === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** The planner of this computer has a name instead of an email (server/planner-auth.ts). */
const planner = (email: string) => (email === 'Local planner' ? t('semesters.localPlanner') : email);

// Without an open semester the page offers the ways into one. With one open, the work on it comes
// first and those ways fold away at the end.
export default function SemestersPage() {
  const s = useShared();
  const user = s.choosingAccount ? null : s.user;
  const ready = s.initialized && !(s.user === undefined && s.error);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{t('semesters.sharedSemesters')}</h1>
          <p>{t('semesters.invitePlannersText')}</p>
        </div>
        {ready && user && (
          <p className="sem-account">
            {planner(user.email)}{' '}
            {user.local ? (
              <Button action="choose-account">{t('semesters.usePlannerAccount')}</Button>
            ) : (
              <Button action="logout">{t('semesters.signOut')}</Button>
            )}
          </p>
        )}
      </div>
      {!s.initialized && <p role="status">{t('semesters.openingDatabase')}</p>}
      {s.initialized && s.error && (
        <p className="notice" role="alert">
          {tServer(s.error)}
        </p>
      )}
      {s.initialized && s.message && (
        <p className="notice" role="status">
          {s.message}
        </p>
      )}
      {ready && !user && <SignIn s={s} />}
      {s.initialized && s.term && !s.choosingAccount && <Semester s={s} />}
      {ready &&
        user &&
        (s.term ? (
          <details className="panel" key={s.term}>
            <summary>{t('semesters.otherSemesters')}</summary>
            <Access s={s} />
          </details>
        ) : (
          <section className="panel">
            <Access s={s} />
          </section>
        ))}
    </>
  );
}

function SignIn({ s }: S) {
  return (
    <section className="panel sem-sign-in">
      <div className="panel-content">
        <h2>{t('semesters.signIn')}</h2>
        {/* A new key after each step clears the code field and keeps the email. */}
        <form className="sem-form" key={s.loginEmail || 'email'} onSubmit={submit('login')}>
          <label>
            {t('semesters.email')} <input name="email" type="email" autoComplete="email" required defaultValue={s.loginEmail} />
          </label>
          {s.loginEmail && (
            <label>
              {t('semesters.signInCode')} <input name="code" autoComplete="one-time-code" inputMode="numeric" required />
            </label>
          )}
          <div className="sem-actions">
            <button className="primary">{s.loginEmail ? t('semesters.signIn') : t('semesters.getSignInCode')}</button>
            {s.loginEmail && <Button action="restart">{t('semesters.useAnotherEmail')}</Button>}
            {s.choosingAccount && <Button action="cancel-login">{t('semesters.continueLocal')}</Button>}
          </div>
        </form>
      </div>
    </section>
  );
}

/** The ways into a semester: open one, load a past one, start a new one, or join with a code. */
function Access({ s }: S) {
  const archive = s.historicalArchive;
  const bench = archive?.benchmarkSummary;
  return (
    <div className="panel-content sem-access">
      {s.terms.length > 0 && (
        <form className="sem-form" onSubmit={submit('open')}>
          <h2>{t('semesters.openExisting')}</h2>
          <label>
            {t('semesters.semester')}{' '}
            <select name="id" key={s.term || ''} defaultValue={s.term || undefined}>
              {s.terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name + ' · ' + tLabel(term.role)}
                </option>
              ))}
            </select>
          </label>
          <div className="sem-actions">
            <button className={s.term ? undefined : 'primary'}>{t('semesters.openSemester')}</button>
          </div>
        </form>
      )}
      {(archive?.terms?.length ?? 0) > 0 && archive?.terms && (
        <form className="sem-form" onSubmit={submit('import-historical')}>
          <h2>{t('semesters.loadPast')}</h2>
          <label>
            {t('semesters.historicalArchive')}{' '}
            <select name="termCode">
              {archive.terms.map((ht) => (
                <option key={ht.term} value={ht.term}>
                  {t('semesters.archiveTermOption', { term: ht.term, label: ht.label.replace(' (View only)', ''), courses: ht.courses, sections: ht.sections })}
                </option>
              ))}
            </select>
          </label>
          {bench && (
            <small className="muted">
              {t('semesters.benchmarkNote', {
                files: bench.filesVerified,
                pct: bench.strictPlacementRatePct,
                placed: bench.totalStrictPlaced,
                tested: bench.totalSectionsTested,
                violations: bench.totalHardViolations,
                seconds: bench.secondsPerSemester ?? 30,
                ms: bench.avgStrictSolveMsPerSemester,
              })}
            </small>
          )}
          <div className="sem-actions">
            <button>{t('semesters.loadHistorical')}</button>
          </div>
        </form>
      )}
      <CreateSemester key={'create' + s.terms.length} />
      <form className="sem-form" onSubmit={submit('join')}>
        <h2>{t('semesters.joinWithCode')}</h2>
        <label>
          {t('semesters.invitationCode')} <input name="invite" required />
        </label>
        <div className="sem-actions">
          <button>{t('semesters.joinSemester')}</button>
        </div>
      </form>
    </div>
  );
}

function CreateSemester() {
  // A new semester starts from this workspace or from a file, not both.
  const [copy, setCopy] = useState(false);
  return (
    <form className="sem-form" onSubmit={submit('create')}>
      <h2>{t('semesters.startNew')}</h2>
      <label>
        {t('semesters.newSemester')} <input name="name" required maxLength={120} />
      </label>
      <label className="sem-check">
        <input type="checkbox" name="copy" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> {t('semesters.copyCurrentWorkspace')}
      </label>
      <label>
        {t('semesters.orChooseWorkspaceJson')} <input type="file" name="starter" accept=".json,application/json" disabled={copy} />
      </label>
      <div className="sem-actions">
        <button>{t('semesters.createSemester')}</button>
      </div>
    </form>
  );
}

function Semester({ s }: S) {
  const editable = s.role !== 'viewer';
  return (
    <>
      <section className="panel">
        <div className="panel-content sem-open">
          <div>
            <h2>{s.savedName}</h2>
            <p>{t('semesters.roleRevision', { role: tLabel(s.role ?? ''), revision: s.revision ?? '' })}</p>
            <div className="sem-actions">
              {s.pending ? (
                <>
                  <Button action="retry" className="primary">
                    {t('semesters.retrySave')}
                  </Button>
                  <Button action="export">{t('semesters.downloadDraft')}</Button>
                  <Button action="discard">{t('semesters.discardDraft')}</Button>
                </>
              ) : (
                <>
                  <Button action="reload">{t('semesters.refreshSemester')}</Button>
                  <Button action="leave">{t('semesters.returnToLocal')}</Button>
                </>
              )}
            </div>
          </div>
          {s.role === 'owner' && (
            <form className="sem-invite" onSubmit={submit('invite')}>
              <label>
                {t('semesters.inviteAs')}{' '}
                <select name="role">
                  <option value="editor">{t('semesters.roleEditor')}</option>
                  <option value="viewer">{t('semesters.roleViewer')}</option>
                </select>
              </label>
              <button>{t('semesters.createInvitationCode')}</button>
            </form>
          )}
        </div>
      </section>
      {editable && !s.pending && (
        <div className="sem-work">
          <section className="panel">
            <div className="panel-content">
              <h2>{t('semesters.generateSchedule')}</h2>
              <p className="muted">{t('semesters.generateText')}</p>
              <RunForm onSubmit={submit('run')} />
            </div>
          </section>
          <section className="panel">
            <div className="panel-content">
              <h2>{t('semesters.importWorkbook')}</h2>
              <p className="muted">{t('semesters.importText')}</p>
              <form className="sem-form" onSubmit={submit('import')}>
                <label>
                  {t('semesters.workbookLabel')} <input type="file" name="book" accept=".xlsx" required />
                </label>
                <div className="sem-actions">
                  <button>{t('semesters.previewWorkbook')}</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
      <section className="panel">
        <div className="panel-content">
          <h2>{t('semesters.schedulingRuns')}</h2>
          <Jobs s={s} />
          <ComparisonView s={s} />
        </div>
      </section>
      {s.report && <RunReview s={s} run={s.report} />}
      <details className="panel">
        <summary>{t('semesters.revisionHistory')}</summary>
        <div className="panel-content">
          <div className="table-wrap">
            <table className="sem-table">
              <thead>
                <tr>
                  <th>{t('semesters.colRevision')}</th>
                  <th>{t('semesters.colChange')}</th>
                  <th>{t('semesters.colPlanner')}</th>
                  <th>{t('semesters.colSaved')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {s.revisions.map((r) => (
                  <tr key={r.revision}>
                    <td data-label={t('semesters.colRevision')}>{r.revision}</td>
                    <td>{tServer(r.label)}</td>
                    <td>{planner(r.email)}</td>
                    <td>{when(r.saved_at)}</td>
                    <td>
                      <div className="sem-actions">
                        <Button action="export-revision" id={String(r.revision)}>
                          {t('semesters.downloadRevision')}
                        </Button>
                        {r.revision > 1 && editable && (
                          <Button action="undo" id={String(r.revision)}>
                            {t('semesters.undoChange')}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </>
  );
}

const RECENT_RUNS = 8;

function Jobs({ s }: S) {
  const [all, setAll] = useState(false);
  const { jobs } = s;
  return (
    <div id="semester-jobs">
      {jobs.length ? (
        <div className="table-wrap">
          <table className="sem-table">
            <thead>
              <tr>
                <th>{t('semesters.colRun')}</th>
                <th>{t('semesters.colStatus')}</th>
                <th>{t('semesters.colPlaced')}</th>
                <th>{t('semesters.colRevision')}</th>
                <th>{t('semesters.colStarted')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {(all ? jobs : jobs.slice(0, RECENT_RUNS)).map((j) => (
                <Run key={j.id} s={s} j={j} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{t('semesters.noRunsYet')}</p>
      )}
      {jobs.length > RECENT_RUNS && !all && (
        <button type="button" className="sem-more" onClick={() => setAll(true)}>
          {t('semesters.showAllRuns', { n: jobs.length })}
        </button>
      )}
      {s.pollNote && <p className="poll-status muted">{s.pollNote}</p>}
    </div>
  );
}

// The review opens below the list, often off the screen: go to it.
async function review(id: string) {
  await handle('review', null, id);
  const heading = document.getElementById('run-review');
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: 'start' });
}

function Run({ s, j }: S & { j: Job }) {
  const { report } = s;
  const total = j.metrics?.sections || j.metrics?.exams;
  return (
    <tr className={report?.id === j.id ? 'is-reviewed' : undefined}>
      <td>
        <strong className="sem-word">{tLabel(j.kind)}</strong>
        {j.settings?.fitAll && <span className="tag">{t('semesters.fitAll')}</span>}
        {j.settings?.engine === 'team' && <span className="tag">{t('semesters.teamModel')}</span>}
        {j.settings?.leaveOut && <span className="tag">{t('semesters.leaveOutTag')}</span>}
      </td>
      <td>
        <span className={'run-status is-' + j.status}>{tLabel(j.status)}</span>
        {j.error && <small>{tServer(j.error)}</small>}
      </td>
      <td data-label={t('semesters.colPlaced')}>{j.metrics?.placed !== undefined && total ? t('semesters.placedOf', { placed: j.metrics.placed, total }) : '—'}</td>
      <td data-label={t('semesters.colRevision')}>{j.revision}</td>
      <td>{j.created_at ? when(j.created_at) : '—'}</td>
      <td>
        <div className="sem-actions">
          <button type="button" onClick={() => void review(j.id)}>
            {t('semesters.review')}
          </button>
          {report && report.id !== j.id && report.kind === j.kind && report.revision === j.revision && j.metrics && (
            <Button action="compare" id={j.id}>
              {t('semesters.compare')}
            </Button>
          )}
          {s.role !== 'viewer' && ['ready', 'queued', 'running'].includes(j.status) && (
            <Button action="cancel" id={j.id}>
              {t('semesters.discardRun')}
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}
