import { useField } from '../fields.ts';
import { t, tOption } from '../i18n.ts';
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
      <PageHeading title='common.examScheduling' description='common.manageMidtermsFinalsAndThe' />
      <section className="panel">
        <div className="section-heading">
          <h2>{t('exams.exams2')}</h2>
          <span>
            {v.exams.unassigned} {t('exams.awaitingAllocation')}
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
                label: 'common.examChecks',
                render: (row) =>
                  row.findings.length ? (
                    <ul className="exam-findings">
                      {row.findings.map((finding, i) => (
                        <li key={i}>{finding}</li>
                      ))}
                    </ul>
                  ) : (
                    (row.assigned ? t('exams.noFindings') : t('exams.awaitingAllocation2'))
                  ),
              },
            ]}
            tools={
              <button type="button" id="download-exam-allocations" onClick={() => e.downloadCsv()}>
                {t('exams.downloadExamAllocationsCsv')}
              </button>
            }
          />
        </div>
      </section>
      <section className="panel">
        <div className="section-heading">
          <h2>{t('exams.allowedExamWindows')}</h2>
          <a href="#exam-allocation">{t('exams.allocateRoomsAndTimes')}</a>
        </div>
        <div className="panel-content">
          <p>
            {t('exams.addADateAndTime')}
          </p>
          <button type="button" id="fall-final-periods" disabled={v.readOnly} onClick={() => e.addFallFinalPeriods()}>
            {t('exams.addFall2026FinalPeriods')}
          </button>
          <RecordTable view={v} table={v.windows} readOnly={v.readOnly} onQuery={(value) => setQuery('examWindows', value)} onSort={(column) => sortColumn('examWindows', column)} />
        </div>
      </section>
      <ProctorBoard v={v} board={v.board} />
      <GradingWorkloadPanel v={v} />
    </div>
  );
}

type Page = ListModel & { readOnly: boolean };
type Board = ListModel['board'];

function GradingWorkloadPanel({ v }: { v: Page }) {
  const e = exams;
  const deadline = useField(v, v.grading.deadline, (el) => {
    if (!e.setGradingRule('gradingDeadline', el.value)) el.value = v.grading.deadline;
  });
  const maxLoad = useField(v, v.grading.maxLoad, (el) => {
    if (!e.setGradingRule('maxGradingLoad', el.value)) el.value = String(v.grading.maxLoad);
  });
  return (
    <section className="panel" id="exam-grading-rule-panel">
      <div className="section-heading">
        <h2>{t('exams.gradingWorkloadRule')}</h2>
        <span className="tag" id="grading-violations-badge">
          {v.grading.violations.length} {t('exams.gradingViolations')}
        </span>
      </div>
      <div className="panel-content">
        <p className="muted">{t('exams.gradingWorkloadFormula')}</p>
        <div className="toolbar">
          <label>
            {t('exams.gradingDeadline')}{' '}
            <input type="date" id="exam-grading-deadline" ref={deadline} disabled={v.readOnly} />
          </label>
          <label>
            {t('exams.maxGradingLoad')}{' '}
            <input type="number" min="1" step="any" id="exam-max-grading-load" ref={maxLoad} disabled={v.readOnly} />
          </label>
        </div>
        {v.grading.violations.length > 0 && (
          <ul className="exam-findings" id="grading-violations-list">
            {v.grading.violations.map((item, i) => (
              <li key={`${item.label}-${i}`}>
                <strong>{item.label}</strong> — {item.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function ProctorBoard({ v, board }: { v: Page; board: Board }) {
  const e = exams;
  const date = useField(v, board.date, (el) => e.setBoard('date', el.value));
  const role = useField(v, board.roleFilter, (el) => e.setBoard('roleFilter', el.value));
  return (
    <section className="panel" id="proctor-coverage-board">
      <div className="section-heading">
        <h2>{t('exams.examProctorCoverageReadinessBoard')}</h2>
        <span className="tag" id="daily-limit-coverage-badge">
          {t('exams.dailyLimitStudentCohortData')} {board.cohortCovered}/{board.exams} {t('exams.exams')} ({board.cohortPct}%)
          {board.sharedPairs ? ` · ${board.sharedPairs} ${t('exams.sharedEnrollmentPairs')}` : ''}
        </span>
      </div>
      <div className="panel-content">
        <div className="stats">
          <div className="stat">
            <span>{t('exams.roomBookingsCovered')}</span>
            <strong>
              {board.covered} / {board.bookings}
            </strong>
            <small>
              {board.uncovered} {t('exams.roomSittingSNeedA')}
            </small>
          </div>
          <div className="stat">
            <span>{t('exams.staffProctoringLoad')}</span>
            <strong>
              {board.activeStaff} {t('common.active')}
            </strong>
            <small>
              {board.proctorHours} {t('exams.proctorHrs')} · max {board.maxDuties} {t('exams.sittingSPerson')}
            </small>
          </div>
          <div className="stat">
            <span>{t('exams.2ExamsDayCohortCoverage')}</span>
            <strong>{board.cohortPct}%</strong>
            <small>{board.cohortCovered === board.exams && board.exams ? t('exams.allExamsCarryStudentCohort') : t('exams.supplyConfirmedgroupsForFullIndividual')}</small>
          </div>
        </div>
        {board.bookings ? (
          <>
            <div className="toolbar">
              <label className="weekend-switch">
                <input type="checkbox" id="proctor-uncovered-only" checked={board.uncoveredOnly} onChange={(event) => e.setBoard('uncoveredOnly', event.target.checked)} />{' '}
                {t('exams.uncoveredRoomBookingsOnly')} ({board.uncovered})
              </label>
              <label>
                {t('exams.date')}{' '}
                <select id="proctor-date-filter" ref={date}>
                  <option value="">
                    {t('exams.allDates')} ({board.dates.length})
                  </option>
                  {board.dates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('exams.staffPool')}{' '}
                <select id="proctor-role-filter" ref={role}>
                  <option value="">{t('exams.allTeachingStaff')}</option>
                  <option value="assistants">{t('exams.assistantsTaLaOnly')}</option>
                  <option value="instructors">{t('exams.instructorsOnly')}</option>
                </select>
              </label>
              <button type="button" className="primary" id="auto-assign-proctors" disabled={!board.uncovered || v.readOnly} onClick={() => e.autoAssign()}>
                {t('exams.autoAssignUncoveredProctors')}
              </button>
            </div>
            {board.rows.length ? (
              <>
                <p className="muted">
                  {t('exams.showing')} {board.rows.length} {t('common.of')} {board.matching}{' '}
                  {t(
                    'exams.matchingRoomSittingSStaff',
                  )}
                </p>
                <div className="table-wrap">
                  <table id="proctor-bookings-table">
                    <thead>
                      <tr>
                        <th>{t('exams.exam')}</th>
                        <th>{t('exams.dateTime')}</th>
                        <th>{t('exams.roomSeats')}</th>
                        <th>{t('exams.assignProctorConflictFreeFirst')}</th>
                        <th>{t('common.freeStaff')}</th>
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
              <p>{t('exams.allRoomBookingsInThis')}</p>
            )}
          </>
        ) : (
          <p>{t('exams.allocateExamRoomsAndTimes')}</p>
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
        <strong>{row.course}</strong> · {tOption(row.type)}
      </td>
      <td>
        {row.date} · {row.start}–{row.end}
      </td>
      <td>
        <strong>{row.room}</strong> ({row.seated}/{row.seats} {t('common.seats')} · {row.primary ? t('exams.primary') : t('exams.split')})
      </td>
      <td>
        <select data-proctor-booking={row.examIndex} data-proctor-room={row.room} aria-label={`${t('exams.proctorFor')} ${row.course} ${t('exams.in')} ${row.room}`} ref={proctor} disabled={v.readOnly}>
          <option value="">{t('common.unassigned')}</option>
          {row.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </td>
      <td>
        {row.free} {t('exams.available')}
      </td>
    </tr>
  );
}
