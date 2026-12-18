import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import { people } from './view.ts';
import type { HeatmapView } from './model.ts';

// Links between the staff finder and weekly availability, and Add staff member.
export function StaffNav({ active, readOnly }: { active: string; readOnly: boolean }) {
  return (
    <div className="view-switch">
      {[
        ['instructors', 'Find teaching staff'],
        ['instructors/occupancy', 'Weekly staff availability'],
      ].map(([route, label]) => (
        <a key={route} href={'#' + route} {...(route === active ? { className: 'selected', 'aria-current': 'page' } : {})}>
          {t(label)}
        </a>
      ))}
      <button type="button" className="primary" data-action="add" data-key="instructors" disabled={readOnly}>
        + {t('Add staff member')}
      </button>
    </div>
  );
}

// Faculty, department and staff roles (staffInScope in staff.ts).
export function StaffFilters({ view, scope }: { view: unknown; scope: HeatmapView['scope'] }) {
  const faculty = useField(view, scope.faculty, (el) => people.setScope('faculty', el.value));
  const department = useField(view, scope.department, (el) => people.setScope('department', el.value));
  const toggleRole = (role: string) =>
    people.setScope(
      'roles',
      scope.roles.filter((x) => (x.value === role ? !x.checked : x.checked)).map((x) => x.value),
    );
  return (
    <section className="panel staff-filter-panel">
      <div className="panel-content">
        <div className="filter-bar">
          <label>
            {t('Faculty')}
            <select id="staff-faculty" ref={faculty}>
              <option value="">{t('All faculties')}</option>
              {scope.faculties.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label>
            {t('Department')}
            <select id="staff-department" ref={department}>
              <option value="">{t('All departments')}</option>
              {scope.departments.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <button id="clear-staff-filters" type="button" onClick={() => people.clearScope()}>
            {t('Clear filters')}
          </button>
        </div>
        <fieldset className="type-filters">
          <legend>
            {t('Staff roles')} <span>{t('Select any combination · none selected means all roles')}</span>
          </legend>
          {scope.roles.map((role) => (
            <label className="type-chip" key={role.value}>
              <input type="checkbox" data-staff-role={role.value} checked={role.checked} onChange={() => toggleRole(role.value)} />
              <span>{t(role.value)}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </section>
  );
}

export function UnscheduledNotice({ count }: { count: number }) {
  if (!count) return null;
  return (
    <div className="notice">
      {count} {t('assigned session(s) have no day/time and are excluded from availability.')} <a href="#timetable">{t('Review unassigned sessions →')}</a>
    </div>
  );
}
