import { handle, useShared } from './store.ts';
import { t } from '../i18n.ts';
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
        <p>Invite planners, edit semester records, and review scheduling runs.</p>
      </div>
    </div>
  );
  if (!s.initialized)
    return (
      <>
        {head}
        <p role="status">Opening the local database…</p>
      </>
    );
  return (
    <>
      {head}
      {s.error && (
        <p className="notice" role="alert">
          {s.error}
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
        <h2>Sign in</h2>
        {/* A new key after each step clears the code field and keeps the email. */}
        <form key={s.loginEmail || 'email'} onSubmit={submit('login')}>
          <label>
            Email <input name="email" type="email" autoComplete="email" required defaultValue={s.loginEmail} />
          </label>{' '}
          {s.loginEmail && (
            <>
              <label>
                Sign-in code <input name="code" autoComplete="one-time-code" inputMode="numeric" required />
              </label>{' '}
            </>
          )}
          <button className="primary">{s.loginEmail ? 'Sign in' : 'Get sign-in code'}</button>
        </form>
        {s.loginEmail && <Button action="restart">Use another email</Button>}
        {s.choosingAccount && <Button action="cancel-login">Continue with local planner</Button>}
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
          <Button action="choose-account">Use a planner account</Button>
        ) : (
          <Button action="logout">Sign out</Button>
        )}
      </p>
      <section className="panel">
        <div className="panel-content">
          <h2>Semester access</h2>
          {s.terms.length > 0 && (
            <form onSubmit={submit('open')}>
              <label>
                Semester{' '}
                <select name="id" key={s.term || ''} defaultValue={s.term || undefined}>
                  {s.terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name + ' · ' + t.role}
                    </option>
                  ))}
                </select>
              </label>{' '}
              <button>Open semester</button>
            </form>
          )}
          <form key={'create' + s.terms.length} onSubmit={submit('create')}>
            <label>
              New semester <input name="name" required maxLength={120} />
            </label>{' '}
            <label>
              <input type="checkbox" name="copy" /> Copy current workspace
            </label>{' '}
            <label>
              Or choose workspace JSON <input type="file" name="starter" accept=".json,application/json" />
            </label>{' '}
            <button>Create semester</button>
          </form>
          {(archive?.terms?.length ?? 0) > 0 && archive?.terms && (
            <form className="historical-import-form" onSubmit={submit('import-historical')}>
              <label>
                Historical BannerWeb archive (1999–2026){' '}
                <select name="termCode">
                  {archive.terms.map((ht) => (
                    <option key={ht.term} value={ht.term}>
                      {ht.term +
                        ' · ' +
                        ht.label.replace(' (View only)', '') +
                        ' (' +
                        ht.courses +
                        ' courses, ' +
                        ht.sections +
                        ' sections)'}
                    </option>
                  ))}
                </select>
              </label>{' '}
              <button className="primary">Load historical semester into database</button>
              {bench && (
                <small className="muted">
                  Verified across {bench.filesVerified} historical files · the built-in search placed{' '}
                  {bench.strictPlacementRatePct}% of past sections ({bench.totalStrictPlaced} of{' '}
                  {bench.totalSectionsTested}) with {bench.totalHardViolations} conflicts in{' '}
                  {bench.secondsPerSemester ?? 30} s per term · avg solver time {bench.avgStrictSolveMsPerSemester}{' '}
                  ms/term. The team model is checked separately (docs/PAST_TERMS_CHECK.md).
                </small>
              )}
            </form>
          )}
          <form onSubmit={submit('join')}>
            <label>
              Invitation code <input name="invite" required />
            </label>{' '}
            <button>Join semester</button>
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
          <p>{s.role + ' · revision ' + s.revision}</p>
          {s.pending ? (
            <>
              <Button action="retry">Retry save</Button>
              <Button action="export">Download draft</Button>
              <Button action="discard">Discard draft and reload</Button>
            </>
          ) : (
            <>
              <Button action="reload">Refresh semester</Button>
              <Button action="leave">Return to local workspace</Button>
            </>
          )}
          {s.role === 'owner' && (
            <form onSubmit={submit('invite')}>
              <label>
                Invite as{' '}
                <select name="role">
                  <option>editor</option>
                  <option>viewer</option>
                </select>
              </label>{' '}
              <button>Create invitation code</button>
            </form>
          )}
        </div>
      </section>
      {editable && !s.pending && (
        <section className="panel">
          <div className="panel-content">
            <h2>Import or schedule</h2>
            <form onSubmit={submit('import')}>
              <label>
                Workbook (course, exam, team model or university room list){' '}
                <input type="file" name="book" accept=".xlsx" required />
              </label>{' '}
              <button>Preview workbook</button>
            </form>
            <RunForm onSubmit={submit('run')} />
          </div>
        </section>
      )}
      <section className="panel">
        <div className="panel-content">
          <h2>Scheduling runs</h2>
          <Jobs s={s} />
          <ComparisonView s={s} />
        </div>
      </section>
      {s.report && <RunReview s={s} run={s.report} />}
      <details className="panel">
        <summary>Revision history</summary>
        <div className="panel-content">
          {s.revisions.map((r) => (
            <p key={r.revision}>
              {r.revision + ' · ' + r.label + ' · ' + r.email + ' · ' + new Date(r.saved_at).toLocaleString()}{' '}
              <Button action="export-revision" id={String(r.revision)}>
                Download revision
              </Button>
              {r.revision > 1 && editable && (
                <Button action="undo" id={String(r.revision)}>
                  Undo change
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
            j.kind +
            ' · revision ' +
            j.revision +
            ' · ' +
            j.status +
            (j.metrics?.placed !== undefined && total ? ' · ' + j.metrics.placed + '/' + total + ' placed' : '') +
            (j.settings?.fitAll ? ' · fit-all' : '') +
            (j.settings?.engine === 'team' ? ' · team model' : '');
          return (
            <p key={j.id}>
              {text}
              {j.error ? ' · ' + j.error : ''}{' '}
              <Button action="review" id={j.id}>
                Review
              </Button>
              {report && report.id !== j.id && report.kind === j.kind && report.revision === j.revision && j.metrics && (
                <Button action="compare" id={j.id}>
                  Compare
                </Button>
              )}
              {s.role !== 'viewer' && ['ready', 'queued', 'running'].includes(j.status) && (
                <Button action="cancel" id={j.id}>
                  Discard run
                </Button>
              )}
            </p>
          );
        })
      ) : (
        <p>No runs yet.</p>
      )}
      {s.pollNote && <p className="poll-status muted">{s.pollNote}</p>}
    </div>
  );
}
