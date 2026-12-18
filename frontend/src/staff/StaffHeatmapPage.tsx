import { HeatLegend, HeatmapTable } from '../Heatmap.tsx';
import { t, tText } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import { StaffFilters, StaffNav, UnscheduledNotice } from './common.tsx';
import { useModel } from '../hooks.ts';
import { heatmapModel, type HeatmapView } from './model.ts';
import { people, useStaffView } from './view.ts';

// Weekly staff availability (#instructors/occupancy): the share of staff in scope teaching in each
// block, and who is free, teaching or unavailable in one block. Model: staffHeatmapModel (staff.ts).
export default function StaffHeatmapPage() {
  const view = useStaffView();
  const v = useModel(() => heatmapModel(view), [view]);
  return (
    <div>
      <PageHeading title="Weekly staff availability" description="See how many people are teaching in each slot, then open an individual schedule." />
      <StaffNav active="instructors/occupancy" readOnly={v.readOnly} />
      <ViewControls view={v} active={v.scope.active} onClear={() => people.clearScope()} sorts={v.sorts} sort={v.sort} onSort={(value) => people.setSort(value)}>
        <StaffFilters view={v} scope={v.scope} />
      </ViewControls>
      <div className="toolbar">
        <button id="print-staff-heatmap" type="button" onClick={() => window.print()}>
          {t('common.printView')}
        </button>
      </div>
      <UnscheduledNotice count={v.unscheduled} />
      <section className="panel">
        <div className="section-heading">
          <h2>{t('staff.teachingStaffHeatmap')}</h2>
          <small>
            {v.people} {t('staff.people')} · {t('staff.teachingMatchingStaff')}
          </small>
        </div>
        <HeatLegend less="Less busy" more="More busy" />
        {v.people ? (
          <HeatmapTable
            caption="Teaching staff availability by day and time"
            days={v.days}
            rows={v.rows}
            renderCell={(c) => (
              <button
                type="button"
                className={`heat-cell heat-${c.level}${c.selected ? ' is-selected' : ''}`}
                data-staff-slot-day={c.day}
                data-staff-slot-start={c.start}
                data-staff-slot-end={c.end}
                aria-pressed={c.selected}
                aria-label={`${tText(c.day)} ${c.start}: ${c.busy} / ${v.people} ${t('staff.teaching')}, ${c.free} ${t('common.free')}`}
                onClick={() => people.inspect(c.day, c.start, c.end)}
              >
                <strong>{c.percent}%</strong>
                <span>
                  {c.busy} / {v.people} {t('staff.teaching')}
                </span>
                <small>
                  {c.free} {t('common.free')}
                  {c.blocked ? ` · ${c.blocked} ${t('common.unavailable')}` : ''}
                </small>
              </button>
            )}
          />
        ) : (
          <p className="empty">{t('staff.noStaffMatchTheseFilters')}</p>
        )}
      </section>
      <section id="staff-slot-inspector" aria-live="polite">
        {v.inspector ? <Inspector s={v.inspector} /> : <div className="slot-hint">{t('staff.selectATimeSlotAbove')}</div>}
      </section>
    </div>
  );
}

function Inspector({ s }: { s: NonNullable<HeatmapView['inspector']> }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2 id="staff-slot-heading" tabIndex={-1}>
            {tText(s.day)} · {s.start}–{s.end}
          </h2>
          <small>
            {s.free} {t('common.free')} · {s.teaching} {t('staff.teaching')}
          </small>
        </div>
        <button id="staff-find-this-slot" type="button" onClick={() => people.findStaff()}>
          {t('staff.findStaffForThisTime')}
        </button>
      </div>
      <div className="panel-content slot-room-list">
        {s.people.map((p) => (
          <a className={'slot-room ' + p.style} href={p.href} key={p.email}>
            <div>
              <strong>{p.name}</strong>
              <small>{tText(p.role)}</small>
            </div>
            <span className={'room-status ' + p.style}>{tText(p.label)}</span>
            <small>{tText(p.detail)}</small>
          </a>
        ))}
        {!s.people.length && <p>{t('staff.noStaffMatchTheseFilters')}</p>}
      </div>
    </section>
  );
}
