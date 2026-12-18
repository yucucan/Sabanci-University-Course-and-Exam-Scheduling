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
        <PageHeading title='occupancy.classroomNotFound' description='occupancy.theRoomMayHaveBeen' />
        <a className="button primary" href="#classrooms">
          {t('occupancy.returnToClassrooms')}
        </a>
      </div>
    );
  return (
    <div>
      <a className="back" href="#occupancy">
        ← {t('occupancy.allRoomOccupancy')}
      </a>
      <div className="page-heading">
        <div>
          <h1>{v.title}</h1>
          <p>{v.subtitle}</p>
        </div>
      </div>
      <div className="view-switch">
        <a href="#occupancy">{t('occupancy.campusHeatmap')}</a>
        <a className="selected" href={'#occupancy/room/' + encodeURIComponent(v.code)} aria-current="page">
          {t('occupancy.classroomTimetable')}
        </a>
        <a href={'#classrooms/edit/' + v.index}>{t('occupancy.roomDetailsAvailability')}</a>
        <button id="print-room" type="button" onClick={() => window.print()}>
          {t('common.printTimetable')}
        </button>
      </div>
      <Switcher v={v} />
      <div className="stats occupancy-stats">
        <Stat label={t('occupancy.roomCapacity')} value={v.capacity} note={t('occupancy.seatsAvailableInThisClassroom')} />
        <Stat label={t('occupancy.scheduledSessions')} value={v.sessions.length} note={t('occupancy.sessionsWithAssignedDayAnd')} />
        <Stat label={t('occupancy.timeUtilization')} value={v.utilization + '%'} note={`${v.bookedHours} ${t('occupancy.bookedHoursAcrossTheDisplayed')}`} />
        <Stat
          label={t('occupancy.seatFillDuringClasses')}
          value={v.seatFill === null ? '—' : v.seatFill + '%'}
          note={t('occupancy.demandWeightedByEachSessions')}
        />
      </div>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>{t('occupancy.weeklyClassroomTimetable')}</h2>
            <small>{t('occupancy.classBlocksFollowTheirActual')}</small>
          </div>
          <div className="schedule-legend">
            <span>▣ {t('common.lecture')}</span>
            <span>▤ {t('common.lab')}</span>
            <span>▧ {t('common.unavailable2')}</span>
          </div>
        </div>
        <Calendar model={v.calendar} label='occupancy.personalWeeklyTimetable' />
      </section>
      <details className="panel" open>
        <summary>{t('occupancy.classDetails')}</summary>
        <div className="panel-content">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.class')}</th>
                  <th>{t('occupancy.dayTime')}</th>
                  <th>{t('common.instructor')}</th>
                  <th>{t('occupancy.demandCapacity')}</th>
                  <th>{t('occupancy.seatFill')}</th>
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
          {!v.sessions.length && <p>{t('occupancy.noScheduledClassesInThis')}</p>}
        </div>
      </details>
      <div className="notice">
        {t('occupancy.roomOccupancyIsTimeUsed')}{' '}
        <a href="#planning/session">{t('occupancy.compareAlternativeClassrooms')}</a>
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
          {t('common.classroom')}
          <select id="room-switcher" ref={room}>
            <option value="">{t('occupancy.chooseAClassroom')}</option>
            {v.choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <div className="studio-step-btns">
          <a className="button" id="room-prev-btn" href={'#occupancy/room/' + encodeURIComponent(v.previous)} title={t('occupancy.previousClassroom')}>
            ◀ {t('occupancy.prev')}
          </a>
          <a className="button" id="room-next-btn" href={'#occupancy/room/' + encodeURIComponent(v.next)} title={t('occupancy.nextClassroom')}>
            {t('occupancy.next')} ▶
          </a>
        </div>
        <label className="weekend-switch">
          <input id="room-weekends-toggle" type="checkbox" checked={v.weekends} onChange={(e) => rooms.setRoomWeekends(e.target.checked)} />{' '}
          {t('common.showWeekends')}
        </label>
        <button type="button" className="primary" id="room-edit-studio-btn" onClick={() => editInStudio(v.code)}>
          {t('common.editInTimetableStudio')}
        </button>
      </div>
    </section>
  );
}
