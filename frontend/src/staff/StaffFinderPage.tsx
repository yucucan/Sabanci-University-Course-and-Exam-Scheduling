import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import { StaffFilters, StaffNav, UnscheduledNotice } from './common.tsx';
import { useMemo } from 'react';
import { useModel } from '../hooks.ts';
import { baseKey, finderBase, finderModel, type FinderView } from './model.ts';
import { people, useStaffView } from './view.ts';

// The staff finder (#instructors): who is free, teaching or unavailable for the whole of a time
// window. Model: staffFinderModel (staff.js). Add, Edit and Delete use the workspace's record
// dialogs (the [data-action] handler in app.js).
const STATUSES = [
  ['free', 'Free'],
  ['busy', 'Teaching'],
  ['blocked', 'Unavailable'],
  ['conflict', 'Schedule conflict'],
];

export default function StaffFinderPage() {
  const view = useStaffView();
  const key = baseKey(view);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const base = useModel(() => finderBase(view), [key]);
  const v = useMemo(() => finderModel(view, base), [view, base]);
  return (
    <div>
      <PageHeading title="Teaching staff" description="Find instructors, teaching assistants, and learning assistants, or open their weekly schedules." />
      <StaffNav active="instructors" readOnly={v.readOnly} />
      <ViewControls view={v} active={v.active} onClear={() => people.clearFinder()} sorts={v.sorts} sort={v.sort} onSort={(value) => people.setSort(value)}>
        <TimeWindow v={v} />
        <StaffFilters view={v} scope={v.scope} />
        <Search v={v} />
      </ViewControls>
      {v.valid ? (
        <div className="stats occupancy-stats">
          <Stat label={t('Matching staff')} value={v.matching} note={t('Within the selected roles and departments')} />
          <Stat label={t('Free staff')} value={v.free} note={t('Available for the whole requested interval')} />
          <Stat label={t('Teaching')} value={v.teaching} note={t('At least one assigned class overlaps')} />
          <Stat label={t('Unavailable')} value={v.blocked} note={t('Restricted by personal availability')} />
        </div>
      ) : (
        <div className="notice" role="alert">
          {t('Choose a day and an end time later than the start time.')}
        </div>
      )}
      <UnscheduledNotice count={v.unscheduled} />
      {v.noAssistants && (
        <div className="notice">{t('Add a staff member with the Teaching Assistant or Learning Assistant role to assign assistants to sessions.')}</div>
      )}
      <Results v={v} />
    </div>
  );
}

function TimeWindow({ v }: { v: FinderView }) {
  const day = useField(v, v.day, (el) => people.setWindow('day', el.value));
  const start = useField(v, v.start, (el) => people.setWindow('start', el.value));
  const end = useField(v, v.end, (el) => people.setWindow('end', el.value));
  const status = useField(v, v.status, (el) => people.setWindow('status', el.value));
  return (
    <section className="panel time-picker">
      <div className="panel-content">
        <div className="section-kicker">{t('CHECK STAFF AVAILABILITY')}</div>
        <div className="filter-bar">
          <label>
            {t('Day')}
            <select id="staff-day" ref={day}>
              <option value="">{t('All days')}</option>
              {v.days.map((d) => (
                <option key={d.value} value={d.value}>
                  {t(d.label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('From')}
            <input id="staff-start" type="time" ref={start} />
          </label>
          <label>
            {t('Until')}
            <input id="staff-end" type="time" ref={end} />
          </label>
          <label>
            {t('Status')}
            <select id="staff-status" ref={status}>
              <option value="">{t('All statuses')}</option>
              {STATUSES.map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
          <button id="staff-show-heatmap" type="button" onClick={() => people.showInWeek()}>
            {t('Show in weekly view')}
          </button>
        </div>
        <small>{t('Free means no assigned class or unavailability overlaps the full interval. Includes lead, TA, and LA assignments.')}</small>
      </div>
    </section>
  );
}

function Search({ v }: { v: FinderView }) {
  const search = useField(v, v.query, (el) => people.setQuery(el.value), 'input');
  return (
    <label className="room-search">
      {t('Search teaching staff')}
      <input id="staff-search" type="search" placeholder={t('Name, email, role, or department')} ref={search} />
    </label>
  );
}

function Results({ v }: { v: FinderView }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('Teaching team')}</h2>
        <span id="staff-count">
          {v.rows.length} {t('people shown')}
        </span>
      </div>
      <div className="panel-content">
        <div className="table-wrap">
          <table className="staff-results">
            <thead>
              <tr>
                <th scope="col">{t('Staff member')}</th>
                <th scope="col">{t('Role / department')}</th>
                <th scope="col">{t('Status')}</th>
                <th scope="col">
                  {t('Teaching hours')} · {t(v.day ? 'selected day' : 'weekly')}
                </th>
                <th scope="col">{t('Classes in this interval')}</th>
                <th scope="col">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr className="staff-result" key={r.email}>
                  <td>
                    <a className="room-name" href={r.href}>
                      <strong>{r.name} ↗</strong>
                      <span>{r.email}</span>
                    </a>
                  </td>
                  <td>
                    <strong>{t(r.role)}</strong>
                    <small>
                      {r.department} · {r.faculty}
                    </small>
                  </td>
                  <td>
                    <span className={'room-status ' + r.style}>{t(r.label)}</span>
                  </td>
                  <td>
                    {r.hours} {t('hours')}
                    <small>
                      {r.min}–{r.max} {t('hours/day target')}
                      {r.aboveMax ? ' · ' + t('Above maximum') : ''}
                    </small>
                  </td>
                  <td>
                    {r.sessions.map((s) => (
                      <a className="class-link" href={'#courses/edit/' + s.courseIndex} key={s.key}>
                        {s.name}
                        <small>
                          {t(s.day)} · {s.start}–{s.end} · {s.classroom} · {t(s.assignment)}
                        </small>
                      </a>
                    ))}
                    {!r.sessions.length && <span className="muted">{t('No assigned class in this interval')}</span>}
                  </td>
                  <td>
                    <div className="actions">
                      <a className="tag" href={r.href}>
                        {t('Schedule')}
                      </a>
                      <a className="tag" href={'#instructors/edit/' + r.index}>
                        {t('Details')}
                      </a>
                      <button type="button" data-action="edit" data-key="instructors" data-index={r.index} disabled={v.readOnly}>
                        {t('Edit')}
                      </button>
                      <button type="button" className="danger" data-action="delete" data-key="instructors" data-index={r.index} disabled={v.readOnly}>
                        {t('Delete')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!v.rows.length && (
          <p id="staff-empty" className="empty">
            {t(v.valid ? 'No staff match these filters. Try another role, department, or time.' : 'Select a valid day and time window.')}
          </p>
        )}
      </div>
    </section>
  );
}
