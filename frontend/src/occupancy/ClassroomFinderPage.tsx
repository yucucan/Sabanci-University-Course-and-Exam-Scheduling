import { useField } from '../fields.ts';
import { t, tDay, type MessageKey } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import ScopeFilters from './ScopeFilters.tsx';
import { useModel } from '../hooks.ts';
import { finderModel, type FinderView } from './model.ts';
import { rooms, useRoomView } from './view.ts';

// The classroom finder (#classrooms): rooms in scope that are free, occupied or unavailable for the
// whole of a time window. Model: classroomFinderModel (occupancy.ts). Add, Edit and Delete use the
// workspace's record dialogs (the [data-action] handler in app.ts).
const STATUSES: [string, MessageKey][] = [
  ['free', 'occupancy.freeRooms'],
  ['occupied', 'occupancy.occupiedRooms'],
  ['blocked', 'occupancy.unavailableRooms'],
];

export default function ClassroomFinderPage() {
  const view = useRoomView('finder');
  const v = useModel(() => finderModel(view), [view]);
  return (
    <div>
      <PageHeading title='app.classrooms' description='occupancy.chooseADayAndTime' />
      <div className="view-switch">
        <a className="selected" href="#classrooms" aria-current="page">
          {t('occupancy.findAClassroom')}
        </a>
        <a href="#occupancy">{t('occupancy.weeklyOccupancy')}</a>
        <button type="button" className="primary" data-action="add" data-key="classrooms" disabled={v.readOnly}>
          + {t('occupancy.addClassroom')}
        </button>
      </div>
      <ViewControls view={v} active={v.active} onClear={() => rooms.clearFinder()} sorts={v.sorts} sort={v.sort} onSort={(value) => rooms.setFinderSort(value)}>
        <TimeWindow v={v} />
        <ScopeFilters view={v} scope={v.scope} onClear={() => rooms.clearFinder()} />
        <Search v={v} />
      </ViewControls>
      {v.valid ? (
        <div className="stats occupancy-stats">
          <Stat label={t('occupancy.matchingRooms')} value={v.matching} note={`${v.start}–${v.end} · ${v.day ? tDay(v.days.find((d) => d.value === v.day)?.label || v.day) : t('common.allDays')}`} />
          <Stat label={t('occupancy.freeRooms')} value={v.free} note={t('occupancy.availableForTheEntireSelected')} />
          <Stat label={t('occupancy.occupiedRooms')} value={v.occupied} note={t('occupancy.atLeastOneScheduledClass')} />
          <Stat label={t('occupancy.unavailableRooms')} value={v.blocked} note={t('occupancy.restrictedByRoomAvailability')} />
        </div>
      ) : (
        <div className="notice" role="alert">
          {t('common.chooseADayAndAn')}
        </div>
      )}
      {v.unscheduled > 0 && (
        <div className="notice">
          {v.unscheduled} {t('occupancy.sessionSHaveNoDay')}{' '}
          <a href="#timetable">{t('common.reviewUnassignedSessions')}</a>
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
        <div className="section-kicker">{t('occupancy.checkATimeWindow')}</div>
        <div className="filter-bar">
          <label>
            {t('common.day')}
            <select id="finder-day" ref={day}>
              <option value="">{t('common.allDays')}</option>
              {v.days.map((d) => (
                <option key={d.value} value={d.value}>
                  {tDay(d.label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('common.from')}
            <input id="finder-start" type="time" required ref={start} />
          </label>
          <label>
            {t('common.until')}
            <input id="finder-end" type="time" required ref={end} />
          </label>
          <label>
            {t('occupancy.roomStatus')}
            <select id="finder-status" ref={status}>
              <option value="">{t('common.allStatuses')}</option>
              {STATUSES.map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
          <button id="show-finder-heatmap" type="button" onClick={() => rooms.showInHeatmap()}>
            {t('occupancy.showThisSlotInHeatmap')}
          </button>
        </div>
        <small>{t('occupancy.freeMeansNoClassOr')}</small>
      </div>
    </section>
  );
}

function Search({ v }: { v: FinderView }) {
  const search = useField(v, v.query, (el) => rooms.setQuery(el.value), 'input');
  return (
    <label className="room-search">
      {t('occupancy.searchRooms')}
      <input id="finder-search" type="search" placeholder={t('occupancy.codeNameBuildingOrType')} ref={search} />
    </label>
  );
}

function Results({ v }: { v: FinderView }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('occupancy.roomAvailability')}</h2>
        <span id="finder-count">
          {v.rows.length} {t('occupancy.roomsShown')}
        </span>
      </div>
      <div className="panel-content">
        <div className="table-wrap">
          <table className="room-results">
            <thead>
              <tr>
                <th scope="col">{t('common.classroom')}</th>
                <th scope="col">{t('occupancy.typeLocation')}</th>
                <th scope="col">{t('common.status')}</th>
                <th scope="col">{t('occupancy.seatFill')}</th>
                <th scope="col">{t('occupancy.scheduledClasses')}</th>
                <th scope="col">{t('common.actions')}</th>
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
                    <span>{r.type}</span>
                    <small>{r.building}</small>
                  </td>
                  <td>
                    <span className={'room-status ' + r.style}>{t(r.label)}</span>
                  </td>
                  <td>
                    <strong>{r.occupied ? r.seatFill + '%' : '—'}</strong>
                    <small>
                      {r.peakDemand} / {r.capacity} {t('common.seats')}
                      {r.over ? ' · ' + t('occupancy.overCapacity') : ''}
                    </small>
                  </td>
                  <td>
                    {r.sessions.map((s) => (
                      <a className="class-link" href={'#courses/edit/' + s.courseIndex} key={s.key}>
                        {s.name}
                        <small>
                          {tDay(s.day)} · {s.start}–{s.end}
                        </small>
                      </a>
                    ))}
                    {!r.sessions.length && <span className="muted">{r.blocked ? t('occupancy.availabilityRestriction') : t('occupancy.noClassInThisInterval')}</span>}
                  </td>
                  <td>
                    <div className="actions">
                      <a className="tag" href={r.href}>
                        {t('occupancy.timetable')}
                      </a>
                      <a className="tag" href={'#classrooms/edit/' + r.index}>
                        {t('common.details')}
                      </a>
                      <button type="button" data-action="edit" data-key="classrooms" data-index={r.index} disabled={v.readOnly}>
                        {t('common.edit')}
                      </button>
                      <button type="button" className="danger" data-action="delete" data-key="classrooms" data-index={r.index} disabled={v.readOnly}>
                        {t('common.delete')}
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
            {v.valid ? t('occupancy.noRoomsMatchTheseFilters2') : t('occupancy.selectAValidTimeWindow')}
          </p>
        )}
      </div>
    </section>
  );
}
