import { t, isMessageKey } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';
import { exams, allocationModel, type AllocationModel } from './model.ts';
import { useModel } from '../hooks.ts';

// "Allocate rooms and times" (#exam-allocation): search options, Generate and Fit all, and the
// preview to apply, or else the exams that cannot fit and ways to fit them. Model:
// examAllocationModel (exams.ts).
export default function ExamAllocationPage() {
  const v = useModel(allocationModel, []);
  const e = exams;
  return (
    <div>
      <PageHeading title='exams.allocateRoomsAndTimes2' description='exams.generateAndReviewProposedPlacements' />
      <p className="backend-solver-link">
        <a href="#semesters">{t('exams.openPostgresqlSchedulingRuns83')}</a>
      </p>
      <a className="back" href="#exams">
        ← {t('exams.examListAndWindows')}
      </a>
      <section className="panel">
        <div className="section-heading">
          <h2>{t('exams.allocationReview')}</h2>
          <span>
            {v.unassigned} {t('exams.awaitingAllocation')}
          </span>
        </div>
        <div className="panel-content">
          <p>{t('exams.theSearchFillsUnassignedExams')}</p>
          {v.unassigned > 0 && !v.windows && <p>{t('exams.addAllowedExamWindowsOn')}</p>}
          <label className="weekend-switch">
            <input type="checkbox" id="exam-avoid-classes" checked={v.avoidTeaching} onChange={(event) => e.setOption('avoidTeaching', event.target.checked)} />{' '}
            {t('exams.avoidClashesWithWeeklyClasses')}
          </label>
          <details className="relax-details">
            <summary>{t('exams.examMultiRoomConstraintRelaxations')}</summary>
            <div className="relax-controls">
              {v.relax.map((option) => (
                <label key={option.key}>
                  <input type="checkbox" data-exam-relax={option.key} checked={option.checked} onChange={(event) => e.setOption(option.key, event.target.checked)} />{' '}
                  {t(option.label)}
                </label>
              ))}
            </div>
          </details>
          <div className="toolbar">
            <button type="button" className="primary" id="generate-exam-review" disabled={!v.canGenerate || v.readOnly} onClick={() => e.generate()}>
              {v.shared ? t('exams.generateSharedExamAllocationHighs') : t('exams.generateAllocations')}
            </button>
            <button type="button" id="fit-all-exams-btn" disabled={!v.canFitAll || v.readOnly} onClick={() => e.fitAll()}>
              {v.shared ? t('exams.fitAllSharedExamsRelax') : t('exams.fitAllExamsSplitRooms')}
            </button>
          </div>
          {v.review ? <Review review={v.review} readOnly={v.readOnly} /> : v.diagnostics.length > 0 && <Diagnostics rows={v.diagnostics} />}
        </div>
      </section>
    </div>
  );
}

function Review({ review, readOnly }: { review: NonNullable<AllocationModel['review']>; readOnly: boolean }) {
  const { placements, unallocated, relaxLabels, constraintChanges } = review;
  return (
    <div className="exam-review">
      <h3 tabIndex={-1} id="exam-review-title">
        {t('exams.allocationPreview')}
      </h3>
      <p>
        {placements.length} {t('exams.proposed')} · {unallocated.length} {t('exams.awaitingAllocation')}
      </p>
      {relaxLabels.length > 0 && (
        <div className="notice">
          <strong>
            {t('exams.bestExamScenarioHypotheticalRelaxation')} ({relaxLabels.length} {t('exams.optionS')}):
          </strong>
          <ul>
            {relaxLabels.map((label) => (
              <li key={label}>{isMessageKey(label) ? t(label) : label}</li>
            ))}
          </ul>
          {constraintChanges.length > 0 && (
            <div className="table-wrap">
              <table className="exam-constraint-changes">
                <thead>
                  <tr>
                    <th>{t('exams.ruleCapacityOption')}</th>
                    <th>{t('exams.change')}</th>
                    <th>{t('exams.scope')}</th>
                  </tr>
                </thead>
                <tbody>
                  {constraintChanges.map((c, i) => (
                    <tr key={i}>
                      <td>{c.constraint}</td>
                      <td>{c.change}</td>
                      <td>{c.scope}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {placements.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('exams.exam')}</th>
                <th scope="col">{t('exams.date')}</th>
                <th scope="col">{t('common.time')}</th>
                <th scope="col">{t('common.classroom')}</th>
              </tr>
            </thead>
            <tbody>
              {placements.map((p, i) => (
                <tr key={i}>
                  <td>{p.label}</td>
                  <td>{p.date}</td>
                  <td>
                    {p.start}–{p.end}
                  </td>
                  <td>
                    {p.rooms}
                    {p.preference && <small>{p.preference}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unallocated.length > 0 && (
        <>
          <h4>{t('exams.awaitingAllocation2')}</h4>
          <ul className="exam-findings">
            {unallocated.map((u, i) => (
              <li key={i}>
                <strong>{u.label}</strong> — {u.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {placements.length > 0 && (
        <div className="dialog-actions">
          <button type="button" className="primary" id="apply-exam-review" disabled={readOnly} onClick={() => exams.apply()}>
            {t('exams.applyAllocations')}
          </button>
        </div>
      )}
    </div>
  );
}

function Diagnostics({ rows }: { rows: AllocationModel['diagnostics'] }) {
  return (
    <div id="exam-fit-diagnostics">
      <h3>
        {t('exams.unallocatedOrConflictingExamsWays')} ({rows.length})
      </h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('exams.exam')}</th>
              <th>{t('exams.problem')}</th>
              <th>{t('exams.possibleWayToFit')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{r.exam}</td>
                <td>{r.problem}</td>
                <td>{r.way}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
