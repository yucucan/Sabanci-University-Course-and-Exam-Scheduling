import { t } from '../i18n.js';
import { studio } from './store.js';

// The week grid from calendarModel (proposal.js): days, :40 teaching slots, unavailable hours of
// the focused room or person, and the sessions laid out side by side where they overlap.
export default function Calendar({ model, label = 'Weekly timetable' }) {
  return (
    <div className="proposal-calendar-scroll" tabIndex={0} role="region" aria-label={`${t(label)}; ${t('scroll horizontally to view all days')}`}>
      <div className="proposal-calendar" style={{ '--display-days': model.days.length, '--slot-height': model.rowHeight + 'px' }}>
        <div className="calendar-corner">{t('Time')}</div>
        {model.days.map((d) => (
          <div className="room-day-heading" key={d.upper}>
            {t(d.day)}
            {d.weekend && <small>{t('Substitute classes')}</small>}
          </div>
        ))}
        <div className="proposal-time-axis" style={{ height: model.height }}>
          {model.axis.map((a) => (
            <span key={a.label} style={{ top: a.top }}>
              {a.label}
              <small>{a.end}</small>
            </span>
          ))}
        </div>
        {model.days.map((d) => (
          <div className="proposal-day-track" data-calendar-day={d.upper} style={{ height: model.height }} key={d.upper}>
            {d.slots.map((slot) => (
              <Slot key={slot.start} day={d.upper} slot={slot} />
            ))}
            {d.unavailable.map((u) => (
              <div className="unavailable-block" key={u.key} style={{ top: u.top, height: u.height }}>
                <span>{t('Unavailable')}</span>
              </div>
            ))}
            {d.events.map((e) => (
              <div
                key={e.card.key}
                className={'proposal-event' + (e.columns > 1 ? ' has-overlap' : '')}
                style={{ top: e.top, height: e.height, left: `calc(${(e.lane / e.columns) * 100}% + 5px)`, width: `calc(${100 / e.columns}% - 10px)` }}
                title={e.columns > 1 ? t('Overlapping sessions are shown side by side') : undefined}
              >
                <SessionCard card={e.card} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Slot({ day, slot }) {
  const className = ['proposal-empty-slot', slot.drop, slot.preferred && 'is-preferred-slot'].filter(Boolean).join(' ');
  return (
    <div
      className={className}
      data-slot-day={day}
      data-slot-start={slot.start}
      data-slot-hour={slot.hour}
      style={{ top: slot.top, height: slot.height }}
      aria-label={slot.label}
      onClick={() => studio().clickSlot({ day, start: slot.start, hour: slot.hour, drop: slot.drop, closed: slot.closed })}
    >
      {slot.closed ? <small>{t('Closed to teaching')}</small> : slot.preferred ? <small className="slot-pref-tag">{t('Preferred')}</small> : null}
    </div>
  );
}

// A session block; a click selects it for editing, a middle click still opens the course.
function SessionCard({ card }) {
  return (
    <a
      className={['session-card', card.lab && 'lab', card.selected && 'is-selected'].filter(Boolean).join(' ')}
      data-session-key={card.key}
      href={card.href}
      aria-current={card.selected || undefined}
      onClick={(e) => {
        e.preventDefault();
        studio().select(card.key, true);
      }}
    >
      <span className="session-time">{card.time}</span>
      <strong>{card.label}</strong>
      <span>{card.course}</span>
      <small>{card.line1}</small>
      {card.line2 && <small>{card.line2}</small>}
    </a>
  );
}
