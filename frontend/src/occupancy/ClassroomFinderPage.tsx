import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import ScopeFilters from './ScopeFilters.tsx';
import { useModel } from '../hooks.ts';
import { finderModel, type FinderView } from './model.ts';
import { rooms, useRoomView } from './view.ts';

// The classroom finder (#classrooms): rooms in scope that are free, occupied or unavailable for the
// whole of a time window. Model: classroomFinderModel (occupancy.js). Add, Edit and Delete use the
// workspace's record dialogs (the [data-action] handler in app.js).
const STATUSES = [
  ['free', 'Free rooms'],
  ['occupied', 'Occupied rooms'],
  ['blocked', 'Unavailable rooms'],
];

export default function ClassroomFinderPage() {
  const view = useRoomView('finder');
  const v = useModel(() => finderModel(view), [view]);
  return (
    <div>
      <PageHeading title="Classrooms" description="Choose a day and time to see which rooms are occupied, free, or unavailable." />
      <div className="view-switch">
        <a className="selected" href="#classrooms" aria-current="page">
          {t('Find a classroom')}
        </a>
        <a href="#occupancy">{t('Weekly occupancy')}</a>
        <button type="button" className="primary" data-action="add" data-key="classrooms" disabled={v.readOnly}>
          + {t('Add classroom')}
        </button>
      </div>
      <ViewControls view={v} active={v.active} onClear={() => rooms.clearFinder()} sorts={v.sorts} sort={v.sort} onSort={(value) => rooms.setFinderSort(value)}>
        <TimeWindow v={v} />
        <ScopeFilters view={v} scope={v.scope} onClear={() => rooms.clearFinder()} />
        <Search v={v} />
      </ViewControls>
      {v.valid ? (
        <div className="stats occupancy-stats">
          <Stat label={t('Matching rooms')} value={v.matching} note={`${v.start}–${v.end} · ${v.day ? t(v.days.find((d) => d.value === v.day)?.label || v.day) : t('All days')}`} />
          <Stat label={t('Free rooms')} value={v.free} note={t('Available for the entire selected interval')} />
          <Stat label={t('Occupied rooms')} value={v.occupied} note={t('At least one scheduled class overlaps')} />
          <Stat label={t('Unavailable rooms')} value={v.blocked} note={t('Restricted by room availability')} />
        </div>
      ) : (
        <div className="notice" role="alert">
          {t('Choose a day and an end time later than the start time.')}
        </div>
      )}
      {v.unscheduled > 0 && (
        <div className="notice">
          {v.unscheduled} {t('session(s) have no day/time and are excluded from occupancy.')}{' '}
          <a href="#timetable">{t('Review unassigned sessions →')}</a>
        </div>
      )}
      <Results v={v} />
    </div>
  );
}

function TimeWindow({ v }: { v: FinderView }) {
  const day = useField(v, v.day, (el) => rooms.setWindow('day', el.value));
  const start = useField(v, v.start, (el) => rooms.setWindow('start', el.value));
  const end = useField(v, v.end, (el) => rooms.setWindow('end', el.value));
  const status = useField(v, v.status, (el) => rooms.setWindow('status', el.value));
  return (
    <section className="panel time-picker">
      <div className="panel-content">
        <div className="section-kicker">{t('CHECK A TIME WINDOW')}</div>
        <div className="filter-bar">
          <label>
            {t('Day')}
            <select id="finder-day" ref={day}>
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
            <input id="finder-start" type="time" required ref={start} />
          </label>
          <label>
            {t('Until')}
            <input id="finder-end" type="time" required ref={end} />
          </label>
          <label>
            {t('Room status')}
            <select id="finder-status" ref={status}>
              <option value="">{t('All statuses')}</option>
              {STATUSES.map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
          <button id="show-finder-heatmap" type="button" onClick={() => rooms.showInHeatmap()}>
            {t('Show this slot in heatmap')}
          </button>
        </div>
        <small>{t('Free means no class or availability restriction overlaps any part of this interval. Unassigned sessions are excluded.')}</small>
      </div>
    </section>
  );
}

function Search({ v }: { v: FinderView }) {
  const search = useField(v, v.query, (el) => rooms.setQuery(el.value), 'input');
  return (
    <label className="room-search">
      {t('Search rooms')}
      <input id="finder-search" type="search" placeholder={t('Code, name, building, or type')} ref={search} />
    </label>
  );
}

function Results({ v }: { v: FinderView }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('Room availability')}</h2>
        <span id="finder-count">
          {v.rows.length} {t('rooms shown')}
        </span>
      </div>
      <div className="panel-content">
        <div className="table-wrap">
          <table className="room-results">
            <thead>
              <tr>
                <th scope="col">{t('Classroom')}</th>
                <th scope="col">{t('Type / location')}</th>
                <th scope="col">{t('Status')}</th>
                <th scope="col">{t('Seat fill')}</th>
                <th scope="col">{t('Scheduled classes')}</th>
                <th scope="col">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr className={'room-result ' + r.style} key={r.code}>
                  <td>
                    <a className="room-name" href={r.href}>
                      <strong>{r.code} ↗</strong>
                      <span>{r.name}</span>
                    </a>
                  </td>
                  <td>
                    <span>{t(r.type)}</span>
                    <small>{r.building}</small>
                  </td>
                  <td>
                    <span className={'room-status ' + r.style}>{t(r.label)}</span>
                  </td>
                  <td>
                    <strong>{r.occupied ? r.seatFill + '%' : '—'}</strong>
                    <small>
                      {r.peakDemand} / {r.capacity} {t('seats')}
                      {r.over ? ' · ' + t('Over capacity') : ''}
                    </small>
                  </td>
                  <td>
                    {r.sessions.map((s) => (
                      <a className="class-link" href={'#courses/edit/' + s.courseIndex} key={s.key}>
                        {s.name}
                        <small>
                          {t(s.day)} · {s.start}–{s.end}
                        </small>
                      </a>
                    ))}
                    {!r.sessions.length && <span className="muted">{t(r.blocked ? 'Availability restriction' : 'No class in this interval')}</span>}
                  </td>
                  <td>
                    <div className="actions">
                      <a className="tag" href={r.href}>
                        {t('Timetable')}
                      </a>
                      <a className="tag" href={'#classrooms/edit/' + r.index}>
                        {t('Details')}
                      </a>
                      <button type="button" data-action="edit" data-key="classrooms" data-index={r.index} disabled={v.readOnly}>
                        {t('Edit')}
                      </button>
                      <button type="button" className="danger" data-action="delete" data-key="classrooms" data-index={r.index} disabled={v.readOnly}>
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
          <p id="finder-empty" className="empty">
            {t(v.valid ? 'No rooms match these filters. Try a different type, capacity, or time.' : 'Select a valid time window to check rooms.')}
          </p>
        )}
      </div>
    </section>
  );
}
