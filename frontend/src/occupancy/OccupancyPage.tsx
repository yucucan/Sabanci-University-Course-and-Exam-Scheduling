import { useField } from '../fields.ts';
import { t, tDay } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import ScopeFilters from './ScopeFilters.tsx';
import { HeatLegend, HeatmapTable } from '../Heatmap.tsx';
import { useModel } from '../hooks.ts';
import { heatmapModel, type HeatmapView } from './model.ts';
import { rooms, useRoomView } from './view.ts';

// Room occupancy (#occupancy): the share of rooms in scope that each teaching block occupies, the
// rooms of one block, and links to every classroom timetable. Model: occupancyModel (occupancy.ts).
export default function OccupancyPage() {
  const view = useRoomView('heatmap');
  const v = useModel(() => heatmapModel(view), [view]);
  return (
    <div>
      <PageHeading title='common.roomOccupancy' description='occupancy.seeHowFullEachTime' />
      <div className="view-switch">
        <a className="selected" href="#occupancy" aria-current="page">
          {t('occupancy.campusHeatmap')}
        </a>
        <a href="#classrooms">{t('occupancy.findAClassroom')}</a>
      </div>
      <ViewControls view={v} active={v.scope.active} onClear={() => rooms.clearScope()}>
        <ScopeFilters view={v} scope={v.scope} onClear={() => rooms.clearScope()} />
      </ViewControls>
      <div className="stats occupancy-stats">
        <Stat label={t('occupancy.matchingRooms')} value={v.rooms.length} note={`${v.seats.toLocaleString('en')} ${t('occupancy.seatsInTheSelectedScope')}`} />
        <Stat
          label={t('occupancy.occupiedRoomSlots')}
          value={v.occupiedPercent + '%'}
          note={`${v.busyRoomSlots.toLocaleString('en')} / ${v.totalRoomSlots.toLocaleString('en')} ${t('occupancy.roomSlotsOverlapAClass')}`}
        />
        <Stat label={t('occupancy.peakSlotOccupancy')} value={v.peak + '%'} note={t('occupancy.busiestSlotInThisFiltered')} />
        <Stat label={t('occupancy.scheduledSessions')} value={v.scheduled} note={t('occupancy.lectureAndLabMeetingsOn')} />
      </div>
      {v.unscheduled > 0 && (
        <div className="notice">
          {v.unscheduled} {t('occupancy.sessionSHaveNoDay')}{' '}
          <a href="#timetable">{t('common.reviewUnassignedSessions')}</a>
        </div>
      )}
      <Heatmap v={v} />
      <section id="slot-inspector" aria-live="polite">
        {v.inspector ? <Inspector s={v.inspector} /> : <div className="slot-hint">{t('occupancy.selectATimeSlotAbove')}</div>}
      </section>
      <RoomLinks v={v} />
    </div>
  );
}

function Heatmap({ v }: { v: HeatmapView }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>{t('occupancy.weeklyOccupancyHeatmap')}</h2>
          <small>{t('occupancy.occupiedRoomsMatchingRoomsSelect')}</small>
        </div>
        <div className="actions">
          <button id="occupancy-weekends" type="button" aria-pressed={v.weekends} onClick={() => rooms.toggleWeekends()}>
            {v.weekends ? t('occupancy.hideWeekends') : t('common.showWeekends')}
          </button>
          <button id="print-occupancy" type="button" onClick={() => window.print()}>
            {t('common.printView')}
          </button>
        </div>
      </div>
      <HeatLegend less='occupancy.lessOccupied' more='occupancy.moreOccupied' note='occupancy.eachCellAlsoListsFree' />
      {v.rooms.length && v.rows.length ? (
        <HeatmapTable
          caption='occupancy.roomOccupancyByDayAnd'
          days={v.days}
          rows={v.rows}
          renderCell={(c) => (
            <button
              type="button"
              className={`heat-cell heat-${c.level}${c.selected ? ' is-selected' : ''}`}
              data-inspect-day={c.day}
              data-inspect-start={c.start}
              data-inspect-end={c.end}
              aria-pressed={c.selected}
              aria-label={`${tDay(c.day)} ${c.start}–${c.end}, ${c.occupied} / ${v.rooms.length} ${t('occupancy.roomsOccupied')}, ${c.free} ${t('common.free')}`}
              onClick={() => rooms.inspect(c.day, c.start, c.end)}
            >
              <strong>{c.percent}%</strong>
              <span>
                {c.occupied} / {v.rooms.length} {t('common.occupied')}
              </span>
              <small>
                {c.free} {t('common.free')}
                {c.blocked ? ` · ${c.blocked} ${t('common.unavailable')}` : ''}
              </small>
            </button>
          )}
        />
      ) : (
        <div className="empty">
          {v.rooms.length ? t('occupancy.noTeachingBlocksAreConfigured') : t('occupancy.noRoomsMatchTheseFilters')}
        </div>
      )}
    </section>
  );
}

function Inspector({ s }: { s: NonNullable<HeatmapView['inspector']> }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2 tabIndex={-1} id="slot-heading">
            {tDay(s.day)} · {s.start}–{s.end}
          </h2>
          <small>
            {s.free} {t('common.free')} · {s.occupied} {t('common.occupied')} · {s.blocked} {t('common.unavailable')}
          </small>
        </div>
        <button id="show-slot-rooms" type="button" onClick={() => rooms.findRooms()}>
          {t('occupancy.findRoomsForThisTime')}
        </button>
      </div>
      <div className="panel-content">
        <div className="slot-room-list">
          {s.rooms.map((r) => (
            <a className={'slot-room ' + r.style} href={r.href} key={r.code}>
              <div>
                <strong>{r.code}</strong>
                <small>
                  {r.name} · {r.capacity} {t('common.seats')}
                </small>
              </div>
              <span className={'room-status ' + r.style}>{t(r.label)}</span>
              <small>{r.classes || t(r.note)}</small>
            </a>
          ))}
          {!s.rooms.length && <p>{t('occupancy.noRoomsInThisScope')}</p>}
        </div>
      </div>
    </section>
  );
}

function RoomLinks({ v }: { v: HeatmapView }) {
  const sort = useField(v, v.sort, (el) => rooms.setSort(el.value));
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('occupancy.openARoomTimetable')}</h2>
        <label className="inline-sort">
          {t('common.sortBy')}
          <select id="occupancy-sort" ref={sort}>
            {v.sorts.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </select>
        </label>
        <small>
          {v.rooms.length} {t('common.rooms')}
        </small>
      </div>
      <div className="room-shortcuts">
        {v.rooms.map((r) => (
          <a href={r.href} key={r.code}>
            <strong>{r.code}</strong>
            <span>{r.label}</span>
            <small>
              {r.type} · {r.capacity} {t('common.seats')}
            </small>
            <span className="text-link">{t('occupancy.viewTimetable')}</span>
          </a>
        ))}
        {!v.rooms.length && <p>{t('occupancy.noMatchingRooms')}</p>}
      </div>
    </section>
  );
}
