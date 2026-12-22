import Rows, { cell, measures } from './Rows.tsx';
import { Button } from './SemestersPage.tsx';
import { shared } from './store.ts';
import { num, t } from '../i18n.ts';
import { tLabel, tServer, tWeight } from '../serverText.ts';
import type { SemesterSnapshot } from '../core/shared-session.ts';
import type { ReviewedRun, RunDisruption, RunReport, TeamReport } from './types.ts';

interface Props {
  s: SemesterSnapshot;
  run: ReviewedRun;
}

/** A solver's measure name (gradingDelayUnits, empty_seats) as words. */
const words = (name: string) => name.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => a + ' ' + b.toLowerCase());

// What was placed comes first; PostgreSQL keeps no key order.
const LEAD = ['sections', 'exams', 'placed', 'unplaced'];
const rank = (metric: string) => (LEAD.indexOf(metric) + LEAD.length + 1) % (LEAD.length + 1);

export default function RunReview({ s, run }: Props) {
  const r: RunReport = run.report || {};
  const facts = [
    tServer(r.method || ''),
    tServer(r.coverage || ''),
    r.version,
    r.searchAttempts ? t('semesters.searchAttempts', { n: r.searchAttempts }) : '',
    r.elapsedSeconds !== undefined ? t('semesters.secondsCount', { n: r.elapsedSeconds }) : '',
  ].filter(Boolean);
  const findings = [...(r.violations || []), ...(r.findings || [])];
  return (
    <section className="panel">
      <div className="panel-content">
        <div className="run-head">
          <div>
            <h2 id="run-review" tabIndex={-1}>
              {t('semesters.runReview')}
            </h2>
            <p>{tLabel(run.kind) + ' · ' + t('semesters.revision') + ' ' + run.revision + ' · ' + tLabel(run.status)}</p>
          </div>
          {run.status === 'ready' && s.role !== 'viewer' && s.revision === run.revision && (
            <Button action="apply" className="primary">
              {t('semesters.applyReviewedResult')}
            </Button>
          )}
        </div>
        {run.status === 'ready' && s.role !== 'viewer' && s.revision !== run.revision && <p className="notice">{t('semesters.olderRevision')}</p>}
        {r.metrics && (
          <dl className="run-metrics">
            {Object.entries(r.metrics).sort(([a], [b]) => rank(a) - rank(b)).map(([metric, value]) => (
              <div key={metric}>
                <dt>{words(tLabel(metric))}</dt>
                <dd>{value !== null && typeof value === 'object' ? JSON.stringify(value) : typeof value === 'number' ? num(value) : value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="muted">{facts.join(' · ')}</p>
        {r.teamModel && <TeamModel team={r.teamModel} metrics={r.metrics} />}
        {r.disruption && <Disruption d={r.disruption} />}
        <Diagnostics s={s} run={run} />
        {r.provenance && (
          <details>
            <summary>{t('semesters.provenance', { hash: r.provenance.inputHash || '' })}</summary>
            <Rows
              items={Object.entries(r.provenance).map(([field, value]) => ({
                [t('semesters.colField')]: tLabel(field),
                [t('semesters.colValue')]: value && typeof value === 'object' ? JSON.stringify(value) : tServer(String(value ?? '')),
              }))}
            />
          </details>
        )}
        {r.roomStage && (
          <details>
            <summary>{t('semesters.roomOptimization', { status: tServer(String(r.roomStage.status ?? '')) })}</summary>
            <Rows items={Object.entries(r.roomStage).map(([measure, value]) => ({ [t('semesters.colMeasure')]: tLabel(measure), [t('semesters.colValue')]: tServer(cell(value)) }))} />
          </details>
        )}
        {r.weights && (
          <details>
            <summary>{t('semesters.scenarioWeights')}</summary>
            <Rows items={Object.entries(r.weights).map(([weight, value]) => ({ [t('semesters.colWeight')]: tWeight(weight), [t('semesters.colValue')]: value }))} />
          </details>
        )}
        {(r.comparisons?.length ?? 0) > 0 && (
          <details>
            <summary>{t('semesters.workbookReferences')}</summary>
            <Rows items={r.comparisons} report />
          </details>
        )}
        {r.changes && r.changes.length > 0 && (
          <details>
            <summary>{t('semesters.proposedChanges', { n: r.changes.length })}</summary>
            <Rows items={r.changes} report />
          </details>
        )}
        {(r.allocations?.length ?? 0) > 0 && (
          <details>
            <summary>{t('semesters.roomAssignmentsProctors')}</summary>
            <Rows items={r.allocations} report />
          </details>
        )}
        {findings.length > 0 && (
          <details open={Boolean(r.violations?.length || !r.diagnostics?.unplacedGroups?.length)}>
            <summary>{t('semesters.findings', { n: findings.length })}</summary>
            <ul>
              {findings.map((f, i) => (
                <li key={i}>{tServer(f)}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}

function solverText(team: TeamReport) {
  const solver =
    team.solver === 'highs'
      ? t('semesters.solvedHighs')
      : team.solver
        ? t('semesters.solvedWith', { solver: team.solver === 'gurobi' ? 'Gurobi' : team.solver })
        : t('semesters.noTimetableFromModel');
  const gap =
    typeof team.gap === 'number'
      ? ' · ' + t('semesters.stageGap', { pct: (100 * team.gap).toFixed(2) })
      : team.solver
        ? ' · ' + t('semesters.stageGapUnknown')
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
      <summary>{t('semesters.teamModelTitle')} · {solverText(team)}</summary>
      <div className="team-summary" role="list">
        <TeamFigure label={t('semesters.placedByTeamModel')} value={placedByModel} />
        <TeamFigure label={t('semesters.keptFromBuiltin')} value={kept.length} tone={kept.length ? 'info' : ''} />
        <TeamFigure label={t('semesters.leftOut')} value={leftOut.length} tone={leftOut.length ? 'warn' : 'ok'} />
        <TeamFigure
          label={t('semesters.blockCheck')}
          value={team.blocksFeasible === null || team.blocksFeasible === undefined ? '—' : team.blocksFeasible ? t('semesters.passed') : t('semesters.failed')}
          tone={team.blocksFeasible === false ? 'warn' : team.blocksFeasible ? 'ok' : ''}
        />
      </div>
      {leftOut.length > 0 && (
        <details open>
          <summary>{t('semesters.sectionsLeftOut', { n: leftOut.length })}</summary>
          {/* Named columns: PostgreSQL jsonb does not keep the key order. */}
          <Rows items={leftOut.map((x) => ({ [t('semesters.colSection')]: x.section, [t('semesters.colReason')]: tServer(x.reason) }))} />
        </details>
      )}
      {kept.length > 0 && (
        <details>
          <summary>{t('semesters.sectionsKeepBuiltin', { n: kept.length })}</summary>
          <p className="muted">{t('semesters.keptExplanation')}</p>
          <p>{kept.join(', ')}</p>
        </details>
      )}
      {modelErrors.length > 0 && (
        <details open>
          <summary>{t('semesters.teamModelCheck', { n: modelErrors.length })}</summary>
          <ul>
            {modelErrors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </details>
      )}
      <Rows
        items={measures([
          [t('semesters.objectiveWeights'), team.objective],
          [t('semesters.stage1Objective'), team.stage1],
          [t('semesters.solveTime'), team.seconds],
          [t('semesters.blockCheckLong'), team.blocksFeasible ? t('semesters.yes') : t('semesters.no')],
          ...Object.entries(team.soft || {}).map(([k, v]): [string, unknown] => [t('semesters.softRule', { name: tLabel(k) }), v]),
          ...Object.entries(team.weights || {}).map(([k, v]): [string, unknown] => [t('semesters.weightNamed', { name: tWeight(k) }), v]),
        ])}
      />
      {team.notes && team.notes.length > 0 && (
        <details>
          <summary>{t('semesters.solverNotes', { n: team.notes.length })}</summary>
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
        {t('semesters.disruptionSummary', {
          unchanged: d.unchangedMeetings ?? 0,
          room: d.roomOnlyChanges ?? 0,
          sameDay: d.sameDayTimeShifts ?? 0,
          day: d.dayChanges ?? 0,
          placed: d.newlyPlacedMeetings ?? 0,
        })}
      </summary>
      <Rows
        items={(
          [
            ['semesters.catUnchanged', d.unchangedMeetings],
            ['semesters.catRoomOnly', d.roomOnlyChanges],
            ['semesters.catSameDay', d.sameDayTimeShifts],
            ['semesters.catDayChange', d.dayChanges],
            ['semesters.catNewlyPlaced', d.newlyPlacedMeetings],
            ['semesters.catDisplaced', d.displacedMeetings],
            ['semesters.catAffectedStaff', (d.affectedInstructors || []).length],
            ['semesters.catAffectedDepartments', (d.affectedDepartments || []).join(', ') || t('semesters.none')],
          ] as const
        ).map(([key, count]) => ({ [t('semesters.colCategory')]: t(key), [t('semesters.colCount')]: count }))}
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
          <summary>{t('semesters.hypotheticalChanges', { n: rel.totalExceptions ?? 0 })}</summary>
          {rel.strictBaselineUnplaced !== null && rel.strictBaselineUnplaced !== undefined ? (
            <p>
              <strong>{t('semesters.sideBySide')}</strong>{' '}
              {t('semesters.strictBaselineVsBest', {
                strictPlaced: total - rel.strictBaselineUnplaced,
                total,
                strictUnplaced: rel.strictBaselineUnplaced,
                budget,
                placed,
                exceptions: rel.totalExceptions ?? 0,
              })}{' '}
              <em>{t('semesters.hypotheticalNotPolicy')}</em>
            </p>
          ) : rel.unplacedWithStartingSettings !== undefined ? (
            <p>
              <strong>{t('semesters.unplacedStarting')}</strong>{' '}
              {t('semesters.startingSettingsNote', { n: rel.unplacedWithStartingSettings, placed, total, budget })}{' '}
              <em>{t('semesters.hypotheticalNotPolicy')}</em>
            </p>
          ) : (
            <p>
              <em>{t('semesters.hypotheticalNotPolicy')}</em>
            </p>
          )}
          <h3>{t('semesters.rulesChangedInPreview')}</h3>
          <ul>
            {rel.activeRelaxations.map((label) => (
              <li key={label}>{tServer(label)}</li>
            ))}
          </ul>
          <h3>{t('semesters.auditedExceptions')}</h3>
          {rel.exceptions?.length ? <Rows items={rel.exceptions} report /> : <p>{t('semesters.noExceptionsRequired')}</p>}
          {diag?.strictUnplacedGroups?.length ? (
            <details>
              <summary>{t('semesters.unplacedStrictBaseline', { n: rel.strictBaselineUnplaced ?? diag.strictUnplacedGroups.length })}</summary>
              <Rows items={diag.strictUnplacedGroups} report />
            </details>
          ) : diag?.startingUnplacedGroups?.length ? (
            <details>
              <summary>{t('semesters.unplacedStartingSettings', { n: rel.unplacedWithStartingSettings ?? diag.startingUnplacedGroups.length })}</summary>
              <Rows items={diag.startingUnplacedGroups} report />
            </details>
          ) : null}
        </details>
      )}
      <EvidenceInspector s={s} run={run} />
      {diag?.unplacedGroups && diag.unplacedGroups.length > 0 && (
        <details open className="relax-details">
          <summary>{t('semesters.groupedUnplaced', { n: diag.unplacedCount ?? diag.unplacedGroups.length })}</summary>
          <p>{tServer(diag.summary || '')}</p>
          <Rows items={diag.unplacedGroups} report />
          {diag.waysToFitAll && diag.waysToFitAll.length > 0 && (
            <>
              <h3>{t('semesters.policyInputChanges')}</h3>
              <ul>
                {diag.waysToFitAll.map((w, i) => (
                  <li key={i}>{tServer(w)}</li>
                ))}
              </ul>
            </>
          )}
          {s.role !== 'viewer' && s.revision === run.revision && ['courses', 'exams'].includes(run.kind) && (
            <p>
              <Button action="fit-all" id={run.id} className="primary">
                {team
                  ? t('semesters.bestScenarioBuiltin')
                  : t('semesters.bestScenario30')}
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
    .map(([rule, n]) => tServer(rule) + ': ' + n)
    .join(' · ');
  return (
    <>
      {stale && (
        <div className="notice">
          <strong>{t('semesters.staleWarning')}</strong>{' '}
          {t('semesters.staleText', { now: s.revision ?? '', then: run.revision, hash: diag?.inputHash || r.provenance?.inputHash || '' })}
        </div>
      )}
      {cert && (cert.minTotalOmitted ?? 0) > 0 && (
        <details open className="relax-details">
          <summary>
            {t('semesters.certifiedBounds', { upper: cert.upperBoundPlaced ?? '', total: cert.totalSections ?? '', omitted: cert.minTotalOmitted ?? 0 })}
          </summary>
          <p>
            <strong>{t('semesters.proofScope', { revision: run.revision, hash: diag?.inputHash || '' })}</strong>{' '}
            {t('semesters.disjointBoundsText', { n: cert.minTotalOmitted ?? 0 })}
            {cert.meetsCertifiedUpperBound ? t('semesters.achievedUpperBound', { n: cert.placedSections ?? '' }) : '.'}{' '}
            {t('semesters.countingBoundsNote')}
          </p>
          {cert.disjointBounds && cert.disjointBounds.length > 0 && (
            <ul>
              {cert.disjointBounds.map((b, i) => (
                <li key={i}>
                  <strong>{t('semesters.atLeastOmitted', { scope: tServer(b.scope ?? ''), n: b.minOmitted ?? 0 })}</strong>{' '}
                  {tServer(b.arithmetic)}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {preferred && (
        <details open className="relax-details evidence-inspector">
          <summary>{t('semesters.whyNotPlaced', { n: cards.length })}</summary>
          <div className="evidence-picker">
            <label>
              {t('semesters.selectUnplacedSection')}{' '}
              <select value={preferred.section} onChange={(e) => shared().inspect(e.target.value)}>
                {cards.map((c) => (
                  <option key={c.section} value={c.section}>
                    {c.section + ' · ' + c.course + ' (' + tServer(c.activityType) + ') — ' + tServer(c.tierLabel).split('·')[0].trim()}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="evidence-card">
            <p>
              <span className="tag">{tServer(preferred.tierLabel)}</span>{' '}
              <span className="tag">
                {preferred.sectionInevitable
                  ? t('planning.individuallyImpossible')
                  : preferred.canFitWithoutMovingOthers
                    ? t('planning.canFitPlusOne')
                    : t('semesters.couldReplaceNotInevitable')}
              </span>
            </p>
            <div className="table-wrap">
              <table>
                <tbody>
                  <tr>
                    <th>{t('semesters.sectionAndType')}</th>
                    <td>
                      {preferred.section + ' · ' + preferred.course + ' · ' + tServer(preferred.activityType)}{' '}
                      {t('semesters.sectionTypeDetail', {
                        demand: preferred.demand ?? '',
                        seats: preferred.neededSeats ?? '',
                        parts: (preferred.partLengths || []).join('+'),
                        dates: tServer(preferred.dateRange ?? ''),
                      })}
                    </td>
                  </tr>
                  <tr>
                    <th>{t('semesters.linkedActivities')}</th>
                    <td>{tServer(preferred.linkedActivities ?? '')}</td>
                  </tr>
                  <tr>
                    <th>{t('semesters.importedInstructorRole')}</th>
                    <td>
                      <strong>{tServer(preferred.instructor ?? '')}</strong> — {tServer(preferred.instructorRoleNote ?? '')}
                    </td>
                  </tr>
                  <tr>
                    <th>{t('semesters.academicBlocksRow')}</th>
                    <td>{preferred.academicBlocks?.length ? preferred.academicBlocks.join(', ') : t('semesters.none')}</td>
                  </tr>
                  <tr>
                    <th>{t('planning.eligibleRooms')}</th>
                    <td>
                      {t('semesters.eligibleRoomsDetail', {
                        count: preferred.eligibleRooms?.count ?? 0,
                        max: preferred.eligibleRooms?.maxCompatibleCapacity ?? 0,
                        type: tServer(preferred.eligibleRooms?.requiredType ?? '') || t('semesters.any'),
                      })}
                      {preferred.eligibleRooms?.sampleRooms?.length ? ' · ' + t('semesters.forExample') + ' ' + preferred.eligibleRooms.sampleRooms.join(', ') : ''})
                    </td>
                  </tr>
                  <tr>
                    <th>{t('planning.whatThisEstablishes')}</th>
                    <td>
                      {tServer(preferred.verdict ?? '')} <em>({tServer(preferred.proofScope ?? '')})</em>
                    </td>
                  </tr>
                  <tr>
                    <th>{t('planning.whatThisDoesNotEstablish')}</th>
                    <td>{tServer(preferred.whatItDoesNotEstablish ?? '')}</td>
                  </tr>
                  <tr>
                    <th>{t('planning.decisionNeeded')}</th>
                    <td>
                      <strong>{tServer(preferred.decisionNeeded ?? '')}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              <strong>{t('semesters.windowBreakdown', { part: (preferred.inspectedPartIndex ?? 0) + 1, blocks: preferred.inspectedPartBlocks ?? 1 })}</strong>{' '}
              {t('semesters.windowCounts', {
                grid: preferred.eliminationCounts?.totalGridWindows ?? 0,
                feasible: preferred.eliminationCounts?.selfValidWindows ?? 0,
                open: preferred.eliminationCounts?.openWindows ?? 0,
              })}
              {ruleSummary ? ' (' + ruleSummary + ')' : ''}
            </p>
            {preferred.candidateWindows && preferred.candidateWindows.length > 0 && (
              <details>
                <summary>{t('planning.inspectAllWindows', { n: preferred.candidateWindows.length })}</summary>
                <Rows
                  items={preferred.candidateWindows.map((w) => ({
                    [t('semesters.colWindow')]: tServer(w.window),
                    [t('semesters.colStatus')]: tServer(w.status),
                    [t('semesters.colRule')]: tServer(w.rule),
                    [t('semesters.colBlockingDetail')]: tServer(w.detail),
                  }))}
                />
              </details>
            )}
            {canAct && (
              <p>
                {preferred.instructorRoleStatus === 'uncertain_coordinator' && (
                  <Button action="preview-scope" id={run.id + ':coordinator'}>
                    {t('semesters.previewCoordinator')}
                  </Button>
                )}
                {preferred.academicBlocks && preferred.academicBlocks.length > 0 && (
                  <Button action="preview-scope" id={run.id + ':blocks_choice'}>
                    {t('semesters.previewBlockChoice')}
                  </Button>
                )}
                <a className="button" href="#courses">
                  {t('semesters.verifyRecords')}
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
      <h3>{t('semesters.scenarioComparison', { n: report.revision })}</h3>
      <Rows
        items={[...new Set([...Object.keys(a), ...Object.keys(b)])].map((metric) => ({
          [t('semesters.colMetric')]: tLabel(metric),
          [t('semesters.colSelected')]: a[metric],
          [t('semesters.colComparison')]: b[metric],
          [t('semesters.colDifference')]: typeof a[metric] === 'number' && typeof b[metric] === 'number' ? a[metric] - b[metric] : '',
        }))}
      />
    </>
  );
}
