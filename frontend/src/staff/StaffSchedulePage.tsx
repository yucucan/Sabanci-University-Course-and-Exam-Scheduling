import Calendar from '../Calendar.tsx';
import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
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
          {t('Return to teaching staff')}
        </a>
      </div>
    );
  return (
    <div>
      <a className="back" href="#instructors">
        ← {t('Teaching staff')}
      </a>
      <div className="page-heading">
        <div>
          <h1>{v.name}</h1>
          <p>{v.subtitle}</p>
        </div>
      </div>
      <div className="view-switch">
        <a href="#instructors">{t('Find teaching staff')}</a>
        <a href="#instructors/occupancy">{t('Weekly staff availability')}</a>
        <a href={'#instructors/edit/' + v.index}>{t('Details & availability')}</a>
        <button id="print-person-schedule" type="button" onClick={() => window.print()}>
          {t('Print schedule')}
        </button>
      </div>
      <Switcher v={v} />
      <div className="stats occupancy-stats">
        <Stat label={t('Role')} value={t(v.role)} note={t('Includes all lead, TA, and LA assignments')} />
        <Stat label={t('Assigned sessions')} value={v.assigned.length} note={`${v.assigned.length - v.scheduled} ${t('still need a time')}`} />
        <Stat label={t('Scheduled teaching')} value={v.hours + ' h'} note={t('Weekly booked time; overlaps count once')} />
        <Stat label={t('Overlapping sessions')} value={v.conflicts} note={t('Review conflicts before finalizing')} />
      </div>
      <UnscheduledNotice count={v.unscheduled} />
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>{t('Weekly teaching schedule')}</h2>
            <small>
              {v.email} · {t('classes include role and classroom')}
            </small>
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
        <summary>{t('Assigned classes')}</summary>
        <div className="panel-content">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('Class')}</th>
                  <th>{t('Assignment')}</th>
                  <th>{t('Day / time')}</th>
                  <th>{t('Classroom')}</th>
                  <th>{t('Lead instructor')}</th>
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
                    <td>{t(a.assignment)}</td>
                    <td>{a.scheduled ? `${t(a.day)} · ${a.start}–${a.end}` : t('Time not assigned')}</td>
                    <td>
                      {a.classroom ? (
                        <a className="text-link" href={a.roomHref}>
                          {a.classroom}
                        </a>
                      ) : (
                        t('No room')
                      )}
                    </td>
                    <td>{a.instructor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!v.assigned.length && <p>{t('No classes assigned yet. Open a course to assign this person as lead instructor, TA, or LA.')}</p>}
        </div>
      </details>
      <div className="notice">
        {t('Personal availability is edited in')} <a href={'#instructors/edit/' + v.index}>{t('Details & availability')}</a>.{' '}
        {t('Unscheduled sessions do not count as teaching time. All scheduled sessions are treated as occurring every week.')}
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
          {t('Staff member')}
          <select id="staff-switcher" ref={person}>
            <option value="">{t('Choose a staff member')}</option>
            {v.choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="weekend-switch">
          <input id="staff-weekends-toggle" type="checkbox" checked={v.weekends} onChange={(e) => people.setWeekends(e.target.checked)} /> {t('Show weekends')}
        </label>
        <button type="button" className="primary" id="staff-edit-studio-btn" onClick={() => editInStudio(v.email)}>
          {t('Edit in Timetable Studio →')}
        </button>
      </div>
    </section>
  );
}
