import { planning, usePlanning } from './store.ts';
import { english, num, t, tOption, type MessageKey } from '../i18n.ts';
import { issueDescription, issueTitle, tierTitle } from '../IssueCard.tsx';
import type { FitView } from './model.ts';

type Fit = Extract<FitView, { empty: false }>;

// A row's problem, as schedule-review.ts words it in English: "Unplaced (N students)", or the
// titles of its findings joined by "; ".
// A candidate window's status and blocking rule, as schedule-review.ts names them; the rule names
// stay English there because the tally of windows by rule matches on them.
const WINDOW_STATUS: Record<string, MessageKey> = {
  open: 'planning.statusOpen',
  self_eliminated: 'planning.statusSelfEliminated',
  blocked_by_placed: 'planning.statusBlockedByPlaced',
};
const EVIDENCE_RULES: Record<string, MessageKey> = {
  'No matching room type': 'planning.ruleNoMatchingRoomType',
  'Room capacity shortfall': 'planning.ruleRoomCapacityShortfall',
  'Fixed time lock': 'planning.ruleFixedTimeLock',
  'Classrooms unavailable': 'planning.ruleClassroomsUnavailable',
  'Competing placement': 'planning.ruleCompetingPlacement',
};
const evidenceRule = (rule: string): string =>
  EVIDENCE_RULES[rule] ? t(EVIDENCE_RULES[rule]) : rule === 'Open' ? tOption(rule) : issueTitle(rule);

// The engine's recommended ways to fit everything (schedule-review.ts), by their English.
const WAYS = new Map(
  (['planning.wayGenerateCandidate', 'planning.wayUnlockFixed', 'planning.wayRoomOverflow', 'planning.waySoftRules', 'planning.wayFitAll'] as MessageKey[]).map((k) => [english(k), k]),
);
const wayLabel = (w: string): string => (WAYS.has(w) ? t(WAYS.get(w)!) : w);

const problemLabel = (p: string): string => {
  const unplaced = /^Unplaced \((\d+) students\)$/.exec(p);
  if (unplaced) return t('planning.unplacedStudents', { n: num(Number(unplaced[1])) });
  return p.split('; ').map(issueTitle).join('; ');
};

// "Errors, unplaced sessions & ways to fit everything": on Schedule review (surface "planning")
// and on Schedule checks (surface "issues"). Engine: diagnoseWorkspaceFit,
// inspectWorkspaceSection and computeFitWaysComparison in schedule-review.ts.
export default function FitDiagnostics({ surface = 'planning', sharedName }: { surface?: 'planning' | 'issues'; sharedName?: string }) {
  const fit = usePlanning((p) => p.fit());
  if (fit.empty) return <span hidden />;
  const visibleRows = fit.rows.slice(0, 30);
  const inspectable = new Set(fit.inspectable.map((r) => r.session));
  const ev = fit.evidence;
  const ruleTally = ev ? Object.entries(ev.byRule).map(([k, v]) => (k === 'Open' ? tOption(k) : issueTitle(k)) + ': ' + v).join(' · ') : '';
  return (
    <section className="panel" id="fit-diagnostics-panel">
      <div className="section-heading">
        <h2>{t('planning.errorsUnplacedSessionsWaysTo')}</h2>
        <span>
          {t('planning.fitSummaryCounts', { unplaced: num(fit.unplacedCount), errors: num(fit.errorCount) })}
        </span>
      </div>
      <div className="panel-content">
        <p>
          {fit.rows.length
            ? t('planning.fitFoundSummary', { unplaced: num(fit.unplacedCount), errors: num(fit.errorCount) })
            : t('planning.allPlacedClean')}
          {fit.rows.length > visibleRows.length &&
            ' ' + t('planning.showingFirstRows', { shown: visibleRows.length, total: fit.rows.length, inspectable: fit.inspectable.length })}
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('planning.session')}</th>
                <th>{t('planning.course')}</th>
                <th>{t('planning.problem')}</th>
                <th>{t('planning.possibleWayToFit')}</th>
                <th>{t('planning.evidence')}</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((r, i) => (
                <tr key={r.session + i}>
                  <td>{r.session}</td>
                  <td>{r.course}</td>
                  <td>{problemLabel(r.problem)}</td>
                  <td>{r.wayText ? issueDescription({ description: r.wayToFit, text: r.wayText }) : r.wayToFit}</td>
                  <td>
                    {inspectable.has(r.session) ? (
                      <button type="button" data-inspect-session={r.session} onClick={() => planning().inspect(r.session)}>
                        {t('planning.explain')}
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
            <h3>{t('planning.recommendedWaysToFitAll')}</h3>
            <ul>
              {fit.waysToFitAll.map((w, i) => (
                <li key={i}>{wayLabel(w)}</li>
              ))}
            </ul>
          </>
        )}
        <Ways ways={fit.ways} />
        <div className="toolbar">
          {surface === 'issues' ? (
            // Opens Schedule review; handled with the other "find ways to fit" links (proposal.ts).
            <button type="button" className="primary" data-open-fit-all>
              {t('planning.bestScenarioInReview')}
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => planning().fitAll()}>
              {sharedName ? t('planning.fitAllSharedSessions') : t('planning.fitAllSessionsPreview')}
            </button>
          )}
          <button type="button" onClick={() => planning().quickRelax('splitOversizedSections')}>
            {t('planning.splitOversized')}
          </button>
          <button type="button" onClick={() => planning().quickRelax('softRulesAndCohorts')}>
            {t('planning.softenBlockingRules')}
          </button>
          <button type="button" onClick={() => planning().quickRelax('allowRoomOverflow')}>
            {t('planning.allowOverflow')}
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
        {t('planning.whyNotPlaced', { section: ev.section, hash: ev.inputHash })}
      </summary>
      <div className="evidence-picker">
        <label>
          {t('planning.selectSessionToInspect')}{' '}
          <select id="workspace-inspect-section" value={ev.section} onChange={(e) => planning().inspect(e.target.value)}>
            {inspectable.map((r) => (
              <option key={r.session} value={r.session}>
                {r.session} · {r.course} ({problemLabel(r.problem)})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="evidence-card">
        <p>
          <span className="tag">{tierTitle(ev.tierLabel)}</span>{' '}
          <span className="tag">
            {ev.sectionInevitable
              ? t('planning.individuallyImpossible')
              : ev.canFitWithoutMovingOthers
                ? t('planning.canFitPlusOne')
                : t('planning.couldReplaceAnother')}
          </span>
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>{t('planning.sessionAndDemand')}</th>
                <td>
                  {ev.section} · {ev.course} · {tOption(ev.activityType)} ({t('planning.studentsCount', { n: num(ev.demand) })} · {ev.linkedActivities})
                </td>
              </tr>
              <tr>
                <th>{t('planning.instructorAndRole')}</th>
                <td>
                  <strong>{ev.instructor}</strong> — {ev.instructorRoleNote}
                </td>
              </tr>
              <tr>
                <th>{t('planning.eligibleRooms')}</th>
                <td>
                  {t('planning.eligibleRoomsDetail', { count: ev.eligibleRoomsCount, demand: ev.demand, max: ev.maxRoomCapacity, type: ev.requiredType })}
                  {ev.sampleRooms.length ? ' · ' + ev.sampleRooms.join(', ') : ''})
                </td>
              </tr>
              <tr>
                <th>{t('planning.whatThisEstablishes')}</th>
                <td>
                  {ev.verdict} <em>({ev.proofScope})</em>
                </td>
              </tr>
              <tr>
                <th>{t('planning.whatThisDoesNotEstablish')}</th>
                <td>{ev.whatItDoesNotEstablish}</td>
              </tr>
              <tr>
                <th>{t('planning.decisionNeeded')}</th>
                <td>
                  <strong>{ev.decisionNeeded}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <strong>{t('planning.candidateWindowsCount', { n: ev.totalGridWindows })}</strong>{' '}
          {t('planning.windowsFeasibleOpen', { feasible: ev.selfValidWindows, open: ev.openWindows })}
          {ruleTally ? ` (${ruleTally})` : ''}
        </p>
        {ev.candidateWindows.length > 0 && (
          <details>
            <summary>{t('planning.inspectAllWindows', { n: ev.candidateWindows.length })}</summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('planning.window')}</th>
                    <th>{t('planning.status')}</th>
                    <th>{t('planning.rule')}</th>
                    <th>{t('planning.detail')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ev.candidateWindows.map((w, i) => (
                    <tr key={i}>
                      <td>{w.window.replace(/^[A-Z]+DAY\b/, (day) => tOption(day))}</td>
                      <td>{t(WINDOW_STATUS[w.status] ?? 'planning.statusOpen')}</td>
                      <td>{evidenceRule(w.rule)}</td>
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
            {t('planning.compareAllWays')}
          </button>
        </p>
      </div>
    );
  return (
    <div className="ways-finder">
      <h3>{t('planning.comparedWays', { hash: ways.inputHash })}</h3>
      <div className="table-wrap">
        <table className="ways-comparison-table">
          <thead>
            <tr>
              <th>{t('planning.wayOrConstraintChange')}</th>
              <th>{t('planning.placed')}</th>
              <th>{t('planning.unplaced')}</th>
              <th>{t('planning.unrelaxedErrors')}</th>
              <th>{t('planning.changes')}</th>
              <th>{t('planning.action')}</th>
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
                      <span className="tag">{t('planning.fitsAll')}</span>
                    </>
                  )}
                </td>
                <td>{o.unplaced}</td>
                <td>{o.unrelaxedHard}</td>
                <td>
                  {t('planning.movesAndRuleChanges', { moves: o.moves, rules: o.ruleChanges })}
                </td>
                <td>
                  <button type="button" onClick={() => planning().previewWay(i)}>
                    {t('planning.previewWay')}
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
