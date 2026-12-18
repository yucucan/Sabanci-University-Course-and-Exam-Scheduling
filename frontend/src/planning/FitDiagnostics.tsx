import { planning, usePlanning } from './store.ts';
import { t } from '../i18n.ts';
import type { FitView } from './model.ts';

type Fit = Extract<FitView, { empty: false }>;

// "Errors, unplaced sessions & ways to fit everything": on Schedule review (surface "planning")
// and on Schedule checks (surface "issues"). Engine: diagnoseWorkspaceFit,
// inspectWorkspaceSection and computeFitWaysComparison in schedule-review.ts.
export default function FitDiagnostics({ surface = 'planning', sharedName }: { surface?: 'planning' | 'issues'; sharedName?: string }) {
  const fit = usePlanning((p) => p.fit());
  if (fit.empty) return <span hidden />;
  const visibleRows = fit.rows.slice(0, 30);
  const inspectable = new Set(fit.inspectable.map((r) => r.session));
  const ev = fit.evidence;
  const ruleTally = ev ? Object.entries(ev.byRule).map(([k, v]) => k + ': ' + v).join(' · ') : '';
  return (
    <section className="panel" id="fit-diagnostics-panel">
      <div className="section-heading">
        <h2>{t('planning.errorsUnplacedSessionsWaysTo')}</h2>
        <span>
          {fit.unplacedCount} unplaced · {fit.errorCount} hard {fit.errorCount === 1 ? 'error' : 'errors'}
        </span>
      </div>
      <div className="panel-content">
        <p>
          {fit.summary}
          {fit.rows.length > visibleRows.length &&
            ` Showing first ${visibleRows.length} of ${fit.rows.length} rows (all ${fit.inspectable.length} sessions are selectable in the inspector below).`}
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Session</th>
                <th>Course</th>
                <th>Problem</th>
                <th>Possible way to fit</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((r, i) => (
                <tr key={r.session + i}>
                  <td>{r.session}</td>
                  <td>{r.course}</td>
                  <td>{r.problem}</td>
                  <td>{r.wayToFit}</td>
                  <td>
                    {inspectable.has(r.session) ? (
                      <button type="button" data-inspect-session={r.session} onClick={() => planning().inspect(r.session)}>
                        Explain
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {ev && <Evidence ev={ev} inspectable={fit.inspectable} ruleTally={ruleTally} />}
        {fit.waysToFitAll.length > 0 && (
          <>
            <h3>Recommended ways to fit all sessions</h3>
            <ul>
              {fit.waysToFitAll.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </>
        )}
        <Ways ways={fit.ways} />
        <div className="toolbar">
          {surface === 'issues' ? (
            // Opens Schedule review; handled with the other "find ways to fit" links (proposal.ts).
            <button type="button" className="primary" data-open-fit-all>
              Best scenario (preview constraint changes in Schedule review) →
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => planning().fitAll()}>
              {sharedName ? 'Fit all shared sessions (relax constraints)' : 'Fit all sessions (preview hypothetical constraint changes)'}
            </button>
          )}
          <button type="button" onClick={() => planning().quickRelax('splitOversizedSections')}>
            Split oversized
          </button>
          <button type="button" onClick={() => planning().quickRelax('softRulesAndCohorts')}>
            Soften blocking rules
          </button>
          <button type="button" onClick={() => planning().quickRelax('allowRoomOverflow')}>
            Allow overflow
          </button>
        </div>
      </div>
    </section>
  );
}

function Evidence({ ev, inspectable, ruleTally }: { ev: NonNullable<Fit['evidence']>; inspectable: Fit['inspectable']; ruleTally: string }) {
  return (
    <details open className="relax-details evidence-inspector">
      <summary>
        Why wasn’t this section placed / clean? · {ev.section} (input hash {ev.inputHash})
      </summary>
      <div className="evidence-picker">
        <label>
          Select session to inspect{' '}
          <select id="workspace-inspect-section" value={ev.section} onChange={(e) => planning().inspect(e.target.value)}>
            {inspectable.map((r) => (
              <option key={r.session} value={r.session}>
                {r.session} · {r.course} ({r.problem})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="evidence-card">
        <p>
          <span className="tag">{ev.tierLabel}</span>{' '}
          <span className="tag">
            {ev.sectionInevitable
              ? 'Individually impossible under current inputs'
              : ev.canFitWithoutMovingOthers
                ? 'Semester can fit +1 section now'
                : 'Could replace another placed section'}
          </span>
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Session &amp; demand</th>
                <td>
                  {ev.section} · {ev.course} · {ev.activityType} ({ev.demand} students · {ev.linkedActivities})
                </td>
              </tr>
              <tr>
                <th>Instructor &amp; role</th>
                <td>
                  <strong>{ev.instructor}</strong> — {ev.instructorRoleNote}
                </td>
              </tr>
              <tr>
                <th>Eligible rooms</th>
                <td>
                  {ev.eligibleRoomsCount} room(s) seat ≥ {ev.demand} (max compatible: {ev.maxRoomCapacity} seats, type:{' '}
                  {ev.requiredType}
                  {ev.sampleRooms.length ? ' · ' + ev.sampleRooms.join(', ') : ''})
                </td>
              </tr>
              <tr>
                <th>What this establishes</th>
                <td>
                  {ev.verdict} <em>({ev.proofScope})</em>
                </td>
              </tr>
              <tr>
                <th>What this does NOT establish</th>
                <td>{ev.whatItDoesNotEstablish}</td>
              </tr>
              <tr>
                <th>Decision needed</th>
                <td>
                  <strong>{ev.decisionNeeded}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <strong>Candidate windows ({ev.totalGridWindows} total):</strong> {ev.selfValidWindows} self-feasible ·{' '}
          {ev.openWindows} open right now{ruleTally ? ` (${ruleTally})` : ''}
        </p>
        {ev.candidateWindows.length > 0 && (
          <details>
            <summary>Inspect all {ev.candidateWindows.length} candidate time windows &amp; eliminating rules</summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Window</th>
                    <th>Status</th>
                    <th>Rule</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {ev.candidateWindows.map((w, i) => (
                    <tr key={i}>
                      <td>{w.window}</td>
                      <td>{w.status}</td>
                      <td>{w.rule}</td>
                      <td>{w.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>
    </details>
  );
}

function Ways({ ways }: { ways: Fit['ways'] }) {
  if (!ways)
    return (
      <div className="ways-finder">
        <p>
          <button type="button" data-compare-fit-ways onClick={() => planning().compareWays()}>
            Compare all ways to fit sessions &amp; relax constraints
          </button>
        </p>
      </div>
    );
  return (
    <div className="ways-finder">
      <h3>Compared ways to fit sessions (input hash {ways.inputHash})</h3>
      <div className="table-wrap">
        <table className="ways-comparison-table">
          <thead>
            <tr>
              <th>Possible way / constraint change</th>
              <th>Placed</th>
              <th>Unplaced</th>
              <th>Unrelaxed errors</th>
              <th>Changes</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {ways.options.map((o, i) => (
              <tr key={o.id}>
                <td>
                  <strong>{o.title}</strong>
                </td>
                <td>
                  {o.placed} / {o.total}
                  {o.unplaced === 0 && o.unrelaxedHard === 0 && (
                    <>
                      {' '}
                      <span className="tag">Fits all</span>
                    </>
                  )}
                </td>
                <td>{o.unplaced}</td>
                <td>{o.unrelaxedHard}</td>
                <td>
                  {o.moves} move(s) · {o.ruleChanges} rule/split change(s)
                </td>
                <td>
                  <button type="button" onClick={() => planning().previewWay(i)}>
                    Preview way →
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
