import { useState } from 'react';
import FitDiagnostics from './FitDiagnostics.tsx';
import { planning, usePlanning } from './store.ts';
import { english, num, t, type MessageKey } from '../i18n.ts';

// The relaxation options by their key in RELAX_OPTION_LABELS (schedule-review.ts), and by their English
// label, as a review lists the ones it used.
const RELAX_KEYS: Record<string, MessageKey> = {
  splitOversizedSections: 'planning.relaxSplitOversized',
  unlockFixedTimes: 'planning.relaxUnlockFixed',
  softRulesAndCohorts: 'planning.relaxSoftRules',
  relaxTravelAndGap: 'planning.relaxTravelGap',
  allowRoomOverflow: 'planning.relaxRoomOverflow',
  ignoreUnavailability: 'planning.relaxUnavailability',
};
const RELAX_BY_ENGLISH = new Map(Object.values(RELAX_KEYS).map((k) => [english(k), k]));
const relaxLabel = (english: string, key?: string): string => {
  const found = (key && RELAX_KEYS[key]) || RELAX_BY_ENGLISH.get(english);
  return found ? t(found) : english;
};
import { Disruption, PlanningNav, Stat } from './common.tsx';
import type { ReviewView } from './model.ts';
import { issueDescription, issueTitle, type Issue } from '../IssueCard.tsx';
import type { RelaxFlag } from '../core/schedule-review.ts';

const STAGES = [
  ['initial', 'planning.stageInitial'],
  ['review', 'planning.stageReview'],
  ['repair', 'planning.stageRepair'],
  ['postreg', 'planning.stagePostreg'],
] as const;

// Schedule review (#planning). The candidate search, checks and apply step are the workspace
// engine in schedule-review.ts; ./model.ts reads its state.
export default function ScheduleReviewPage() {
  const v = usePlanning((p) => p.view());
  const shared = v.shared;
  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>{t('common.scheduleReview')}</h1>
          <p>{t('planning.generateCandidatePlacementsAndReview')}</p>
        </div>
      </div>
      <PlanningNav active="planning" />
      {v.online && (
        <p className="backend-solver-link">
          <a href="#semesters">{t('exams.openPostgresqlSchedulingRuns83')}</a>
        </p>
      )}
      <div className="stats occupancy-stats">
        <Stat label={t('planning.activeSectionsAndLabs')} value={num(v.metrics.sessions)} note={t('planning.awaitingATimeCount', { n: num(v.metrics.unplaced) })} />
        <Stat label={t('planning.scheduleErrors')} value={num(v.metrics.hardErrors)} note={t('planning.reviewCurrentBeforeChanging')} />
        <Stat label={t('overview.bookedSeatFill')} value={`${v.metrics.seatFillPct}%`} note={t('planning.unusedSeatHoursCount', { n: num(v.metrics.wastedSeatHours) })} />
      </div>
      <Settings v={v} />
      {v.review ? <Review review={v.review} filter={v.settings.disruptionFilter} shared={shared} /> : <FitDiagnostics surface="planning" sharedName={shared?.name} />}
      <Placements sessions={v.sessions} readOnly={Boolean(shared && !shared.editable)} />
      <details className="panel">
        <summary>{t('planning.practiceScenario')}</summary>
        <div className="panel-content">
          <p>{t('planning.practiceScenarioText')}</p>
          <button type="button" onClick={() => planning().loadPractice()}>
            {t('planning.loadConflictScenario')}
          </button>
        </div>
      </details>
    </div>
  );
}

function Settings({ v }: { v: ReviewView }) {
  const { settings, shared } = v;
  // The typed value until it is committed (Enter or leaving the field), as a change event.
  const [weight, setWeight] = useState<string | null>(null);
  const sharedOff = Boolean(shared && !shared.editable);
  const commitWeight = () => {
    if (weight === null) return;
    const value = Number(weight);
    setWeight(null);
    if (weight !== '' && value !== settings.seatWeight) planning().setSeatWeight(value);
    else if (weight === '') planning().setSeatWeight(NaN);
  };
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('planning.placementSettings')}</h2>
        <button type="button" onClick={() => planning().openSpreadsheets()}>
          {t('planning.spreadsheetImportExport')}
        </button>
      </div>
      <div className="panel-content">
        <div className="form-grid">
          <label>
            {t('planning.planningStage')}
            <select id="schedule-stage" value={settings.stage} onChange={(e) => planning().setStage(e.target.value)}>
              {STAGES.map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('planning.seatFitWeight')}
            <input
              id="schedule-seat-weight"
              type="number"
              min="0"
              max="100"
              step="1"
              value={weight ?? settings.seatWeight}
              onChange={(e) => setWeight(e.target.value)}
              onBlur={commitWeight}
              onKeyDown={(e) => e.key === 'Enter' && commitWeight()}
            />
          </label>
        </div>
        <details className="relax-details">
          <summary>{t('planning.constraintRelaxations')}</summary>
          <div className="relax-controls">
            {Object.entries(v.relaxLabels).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.relax[key as RelaxFlag])}
                  onChange={(e) => planning().setRelax(key, e.target.checked)}
                />{' '}
                {relaxLabel(label, key)}
              </label>
            ))}
          </div>
        </details>
        <p>{t('planning.fixedTimesStayText')}</p>
        <p>{t('planning.seatFitRankText')}</p>
        {shared && (
          <p className="notice">
            <strong>{t('planning.sharedSemesterOpen', { name: shared.name })}</strong> {t('planning.sharedRunsQueue')}{' '}
            <a href="#semesters">{t('semesters.sharedSemesters')}</a>
            {t('planning.forTeamModelChooseThere')}
          </p>
        )}
        <div className="toolbar">
          <button className="primary" type="button" data-generate-schedule disabled={sharedOff} onClick={() => planning().generate()}>
            {shared ? t('planning.generateSharedSchedule') : t('planning.generateSchedule')}
          </button>
          <button type="button" data-repair-schedule disabled={sharedOff} onClick={() => planning().repair()}>
            {shared ? t('planning.repairSharedSchedule') : t('planning.minimalDisruptionRepair')}
          </button>
          <button type="button" disabled={sharedOff} onClick={() => planning().fitAll()}>
            {shared ? t('planning.fitAllSharedSessions') : t('planning.fitAllSessions')}
          </button>
          <button type="button" onClick={() => planning().exportCsv()}>
            {t('planning.exportCsv')}
          </button>
        </div>
      </div>
    </section>
  );
}

function Review({ review, filter, shared }: { review: NonNullable<ReviewView['review']>; filter: string; shared: ReviewView['shared'] }) {
  const visible = filter ? review.changes.filter((c) => c.changeType === filter) : review.changes;
  const hard = review.issues.filter((i) => i.severity === 'error').length;
  return (
    <section className="panel" id="schedule-changes" tabIndex={-1}>
      <div className="section-heading">
        <h2>{t('planning.reviewScheduleChanges')}</h2>
        <span>
          {t('planning.reviewSummary', { changed: num(review.changes.length), unplaced: num(review.after.unplaced), findings: num(review.issues.length) })}
        </span>
      </div>
      <div className="panel-content">
        <p>
          {review.fresh ? t('planning.reviewCandidateAgainstCurrent') : t('planning.currentScheduleChanged')}{' '}
          {review.limitReached ? t('planning.searchReachedLimit') : ''}
        </p>
        {review.disruption && <Disruption d={review.disruption} filter={filter} interactive={review.changes.length > 0} />}
        {review.activeRelaxLabels.length > 0 && (
          <div className="notice">
            <strong>{t('planning.bestScenarioPreview', { n: review.activeRelaxLabels.length })}</strong>
            <p>
              {t('planning.previewStartingSchedule', {
                unplaced: num(review.before.unplaced),
                errors: num(review.before.hardErrors),
                placed: num(review.after.placed),
                total: num(review.after.total),
                after: num(review.after.unplaced),
              })}
            </p>
            <ul>
              {review.activeRelaxLabels.map((r) => (
                <li key={r}>{relaxLabel(r)}</li>
              ))}
            </ul>
            {review.constraintChanges.length ? (
              <>
                <p>
                  <strong>{t('planning.constraintChangesExceptions', { n: review.constraintChanges.length })}</strong>
                </p>
                <div className="table-wrap">
                  <table className="constraint-changes-table">
                    <thead>
                      <tr>
                        <th>{t('planning.constraint')}</th>
                        <th>{t('planning.change')}</th>
                        <th>{t('planning.affectedSessionsScope')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {review.constraintChanges.map((c, i) => (
                        <tr key={i}>
                          <td>{c.constraint}</td>
                          <td>{c.change}</td>
                          <td>{c.scope}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p>{t('planning.allFitWithoutExceptions')}</p>
            )}
          </div>
        )}
        {review.changes.length ? (
          visible.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('planning.section')}</th>
                    <th>{t('planning.disruptionTier')}</th>
                    <th>{t('planning.currentPlacement')}</th>
                    <th>{t('planning.candidatePlacement')}</th>
                    <th>{t('planning.reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((c, i) => (
                    <tr key={c.name + i}>
                      <td>{c.name}</td>
                      <td>
                        <span className="tag">{c.changeType || t('planning.changed')}</span>
                      </td>
                      <td>{c.before}</td>
                      <td>{c.after}</td>
                      <td>{c.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>{t('planning.noChangesInTier')}</p>
          )
        ) : review.constraintChanges.length ? (
          <p>{t('planning.existingStayInPlace')}</p>
        ) : (
          <p>{t('planning.noImprovingPlacements')}</p>
        )}
        {!review.activeRelaxLabels.length && (review.after.unplaced > 0 || hard > 0) && (
          <p>
            <button type="button" disabled={Boolean(shared && !shared.editable)} onClick={() => planning().fitAll()}>
              {t('planning.findConstraintChanges')}
            </button>
          </p>
        )}
        <h3>{t('planning.remainingFindings')}</h3>
        {review.issues.length ? <IssueCards issues={review.issues} /> : <p>{t('planning.candidatePassesChecks')}</p>}
        <div className="toolbar">
          <button className="primary" type="button" data-apply-schedule-review disabled={!review.canApply} onClick={() => planning().apply()}>
            {t('planning.applyReviewedChanges')}
          </button>
          <button type="button" onClick={() => planning().discard()}>
            {t('planning.discardCandidate')}
          </button>
        </div>
      </div>
    </section>
  );
}

function IssueCards({ issues }: { issues: Issue[] }) {
  return issues.map((issue, i) => (
    <a key={i} className={'issue-card ' + issue.severity} href={'#courses/edit/' + issue.courseIndex}>
      <span className="issue-symbol" aria-hidden="true">
        {issue.severity === 'error' ? '!' : 'i'}
      </span>
      <div>
        <strong>{issueTitle(issue.title)}</strong>
        <p>{issueDescription(issue)}</p>
      </div>
      <span aria-hidden="true">↗</span>
    </a>
  ));
}

function Placements({ sessions, readOnly }: { sessions: ReviewView['sessions']; readOnly: boolean }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('planning.currentPlacements')}</h2>
        <a className="text-link" href="#timetable">
          {t('planning.openTimetable')}
        </a>
      </div>
      <div className="panel-content">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('planning.section')}</th>
                <th>{t('planning.placement')}</th>
                <th>{t('planning.demand')}</th>
                <th>{t('planning.timeLock')}</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.key}>
                  <td>
                    <a href={'#courses/edit/' + s.courseIndex} className="text-link">
                      {s.label}
                    </a>
                  </td>
                  <td>{s.placement}</td>
                  <td>{s.demand}</td>
                  <td>
                    <button type="button" aria-pressed={s.fixed} disabled={readOnly} onClick={() => planning().togglePin(s.key)}>
                      {s.fixed ? t('planning.fixedTime') : t('planning.movable')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
