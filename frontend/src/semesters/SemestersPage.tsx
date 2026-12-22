import { handle, useShared } from './store.ts';
import { t } from '../i18n.ts';
import { tLabel, tServer } from '../serverText.ts';
import RunForm from './RunForm.tsx';
import RunReview, { ComparisonView } from './RunReview.tsx';
import type { FormEvent, ReactNode } from 'react';
import type { SemesterSnapshot } from '../core/shared-session.ts';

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

export default function SemestersPage() {
  const s = useShared();
  const head = (
    <div className="page-heading">
      <div>
        <h1>{t('semesters.sharedSemesters')}</h1>
        <p>{t('semesters.invitePlannersText')}</p>
      </div>
    </div>
  );
  if (!s.initialized)
    return (
      <>
        {head}
        <p role="status">{t('semesters.openingDatabase')}</p>
      </>
    );
  return (
    <>
      {head}
      {s.error && (
        <p className="notice" role="alert">
          {tServer(s.error)}
        </p>
      )}
      {s.message && (
        <p className="notice" role="status">
          {s.message}
        </p>
      )}
      {s.user === undefined && s.error ? null : !s.user || s.choosingAccount ? (
        <SignIn s={s} />
      ) : (
        <Access s={s} user={s.user} />
      )}
      {s.term && !s.choosingAccount && <Semester s={s} />}
    </>
  );
}

function SignIn({ s }: S) {
  return (
    <section className="panel">
      <div className="panel-content">
        <h2>{t('semesters.signIn')}</h2>
        {/* A new key after each step clears the code field and keeps the email. */}
        <form key={s.loginEmail || 'email'} onSubmit={submit('login')}>
          <label>
            {t('semesters.email')} <input name="email" type="email" autoComplete="email" required defaultValue={s.loginEmail} />
          </label>{' '}
          {s.loginEmail && (
            <>
              <label>
                {t('semesters.signInCode')} <input name="code" autoComplete="one-time-code" inputMode="numeric" required />
              </label>{' '}
            </>
          )}
          <button className="primary">{s.loginEmail ? t('semesters.signIn') : t('semesters.getSignInCode')}</button>
        </form>
        {s.loginEmail && <Button action="restart">{t('semesters.useAnotherEmail')}</Button>}
        {s.choosingAccount && <Button action="cancel-login">{t('semesters.continueLocal')}</Button>}
      </div>
    </section>
  );
}

function Access({ s, user }: S & { user: NonNullable<SemesterSnapshot['user']> }) {
  const archive = s.historicalArchive;
  const bench = archive?.benchmarkSummary;
  return (
    <>
      <p>
        {user.email}{' '}
        {user.local ? (
          <Button action="choose-account">{t('semesters.usePlannerAccount')}</Button>
        ) : (
          <Button action="logout">{t('semesters.signOut')}</Button>
        )}
      </p>
      <section className="panel">
        <div className="panel-content">
          <h2>{t('semesters.semesterAccess')}</h2>
          {s.terms.length > 0 && (
            <form onSubmit={submit('open')}>
              <label>
                {t('semesters.semester')}{' '}
                <select name="id" key={s.term || ''} defaultValue={s.term || undefined}>
                  {s.terms.map((term) => (
                    <option key={term.id} value={term.id}>
                      {term.name + ' · ' + tLabel(term.role)}
                    </option>
                  ))}
                </select>
              </label>{' '}
              <button>{t('semesters.openSemester')}</button>
            </form>
          )}
          <form key={'create' + s.terms.length} onSubmit={submit('create')}>
            <label>
              {t('semesters.newSemester')} <input name="name" required maxLength={120} />
            </label>{' '}
            <label>
              <input type="checkbox" name="copy" /> {t('semesters.copyCurrentWorkspace')}
            </label>{' '}
            <label>
              {t('semesters.orChooseWorkspaceJson')} <input type="file" name="starter" accept=".json,application/json" />
            </label>{' '}
            <button>{t('semesters.createSemester')}</button>
          </form>
          {(archive?.terms?.length ?? 0) > 0 && archive?.terms && (
            <form className="historical-import-form" onSubmit={submit('import-historical')}>
              <label>
                {t('semesters.historicalArchive')}{' '}
                <select name="termCode">
                  {archive.terms.map((ht) => (
                    <option key={ht.term} value={ht.term}>
                      {t('semesters.archiveTermOption', { term: ht.term, label: ht.label.replace(' (View only)', ''), courses: ht.courses, sections: ht.sections })}
                    </option>
                  ))}
                </select>
              </label>{' '}
              <button className="primary">{t('semesters.loadHistorical')}</button>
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
            </form>
          )}
          <form onSubmit={submit('join')}>
            <label>
              {t('semesters.invitationCode')} <input name="invite" required />
            </label>{' '}
            <button>{t('semesters.joinSemester')}</button>
          </form>
        </div>
      </section>
    </>
  );
}

function Semester({ s }: S) {
  const editable = s.role !== 'viewer';
  return (
    <>
      <section className="panel">
        <div className="panel-content">
          <h2>{s.savedName}</h2>
          <p>{t('semesters.roleRevision', { role: tLabel(s.role ?? ''), revision: s.revision ?? '' })}</p>
          {s.pending ? (
            <>
              <Button action="retry">{t('semesters.retrySave')}</Button>
              <Button action="export">{t('semesters.downloadDraft')}</Button>
              <Button action="discard">{t('semesters.discardDraft')}</Button>
            </>
          ) : (
            <>
              <Button action="reload">{t('semesters.refreshSemester')}</Button>
              <Button action="leave">{t('semesters.returnToLocal')}</Button>
            </>
          )}
          {s.role === 'owner' && (
            <form onSubmit={submit('invite')}>
              <label>
                {t('semesters.inviteAs')}{' '}
                <select name="role">
                  <option value="editor">{t('semesters.roleEditor')}</option>
                  <option value="viewer">{t('semesters.roleViewer')}</option>
                </select>
              </label>{' '}
              <button>{t('semesters.createInvitationCode')}</button>
            </form>
          )}
        </div>
      </section>
      {editable && !s.pending && (
        <section className="panel">
          <div className="panel-content">
            <h2>{t('semesters.importOrSchedule')}</h2>
            <form onSubmit={submit('import')}>
              <label>
                {t('semesters.workbookLabel')}{' '}
                <input type="file" name="book" accept=".xlsx" required />
              </label>{' '}
              <button>{t('semesters.previewWorkbook')}</button>
            </form>
            <RunForm onSubmit={submit('run')} />
          </div>
        </section>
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
          {s.revisions.map((r) => (
            <p key={r.revision}>
              {r.revision + ' · ' + tServer(r.label) + ' · ' + r.email + ' · ' + new Date(r.saved_at).toLocaleString()}{' '}
              <Button action="export-revision" id={String(r.revision)}>
                {t('semesters.downloadRevision')}
              </Button>
              {r.revision > 1 && editable && (
                <Button action="undo" id={String(r.revision)}>
                  {t('semesters.undoChange')}
                </Button>
              )}
            </p>
          ))}
        </div>
      </details>
    </>
  );
}

function Jobs({ s }: S) {
  const { jobs, report } = s;
  return (
    <div id="semester-jobs">
      {jobs.length ? (
        jobs.map((j) => {
          const total = j.metrics?.sections || j.metrics?.exams;
          const text =
            tLabel(j.kind) +
            ' · ' +
            t('semesters.revision') +
            ' ' +
            j.revision +
            ' · ' +
            tLabel(j.status) +
            (j.metrics?.placed !== undefined && total ? ' · ' + t('semesters.placedOf', { placed: j.metrics.placed, total }) : '') +
            (j.settings?.fitAll ? ' · ' + t('semesters.fitAll') : '') +
            (j.settings?.engine === 'team' ? ' · ' + t('semesters.teamModel') : '');
          return (
            <p key={j.id}>
              {text}
              {j.error ? ' · ' + tServer(j.error) : ''}{' '}
              <Button action="review" id={j.id}>
                {t('semesters.review')}
              </Button>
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
            </p>
          );
        })
      ) : (
        <p>{t('semesters.noRunsYet')}</p>
      )}
      {s.pollNote && <p className="poll-status muted">{s.pollNote}</p>}
    </div>
  );
}
