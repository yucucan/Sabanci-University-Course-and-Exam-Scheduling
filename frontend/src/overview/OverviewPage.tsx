import { t } from '../i18n.ts';
import IssueCard from '../IssueCard.tsx';
import { useModel } from '../hooks.ts';
import { downloadWorkspaceBackup, overviewModel, restoreLegacyWorkspace } from '../core/proposal.ts';

// The Overview (#dashboard): headline numbers and the weekday room load, KPI cards, the first
// schedule findings, quick actions, the planning cycle, and earlier workspaces kept in this
// browser. Model: overviewModel (proposal.ts).
type Overview = ReturnType<typeof overviewModel>;

const ACTIONS = [
  ['01', 'Schedule & Repair', 'Generate placements, run minimal-disruption repair, or compare ways to fit all sessions.', 'planning'],
  ['02', 'Exams & Proctors', 'Allocate exam windows, split large rooms, and balance proctor coverage.', 'exams'],
  ['03', 'Role & Block Studio', 'Configure Coordinator / Team-Taught staff modes and Multi-Section Choice blocks.', 'rules'],
  ['04', 'Historical Archive', 'Load any of the 83 Sabancı BannerWeb semesters (1999–2026) into PostgreSQL.', 'semesters'],
];

export default function OverviewPage() {
  const v = useModel(() => overviewModel(), []);
  return (
    <div>
      <div className="page-heading overview-page-head">
        <div>
          <h1>{t('Scheduling and capacity overview')}</h1>
          <p>{t('Live academic timetable, classroom inventory, and exam readiness for Sabancı University.')}</p>
        </div>
        <nav className="overview-view-tabs" aria-label={t('Overview switch')}>
          <a href="#dashboard" className="is-active" aria-current="page">
            {t('Overview')}
          </a>
          <a href="#timetable">{t('Weekly Timetable (:40)')}</a>
        </nav>
      </div>
      <section className="welcome proposal-welcome">
        <div>
          <span className="eyebrow">SABANCI UNIVERSITY · DEFTERDAR</span>
          <h2>{t('Course, Classroom & Exam Scheduling')}</h2>
          <p>
            {v.scheduled} {t('of')} {v.sessions} {t('teaching sessions placed across')} {v.rooms} {t('rooms')} ({v.seats.toLocaleString('en')} {t('seats')})
            {v.exams ? ` · ${v.allocatedExams}/${v.exams} ${t('exams allocated')}` : ''}.
          </p>
          <div className="welcome-actions">
            <a className="button primary" href="#timetable">
              {t('Open Weekly Timetable →')}
            </a>
            <a className="button welcome-secondary" href="#planning">
              {t('Schedule & Repair (HiGHS)')}
            </a>
            <a className="button welcome-secondary" href="#exams">
              {t('Exams & Proctors')}
            </a>
          </div>
        </div>
        <RoomLoad load={v.load} />
      </section>
      <div className="stats">
        {v.stats.map((s) => (
          <a className={'stat ' + s.tone} href={'#' + s.href} key={s.label}>
            <span>{t(s.label)}</span>
            <strong>{s.value}</strong>
            <small>{s.note} ↗</small>
            <div className="stat-progress">
              <i style={{ width: s.pct + '%' }} />
            </div>
          </a>
        ))}
      </div>
      <div className="dashboard-columns">
        <section className="panel">
          <div className="section-heading">
            <h2>
              {t('Schedule & feasibility checks')} <span className="count-badge">{v.checks.total}</span>
            </h2>
            <a href="#issues">{t('All checks →')}</a>
          </div>
          <div className="panel-content">
            {(v.checks.unplaced > 0 || v.checks.hardErrors > 0) && (
              <div className="notice">
                <strong>
                  {v.checks.unplaced} {t('unplaced session(s)')} · {v.checks.hardErrors} {t('hard conflict(s).')}
                </strong>{' '}
                <button type="button" className="primary" data-open-fit-all>
                  {t('Find ways to fit all sessions →')}
                </button>
              </div>
            )}
            {v.checks.top.map((issue) => (
              <IssueCard issue={issue} key={issue.key} />
            ))}
            {!v.checks.top.length && (
              <div className="empty">
                <strong>{t('No schedule issues found by these checks.')}</strong>
                <p>{t('Open Capacity comparison to inspect room availability.')}</p>
              </div>
            )}
          </div>
        </section>
        <section className="panel">
          <div className="section-heading">
            <h2>{t('Quick workspace actions')}</h2>
            <a href="#semesters">{t('HiGHS + PostgreSQL →')}</a>
          </div>
          <div className="panel-content">
            <div className="overview-action-grid">
              {ACTIONS.map(([n, title, text, href]) => (
                <a className="overview-action-card" href={'#' + href} key={n}>
                  <span>{n}</span>
                  <h3>{t(title)} ↗</h3>
                  <p>{t(text)}</p>
                </a>
              ))}
            </div>
          </div>
        </section>
      </div>
      <PlanningCycle stages={v.stages} />
      <EarlierWorkspaces v={v} />
    </div>
  );
}

// Share of rooms booked in four weekday blocks; each cell opens Room occupancy.
function RoomLoad({ load }: { load: Overview['load'] }) {
  return (
    <div className="hero-mini-load">
      <div className="hero-mini-head">
        <span>{t('WEEKLY ROOM LOAD (:40 GRID)')}</span>
        <strong>
          {load.peak}% {t('peak')}
        </strong>
      </div>
      <div className="mini-grid">
        <div />
        {load.days.map((d) => (
          <div className="mini-day" key={d}>
            {t(d)}
          </div>
        ))}
        {load.rows.map((row) => [
          <div className="mini-time" key={row.start}>
            {row.start}
          </div>,
          ...row.cells.map((c) => (
            <a
              className={'mini-cell ' + c.level}
              href="#occupancy"
              key={row.start + c.day}
              title={`${t(c.short)} ${row.start}–${row.end}: ${c.occupied}/${c.total} ${t('rooms')} (${c.percent}%)${c.collisions ? ` · ${c.collisions} ${t('conflict(s)')}` : ''}`}
              aria-label={`${t(c.short)} ${row.start} ${c.percent}% ${t('occupied')}`}
            />
          )),
        ])}
      </div>
    </div>
  );
}

function PlanningCycle({ stages }: { stages: Overview['stages'] }) {
  return (
    <section className="panel planning-workflow">
      <div className="section-heading">
        <div>
          <span className="eyebrow">{t('SABANCI UNIVERSITY ACADEMIC PLANNING CYCLE')}</span>
          <h2>{t('From course intake to publication')}</h2>
        </div>
        <span className="tag">{t('University-wide · Cross-faculty')}</span>
      </div>
      <div className="panel-content">
        <p className="muted">
          {t('Plan for roughly 3–4 months overall. Review courses across faculties together so students can take classes in different departments.')}
        </p>
        <ol className="planning-stages">
          {stages.map((stage) => (
            <li key={stage.title}>
              <h3>{t(stage.title)}</h3>
              <small>{t(stage.owner)}</small>
              <p>{t(stage.text)}</p>
            </li>
          ))}
        </ol>
        <div className="workflow-links">
          <a className="text-link" href="#planning">
            {t('Review schedule →')}
          </a>{' '}
          ·{' '}
          <a className="text-link" href="#planning/counterfactual">
            {t('Compare capacity →')}
          </a>{' '}
          ·{' '}
          <a className="text-link" href="#rules">
            {t('Review hard and soft constraints →')}
          </a>
        </div>
      </div>
    </section>
  );
}

// Workspaces an earlier version of this page kept in this browser.
function EarlierWorkspaces({ v }: { v: Overview }) {
  const o = { restoreLegacy: () => restoreLegacyWorkspace(), downloadBackup: (suffix: string) => downloadWorkspaceBackup(suffix) };
  return (
    <>
      {v.legacyWorkspace && (
        <div className="notice">
          <strong>{t('An earlier workspace is available.')}</strong>{' '}
          <button type="button" id="restore-earlier-demo" onClick={() => o.restoreLegacy()}>
            {t('Restore the earlier workspace')}
          </button>
        </div>
      )}
      {v.backups.map((b) => (
        <div className="notice" key={b.suffix}>
          <strong>{t(b.title)}</strong> {t('The earlier workspace is kept as a backup.')}{' '}
          <button type="button" id={b.id} onClick={() => o.downloadBackup(b.suffix)}>
            {t(b.button)}
          </button>
        </div>
      ))}
    </>
  );
}
