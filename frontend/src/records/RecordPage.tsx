import { t } from '../i18n.ts';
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
        <PageHeading title="Record not found" description="Return to the list to select another record." />
      </div>
    );
  const back = (
    <a className="back" href={'#' + v.key}>
      ← {t('Back to')} {t(v.listTitle)}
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
            {t('In this semester’s schedule:')} {t(v.enabled ? 'On' : 'Off')}.
          </strong>{' '}
          {t(v.enabled ? 'This course’s sections and labs contribute to the plan.' : 'This course is excluded from scheduled views and checks. Its sections, labs, and assignments are kept.')}{' '}
          {t('Change “In this semester’s schedule” below and Save changes to update it.')}
        </p>
        <ChildPanel v={v} table={v.children.sections} addLabel="+ Add section" />
        <ChildPanel v={v} table={v.children.labs} addLabel="+ Add lab or recitation" />
        <DetailsForm v={v}>
          <p className="notice">
            <strong>{t('Faculty intake.')}</strong>{' '}
            {t('Faculties specify candidate weekly hour distributions')} (<em>{t('Dist. of hours')}</em>, {t('e.g., 2+2, 3+1), section counts, capacities, double-coded courses, corequisites, and technical room requirements')} (<em>{t('Class reqs')}</em>). {t('Enrollment distributions by term and department inform cohort checks.')}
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
        {t(staff ? 'Open weekly teaching schedule →' : 'Open classroom timetable →')}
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
              {t('Save details')}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="panel" open>
      <summary>{t(title)}</summary>
      <div className="panel-content">{children}</div>
    </details>
  );
}

function ChildPanel({ v, table, addLabel }: { v: Page<CoursePage>; table: RecordTableView; addLabel?: string }) {
  return (
    <Panel title={table.title}>
      <RecordTable view={v} table={table} readOnly={v.readOnly} addLabel={addLabel} onQuery={(value) => v.setQuery(table.key, value)} onSort={(column) => v.sortColumn(table.key, column)} />
    </Panel>
  );
}

// Each cell cycles through Available, Preferred and Unavailable.
function Availability({ v }: { v: Page<StaffPage | RoomPage> }) {
  return (
    <Panel title="Availability Calendar">
      <p className="muted">{t('Click a cell to cycle through Available, Preferred, and Unavailable.')}</p>
      <div className="table-wrap">
        <table className="calendar">
          <thead>
            <tr>
              <th>{t('Time block')}</th>
              {v.availability[0].cells.map((c) => (
                <th key={c.day}>{t(c.day)}</th>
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
                      aria-label={`${t(c.day)} ${row.label} ${t(c.state)}`}
                      disabled={v.readOnly}
                      onClick={() => {
                        cycleAvailability(v.key, v.index, c.slot);
                        render();
                      }}
                    >
                      {t(c.state)}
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
    <Panel title="All teaching assignments">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('Class')}</th>
              <th>{t('Assignment role')}</th>
              <th>{t('Day / time')}</th>
              <th>{t('Classroom')}</th>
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
                <td>{t(a.role)}</td>
                <td>{a.time === 'Not scheduled' ? t(a.time) : a.time}</td>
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
    <Panel title="Classroom Assignments">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('Section')}</th>
              <th>{t('Instructor')}</th>
              <th>{t('Classroom')}</th>
              <th>{t('Demand')}</th>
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
      {!v.assignments.length && <p>{t('No sections assigned.')}</p>}
    </Panel>
  );
}

// Constraints that name this person; each opens in the record dialog.
function LinkedConstraints({ v }: { v: Page<StaffPage> }) {
  return (
    <Panel title="Linked constraints">
      {v.constraints.length ? (
        <ul>
          {v.constraints.map((c) => (
            <li key={c.key + c.index}>
              <button type="button" className="text-link" data-action="edit" data-key={c.key} data-index={c.index} disabled={v.readOnly}>
                {c.name}
              </button>{' '}
              · {t(c.hard ? 'Hard' : 'Soft')}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {t('No constraints linked. Add this person to a constraint under')}{' '}
          <a className="text-link" href="#rules">
            {t('Rules')}
          </a>
          .
        </p>
      )}
    </Panel>
  );
}
