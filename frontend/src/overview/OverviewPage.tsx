import { t, tText } from '../i18n.ts';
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
          <h1>{t('overview.schedulingAndCapacityOverview')}</h1>
          <p>{t('overview.liveAcademicTimetableClassroomInventory')}</p>
        </div>
        <nav className="overview-view-tabs" aria-label={t('overview.overviewSwitch')}>
          <a href="#dashboard" className="is-active" aria-current="page">
            {t('overview.overview')}
          </a>
          <a href="#timetable">{t('overview.weeklyTimetable40')}</a>
        </nav>
      </div>
      <section className="welcome proposal-welcome">
        <div>
          <span className="eyebrow">SABANCI UNIVERSITY · DEFTERDAR</span>
          <h2>{t('overview.courseClassroomExamScheduling')}</h2>
          <p>
            {v.scheduled} {t('common.of')} {v.sessions} {t('overview.teachingSessionsPlacedAcross')} {v.rooms} {t('common.rooms')} ({v.seats.toLocaleString('en')} {t('common.seats')})
            {v.exams ? ` · ${v.allocatedExams}/${v.exams} ${t('overview.examsAllocated')}` : ''}.
          </p>
          <div className="welcome-actions">
            <a className="button primary" href="#timetable">
              {t('overview.openWeeklyTimetable')}
            </a>
            <a className="button welcome-secondary" href="#planning">
              {t('overview.scheduleRepairHighs')}
            </a>
            <a className="button welcome-secondary" href="#exams">
              {t('overview.examsProctors')}
            </a>
          </div>
        </div>
        <RoomLoad load={v.load} />
      </section>
      <div className="stats">
        {v.stats.map((s) => (
          <a className={'stat ' + s.tone} href={'#' + s.href} key={s.label}>
            <span>{tText(s.label)}</span>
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
              {t('overview.scheduleFeasibilityChecks')} <span className="count-badge">{v.checks.total}</span>
            </h2>
            <a href="#issues">{t('overview.allChecks')}</a>
          </div>
          <div className="panel-content">
            {(v.checks.unplaced > 0 || v.checks.hardErrors > 0) && (
              <div className="notice">
                <strong>
                  {v.checks.unplaced} {t('overview.unplacedSessionS')} · {v.checks.hardErrors} {t('overview.hardConflictS')}
                </strong>{' '}
                <button type="button" className="primary" data-open-fit-all>
                  {t('overview.findWaysToFitAll')}
                </button>
              </div>
            )}
            {v.checks.top.map((issue) => (
              <IssueCard issue={issue} key={issue.key} />
            ))}
            {!v.checks.top.length && (
              <div className="empty">
                <strong>{t('common.noScheduleIssuesFoundBy')}</strong>
                <p>{t('common.openCapacityComparisonToInspect')}</p>
              </div>
            )}
          </div>
        </section>
        <section className="panel">
          <div className="section-heading">
            <h2>{t('overview.quickWorkspaceActions')}</h2>
            <a href="#semesters">{t('overview.highsPostgresql')}</a>
          </div>
          <div className="panel-content">
            <div className="overview-action-grid">
              {ACTIONS.map(([n, title, text, href]) => (
                <a className="overview-action-card" href={'#' + href} key={n}>
                  <span>{n}</span>
                  <h3>{tText(title)} ↗</h3>
                  <p>{tText(text)}</p>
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
        <span>{t('overview.weeklyRoomLoad40Grid')}</span>
        <strong>
          {load.peak}% {t('overview.peak')}
        </strong>
      </div>
      <div className="mini-grid">
        <div />
        {load.days.map((d) => (
          <div className="mini-day" key={d}>
            {tText(d)}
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
              title={`${tText(c.short)} ${row.start}–${row.end}: ${c.occupied}/${c.total} ${t('common.rooms')} (${c.percent}%)${c.collisions ? ` · ${c.collisions} ${t('overview.conflictS')}` : ''}`}
              aria-label={`${tText(c.short)} ${row.start} ${c.percent}% ${t('common.occupied')}`}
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
          <span className="eyebrow">{t('overview.sabanciUniversityAcademicPlanningCycle')}</span>
          <h2>{t('overview.fromCourseIntakeToPublication')}</h2>
        </div>
        <span className="tag">{t('overview.universityWideCrossFaculty')}</span>
      </div>
      <div className="panel-content">
        <p className="muted">
          {t('overview.planForRoughly34')}
        </p>
        <ol className="planning-stages">
          {stages.map((stage) => (
            <li key={stage.title}>
              <h3>{tText(stage.title)}</h3>
              <small>{tText(stage.owner)}</small>
              <p>{tText(stage.text)}</p>
            </li>
          ))}
        </ol>
        <div className="workflow-links">
          <a className="text-link" href="#planning">
            {t('common.reviewSchedule')}
          </a>{' '}
          ·{' '}
          <a className="text-link" href="#planning/counterfactual">
            {t('common.compareCapacity')}
          </a>{' '}
          ·{' '}
          <a className="text-link" href="#rules">
            {t('overview.reviewHardAndSoftConstraints')}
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
          <strong>{t('overview.anEarlierWorkspaceIsAvailable')}</strong>{' '}
          <button type="button" id="restore-earlier-demo" onClick={() => o.restoreLegacy()}>
            {t('overview.restoreTheEarlierWorkspace')}
          </button>
        </div>
      )}
      {v.backups.map((b) => (
        <div className="notice" key={b.suffix}>
          <strong>{tText(b.title)}</strong> {t('overview.theEarlierWorkspaceIsKept')}{' '}
          <button type="button" id={b.id} onClick={() => o.downloadBackup(b.suffix)}>
            {tText(b.button)}
          </button>
        </div>
      ))}
    </>
  );
}
