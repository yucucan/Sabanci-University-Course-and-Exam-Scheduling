import Rows, { measures } from './Rows.tsx';
import { Button } from './SemestersPage.tsx';
import { shared } from './store.ts';
import type { SemesterSnapshot } from '../core/shared-session.ts';
import type { ReviewedRun, RunDisruption, RunReport, TeamReport } from './types.ts';

interface Props {
  s: SemesterSnapshot;
  run: ReviewedRun;
}

export default function RunReview({ s, run }: Props) {
  const r: RunReport = run.report || {};
  const facts = [
    r.method,
    r.coverage,
    r.version,
    r.searchAttempts ? r.searchAttempts + ' search attempt(s)' : '',
    r.elapsedSeconds !== undefined ? r.elapsedSeconds + ' seconds' : '',
  ].filter(Boolean);
  const findings = [...(r.violations || []), ...(r.findings || [])];
  return (
    <section className="panel">
      <div className="panel-content">
        <h2>Run review</h2>
        <p>{run.kind + ' · revision ' + run.revision + ' · ' + run.status}</p>
        <Rows items={Object.entries(r.metrics || {}).map(([metric, value]) => ({ metric, value }))} />
        <p>{facts.join(' · ')}</p>
        {r.teamModel && <TeamModel team={r.teamModel} metrics={r.metrics} />}
        {r.disruption && <Disruption d={r.disruption} />}
        <Diagnostics s={s} run={run} />
        {r.provenance && (
          <details>
            <summary>Run provenance &amp; input traceability (input hash {r.provenance.inputHash || ''})</summary>
            <Rows
              items={Object.entries(r.provenance).map(([field, value]) => ({
                field,
                value: value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''),
              }))}
            />
          </details>
        )}
        {r.roomStage && (
          <details>
            <summary>Room optimization · {r.roomStage.status}</summary>
            <Rows items={Object.entries(r.roomStage).map(([measure, value]) => ({ measure, value }))} />
          </details>
        )}
        {r.weights && (
          <details>
            <summary>Scenario weights</summary>
            <Rows items={Object.entries(r.weights).map(([weight, value]) => ({ weight, value }))} />
          </details>
        )}
        {(r.comparisons?.length ?? 0) > 0 && (
          <details>
            <summary>Workbook references and generated scenario</summary>
            <Rows items={r.comparisons} />
          </details>
        )}
        {r.changes && r.changes.length > 0 && (
          <details>
            <summary>Proposed changes ({r.changes.length})</summary>
            <Rows items={r.changes} />
          </details>
        )}
        {(r.allocations?.length ?? 0) > 0 && (
          <details>
            <summary>Room assignments and proctor coverage</summary>
            <Rows items={r.allocations} />
          </details>
        )}
        {findings.length > 0 && (
          <details open={Boolean(r.violations?.length || !r.diagnostics?.unplacedGroups?.length)}>
            <summary>Findings ({findings.length})</summary>
            <ul>
              {findings.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </details>
        )}
        {run.status === 'ready' &&
          s.role !== 'viewer' &&
          (s.revision === run.revision ? (
            <Button action="apply">Apply reviewed result</Button>
          ) : (
            <p>This preview uses an older revision. Generate a new run to apply changes.</p>
          ))}
      </div>
    </section>
  );
}

function solverText(team: TeamReport) {
  const solver =
    team.solver === 'highs'
      ? 'solved with HiGHS (no full Gurobi licence on this computer)'
      : team.solver
        ? 'solved with ' + (team.solver === 'gurobi' ? 'Gurobi' : team.solver)
        : 'no timetable from the model';
  const gap =
    typeof team.gap === 'number'
      ? ' · Stage 1 gap ' + (100 * team.gap).toFixed(2) + '%'
      : team.solver
        ? ' · Stage 1 gap unknown (no lower bound yet; a longer run can improve this timetable)'
        : '';
  return solver + gap;
}

// prototype/team_model.py: the model places what it can on Monday–Friday; sections it leaves out
// keep the built-in search's placement when that adds no clash (keptFromBuiltin), the rest stay
// unplaced with a reason (leftOut).
function TeamModel({ team, metrics }: { team: TeamReport; metrics: RunReport['metrics'] }) {
  const leftOut = team.leftOut || [];
  const kept = team.keptFromBuiltin || [];
  const modelErrors = team.modelErrors || [];
  const placedByModel = (metrics?.placed ?? 0) - kept.length;
  return (
    <details open className="team-model">
      <summary>Team model · {solverText(team)}</summary>
      <div className="team-summary" role="list">
        <TeamFigure label="Placed by the team model" value={placedByModel} />
        <TeamFigure label="Kept from the built-in search" value={kept.length} tone={kept.length ? 'info' : ''} />
        <TeamFigure label="Left out" value={leftOut.length} tone={leftOut.length ? 'warn' : 'ok'} />
        <TeamFigure
          label="Block check"
          value={team.blocksFeasible === null || team.blocksFeasible === undefined ? '—' : team.blocksFeasible ? 'passed' : 'failed'}
          tone={team.blocksFeasible === false ? 'warn' : team.blocksFeasible ? 'ok' : ''}
        />
      </div>
      {leftOut.length > 0 && (
        <details open>
          <summary>Sections left out ({leftOut.length})</summary>
          {/* Named columns: PostgreSQL jsonb does not keep the key order. */}
          <Rows items={leftOut.map((x) => ({ Section: x.section, Reason: x.reason }))} />
        </details>
      )}
      {kept.length > 0 && (
        <details>
          <summary>Sections that keep the built-in search's time and room ({kept.length})</summary>
          <p className="muted">
            The team model plans Monday to Friday. These sections had no place next to its timetable, so they keep
            the built-in search's placement (possibly on a weekend), which the website's checker accepted.
          </p>
          <p>{kept.join(', ')}</p>
        </details>
      )}
      {modelErrors.length > 0 && (
        <details open>
          <summary>Team model check ({modelErrors.length})</summary>
          <ul>
            {modelErrors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </details>
      )}
      <Rows
        items={measures([
          ['Objective (team model weights)', team.objective],
          ['Stage 1 objective', team.stage1],
          ['Solve time (seconds)', team.seconds],
          ['Block check: every student can get a clash-free set of sections', team.blocksFeasible ? 'yes' : 'no'],
          ...Object.entries(team.soft || {}).map(([k, v]): [string, unknown] => ['Soft rule · ' + k, v]),
          ...Object.entries(team.weights || {}).map(([k, v]): [string, unknown] => ['Weight · ' + k, v]),
        ])}
      />
      {team.notes && team.notes.length > 0 && (
        <details>
          <summary>Solver notes ({team.notes.length})</summary>
          <pre className="team-notes">{team.notes.join('\n')}</pre>
        </details>
      )}
    </details>
  );
}

function TeamFigure({ label, value, tone = '' }: { label: string; value: number | string; tone?: string }) {
  return (
    <div role="listitem" className={'team-figure' + (tone ? ' is-' + tone : '')}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Disruption({ d }: { d: RunDisruption }) {
  return (
    <details open className="relax-details">
      <summary>
        Disruption scorecard ({d.unchangedMeetings} unchanged · {d.roomOnlyChanges} room-only ·{' '}
        {d.sameDayTimeShifts} same-day shift · {d.dayChanges} day change · {d.newlyPlacedMeetings} newly placed)
      </summary>
      <Rows
        items={[
          { category: 'Unchanged meetings (exact day, time & room)', count: d.unchangedMeetings },
          { category: 'Room-only swaps (same day & time, different room)', count: d.roomOnlyChanges },
          { category: 'Same-day time shifts (same day, shifted hours)', count: d.sameDayTimeShifts },
          { category: 'Day changes (moved to another weekday)', count: d.dayChanges },
          { category: 'Newly placed meetings', count: d.newlyPlacedMeetings },
          { category: 'Displaced meetings', count: d.displacedMeetings },
          { category: 'Affected teaching staff', count: (d.affectedInstructors || []).length },
          { category: 'Affected departments', count: (d.affectedDepartments || []).join(', ') || 'None' },
        ]}
      />
    </details>
  );
}

function Diagnostics({ s, run }: Props) {
  const r: RunReport = run.report || {},
    diag = r.diagnostics,
    rel = r.relaxationReport,
    total = r.metrics?.sections ?? r.metrics?.exams ?? 0,
    placed = r.metrics?.placed ?? 0,
    budget = r.provenance?.configuredBudgetSeconds ?? run.settings?.seconds ?? 30;
  const team = run.settings?.engine === 'team';
  return (
    <>
      {rel?.activeRelaxations && rel.activeRelaxations.length > 0 && (
        <details open className="relax-details">
          <summary>Hypothetical constraint changes &amp; exceptions ({rel.totalExceptions ?? 0} exception(s))</summary>
          {rel.strictBaselineUnplaced !== null && rel.strictBaselineUnplaced !== undefined ? (
            <p>
              <strong>Side-by-side comparison:</strong> Strict baseline placed{' '}
              <strong>
                {total - rel.strictBaselineUnplaced}/{total}
              </strong>{' '}
              ({rel.strictBaselineUnplaced} unplaced, 0 exceptions) vs.{' '}
              <strong>Best scenario found within {budget} seconds</strong> placing{' '}
              <strong>
                {placed}/{total}
              </strong>{' '}
              ({rel.totalExceptions ?? 0} audited exceptions).{' '}
              <em>Hypothetical relaxation preview — not approved university policy.</em>
            </p>
          ) : rel.unplacedWithStartingSettings !== undefined ? (
            <p>
              <strong>Unplaced with your starting settings:</strong> <strong>{rel.unplacedWithStartingSettings}</strong>{' '}
              (no separate strict baseline was run because starting settings already relaxed rules). Final preview placed{' '}
              <strong>
                {placed}/{total}
              </strong>{' '}
              within {budget} seconds. <em>Hypothetical relaxation preview — not approved university policy.</em>
            </p>
          ) : (
            <p>
              <em>Hypothetical relaxation preview — not approved university policy.</em>
            </p>
          )}
          <h3>Rules changed in this preview</h3>
          <ul>
            {rel.activeRelaxations.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
          <h3>Audited rule exceptions</h3>
          {rel.exceptions?.length ? <Rows items={rel.exceptions} /> : <p>No rule exceptions were required in the final placement.</p>}
          {diag?.strictUnplacedGroups?.length ? (
            <details>
              <summary>Sessions unplaced under strict baseline ({rel.strictBaselineUnplaced ?? diag.strictUnplacedGroups.length})</summary>
              <Rows items={diag.strictUnplacedGroups} />
            </details>
          ) : diag?.startingUnplacedGroups?.length ? (
            <details>
              <summary>
                Sessions unplaced with your starting settings ({rel.unplacedWithStartingSettings ?? diag.startingUnplacedGroups.length})
              </summary>
              <Rows items={diag.startingUnplacedGroups} />
            </details>
          ) : null}
        </details>
      )}
      <EvidenceInspector s={s} run={run} />
      {diag?.unplacedGroups && diag.unplacedGroups.length > 0 && (
        <details open className="relax-details">
          <summary>
            Grouped unplaced summary &amp; hypothetical ways to fit ({diag.unplacedCount ?? diag.unplacedGroups.length} unplaced)
          </summary>
          <p>{diag.summary || ''}</p>
          <Rows items={diag.unplacedGroups} />
          {diag.waysToFitAll && diag.waysToFitAll.length > 0 && (
            <>
              <h3>Possible policy / input changes to preview</h3>
              <ul>
                {diag.waysToFitAll.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </>
          )}
          {s.role !== 'viewer' && s.revision === run.revision && ['courses', 'exams'].includes(run.kind) && (
            <p>
              <Button action="fit-all" id={run.id} className="primary">
                {team
                  ? 'Best scenario within 30s with the built-in search (preview hypothetical relaxations)'
                  : 'Best scenario within 30s (preview hypothetical relaxations)'}
              </Button>
            </p>
          )}
        </details>
      )}
    </>
  );
}

function EvidenceInspector({ s, run }: Props) {
  const r: RunReport = run.report || {},
    diag = r.diagnostics,
    cards = diag?.sectionEvidence || [],
    cert = diag?.certifiedSummary,
    stale = s.revision !== run.revision;
  if (!cards.length && !cert?.minTotalOmitted) return null;
  const preferred = cards.length
    ? cards.find((c) => c.section === s.inspectedSection) || cards.find((c) => c.course.startsWith('SPS 101')) || cards[0]
    : null;
  const canAct = s.role !== 'viewer' && !stale && run.kind === 'courses';
  const ruleSummary = Object.entries(preferred?.eliminationCounts?.byRule || {})
    .map(([rule, n]) => rule + ': ' + n)
    .join(' · ');
  return (
    <>
      {stale && (
        <div className="notice">
          <strong>Stale evidence warning:</strong> Semester inputs are now at revision {s.revision}, while these bounds and
          blockers were computed on revision {run.revision} (input hash <code>{diag?.inputHash || r.provenance?.inputHash || ''}</code>).
          Re-run preview to recompute after input or rule edits.
        </div>
      )}
      {cert && (cert.minTotalOmitted ?? 0) > 0 && (
        <details open className="relax-details">
          <summary>
            Certified combinatorial capacity bounds (upper bound: {cert.upperBoundPlaced} / {cert.totalSections} sections, at
            least {cert.minTotalOmitted} omitted)
          </summary>
          <p>
            <strong>
              Proof scope (revision {run.revision}, input hash <code>{diag?.inputHash || ''}</code>):
            </strong>{' '}
            Disjoint counting bounds establish that at least <strong>{cert.minTotalOmitted}</strong> section(s) cannot fit
            simultaneously under the supplied inputs and strict rules
            {cert.meetsCertifiedUpperBound ? (
              <>
                {' '}
                — this run achieved the exact certified upper bound of <strong>{cert.placedSections}</strong> placed sections.
              </>
            ) : (
              '.'
            )}{' '}
            Counting bounds do <strong>not</strong> select which specific named section must be omitted.
          </p>
          {cert.disjointBounds && cert.disjointBounds.length > 0 && (
            <ul>
              {cert.disjointBounds.map((b, i) => (
                <li key={i}>
                  <strong>
                    {b.scope} (at least {b.minOmitted} omitted):
                  </strong>{' '}
                  {b.arithmetic}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {preferred && (
        <details open className="relax-details evidence-inspector">
          <summary>Why wasn’t this section placed? · Section &amp; policy evidence ({cards.length} unplaced)</summary>
          <div className="evidence-picker">
            <label>
              Select unplaced section{' '}
              <select value={preferred.section} onChange={(e) => shared().inspect(e.target.value)}>
                {cards.map((c) => (
                  <option key={c.section} value={c.section}>
                    {c.section + ' · ' + c.course + ' (' + c.activityType + ') — ' + c.tierLabel.split('·')[0].trim()}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="evidence-card">
            <p>
              <span className="tag">{preferred.tierLabel}</span>{' '}
              <span className="tag">
                {preferred.sectionInevitable
                  ? 'Individually impossible under current inputs'
                  : preferred.canFitWithoutMovingOthers
                    ? 'Semester can fit +1 section now'
                    : 'Could replace another placed section (not individually inevitable)'}
              </span>
            </p>
            <div className="table-wrap">
              <table>
                <tbody>
                  <tr>
                    <th>Section &amp; type</th>
                    <td>
                      {preferred.section + ' · ' + preferred.course + ' · ' + preferred.activityType} (demand {preferred.demand},
                      needs {preferred.neededSeats} seats, parts: {(preferred.partLengths || []).join('+') + ' block(s)'},{' '}
                      {preferred.dateRange})
                    </td>
                  </tr>
                  <tr>
                    <th>Linked activities</th>
                    <td>{preferred.linkedActivities}</td>
                  </tr>
                  <tr>
                    <th>Imported instructor &amp; role</th>
                    <td>
                      <strong>{preferred.instructor}</strong> — {preferred.instructorRoleNote}
                    </td>
                  </tr>
                  <tr>
                    <th>Academic blocks</th>
                    <td>{preferred.academicBlocks?.length ? preferred.academicBlocks.join(', ') : 'None'}</td>
                  </tr>
                  <tr>
                    <th>Eligible rooms</th>
                    <td>
                      {preferred.eligibleRooms?.count ?? 0} compatible room(s) (max{' '}
                      {preferred.eligibleRooms?.maxCompatibleCapacity ?? 0} seats, type:{' '}
                      {preferred.eligibleRooms?.requiredType || 'Any'}
                      {preferred.eligibleRooms?.sampleRooms?.length ? ' · e.g. ' + preferred.eligibleRooms.sampleRooms.join(', ') : ''})
                    </td>
                  </tr>
                  <tr>
                    <th>What this establishes</th>
                    <td>
                      {preferred.verdict} <em>({preferred.proofScope})</em>
                    </td>
                  </tr>
                  <tr>
                    <th>What this does NOT establish</th>
                    <td>{preferred.whatItDoesNotEstablish}</td>
                  </tr>
                  <tr>
                    <th>Decision needed</th>
                    <td>
                      <strong>{preferred.decisionNeeded}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              <strong>
                Candidate time-window breakdown (Part {(preferred.inspectedPartIndex ?? 0) + 1}, {preferred.inspectedPartBlocks ?? 1}{' '}
                block(s)):
              </strong>{' '}
              {preferred.eliminationCounts?.totalGridWindows ?? 0} grid windows · {preferred.eliminationCounts?.selfValidWindows ?? 0}{' '}
              self-feasible · {preferred.eliminationCounts?.openWindows ?? 0} open now{ruleSummary ? ' (' + ruleSummary + ')' : ''}
            </p>
            {preferred.candidateWindows && preferred.candidateWindows.length > 0 && (
              <details>
                <summary>Inspect all {preferred.candidateWindows.length} candidate time windows &amp; eliminating rules</summary>
                <Rows
                  items={preferred.candidateWindows.map((w) => ({
                    Window: w.window,
                    Status: w.status,
                    Rule: w.rule,
                    'Blocking assignment or open rooms': w.detail,
                  }))}
                />
              </details>
            )}
            {canAct && (
              <p>
                {preferred.instructorRoleStatus === 'uncertain_coordinator' && (
                  <Button action="preview-scope" id={run.id + ':coordinator'}>
                    Preview hypothetical: non-lecture coordinator / TA role
                  </Button>
                )}
                {preferred.academicBlocks && preferred.academicBlocks.length > 0 && (
                  <Button action="preview-scope" id={run.id + ':blocks_choice'}>
                    Preview hypothetical: multi-section block choice
                  </Button>
                )}
                <a className="button" href="#courses">
                  Verify course &amp; instructor records →
                </a>
              </p>
            )}
          </div>
        </details>
      )}
    </>
  );
}

export function ComparisonView({ s }: { s: SemesterSnapshot }) {
  const { comparison, report } = s;
  if (!comparison || !report) return null;
  const a: Record<string, number | undefined> = report.report?.metrics || {},
    b: Record<string, number | undefined> = comparison.report?.metrics || {};
  return (
    <>
      <h3>Scenario comparison · revision {report.revision}</h3>
      <Rows
        items={[...new Set([...Object.keys(a), ...Object.keys(b)])].map((metric) => ({
          metric,
          selected: a[metric],
          comparison: b[metric],
          difference: typeof a[metric] === 'number' && typeof b[metric] === 'number' ? a[metric] - b[metric] : '',
        }))}
      />
    </>
  );
}
