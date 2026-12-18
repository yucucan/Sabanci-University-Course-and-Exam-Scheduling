import { PageHeading, PlanningNav, Stat, useField } from './common.tsx';
import { planning, usePlanning } from './store.ts';
import { useMemo, useState } from 'react';
import { t } from '../i18n.ts';
import { now } from '../hooks.ts';
import { compareRecords } from '../core/workspace.js';

// Room comparison (#planning/session): the rooms for one teaching session, ranked by seat fit and
// building preference. Ranking and checks: roomCandidates (occupancy.js), through ./model.ts.
const SORTS = [
  ['score-desc', 'Recommendation score: highest first'],
  ['code', 'Room code: A–Z'],
  ['capacity', 'Capacity: lowest first'],
  ['capacity-desc', 'Capacity: highest first'],
] as const;

// Whole percentages only; anything else is refused by the model and the field shows the saved value again.
const percent = (el: HTMLInputElement) => (el.value.trim() === '' ? NaN : Number(el.value));

export default function RoomComparisonPage() {
  const view = usePlanning((p) => p.rooms());
  // The order of the room list, kept while the page is open. Rooms that pass the checks come first.
  const [order, setOrder] = useState('score-desc');
  const rows = useMemo(
    () =>
      order === 'score-desc'
        ? view.rows
        : [...view.rows].sort((a, b) => Number(a.reasons.length > 0) - Number(b.reasons.length > 0) || compareRecords(a, b, order)),
    [view.rows, order],
  );
  const v = useMemo(() => ({ ...view, sort: order, rows }), [view, order, rows]);
  const s = v.session;
  const set = (field: 'session' | 'requiredType') => (el: HTMLSelectElement) => planning().setRooms(field, el.value);
  const session = useField(v, v.session?.key || '', set('session'));
  const type = useField(v, v.requiredType, set('requiredType'));
  const sort = useField(view, order, (el) => now(() => setOrder(el.value)));
  const range = useField(v, v.weight, (el) => planning().setRooms('weight', Number(el.value)));
  const seat = useField<HTMLInputElement>(v, v.weight, (el) => planning().setRooms('weight', percent(el)));
  const building = useField<HTMLInputElement>(v, 100 - v.weight, (el) => planning().setRooms('weight', 100 - percent(el)));
  return (
    <div>
      <PageHeading title="Room comparison" description="Compare room choices for a teaching session and explain the checks behind each one." />
      <PlanningNav active="planning/session" />
      <div className="notice">
        {t('Compare rooms for a selected session. Suitable rooms are ranked by seat fit and department building preference.')}
      </div>
      <section className="panel">
        <div className="section-heading">
          <h2>{t('Choose a teaching session')}</h2>
        </div>
        <div className="panel-content">
          <div className="form-grid">
            <label>
              {t('Teaching session')}
              <select id="planning-session" ref={session}>
                <option value="">{t('Choose a session')}</option>
                {v.sessions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Required classroom type')}
              <select id="planning-type" ref={type}>
                <option value="">{t('Any classroom type')}</option>
                {v.types.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Sort by')}
              <select id="planning-sort" ref={sort}>
                {SORTS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="weight-control">
            <label htmlFor="planning-weight">{t('Preference balance')}</label>
            <input id="planning-weight" type="range" min="0" max="100" ref={range} />
            <div className="weight-numbers">
              <label>
                {t('Seat fit (%)')}
                <input id="planning-seat-weight" type="number" min="0" max="100" step="1" ref={seat} />
              </label>
              <label>
                {t('Building preference (%)')}
                <input id="planning-building-weight" type="number" min="0" max="100" step="1" ref={building} />
              </label>
            </div>
            <span>
              {v.weight}% {t('seat fit')} · {100 - v.weight}% {t('building preference')}
            </span>
          </div>
          <small>
            {t(
              'Room capacity, type, overlapping classes, room/instructor availability, and room turnaround are feasibility checks. The slider ranks the remaining choices.',
            )}
          </small>
        </div>
      </section>
      {s && (
        <div className="stats occupancy-stats">
          <Stat label={t('Selected session')} value={s.name} note={`${s.day || t('No day')} · ${s.start || '—'}–${s.end || '—'}`} />
          <Stat label={t('Student demand')} value={s.demand} note={t('Required seats')} />
          <Stat label={t('Current classroom')} value={s.classroom} note={t('Assignment stays unchanged until you apply a room')} />
          <Stat label={t('Suitable rooms')} value={v.suitable} note={t('Pass the checks listed above')} />
        </div>
      )}
      <section className="panel">
        <div className="section-heading">
          <h2>{t('Room comparison')}</h2>
        </div>
        <div className="panel-content">
          {s?.scheduled ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('Classroom')}</th>
                    <th>{t('Capacity / seat fit')}</th>
                    <th>{t('Building preference')}</th>
                    <th>{t('Score')}</th>
                    <th>{t('Feasibility')}</th>
                    <th>{t('Action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.rows.map((r) => (
                    <tr key={r.code}>
                      <td>
                        <a className="text-link" href={r.href}>
                          {r.code}
                        </a>
                        <small>{r.type}</small>
                      </td>
                      <td>
                        {r.capacity} {t('seats')}
                        <small>
                          {r.seatScore}% {t('seat fit')}
                        </small>
                      </td>
                      <td>
                        {r.buildingPreference} / 100<small>{r.building}</small>
                      </td>
                      <td>
                        <strong>{r.score}</strong> / 100
                      </td>
                      <td>
                        {r.reasons.length ? (
                          r.reasons.map((reason) => (
                            <span className="reason" key={reason}>
                              {reason}
                            </span>
                          ))
                        ) : (
                          <span className="room-status free">{t('Passes these checks')}</span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={r.reasons.length ? undefined : 'primary'}
                          data-apply-room={r.code}
                          disabled={Boolean(r.reasons.length) || r.current}
                          onClick={() => planning().applyRoom(r.code)}
                        >
                          {t(r.current ? 'Current room' : 'Apply room')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">{t('Select a session with an assigned day and time. Add or edit a course to create one.')}</p>
          )}
        </div>
      </section>
    </div>
  );
}
