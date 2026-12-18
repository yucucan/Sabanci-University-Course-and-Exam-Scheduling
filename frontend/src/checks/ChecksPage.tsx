import { t } from '../i18n.ts';
import IssueCard from '../IssueCard.tsx';
import FitDiagnostics from '../planning/FitDiagnostics.tsx';
import { PageHeading } from '../ui.tsx';
import { useState } from 'react';
import { now, useModel } from '../hooks.ts';
import { scheduleChecksModel } from '../core/workspace.js';

// Schedule checks (#issues): counts per category, the "ways to fit everything" panel, and every
// finding, filtered by severity. Model: scheduleChecksModel (workspace.js, over scheduleIssues).
const CATEGORIES = [
  ['capacity', 'Capacity & overlaps', 'Room overflows, double-bookings & unavailability'],
  ['travel', 'Travel & turnaround', 'Unreachable back-to-back buildings & room gaps'],
  ['cohort', 'Cohort & rule clashes', 'Same-dept/term clashes & academic blocks'],
  ['waste', 'Wasted seats & unplaced', 'Half-empty large halls & unplaced sections'],
] as const;

export default function ChecksPage() {
  // all, error (hard conflicts) or warning (advisories); every finding again on the next visit.
  const [severity, setSeverity] = useState<'all' | 'error' | 'warning'>('all');
  const model = useModel(() => scheduleChecksModel(), []);
  const v = { ...model, severity, shown: severity === 'all' ? model.issues : model.issues.filter((i) => i.severity === severity) };
  const severities = [
    ['all', 'All', v.counts.total],
    ['error', 'Hard conflicts', v.counts.errors],
    ['warning', 'Advisories', v.counts.warnings],
  ] as const;
  return (
    <div>
      <PageHeading
        title="Schedule checks & feasibility verification"
        description="Detect room overflows, wasted classroom capacity, unreachable consecutive buildings, and same-term student cohort clashes."
      />
      <div className="view-switch">
        <a className="button primary" href="#planning">
          {t('Review schedule →')}
        </a>
        <a href="#planning/counterfactual">{t('Compare capacity →')}</a>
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
        <strong>{t('Schedule checks.')}</strong>{' '}
        {t(
          'Checks evaluate classroom capacity overflow, severe seat under-utilization, room & teaching-team overlaps, inter-building travel times, room turnaround gaps, unavailable calendar windows, cross-faculty academic blocks, same-department/term student cohort clashes, and daily teaching limits.',
        )}
      </div>
      <FitDiagnostics surface="issues" />
      <section className="panel">
        <div className="section-heading">
          <h2>
            {t('All findings')} <span className="count-badge">{v.counts.total}</span>
          </h2>
          <div className="view-switch" id="issue-severity-filter" role="group" aria-label={t('Show findings')} style={{ margin: 0 }}>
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
                <strong>{t('No findings of this kind.')}</strong>
              ) : (
                <>
                  <strong>{t('No schedule issues found by these checks.')}</strong>
                  <p>{t('Open Capacity comparison to inspect room availability.')}</p>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
