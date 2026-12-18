import { useField } from '../fields.ts';
import { t, tDay, tRole, type MessageKey } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import { StaffFilters, StaffNav, UnscheduledNotice } from './common.tsx';
import { useMemo } from 'react';
import { useModel } from '../hooks.ts';
import { baseKey, finderBase, finderModel, type FinderView } from './model.ts';
import { people, useStaffView } from './view.ts';

// The staff finder (#instructors): who is free, teaching or unavailable for the whole of a time
// window. Model: staffFinderModel (staff.ts). Add, Edit and Delete use the workspace's record
// dialogs (the [data-action] handler in app.ts).
const STATUSES: [string, MessageKey][] = [
  ['free', 'occupancy.free'],
  ['busy', 'staff.teaching2'],
  ['blocked', 'common.unavailable2'],
  ['conflict', 'staff.scheduleConflict'],
];

export default function StaffFinderPage() {
  const view = useStaffView();
  const key = baseKey(view);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const base = useModel(() => finderBase(view), [key]);
  const v = useMemo(() => finderModel(view, base), [view, base]);
  return (
    <div>
      <PageHeading title='common.teachingStaff' description='staff.findInstructorsTeachingAssistantsAnd' />
      <StaffNav active="instructors" readOnly={v.readOnly} />
      <ViewControls view={v} active={v.active} onClear={() => people.clearFinder()} sorts={v.sorts} sort={v.sort} onSort={(value) => people.setSort(value)}>
        <TimeWindow v={v} />
        <StaffFilters view={v} scope={v.scope} />
        <Search v={v} />
      </ViewControls>
      {v.valid ? (
        <div className="stats occupancy-stats">
          <Stat label={t('staff.matchingStaff')} value={v.matching} note={t('staff.withinTheSelectedRolesAnd')} />
          <Stat label={t('common.freeStaff')} value={v.free} note={t('staff.availableForTheWholeRequested')} />
          <Stat label={t('staff.teaching2')} value={v.teaching} note={t('staff.atLeastOneAssignedClass')} />
          <Stat label={t('common.unavailable2')} value={v.blocked} note={t('staff.restrictedByPersonalAvailability')} />
        </div>
      ) : (
        <div className="notice" role="alert">
          {t('common.chooseADayAndAn')}
        </div>
      )}
      <UnscheduledNotice count={v.unscheduled} />
      {v.noAssistants && (
        <div className="notice">{t('staff.addAStaffMemberWith')}</div>
      )}
      <Results v={v} />
    </div>
  );
}

function TimeWindow({ v }: { v: FinderView }) {
  const day = useField(v, v.day, (el) => people.setWindow('day', el.value));
  const start = useField(v, v.start, (el) => people.setWindow('start', el.value));
  const end = useField(v, v.end, (el) => people.setWindow('end', el.value));
  const status = useField(v, v.status, (el) => people.setWindow('status', el.value));
  return (
    <section className="panel time-picker">
      <div className="panel-content">
        <div className="section-kicker">{t('staff.checkStaffAvailability')}</div>
        <div className="filter-bar">
          <label>
            {t('common.day')}
            <select id="staff-day" ref={day}>
              <option value="">{t('common.allDays')}</option>
              {v.days.map((d) => (
                <option key={d.value} value={d.value}>
                  {tDay(d.label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('common.from')}
            <input id="staff-start" type="time" ref={start} />
          </label>
          <label>
            {t('common.until')}
            <input id="staff-end" type="time" ref={end} />
          </label>
          <label>
            {t('common.status')}
            <select id="staff-status" ref={status}>
              <option value="">{t('common.allStatuses')}</option>
              {STATUSES.map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
          <button id="staff-show-heatmap" type="button" onClick={() => people.showInWeek()}>
            {t('staff.showInWeeklyView')}
          </button>
        </div>
        <small>{t('staff.freeMeansNoAssignedClass')}</small>
      </div>
    </section>
  );
}

function Search({ v }: { v: FinderView }) {
  const search = useField(v, v.query, (el) => people.setQuery(el.value), 'input');
  return (
    <label className="room-search">
      {t('staff.searchTeachingStaff')}
      <input id="staff-search" type="search" placeholder={t('staff.nameEmailRoleOrDepartment')} ref={search} />
    </label>
  );
}

function Results({ v }: { v: FinderView }) {
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>{t('staff.teachingTeam')}</h2>
        <span id="staff-count">
          {v.rows.length} {t('staff.peopleShown')}
        </span>
      </div>
      <div className="panel-content">
        <div className="table-wrap">
          <table className="staff-results">
            <thead>
              <tr>
                <th scope="col">{t('staff.staffMember')}</th>
                <th scope="col">{t('staff.roleDepartment')}</th>
                <th scope="col">{t('common.status')}</th>
                <th scope="col">
                  {t('staff.teachingHours')} · {v.day ? t('staff.selectedDay') : t('staff.weekly')}
                </th>
                <th scope="col">{t('staff.classesInThisInterval')}</th>
                <th scope="col">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr className="staff-result" key={r.email}>
                  <td>
                    <a className="room-name" href={r.href}>
                      <strong>{r.name} ↗</strong>
                      <span>{r.email}</span>
                    </a>
                  </td>
                  <td>
                    <strong>{tRole(r.role)}</strong>
                    <small>
                      {r.department} · {r.faculty}
                    </small>
                  </td>
                  <td>
                    <span className={'room-status ' + r.style}>{t(r.label)}</span>
                  </td>
                  <td>
                    {r.hours} {t('staff.hours')}
                    <small>
                      {r.min}–{r.max} {t('staff.hoursDayTarget')}
                      {r.aboveMax ? ' · ' + t('staff.aboveMaximum') : ''}
                    </small>
                  </td>
                  <td>
                    {r.sessions.map((s) => (
                      <a className="class-link" href={'#courses/edit/' + s.courseIndex} key={s.key}>
                        {s.name}
                        <small>
                          {tDay(s.day)} · {s.start}–{s.end} · {s.classroom} · {tRole(s.assignment)}
                        </small>
                      </a>
                    ))}
                    {!r.sessions.length && <span className="muted">{t('staff.noAssignedClassInThis')}</span>}
                  </td>
                  <td>
                    <div className="actions">
                      <a className="tag" href={r.href}>
                        {t('staff.schedule')}
                      </a>
                      <a className="tag" href={'#instructors/edit/' + r.index}>
                        {t('common.details')}
                      </a>
                      <button type="button" data-action="edit" data-key="instructors" data-index={r.index} disabled={v.readOnly}>
                        {t('common.edit')}
                      </button>
                      <button type="button" className="danger" data-action="delete" data-key="instructors" data-index={r.index} disabled={v.readOnly}>
                        {t('common.delete')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!v.rows.length && (
          <p id="staff-empty" className="empty">
            {v.valid ? t('staff.noStaffMatchTheseFilters2') : t('staff.selectAValidDayAnd')}
          </p>
        )}
      </div>
    </section>
  );
}
