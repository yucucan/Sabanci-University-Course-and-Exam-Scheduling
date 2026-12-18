import { t, tDay, tRole, type MessageKey, tAvailability } from '../i18n.ts';
import RecordFields from '../RecordFields.tsx';
import RecordTable from '../RecordTable.tsx';
import { PageHeading } from '../ui.tsx';
import { useMemo, type ReactNode } from 'react';
import type { RecordTableView } from '../RecordTable.tsx';
import type { CoursePage, RoomPage, StaffPage } from '../core/record-models.ts';
import { sharedViewer, useModel, useTables } from '../hooks.ts';
import { render } from '../core/app.ts';
import { cycleAvailability, recordPageModel } from '../core/records.ts';
import { currentRoute } from '../core/proposal.ts';

// A record page: a course (#courses/edit/N) with its sections, labs and term distributions, or a
// staff member or classroom (#instructors/edit/N, #classrooms/edit/N) with their weekly
// availability and assignments. Model: recordPageModel (records.ts). The page is drawn afresh for
// each record (App.tsx), so a course's lists start unfiltered.

/** The page's model, with whether it is read-only and the handlers of a course's lists. */
type Page<M> = M & { readOnly: boolean; setQuery: (key: string, query: string) => void; sortColumn: (key: string, column: string) => void };
export default function RecordPage() {
  const [key, , index] = currentRoute().split('/');
  const [tables, setQuery, sortColumn] = useTables();
  const model = useModel(() => recordPageModel(key, Number(index), tables), [key, index, tables]);
  const readOnly = sharedViewer();
  const v = useMemo(() => ({ ...model, readOnly, setQuery, sortColumn }), [model, readOnly]);
  if (v.missing)
    return (
      <div>
        <PageHeading title='records.recordNotFound' description='records.returnToTheListTo' />
      </div>
    );
  const back = (
    <a className="back" href={'#' + v.key}>
      ← {t('records.backTo')} {t(v.listTitle)}
    </a>
  );
  const heading = (
    <div className="page-heading">
      <div>
        <h1>{v.title}</h1>
        <p>{t(v.description)}</p>
      </div>
    </div>
  );
  if (v.key === 'courses')
    return (
      <div>
        {back}
        {heading}
        <p className="course-schedule-hint">
          <strong>
            {t('records.inThisSemestersSchedule')} {v.enabled ? t('common.on') : t('common.off')}.
          </strong>{' '}
          {v.enabled ? t('records.thisCoursesSectionsAndLabs') : t('records.thisCourseIsExcludedFrom')}{' '}
          {t('records.changeInThisSemestersSchedule')}
        </p>
        <ChildPanel v={v} table={v.children.sections} addLabel='records.addSection' />
        <ChildPanel v={v} table={v.children.labs} addLabel='records.addLabOrRecitation' />
        <DetailsForm v={v}>
          <p className="notice">
            <strong>{t('records.facultyIntake')}</strong>{' '}
            {t('records.facultiesSpecifyCandidateWeeklyHour')} (<em>{t('records.distOfHours')}</em>, {t('records.eG223')} (<em>{t('records.classReqs')}</em>). {t('records.enrollmentDistributionsByTermAnd')}
          </p>
        </DetailsForm>
        <ChildPanel v={v} table={v.children.distributions} />
      </div>
    );
  const staff = v.key === 'instructors';
  return (
    <div>
      {back}
      {heading}
      <a className="button primary room-detail-timetable" href={v.href}>
        {staff ? t('records.openWeeklyTeachingSchedule') : t('records.openClassroomTimetable')}
      </a>
      <DetailsForm v={v} />
      <Availability v={v} />
      {staff ? <StaffAssignments v={v} /> : <RoomAssignments v={v} />}
      {staff && <LinkedConstraints v={v} />}
    </div>
  );
}

// The record's own fields, saved by the workspace's submit handler (app.ts). Saving or Undo changes
// `version`, which draws the form again with the saved values.
function DetailsForm({ v, children }: { v: Page<CoursePage | StaffPage | RoomPage>; children?: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-content">
        <form id="detail-form" data-key={v.key} data-index={v.index} key={v.version}>
          {children}
          <div className="form-grid">
            <RecordFields fields={v.fields} />
          </div>
          <div className="dialog-actions">
            <button className="primary" disabled={v.readOnly}>
              {t('records.saveDetails')}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function Panel({ title, children }: { title: MessageKey; children: ReactNode }) {
  return (
    <details className="panel" open>
      <summary>{t(title)}</summary>
      <div className="panel-content">{children}</div>
    </details>
  );
}

function ChildPanel({ v, table, addLabel }: { v: Page<CoursePage>; table: RecordTableView; addLabel?: MessageKey }) {
  return (
    <Panel title={table.title}>
      <RecordTable view={v} table={table} readOnly={v.readOnly} addLabel={addLabel} onQuery={(value) => v.setQuery(table.key, value)} onSort={(column) => v.sortColumn(table.key, column)} />
    </Panel>
  );
}

// Each cell cycles through Available, Preferred and Unavailable.
function Availability({ v }: { v: Page<StaffPage | RoomPage> }) {
  return (
    <Panel title='records.availabilityCalendar'>
      <p className="muted">{t('records.clickACellToCycle')}</p>
      <div className="table-wrap">
        <table className="calendar">
          <thead>
            <tr>
              <th>{t('common.timeBlock')}</th>
              {v.availability[0].cells.map((c) => (
                <th key={c.day}>{tDay(c.day)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {v.availability.map((row) => (
              <tr key={row.label}>
                <th>{row.label}</th>
                {row.cells.map((c) => (
                  <td key={c.slot}>
                    <button
                      type="button"
                      className={c.state.toLowerCase()}
                      data-slot={c.slot}
                      aria-label={`${tDay(c.day)} ${row.label} ${tAvailability(c.state)}`}
                      disabled={v.readOnly}
                      onClick={() => {
                        cycleAvailability(v.key, v.index, c.slot);
                        render();
                      }}
                    >
                      {tAvailability(c.state)}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function StaffAssignments({ v }: { v: Page<StaffPage> }) {
  return (
    <Panel title='records.allTeachingAssignments'>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('common.class')}</th>
              <th>{t('records.assignmentRole')}</th>
              <th>{t('common.dayTime')}</th>
              <th>{t('common.classroom')}</th>
            </tr>
          </thead>
          <tbody>
            {v.assignments.map((a, i) => (
              <tr key={i}>
                <td>
                  <a className="text-link" href={'#courses/edit/' + a.courseIndex}>
                    {a.name}
                  </a>
                </td>
                <td>{tRole(a.role)}</td>
                <td>{a.time === 'Not scheduled' ? t('records.notScheduled') : a.time}</td>
                <td>{a.classroom}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function RoomAssignments({ v }: { v: Page<RoomPage> }) {
  return (
    <Panel title='records.classroomAssignments'>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('records.section')}</th>
              <th>{t('common.instructor')}</th>
              <th>{t('common.classroom')}</th>
              <th>{t('records.demand')}</th>
            </tr>
          </thead>
          <tbody>
            {v.assignments.map((a, i) => (
              <tr key={i}>
                <td>{a.name}</td>
                <td>{a.instructor}</td>
                <td>{a.classroom}</td>
                <td>{a.demand}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!v.assignments.length && <p>{t('records.noSectionsAssigned')}</p>}
    </Panel>
  );
}

// Constraints that name this person; each opens in the record dialog.
function LinkedConstraints({ v }: { v: Page<StaffPage> }) {
  return (
    <Panel title='records.linkedConstraints'>
      {v.constraints.length ? (
        <ul>
          {v.constraints.map((c) => (
            <li key={c.key + c.index}>
              <button type="button" className="text-link" data-action="edit" data-key={c.key} data-index={c.index} disabled={v.readOnly}>
                {c.name}
              </button>{' '}
              · {c.hard ? t('common.hard') : t('common.soft')}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {t('records.noConstraintsLinkedAddThis')}{' '}
          <a className="text-link" href="#rules">
            {t('records.rules')}
          </a>
          .
        </p>
      )}
    </Panel>
  );
}
