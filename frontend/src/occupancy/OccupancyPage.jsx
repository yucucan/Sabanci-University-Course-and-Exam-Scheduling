import { useField } from '../fields.js';
import { t } from '../i18n.js';
import { PageHeading, Stat } from '../ui.jsx';
import ViewControls from '../ViewControls.jsx';
import ScopeFilters from './ScopeFilters.jsx';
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
      <ViewControls view={v} active={v.scope.active} onClear={() => occupancy().clearScope()}>
        <ScopeFilters view={v} scope={v.scope} onClear={() => occupancy().clearScope()} />
      </ViewControls>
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
