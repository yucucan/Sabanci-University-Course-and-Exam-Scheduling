import { useState } from 'react';
import { Disruption, PageHeading, PlanningNav, useField } from './common.tsx';
import { planning, usePlanning } from './store.ts';
import { t, tText } from '../i18n.ts';
import type { CapacityView } from './model.ts';

// Capacity comparison (#planning/counterfactual). Measures: computeScheduleMetrics and
// roomTypeCapacity (schedule-review.ts); the saved comparison is written by Apply in Schedule review.
export default function CapacityPage() {
  const v = usePlanning((p) => p.capacity());
  const c = v.comparison;
  return (
    <div>
      <PageHeading title="Capacity comparison" description="Review saved schedule results and room availability for the current timetable." />
      <PlanningNav active="planning/counterfactual" />
      <section className="panel">
        <div className="section-heading">
          <h2>{t('planning.scheduleMeasurements')}</h2>
        </div>
        <div className="panel-content">
          {c ? (
            <>
              <p>
                {t('planning.lastAppliedComparison')} · {new Date(c.appliedAt).toLocaleDateString()}.{' '}
                {t('planning.theCurrentColumnReflectsSubsequent')}
              </p>
              {c.disruption && <Disruption d={c.disruption} />}
            </>
          ) : (
            <p>{t('planning.applyAReviewedScheduleTo')}</p>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('planning.measure')}</th>
                  {c && (
                    <>
                      <th>{t('planning.beforeChanges')}</th>
                      <th>{t('planning.afterChanges')}</th>
                    </>
                  )}
                  <th>{t('planning.currentSchedule')}</th>
                </tr>
              </thead>
              <tbody>
                {v.measures.map((m) => (
                  <tr key={m.label}>
                    <th scope="row">{tText(m.label)}</th>
                    {c && (
                      <>
                        <td>
                          {m.before ?? ''}
                          {m.unit}
                        </td>
                        <td>
                          {m.after ?? ''}
                          {m.unit}
                        </td>
                      </>
                    )}
                    <td>
                      {m.current}
                      {m.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      <FreeCapacity v={v} />
    </div>
  );
}

function FreeCapacity({ v }: { v: CapacityView }) {
  // The slider shows its value while it moves and recalculates when it is released.
  const [moving, setMoving] = useState<string | null>(null);
  const day = useField(v, v.day, (el) => planning().setCapacity('day', el.value));
  const block = useField(v, v.block, (el) => planning().setCapacity('block', el.value));
  const surge = useField(v, v.surge, (el) => {
    setMoving(null);
    planning().setCapacity('surge', el.value);
  });
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('planning.availableCapacityByRoomType')}</h2>
      </div>
      <div className="panel-content">
        <p>{t('planning.countsConfiguredTimeBlocksThat')}</p>
        <div className="form-grid">
          <label>
            {t('common.day')}
            <select id="capacity-day" ref={day}>
              <option value="">{t('common.allDays')}</option>
              {v.days.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('common.timeBlock')}
            <select id="capacity-slot" ref={block}>
              <option value="">{t('planning.allConfiguredBlocks')}</option>
              {v.blocks.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t('planning.demandIncreasePerScheduledSession')}
          <input
            id="cf-surge-slider"
            type="range"
            min="0"
            max="50"
            step="5"
            ref={surge}
            onInput={(e) => setMoving(e.currentTarget.value)}
          />
          <output id="cf-surge-value">{moving ?? v.surge}%</output>
        </label>
        <p>{t('planning.theShortfallShowsTheAdditional')}</p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('planning.roomType')}</th>
                <th>{t('planning.rooms')}</th>
                <th>{t('planning.freeRoomHours')}</th>
                <th>{t('planning.freeSeatHours')}</th>
                <th>{t('planning.seatShortfallAtThisDemand')}</th>
              </tr>
            </thead>
            <tbody>
              {v.capacities.map((r) => (
                <tr key={r.type}>
                  <th scope="row">{r.type}</th>
                  <td>{r.rooms}</td>
                  <td>{r.roomHours}</td>
                  <td>{r.seatHours}</td>
                  <td>{r.additionalSeats}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
