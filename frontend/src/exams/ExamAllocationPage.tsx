import { t } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';
import { exams, allocationModel, type AllocationModel } from './model.ts';
import { useModel } from '../hooks.ts';

// "Allocate rooms and times" (#exam-allocation): search options, Generate and Fit all, and the
// preview to apply, or else the exams that cannot fit and ways to fit them. Model:
// examAllocationModel (exams.js).
export default function ExamAllocationPage() {
  const v = useModel(allocationModel, []);
  const e = exams;
  return (
    <div>
      <PageHeading title="Allocate rooms and times" description="Generate and review proposed placements for midterms and finals." />
      <p className="backend-solver-link">
        <a href="#semesters">{t('Open PostgreSQL scheduling runs, 83 historical semesters, and workbook imports →')}</a>
      </p>
      <a className="back" href="#exams">
        ← {t('Exam list and windows')}
      </a>
      <section className="panel">
        <div className="section-heading">
          <h2>{t('Allocation review')}</h2>
          <span>
            {v.unassigned} {t('awaiting allocation')}
          </span>
        </div>
        <div className="panel-content">
          <p>{t('The search fills unassigned exams using room capacity, room and invigilator availability, and conflicts with other exams.')}</p>
          {v.unassigned > 0 && !v.windows && <p>{t('Add allowed exam windows on the Exams page before generating allocations.')}</p>}
          <label className="weekend-switch">
            <input type="checkbox" id="exam-avoid-classes" checked={v.avoidTeaching} onChange={(event) => e.setOption('avoidTeaching', event.target.checked)} />{' '}
            {t('Avoid clashes with weekly classes')}
          </label>
          <details className="relax-details">
            <summary>{t('Exam multi-room & constraint relaxations (to fit all exams)')}</summary>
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
              {t(v.shared ? 'Generate shared exam allocation (HiGHS)' : 'Generate allocations')}
            </button>
            <button type="button" id="fit-all-exams-btn" disabled={!v.canFitAll || v.readOnly} onClick={() => e.fitAll()}>
              {t(v.shared ? 'Fit all shared exams (relax constraints)' : 'Fit all exams (split rooms or relax constraints)')}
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
        {t('Allocation preview')}
      </h3>
      <p>
        {placements.length} {t('proposed')} · {unallocated.length} {t('awaiting allocation')}
      </p>
      {relaxLabels.length > 0 && (
        <div className="notice">
          <strong>
            {t('Best exam scenario — hypothetical relaxation / multi-room preview')} ({relaxLabels.length} {t('option(s)')}):
          </strong>
          <ul>
            {relaxLabels.map((label) => (
              <li key={label}>{t(label)}</li>
            ))}
          </ul>
          {constraintChanges.length > 0 && (
            <div className="table-wrap">
              <table className="exam-constraint-changes">
                <thead>
                  <tr>
                    <th>{t('Rule / capacity option')}</th>
                    <th>{t('Change')}</th>
                    <th>{t('Scope')}</th>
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
                <th scope="col">{t('Exam')}</th>
                <th scope="col">{t('Date')}</th>
                <th scope="col">{t('Time')}</th>
                <th scope="col">{t('Classroom')}</th>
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
          <h4>{t('Awaiting allocation')}</h4>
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
            {t('Apply allocations')}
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
        {t('Unallocated or conflicting exams & ways to fit')} ({rows.length})
      </h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('Exam')}</th>
              <th>{t('Problem')}</th>
              <th>{t('Possible way to fit')}</th>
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
