import { useState } from 'react';
import { useField } from '../fields.js';
import { t } from '../i18n.js';
import { PageHeading, Stat } from '../ui.jsx';
import { occupancy, useOccupancy } from './store.js';

// Room occupancy (#occupancy): the share of rooms in scope that each teaching block occupies, the
// rooms of one block, and links to every classroom timetable. Model: occupancyModel (occupancy.js).
export default function OccupancyPage() {
  const [v, ref] = useOccupancy((o) => o.heatmap());
  return (
    <div ref={ref}>
      <PageHeading title="Room occupancy" description="See how full each time slot is, then open a classroom’s weekly schedule." />
      <div className="view-switch">
        <a className="selected" href="#occupancy" aria-current="page">
          {t('Campus heatmap')}
        </a>
        <a href="#classrooms">{t('Find a classroom')}</a>
      </div>
      <Scope v={v} />
      <div className="stats occupancy-stats">
        <Stat label={t('Matching rooms')} value={v.rooms.length} note={`${v.seats} ${t('seats in the selected scope')}`} />
        <Stat
          label={t('Occupied room slots')}
          value={v.occupiedPercent + '%'}
          note={`${v.busyRoomSlots} / ${v.totalRoomSlots} ${t('room slots overlap a class')}`}
        />
        <Stat label={t('Peak slot occupancy')} value={v.peak + '%'} note={t('Busiest slot in this filtered week')} />
        <Stat label={t('Scheduled sessions')} value={v.scheduled} note={t('Lecture and lab meetings on the displayed days')} />
      </div>
      {v.unscheduled > 0 && (
        <div className="notice">
          {v.unscheduled} {t('session(s) have no day/time and are excluded from occupancy.')}{' '}
          <a href="#timetable">{t('Review unassigned sessions →')}</a>
        </div>
      )}
      <Heatmap v={v} />
      <section id="slot-inspector" aria-live="polite">
        {v.inspector ? <Inspector s={v.inspector} /> : <div className="slot-hint">{t('Select a time slot above to compare occupied and free rooms.')}</div>}
      </section>
      <RoomLinks v={v} />
    </div>
  );
}

// Campus, building, minimum seats and classroom types, behind a Filters button as on other pages.
function Scope({ v }) {
  const [open, setOpen] = useState(false);
  const s = v.scope;
  const campus = useField(v, s.campus, (el) => occupancy().setScope('campus', el.value));
  const building = useField(v, s.building, (el) => occupancy().setScope('building', el.value));
  const seats = useField(v, s.minSeats, (el) => occupancy().setScope('minSeats', el.value));
  const toggleType = (type) =>
    occupancy().setScope(
      'types',
      s.types.filter((x) => (x.value === type ? !x.checked : x.checked)).map((x) => x.value),
    );
  return (
    <section className="view-controls">
      <div className="view-control-buttons">
        <button type="button" aria-expanded={open} aria-controls="occupancy-filters" onClick={() => setOpen(!open)}>
          ☷ {t('Filters')}
          {s.active ? ` · ${s.active} ${t('active')}` : ''}
        </button>
        {s.active ? (
          <button type="button" className="text-link" onClick={() => occupancy().clearScope()}>
            {t('Clear filters')}
          </button>
        ) : (
          <span className="muted">{t('Showing all records. Open filters to narrow the view.')}</span>
        )}
      </div>
      <div id="occupancy-filters" hidden={!open}>
        <section className="panel scope-panel">
          <div className="panel-content">
            <div className="filter-bar">
              <label>
                {t('Campus')}
                <select id="room-campus" ref={campus}>
                  <option value="">{t('All campuses')}</option>
                  {s.campuses.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('Building')}
                <select id="room-building" ref={building}>
                  <option value="">{t('All buildings')}</option>
                  {s.buildings.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('Minimum seats')}
                <input id="room-min-seats" type="number" min="0" step="1" placeholder={t('Any capacity')} ref={seats} />
              </label>
              <button id="reset-room-filters" type="button" onClick={() => occupancy().clearScope()}>
                {t('Clear filters')}
              </button>
            </div>
            <fieldset className="type-filters">
              <legend>
                {t('Classroom types')} <span>{t('Choose any combination · none selected means all types')}</span>
              </legend>
              {s.types.map((type) => (
                <label className="type-chip" key={type.value}>
                  <input type="checkbox" data-room-type={type.value} checked={type.checked} onChange={() => toggleType(type.value)} />
                  <span>{t(type.label)}</span>
                </label>
              ))}
            </fieldset>
          </div>
        </section>
      </div>
    </section>
  );
}

function Heatmap({ v }) {
  const o = occupancy();
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>{t('Weekly occupancy heatmap')}</h2>
          <small>{t('Occupied rooms ÷ matching rooms · select a teaching block to inspect it')}</small>
        </div>
        <div className="actions">
          <button id="occupancy-weekends" type="button" aria-pressed={v.weekends} onClick={() => o.toggleWeekends()}>
            {t(v.weekends ? 'Hide weekends' : 'Show weekends')}
          </button>
          <button id="print-occupancy" type="button" onClick={() => o.print()}>
            {t('Print view')}
          </button>
        </div>
      </div>
      <div className="heat-legend">
        <span>{t('Less occupied')}</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <i key={level} className={'heat-' + level} />
        ))}
        <span>{t('More occupied')}</span>
        <span>{t('Each cell also lists free rooms.')}</span>
      </div>
      {v.rooms.length && v.rows.length ? (
        <div className="occupancy-scroll">
          <table className="heatmap">
            <caption className="sr-only">{t('Room occupancy by day and teaching block')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Time')}</th>
                {v.days.map((day) => (
                  <th scope="col" key={day}>
                    {t(day)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.rows.map((row) => (
                <tr key={row.start + row.end}>
                  <th scope="row">
                    {row.start}
                    <small>{row.end}</small>
                  </th>
                  {row.cells.map((c) =>
                    c.none ? (
                      <td key={c.day} aria-label={t('No teaching block')}>
                        —
                      </td>
                    ) : (
                      <td key={c.day}>
                        <button
                          type="button"
                          className={`heat-cell heat-${c.level}${c.selected ? ' is-selected' : ''}`}
                          data-inspect-day={c.day}
                          data-inspect-start={c.start}
                          data-inspect-end={c.end}
                          aria-pressed={c.selected}
                          aria-label={`${t(c.day)} ${c.start}–${c.end}, ${c.occupied} / ${v.rooms.length} ${t('rooms occupied')}, ${c.free} ${t('free')}`}
                          onClick={() => o.inspect(c.day, c.start, c.end)}
                        >
                          <strong>{c.percent}%</strong>
                          <span>
                            {c.occupied} / {v.rooms.length} {t('occupied')}
                          </span>
                          <small>
                            {c.free} {t('free')}
                            {c.blocked ? ` · ${c.blocked} ${t('unavailable')}` : ''}
                          </small>
                        </button>
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">
          {t(v.rooms.length ? 'No teaching blocks are configured for these days.' : 'No rooms match these filters. Clear a filter to see the heatmap.')}
        </div>
      )}
    </section>
  );
}

function Inspector({ s }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2 tabIndex={-1} id="slot-heading">
            {t(s.day)} · {s.start}–{s.end}
          </h2>
          <small>
            {s.free} {t('free')} · {s.occupied} {t('occupied')} · {s.blocked} {t('unavailable')}
          </small>
        </div>
        <button id="show-slot-rooms" type="button" onClick={() => occupancy().findRooms()}>
          {t('Find rooms for this time →')}
        </button>
      </div>
      <div className="panel-content">
        <div className="slot-room-list">
          {s.rooms.map((r) => (
            <a className={'slot-room ' + r.style} href={r.href} key={r.code}>
              <div>
                <strong>{r.code}</strong>
                <small>
                  {r.name} · {r.capacity} {t('seats')}
                </small>
              </div>
              <span className={'room-status ' + r.style}>{t(r.label)}</span>
              <small>{t(r.detail)}</small>
            </a>
          ))}
          {!s.rooms.length && <p>{t('No rooms in this scope.')}</p>}
        </div>
      </div>
    </section>
  );
}

function RoomLinks({ v }) {
  const sort = useField(v, v.sort, (el) => occupancy().setSort(el.value));
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('Open a room timetable')}</h2>
        <label className="inline-sort">
          {t('Sort by')}
          <select id="occupancy-sort" ref={sort}>
            {v.sorts.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </select>
        </label>
        <small>
          {v.rooms.length} {t('rooms')}
        </small>
      </div>
      <div className="room-shortcuts">
        {v.rooms.map((r) => (
          <a href={r.href} key={r.code}>
            <strong>{r.code}</strong>
            <span>{r.label}</span>
            <small>
              {t(r.type)} · {r.capacity} {t('seats')}
            </small>
            <span className="text-link">{t('View timetable →')}</span>
          </a>
        ))}
        {!v.rooms.length && <p>{t('No matching rooms.')}</p>}
      </div>
    </section>
  );
}
