import Calendar from '../Calendar.tsx';
import { useField } from '../fields.ts';
import { t, tText } from '../i18n.ts';
import { PageHeading, Stat } from '../ui.tsx';
import { UnscheduledNotice } from './common.tsx';
import { useModel } from '../hooks.ts';
import { editInStudio, routeEmail, scheduleModel, type ScheduleView } from './model.ts';
import { people, useStaffView } from './view.ts';

// A person's teaching week (#instructors/schedule/EMAIL): every lead, TA and LA assignment, the
// calendar with their role in each class, and overlaps. Model: staffScheduleModel (staff.ts).
export default function StaffSchedulePage() {
  const { weekends } = useStaffView();
  const email = routeEmail();
  const v = useModel(() => scheduleModel(email, weekends), [email, weekends]);
  if (v.missing)
    return (
      <div>
        <PageHeading title="Staff member not found" description="This person may have been renamed or removed." />
        <a className="button primary" href="#instructors">
          {t('staff.returnToTeachingStaff')}
        </a>
      </div>
    );
  return (
    <div>
      <a className="back" href="#instructors">
        ← {t('common.teachingStaff')}
      </a>
      <div className="page-heading">
        <div>
          <h1>{v.name}</h1>
          <p>{v.subtitle}</p>
        </div>
      </div>
      <div className="view-switch">
        <a href="#instructors">{t('staff.findTeachingStaff')}</a>
        <a href="#instructors/occupancy">{t('staff.weeklyStaffAvailability')}</a>
        <a href={'#instructors/edit/' + v.index}>{t('staff.detailsAvailability')}</a>
        <button id="print-person-schedule" type="button" onClick={() => window.print()}>
          {t('staff.printSchedule')}
        </button>
      </div>
      <Switcher v={v} />
      <div className="stats occupancy-stats">
        <Stat label={t('staff.role')} value={tText(v.role)} note={t('staff.includesAllLeadTaAnd')} />
        <Stat label={t('staff.assignedSessions')} value={v.assigned.length} note={`${v.assigned.length - v.scheduled} ${t('staff.stillNeedATime')}`} />
        <Stat label={t('staff.scheduledTeaching')} value={v.hours + ' h'} note={t('staff.weeklyBookedTimeOverlapsCount')} />
        <Stat label={t('staff.overlappingSessions')} value={v.conflicts} note={t('staff.reviewConflictsBeforeFinalizing')} />
      </div>
      <UnscheduledNotice count={v.unscheduled} />
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>{t('staff.weeklyTeachingSchedule')}</h2>
            <small>
              {v.email} · {t('staff.classesIncludeRoleAndClassroom')}
            </small>
          </div>
          <div className="schedule-legend">
            <span>▣ {t('common.lecture')}</span>
            <span>▤ {t('common.lab')}</span>
            <span>▧ {t('common.unavailable2')}</span>
          </div>
        </div>
        <Calendar model={v.calendar} label="Personal weekly timetable" />
      </section>
      <details className="panel" open>
        <summary>{t('staff.assignedClasses')}</summary>
        <div className="panel-content">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.class')}</th>
                  <th>{t('staff.assignment')}</th>
                  <th>{t('common.dayTime')}</th>
                  <th>{t('common.classroom')}</th>
                  <th>{t('common.leadInstructor')}</th>
                </tr>
              </thead>
              <tbody>
                {v.assigned.map((a) => (
                  <tr key={a.key}>
                    <td>
                      <a className="text-link" href={'#courses/edit/' + a.courseIndex}>
                        {a.name}
                      </a>
                    </td>
                    <td>{tText(a.assignment)}</td>
                    <td>{a.scheduled ? `${tText(a.day)} · ${a.start}–${a.end}` : t('staff.timeNotAssigned')}</td>
                    <td>
                      {a.classroom ? (
                        <a className="text-link" href={a.roomHref}>
                          {a.classroom}
                        </a>
                      ) : (
                        t('common.noRoom')
                      )}
                    </td>
                    <td>{a.instructor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!v.assigned.length && <p>{t('staff.noClassesAssignedYetOpen')}</p>}
        </div>
      </details>
      <div className="notice">
        {t('staff.personalAvailabilityIsEditedIn')} <a href={'#instructors/edit/' + v.index}>{t('staff.detailsAvailability')}</a>.{' '}
        {t('staff.unscheduledSessionsDoNotCount')}
      </div>
    </div>
  );
}

function Switcher({ v }: { v: Extract<ScheduleView, { missing: false }> }) {
  const person = useField(v, v.email, (el) => {
    location.hash = el.value ? '#instructors/schedule/' + encodeURIComponent(el.value) : '#instructors';
  });
  return (
    <section className="panel">
      <div className="panel-content room-switcher-bar">
        <label>
          {t('staff.staffMember')}
          <select id="staff-switcher" ref={person}>
            <option value="">{t('common.chooseAStaffMember')}</option>
            {v.choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="weekend-switch">
          <input id="staff-weekends-toggle" type="checkbox" checked={v.weekends} onChange={(e) => people.setWeekends(e.target.checked)} /> {t('common.showWeekends')}
        </label>
        <button type="button" className="primary" id="staff-edit-studio-btn" onClick={() => editInStudio(v.email)}>
          {t('common.editInTimetableStudio')}
        </button>
      </div>
    </section>
  );
}
