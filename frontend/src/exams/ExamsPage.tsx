import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import RecordTable from '../RecordTable.tsx';
import { PageHeading } from '../ui.tsx';
import { exams, listModel, type ListModel } from './model.ts';
import { useMemo } from 'react';
import { useModel, useTables } from '../hooks.ts';
import { recordTableModel } from '../core/workspace.ts';
import { examListModel } from '../core/exams.ts';

// The exam list (#exams): every exam with its checks, the allowed exam windows, and the proctor
// coverage board. Models: examListModel, recordTableModel and proctorBoardModel (exams.ts,
// workspace.ts). Rooms and times are allocated on #exam-allocation.
export default function ExamsPage() {
  const list = useModel(listModel, []);
  const e = exams;
  // Each table's search and column order, kept while the page is open.
  const [tables, setQuery, sortColumn] = useTables();
  const tableModels = useModel(() => {
    const table = (key: string) => ({ query: '', sort: '', ...tables[key] });
    const [examsTable, windows] = [table('exams'), table('examWindows')];
    return {
      exams: { ...examListModel(examsTable.query, examsTable.sort), ...examsTable },
      windows: { ...recordTableModel('examWindows', windows), ...windows },
    };
  }, [tables]);
  const v = useMemo(() => ({ ...list, ...tableModels }), [list, tableModels]);
  return (
    <div>
      <PageHeading title="Exam scheduling" description="Manage midterms, finals, and the windows when they can be scheduled." />
      <section className="panel">
        <div className="section-heading">
          <h2>{t('Exams')}</h2>
          <span>
            {v.exams.unassigned} {t('awaiting allocation')}
          </span>
        </div>
        <div className="panel-content">
          <RecordTable
            view={v}
            table={v.exams}
            readOnly={v.readOnly}
            onQuery={(value) => setQuery('exams', value)}
            onSort={(column) => sortColumn('exams', column)}
            extra={[
              {
                label: 'Exam checks',
                render: (row) =>
                  row.findings.length ? (
                    <ul className="exam-findings">
                      {row.findings.map((finding, i) => (
                        <li key={i}>{finding}</li>
                      ))}
                    </ul>
                  ) : (
                    t(row.assigned ? 'No findings' : 'Awaiting allocation')
                  ),
              },
            ]}
            tools={
              <button type="button" id="download-exam-allocations" onClick={() => e.downloadCsv()}>
                {t('Download exam allocations (CSV)')}
              </button>
            }
          />
        </div>
      </section>
      <section className="panel">
        <div className="section-heading">
          <h2>{t('Allowed exam windows')}</h2>
          <a href="#exam-allocation">{t('Allocate rooms and times →')}</a>
        </div>
        <div className="panel-content">
          <p>
            {t('Add a date and time window for each midterm or final exam period. The search tries starts every 15 minutes from the beginning of each window.')}
          </p>
          <button type="button" id="fall-final-periods" disabled={v.readOnly} onClick={() => e.addFallFinalPeriods()}>
            {t('Add Fall 2026 final periods')}
          </button>
          <RecordTable view={v} table={v.windows} readOnly={v.readOnly} onQuery={(value) => setQuery('examWindows', value)} onSort={(column) => sortColumn('examWindows', column)} />
        </div>
      </section>
      <ProctorBoard v={v} board={v.board} />
    </div>
  );
}

type Page = ListModel & { readOnly: boolean };
type Board = ListModel['board'];

function ProctorBoard({ v, board }: { v: Page; board: Board }) {
  const e = exams;
  const date = useField(v, board.date, (el) => e.setBoard('date', el.value));
  const role = useField(v, board.roleFilter, (el) => e.setBoard('roleFilter', el.value));
  return (
    <section className="panel" id="proctor-coverage-board">
      <div className="section-heading">
        <div>
          <span className="eyebrow">{t('PROCTORING & READINESS')}</span>
          <h2>{t('Exam proctor coverage & readiness board')}</h2>
        </div>
        <span className="tag" id="daily-limit-coverage-badge">
          {t('Daily-limit student cohort data:')} {board.cohortCovered}/{board.exams} {t('exams')} ({board.cohortPct}%)
          {board.sharedPairs ? ` · ${board.sharedPairs} ${t('shared-enrollment pairs')}` : ''}
        </span>
      </div>
      <div className="panel-content">
        <div className="stats">
          <div className="stat">
            <span>{t('Room bookings covered')}</span>
            <strong>
              {board.covered} / {board.bookings}
            </strong>
            <small>
              {board.uncovered} {t('room sitting(s) need a proctor')}
            </small>
          </div>
          <div className="stat">
            <span>{t('Staff proctoring load')}</span>
            <strong>
              {board.activeStaff} {t('active')}
            </strong>
            <small>
              {board.proctorHours} {t('proctor-hrs')} · max {board.maxDuties} {t('sitting(s)/person')}
            </small>
          </div>
          <div className="stat">
            <span>{t('2-exams/day cohort coverage')}</span>
            <strong>{board.cohortPct}%</strong>
            <small>{t(board.cohortCovered === board.exams && board.exams ? 'All exams carry student/cohort IDs' : 'Supply confirmedGroups for full individual student checks')}</small>
          </div>
        </div>
        {board.bookings ? (
          <>
            <div className="toolbar">
              <label className="weekend-switch">
                <input type="checkbox" id="proctor-uncovered-only" checked={board.uncoveredOnly} onChange={(event) => e.setBoard('uncoveredOnly', event.target.checked)} />{' '}
                {t('Uncovered room bookings only')} ({board.uncovered})
              </label>
              <label>
                {t('Date')}{' '}
                <select id="proctor-date-filter" ref={date}>
                  <option value="">
                    {t('All dates')} ({board.dates.length})
                  </option>
                  {board.dates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('Staff pool')}{' '}
                <select id="proctor-role-filter" ref={role}>
                  <option value="">{t('All teaching staff')}</option>
                  <option value="assistants">{t('Assistants (TA / LA) only')}</option>
                  <option value="instructors">{t('Instructors only')}</option>
                </select>
              </label>
              <button type="button" className="primary" id="auto-assign-proctors" disabled={!board.uncovered || v.readOnly} onClick={() => e.autoAssign()}>
                {t('Auto-assign uncovered proctors')}
              </button>
            </div>
            {board.rows.length ? (
              <>
                <p className="muted">
                  {t('Showing')} {board.rows.length} {t('of')} {board.matching}{' '}
                  {t(
                    'matching room sitting(s). Staff options are filtered by availability, class schedule, and overlapping exam duties, ordered from lowest to highest proctoring load.',
                  )}
                </p>
                <div className="table-wrap">
                  <table id="proctor-bookings-table">
                    <thead>
                      <tr>
                        <th>{t('Exam')}</th>
                        <th>{t('Date & time')}</th>
                        <th>{t('Room & seats')}</th>
                        <th>{t('Assign proctor (conflict-free first)')}</th>
                        <th>{t('Free staff')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {board.rows.map((row) => (
                        <BookingRow v={v} row={row} key={row.key} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p>{t('All room bookings in this filter have assigned proctors.')}</p>
            )}
          </>
        ) : (
          <p>{t('Allocate exam rooms and times first to assign room proctors here.')}</p>
        )}
      </div>
    </section>
  );
}

function BookingRow({ v, row }: { v: Page; row: Board['rows'][number] }) {
  const proctor = useField(v, row.assigned, (el) => exams.setProctor(row.examIndex, row.room, el.value));
  return (
    <tr>
      <td>
        <strong>{row.course}</strong> · {row.type}
      </td>
      <td>
        {row.date} · {row.start}–{row.end}
      </td>
      <td>
        <strong>{row.room}</strong> ({row.seated}/{row.seats} {t('seats')} · {t(row.primary ? 'primary' : 'split')})
      </td>
      <td>
        <select data-proctor-booking={row.examIndex} data-proctor-room={row.room} aria-label={`${t('Proctor for')} ${row.course} ${t('in')} ${row.room}`} ref={proctor} disabled={v.readOnly}>
          <option value="">{t('Unassigned')}</option>
          {row.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </td>
      <td>
        {row.free} {t('available')}
      </td>
    </tr>
  );
}
