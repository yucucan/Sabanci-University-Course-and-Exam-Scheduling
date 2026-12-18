import { t } from '../i18n.ts';
import IssueCard from '../IssueCard.tsx';
import FitDiagnostics from '../planning/FitDiagnostics.tsx';
import { PageHeading } from '../ui.tsx';
import { useState } from 'react';
import { now, useModel } from '../hooks.ts';
import { scheduleChecksModel } from '../core/workspace.ts';

// Schedule checks (#issues): counts per category, the "ways to fit everything" panel, and every
// finding, filtered by severity. Model: scheduleChecksModel (workspace.ts, over scheduleIssues).
const CATEGORIES = [
  ['capacity', 'common.capacityOverlaps', 'checks.roomOverflowsDoubleBookingsUnavailability'],
  ['travel', 'common.travelTurnaround', 'checks.unreachableBackToBackBuildings'],
  ['cohort', 'common.cohortRuleClashes', 'checks.sameDeptTermClashesAcademic'],
  ['waste', 'common.wastedSeatsUnplaced', 'checks.halfEmptyLargeHallsUnplaced'],
] as const;

export default function ChecksPage() {
  // all, error (hard conflicts) or warning (advisories); every finding again on the next visit.
  const [severity, setSeverity] = useState<'all' | 'error' | 'warning'>('all');
  const model = useModel(() => scheduleChecksModel(), []);
  const v = { ...model, severity, shown: severity === 'all' ? model.issues : model.issues.filter((i) => i.severity === severity) };
  const severities = [
    ['all', 'exams.all', v.counts.total],
    ['error', 'common.hardConflicts', v.counts.errors],
    ['warning', 'common.advisories', v.counts.warnings],
  ] as const;
  return (
    <div>
      <PageHeading
        title='common.scheduleChecksFeasibilityVerification'
        description='checks.detectRoomOverflowsWastedClassroom'
      />
      <div className="view-switch">
        <a className="button primary" href="#planning">
          {t('common.reviewSchedule')}
        </a>
        <a href="#planning/counterfactual">{t('common.compareCapacity')}</a>
      </div>
      <div className="stats">
        {CATEGORIES.map(([key, label, note]) => (
          <div className="stat" key={key} data-check-category={key}>
            <span>{t(label)}</span>
            <strong>{v.counts[key]}</strong>
            <small>{t(note)}</small>
          </div>
        ))}
      </div>
      <div className="notice">
        <strong>{t('checks.scheduleChecks')}</strong>{' '}
        {t(
          'checks.checksEvaluateClassroomCapacityOverflow',
        )}
      </div>
      <FitDiagnostics surface="issues" />
      <section className="panel">
        <div className="section-heading">
          <h2>
            {t('checks.allFindings')} <span className="count-badge">{v.counts.total}</span>
          </h2>
          <div className="view-switch" id="issue-severity-filter" role="group" aria-label={t('checks.showFindings')} style={{ margin: 0 }}>
            {severities.map(([value, label, count]) => (
              <button
                type="button"
                key={value}
                data-issue-sev={value}
                className={v.severity === value ? 'selected' : undefined}
                aria-pressed={v.severity === value}
                onClick={() => now(() => setSeverity(value))}
              >
                {t(label)} ({count})
              </button>
            ))}
          </div>
        </div>
        <div className="panel-content" id="issues-list-body">
          {v.shown.map((issue) => (
            <IssueCard issue={issue} key={issue.key} />
          ))}
          {!v.shown.length && (
            <div className="empty">
              {v.counts.total ? (
                <strong>{t('checks.noFindingsOfThisKind')}</strong>
              ) : (
                <>
                  <strong>{t('common.noScheduleIssuesFoundBy')}</strong>
                  <p>{t('common.openCapacityComparisonToInspect')}</p>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
