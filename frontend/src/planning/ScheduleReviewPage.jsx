import { useState } from 'react';
import FitDiagnostics from './FitDiagnostics.jsx';
import { planning, useBridge } from './store.js';
import { t } from '../i18n.js';

const STAGES = [
  ['initial', 'Initial placement'],
  ['review', 'Faculty review'],
  ['repair', 'Published schedule repair (minimal disruption)'],
  ['postreg', 'Room changes after registration'],
];

// Schedule review (#planning). The candidate search, checks and apply step are the classic
// engine in schedule-review.js; planning-bridge.js passes its state here.
export default function ScheduleReviewPage() {
  const [v, ref] = useBridge((p) => p.view());
  const shared = v.shared;
  return (
    <div ref={ref}>
      <div className="page-heading">
        <div>
          <h1>{t("Schedule review")}</h1>
          <p>{t("Generate candidate placements and review the changes before applying them.")}</p>
        </div>
      </div>
      <div className="view-switch" role="navigation" aria-label="Schedule planning">
        <a className="selected" aria-current="page" href="#planning">
          {t("Schedule review")}
        </a>
        <a href="#planning/counterfactual">{t("Capacity comparison")}</a>
        <a href="#planning/session">{t("Room comparison")}</a>
      </div>
      {v.online && (
        <p className="backend-solver-link">
          <a href="#semesters">Open PostgreSQL scheduling runs, 83 historical semesters, and workbook imports →</a>
        </p>
      )}
      <div className="stats occupancy-stats">
        <Stat label="Active sections and labs" value={v.metrics.sessions} note={`${v.metrics.unplaced} awaiting a time`} />
        <Stat label="Schedule errors" value={v.metrics.hardErrors} note="Review the current schedule before changing assignments" />
        <Stat label="Booked seat fill" value={`${v.metrics.seatFillPct}%`} note={`${v.metrics.wastedSeatHours} unused seat-hours`} />
      </div>
      <Settings v={v} />
      {v.review ? <Review review={v.review} filter={v.settings.disruptionFilter} shared={shared} /> : <FitDiagnostics surface="planning" sharedName={shared?.name} />}
      <Placements sessions={v.sessions} />
      <details className="panel">
        <summary>Practice scenario</summary>
        <div className="panel-content">
          <p>
            Load a separate set of records with capacity, travel, and placement conflicts to practice reviewing changes. Use Undo
            to recover your current workspace.
          </p>
          <button type="button" onClick={() => planning().loadPractice()}>
            Load conflict scenario
          </button>
        </div>
      </details>
    </div>
  );
}

function Stat({ label, value, note }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

function Settings({ v }) {
  const { settings, shared } = v;
  // The typed value until it is committed (Enter or leaving the field), as a change event.
  const [weight, setWeight] = useState(null);
  const sharedOff = shared && !shared.editable;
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
        <h2>{t("Placement settings")}</h2>
        <button type="button" onClick={() => planning().openSpreadsheets()}>
          Spreadsheet import and export
        </button>
      </div>
      <div className="panel-content">
        <div className="form-grid">
          <label>
            Planning stage
            <select id="schedule-stage" value={settings.stage} onChange={(e) => planning().setStage(e.target.value)}>
              {STAGES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Seat fit weight (%)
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
          <summary>Constraint relaxations (to fit unplaced or conflicting sessions)</summary>
          <div className="relax-controls">
            {Object.entries(v.relaxLabels).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.relax[key])}
                  onChange={(e) => planning().setRelax(key, e.target.checked)}
                />{' '}
                {label}
              </label>
            ))}
          </div>
        </details>
        <p>
          Fixed times stay in place unless unlocked above. Published schedule repair locks conflict-free sessions to their
          published times and prioritizes room-only swaps before same-day or weekday shifts. Room changes after registration
          preserve every meeting time.
        </p>
        <p>Seat fit and building preference rank suitable rooms. The search evaluates individual session moves within the configured teaching blocks.</p>
        {shared && (
          <p className="notice">
            <strong>Shared semester “{shared.name}” is open.</strong> Generate, Repair and Fit all queue a 30-second run on the
            server (built-in search); review and apply it under <a href="#semesters">Shared semesters</a>. For the team model,
            choose it there.
          </p>
        )}
        <div className="toolbar">
          <button className="primary" type="button" data-generate-schedule disabled={sharedOff} onClick={() => planning().generate()}>
            {shared ? 'Generate shared course schedule (HiGHS)' : 'Generate schedule'}
          </button>
          <button type="button" data-repair-schedule disabled={sharedOff} onClick={() => planning().repair()}>
            {shared ? 'Repair shared schedule (minimal disruption)' : 'Minimal-disruption repair'}
          </button>
          <button type="button" disabled={sharedOff} onClick={() => planning().fitAll()}>
            {shared ? 'Fit all shared sessions (relax constraints)' : 'Fit all sessions'}
          </button>
          <button type="button" onClick={() => planning().exportCsv()}>
            Export CSV
          </button>
        </div>
      </div>
    </section>
  );
}

const TIERS = [
  ['', 'All moved', (d) => d.roomOnlyCount + d.sameDayTimeCount + d.dayChangeCount + d.newlyPlacedCount + d.displacedCount],
  ['Room only', 'Room only', (d) => d.roomOnlyCount],
  ['Same-day shift', 'Same-day shift', (d) => d.sameDayTimeCount],
  ['Day change', 'Day change', (d) => d.dayChangeCount],
  ['Newly placed', 'Newly placed', (d) => d.newlyPlacedCount],
];

function Disruption({ d, filter, interactive }) {
  return (
    <div className="disruption-scorecard" id="disruption-scorecard">
      <p>
        <strong>Minimal-perturbation disruption scorecard:</strong> <strong>{d.unchangedCount}</strong> unchanged ·{' '}
        <strong>{d.roomOnlyCount}</strong> room-only · <strong>{d.sameDayTimeCount}</strong> same-day shift ·{' '}
        <strong>{d.dayChangeCount}</strong> day change · <strong>{d.newlyPlacedCount}</strong> newly placed
        {d.displacedCount ? (
          <>
            {' '}
            · <strong>{d.displacedCount}</strong> displaced
          </>
        ) : null}{' '}
        · <strong>{d.affectedInstructors.length}</strong> instructor(s) &amp; <strong>{d.affectedDepartments.length}</strong>{' '}
        dept(s) affected.
      </p>
      {interactive && (
        <div className="actions">
          {TIERS.map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              className={filter === value ? 'primary' : ''}
              aria-pressed={filter === value}
              onClick={() => planning().filter(value)}
            >
              {label} ({count(d)})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Review({ review, filter, shared }) {
  const visible = filter ? review.changes.filter((c) => c.changeType === filter) : review.changes;
  const hard = review.issues.filter((i) => i.severity === 'error').length;
  return (
    <section className="panel" id="schedule-changes" tabIndex={-1}>
      <div className="section-heading">
        <h2>{t("Review schedule changes")}</h2>
        <span>
          {review.changes.length} changed · {review.after.unplaced} unplaced · {review.issues.length} findings remain
        </span>
      </div>
      <div className="panel-content">
        <p>
          {review.fresh ? 'Review the candidate against your current schedule.' : 'The current schedule has changed. Generate a new candidate to continue.'}{' '}
          {review.limitReached ? 'The search reached its evaluation limit.' : ''}
        </p>
        {review.disruption && <Disruption d={review.disruption} filter={filter} interactive={review.changes.length > 0} />}
        {review.activeRelaxLabels.length > 0 && (
          <div className="notice">
            <strong>
              Best scenario found within search budget — hypothetical relaxation preview ({review.activeRelaxLabels.length} rule
              change(s), not approved university policy):
            </strong>
            <p>
              Starting schedule had <strong>{review.before.unplaced}</strong> unplaced session(s) and{' '}
              <strong>{review.before.hardErrors}</strong> hard error(s) → Preview places{' '}
              <strong>
                {review.after.placed}/{review.after.total}
              </strong>{' '}
              session(s) ({review.after.unplaced} unplaced).
            </p>
            <ul>
              {review.activeRelaxLabels.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            {review.constraintChanges.length ? (
              <>
                <p>
                  <strong>Constraint changes &amp; audited exceptions ({review.constraintChanges.length}):</strong>
                </p>
                <div className="table-wrap">
                  <table className="constraint-changes-table">
                    <thead>
                      <tr>
                        <th>Constraint</th>
                        <th>Change</th>
                        <th>Affected sessions / scope</th>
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
              <p>All sessions fit without needing any rule or lock exceptions.</p>
            )}
          </div>
        )}
        {review.changes.length ? (
          visible.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Disruption tier</th>
                    <th>Current placement</th>
                    <th>Candidate placement</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((c, i) => (
                    <tr key={c.name + i}>
                      <td>{c.name}</td>
                      <td>
                        <span className="tag">{c.changeType || 'Changed'}</span>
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
            <p>No changes in this disruption tier.</p>
          )
        ) : review.constraintChanges.length ? (
          <p>Existing session times and rooms stay in place; review the constraint changes above to resolve blocking rules.</p>
        ) : (
          <p>No improving placements were found within the current settings.</p>
        )}
        {!review.activeRelaxLabels.length && (review.after.unplaced > 0 || hard > 0) && (
          <p>
            <button type="button" disabled={shared && !shared.editable} onClick={() => planning().fitAll()}>
              Find constraint changes to fit remaining sessions
            </button>
          </p>
        )}
        <h3>Remaining findings</h3>
        {review.issues.length ? <IssueCards issues={review.issues} /> : <p>The candidate passes the schedule checks.</p>}
        <div className="toolbar">
          <button className="primary" type="button" data-apply-schedule-review disabled={!review.canApply} onClick={() => planning().apply()}>
            Apply reviewed changes
          </button>
          <button type="button" onClick={() => planning().discard()}>
            Discard candidate
          </button>
        </div>
      </div>
    </section>
  );
}

function IssueCards({ issues }) {
  return issues.map((issue, i) => (
    <a key={i} className={'issue-card ' + issue.severity} href={'#courses/edit/' + issue.courseIndex}>
      <span className="issue-symbol" aria-hidden="true">
        {issue.severity === 'error' ? '!' : 'i'}
      </span>
      <div>
        <strong>{issue.title}</strong>
        <p>{issue.description}</p>
      </div>
      <span aria-hidden="true">↗</span>
    </a>
  ));
}

function Placements({ sessions }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t("Current placements")}</h2>
        <a className="text-link" href="#timetable">
          Open timetable →
        </a>
      </div>
      <div className="panel-content">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th>Placement</th>
                <th>Demand</th>
                <th>Time lock</th>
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
                    <button type="button" aria-pressed={s.fixed} onClick={() => planning().togglePin(s.key)}>
                      {s.fixed ? 'Fixed time' : 'Movable'}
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
