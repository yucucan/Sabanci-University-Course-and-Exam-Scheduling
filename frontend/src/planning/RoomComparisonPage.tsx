import { PageHeading, PlanningNav, Stat, useField } from './common.tsx';
import { planning, usePlanning } from './store.ts';
import { useMemo, useState } from 'react';
import { t } from '../i18n.ts';
import { now, sharedViewer } from '../hooks.ts';
import { compareRecords } from '../core/workspace.ts';

// Room comparison (#planning/session): the rooms for one teaching session, ranked by seat fit and
// building preference. Ranking and checks: roomCandidates (occupancy.ts), through ./model.ts.
const SORTS = [
  ['score-desc', 'planning.recommendationScoreHighestFirst'],
  ['code', 'planning.roomCodeAZ'],
  ['capacity', 'planning.capacityLowestFirst'],
  ['capacity-desc', 'planning.capacityHighestFirst'],
] as const;

// Whole percentages only; anything else is refused by the model and the field shows the saved value again.
const percent = (el: HTMLInputElement) => (el.value.trim() === '' ? NaN : Number(el.value));

export default function RoomComparisonPage() {
  const view = usePlanning((p) => p.rooms());
  const readOnly = sharedViewer();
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
      <PageHeading title='planning.roomComparison' description='planning.compareRoomChoicesForA' />
      <PlanningNav active="planning/session" />
      <div className="notice">
        {t('planning.compareRoomsForASelected')}
      </div>
      <section className="panel">
        <div className="section-heading">
          <h2>{t('planning.chooseATeachingSession')}</h2>
        </div>
        <div className="panel-content">
          <div className="form-grid">
            <label>
              {t('planning.teachingSession')}
              <select id="planning-session" ref={session}>
                <option value="">{t('planning.chooseASession')}</option>
                {v.sessions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('planning.requiredClassroomType')}
              <select id="planning-type" ref={type}>
                <option value="">{t('planning.anyClassroomType')}</option>
                {v.types.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('common.sortBy')}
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
            <label htmlFor="planning-weight">{t('planning.preferenceBalance')}</label>
            <input id="planning-weight" type="range" min="0" max="100" ref={range} />
            <div className="weight-numbers">
              <label>
                {t('planning.seatFit2')}
                <input id="planning-seat-weight" type="number" min="0" max="100" step="1" ref={seat} />
              </label>
              <label>
                {t('planning.buildingPreference3')}
                <input id="planning-building-weight" type="number" min="0" max="100" step="1" ref={building} />
              </label>
            </div>
            <span>
              {v.weight}% {t('planning.seatFit')} · {100 - v.weight}% {t('planning.buildingPreference')}
            </span>
          </div>
          <small>
            {t(
              'planning.roomCapacityTypeOverlappingClasses',
            )}
          </small>
        </div>
      </section>
      {s && (
        <div className="stats occupancy-stats">
          <Stat label={t('planning.selectedSession')} value={s.name} note={`${s.day || t('planning.noDay')} · ${s.start || '—'}–${s.end || '—'}`} />
          <Stat label={t('planning.studentDemand')} value={s.demand} note={t('planning.requiredSeats')} />
          <Stat label={t('planning.currentClassroom')} value={s.classroom} note={t('planning.assignmentStaysUnchangedUntilYou')} />
          <Stat label={t('planning.suitableRooms')} value={v.suitable} note={t('planning.passTheChecksListedAbove')} />
        </div>
      )}
      <section className="panel">
        <div className="section-heading">
          <h2>{t('planning.roomComparison')}</h2>
        </div>
        <div className="panel-content">
          {s?.scheduled ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('common.classroom')}</th>
                    <th>{t('planning.capacitySeatFit')}</th>
                    <th>{t('planning.buildingPreference2')}</th>
                    <th>{t('planning.score')}</th>
                    <th>{t('planning.feasibility')}</th>
                    <th>{t('planning.action')}</th>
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
                        {r.capacity} {t('common.seats')}
                        <small>
                          {r.seatScore}% {t('planning.seatFit')}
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
                          <span className="room-status free">{t('planning.passesTheseChecks')}</span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={r.reasons.length ? undefined : 'primary'}
                          data-apply-room={r.code}
                          disabled={Boolean(r.reasons.length) || r.current || readOnly}
                          onClick={() => planning().applyRoom(r.code)}
                        >
                          {r.current ? t('planning.currentRoom') : t('planning.applyRoom')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">{t('planning.selectASessionWithAn')}</p>
          )}
        </div>
      </section>
    </div>
  );
}
