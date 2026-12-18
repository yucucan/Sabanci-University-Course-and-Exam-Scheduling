import Calendar from '../Calendar.tsx';
import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import { useModel } from '../hooks.ts';
import { editInStudio, roomModel, routeRoom, type RoomPageView } from './model.ts';
import { roomView, rooms } from './view.ts';
import { useViewState } from '../viewState.ts';

// A classroom's week (#occupancy/room/CODE): capacity, use and seat fill, the calendar and the
// classes in it. Model: roomTimetableModel (occupancy.ts) and calendarModel (proposal.ts).
export default function RoomTimetablePage() {
  const { weekends } = useViewState(roomView);
  const code = routeRoom();
  const v = useModel(() => roomModel(code, weekends), [code, weekends]);
  if (v.missing)
    return (
      <div>
        <PageHeading title="Classroom not found" description="The room may have been renamed or removed." />
        <a className="button primary" href="#classrooms">
          {t('Return to classrooms')}
        </a>
      </div>
    );
  return (
    <div>
      <a className="back" href="#occupancy">
        ← {t('All room occupancy')}
      </a>
      <div className="page-heading">
        <div>
          <h1>{v.title}</h1>
          <p>{v.subtitle}</p>
        </div>
      </div>
      <div className="view-switch">
        <a href="#occupancy">{t('Campus heatmap')}</a>
        <a className="selected" href={'#occupancy/room/' + encodeURIComponent(v.code)} aria-current="page">
          {t('Classroom timetable')}
        </a>
        <a href={'#classrooms/edit/' + v.index}>{t('Room details & availability')}</a>
        <button id="print-room" type="button" onClick={() => window.print()}>
          {t('Print timetable')}
        </button>
      </div>
      <Switcher v={v} />
      <div className="stats occupancy-stats">
        <Stat label={t('Room capacity')} value={v.capacity} note={t('Seats available in this classroom')} />
        <Stat label={t('Scheduled sessions')} value={v.sessions.length} note={t('Sessions with assigned day and time')} />
        <Stat label={t('Time utilization')} value={v.utilization + '%'} note={`${v.bookedHours} ${t('booked hours across the displayed week')}`} />
        <Stat
          label={t('Seat fill during classes')}
          value={v.seatFill === null ? '—' : v.seatFill + '%'}
          note={t('Demand weighted by each session’s duration')}
        />
      </div>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>{t('Weekly classroom timetable')}</h2>
            <small>{t('Class blocks follow their actual start and end times. Open a class to edit it.')}</small>
          </div>
          <div className="schedule-legend">
            <span>▣ {t('Lecture')}</span>
            <span>▤ {t('Lab')}</span>
            <span>▧ {t('Unavailable')}</span>
          </div>
        </div>
        <Calendar model={v.calendar} label="Personal weekly timetable" />
      </section>
      <details className="panel" open>
        <summary>{t('Class details')}</summary>
        <div className="panel-content">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('Class')}</th>
                  <th>{t('Day & time')}</th>
                  <th>{t('Instructor')}</th>
                  <th>{t('Demand / capacity')}</th>
                  <th>{t('Seat fill')}</th>
                </tr>
              </thead>
              <tbody>
                {v.sessions.map((s) => (
                  <tr key={s.key}>
                    <td>
                      <a className="text-link" href={'#courses/edit/' + s.courseIndex}>
                        {s.name}
                      </a>
                    </td>
                    <td>{s.when}</td>
                    <td>{s.instructor}</td>
                    <td>
                      {s.demand} / {v.capacity}
                    </td>
                    <td>{s.fill}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!v.sessions.length && <p>{t('No scheduled classes in this room.')}</p>}
        </div>
      </details>
      <div className="notice">
        {t('Room occupancy is time used; seat fill is student demand ÷ capacity. Neither measures live attendance.')}{' '}
        <a href="#planning/session">{t('Compare alternative classrooms →')}</a>
      </div>
    </div>
  );
}

function Switcher({ v }: { v: Extract<RoomPageView, { missing: false }> }) {
  const room = useField(v, v.code, (el) => {
    location.hash = el.value ? '#occupancy/room/' + encodeURIComponent(el.value) : '#occupancy';
  });
  return (
    <section className="panel">
      <div className="panel-content room-switcher-bar">
        <label>
          {t('Classroom')}
          <select id="room-switcher" ref={room}>
            <option value="">{t('Choose a classroom')}</option>
            {v.choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <div className="studio-step-btns">
          <a className="button" id="room-prev-btn" href={'#occupancy/room/' + encodeURIComponent(v.previous)} title={t('Previous classroom')}>
            ◀ {t('Prev')}
          </a>
          <a className="button" id="room-next-btn" href={'#occupancy/room/' + encodeURIComponent(v.next)} title={t('Next classroom')}>
            {t('Next')} ▶
          </a>
        </div>
        <label className="weekend-switch">
          <input id="room-weekends-toggle" type="checkbox" checked={v.weekends} onChange={(e) => rooms.setRoomWeekends(e.target.checked)} />{' '}
          {t('Show weekends')}
        </label>
        <button type="button" className="primary" id="room-edit-studio-btn" onClick={() => editInStudio(v.code)}>
          {t('Edit in Timetable Studio →')}
        </button>
      </div>
    </section>
  );
}
