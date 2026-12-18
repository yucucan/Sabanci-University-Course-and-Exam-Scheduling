import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import { useMemo, useReducer } from 'react';
import { now, sharedViewer, useModel } from '../hooks.ts';
import { useViewState } from '../viewState.ts';
import { courseView, FILTERS, SORTS, type Filter } from './view.ts';
import { notify } from '../core/app.ts';
import { courseListModel } from '../core/proposal.js';
import type { Choice } from '../core/record-models.ts';

type Page = ReturnType<typeof courseListModel> & {
  filters: Record<Filter, string>;
  sorts: Choice[];
  active: number;
  refused: number;
  readOnly: boolean;
};
type Actions = ReturnType<typeof actions>;

// The Courses list (#courses): the catalogue with its filters and sort, each course's In schedule
// switch, and the faculty intake register. Model: courseListModel (proposal.js). The switches and
// the Add, Edit and Delete buttons use the workspace click handlers ([data-course-schedule] in
// proposal.js, [data-action] in app.js). The filters and order are the page's (view.ts).
const OPEN_STATUSES = ['Not specified', 'Planned', 'Open', 'Closed'];

export default function CoursesPage() {
  const view = useViewState(courseView);
  // A refused capacity draws the page again, so the field shows the saved value.
  const [refused, refuse] = useReducer((n: number) => n + 1, 0);
  const model = useModel(() => courseListModel(view), [view]);
  const v = useMemo((): Page => {
    const filters = Object.fromEntries((Object.keys(FILTERS) as Filter[]).map((key) => [key, view[key]])) as Record<Filter, string>;
    const sorts: Choice[] = SORTS.map(([value, label]) => ({ value, label }));
    // A column heading can sort by any column; the Sort list then names that column too.
    if (!SORTS.some(([value]) => value === view.sort)) {
      const key = view.sort.replace('-desc', ''),
        column = model.columns.find((col) => col.key === key);
      sorts.push({ value: view.sort, label: `${column?.label || key}: ${view.sort.endsWith('-desc') ? 'descending' : 'ascending'}` });
    }
    return { ...model, filters, sorts, active: Object.values(filters).filter((value) => value !== '').length, refused, readOnly: sharedViewer() };
  }, [model, view, refused]);
  const c = actions(refuse);
  return (
    <div>
      <PageHeading title="Courses" description="Explore the course catalogue and collect the inputs needed for a teaching plan." />
      <p className="course-schedule-hint">
        <strong>{t('Semester planning:')}</strong>{' '}
        {t(
          'switch a course Off to leave its sections and labs out of this plan. Its records and assignments are kept so you can switch it back On for another semester. This setting is separate from the faculty’s Open status.',
        )}
      </p>
      <ViewControls view={v} active={v.active} onClear={() => c.clearFilters()} sorts={v.sorts} sort={v.sort} onSort={(value) => c.setSort(value)}>
        <Filters v={v} c={c} />
      </ViewControls>
      <section className="panel">
        <div className="panel-content">
          <CourseTable v={v} c={c} />
        </div>
      </section>
      <IntakeRegister register={v.register} />
    </div>
  );
}

interface SelectProps {
  id: string;
  label: string;
  value: string;
  options: Choice[];
  placeholder: string;
  onChange: (value: string) => void;
  view: unknown;
}

function Select({ id, label, value, options, placeholder, onChange, view }: SelectProps) {
  const field = useField(view, value, (el) => onChange(el.value));
  return (
    <label>
      {t(label)}
      <select id={id} ref={field}>
        <option value="">{t(placeholder)}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {t(o.label)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Filters({ v, c }: { v: Page; c: Actions }) {
  const f = v.filters;
  const search = useField(v, f.query, (el) => c.setQuery(el.value), 'input');
  const min = useField(v, f.min, (el) => c.setFilter('min', el.value));
  const max = useField(v, f.max, (el) => c.setFilter('max', el.value));
  const plain = (values: string[]) => values.map((value) => ({ value, label: value }));
  return (
    <section className="panel course-filter-panel">
      <div className="panel-content filter-bar">
        <label>
          {t('Search courses')}
          <input id="course-search" type="search" placeholder={t('Course code, title, or notes')} ref={search} />
        </label>
        <Select id="course-department" label="Subject" value={f.department} options={v.departments} placeholder="All subjects" onChange={(value: string) => c.setFilter('department', value)} view={v} />
        <Select id="course-status" label="Open status" value={f.status} options={plain(OPEN_STATUSES)} placeholder="All statuses" onChange={(value) => c.setFilter('status', value)} view={v} />
        <Select
          id="course-schedule-status"
          label="In this semester’s schedule"
          value={f.scheduleStatus}
          options={plain(['On', 'Off'])}
          placeholder="All courses"
          onChange={(value) => c.setFilter('scheduleStatus', value)}
          view={v}
        />
        <label>
          {t('Minimum capacity')}
          <input id="course-min" type="number" min="0" step="1" placeholder={t('Any')} ref={min} />
        </label>
        <label>
          {t('Maximum capacity')}
          <input id="course-max" type="number" min="0" step="1" placeholder={t('Any')} ref={max} />
        </label>
      </div>
    </section>
  );
}

function CourseTable({ v, c }: { v: Page; c: Actions }) {
  const order = (key: string): 'ascending' | 'descending' | 'none' => (v.sort === key ? 'ascending' : v.sort === key + '-desc' ? 'descending' : 'none');
  return (
    <div className="data-table" data-key="courses">
      <div className="toolbar">
        <button type="button" className="primary" data-action="add" data-key="courses" disabled={v.readOnly}>
          + {t('Add course')}
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {v.columns.map((col) => (
                <th scope="col" aria-sort={order(col.key)} key={col.key}>
                  <button type="button" className="sort-button" data-sort={col.key} onClick={() => c.sortColumn(col.key)}>
                    {t(col.label)} <span aria-hidden="true">{{ ascending: '↑', descending: '↓', none: '↕' }[order(col.key)]}</span>
                  </button>
                </th>
              ))}
              <th>{t('Actions')}</th>
            </tr>
          </thead>
          <tbody>
            {v.rows.map((row) => (
              <CourseRow row={row} columns={v.columns} readOnly={v.readOnly} key={row.index} />
            ))}
          </tbody>
        </table>
        {!v.rows.length && (
          <p id="courses-empty" className="empty">
            {t(v.total ? 'No courses match these filters. Clear a filter or broaden the capacity range.' : 'No records yet. Add the first one above.')}
          </p>
        )}
      </div>
      <small className="row-count">
        {v.rows.length} {t('of')} {v.total} {t('courses')}
      </small>
    </div>
  );
}

function CourseRow({ row, columns, readOnly }: { row: Page['rows'][number]; columns: Page['columns']; readOnly: boolean }) {
  const cell = (key: string) => {
    if (key === 'name')
      return (
        <>
          {row.name}
          <br />
          <a className="text-link" href={'#courses/edit/' + row.index}>
            {row.sections ? `${row.sections} ${t(row.sections === 1 ? 'section' : 'sections')}` : t('Add sections')}
          </a>
        </>
      );
    if (key === 'scheduleStatus')
      return (
        <button
          type="button"
          role="switch"
          aria-checked={row.enabled}
          aria-label={`${t('Include')} ${row.code} ${t('in this semester’s schedule')}`}
          data-course-schedule={row.index}
          className={'course-schedule-switch' + (row.enabled ? ' is-on' : '')}
          disabled={readOnly}
        >
          <span className="switch-track" aria-hidden="true" />
          <span>{t(row.enabled ? 'On' : 'Off')}</span>
        </button>
      );
    return String(row.cells[key]);
  };
  return (
    <tr data-row-index={row.index} className={row.enabled ? undefined : 'course-excluded'}>
      {columns.map((col) => (
        <td key={col.key}>{cell(col.key)}</td>
      ))}
      <td>
        <div className="actions">
          <a className="tag" href={'#courses/edit/' + row.index}>
            {t('Open')}
          </a>
          <button type="button" data-action="edit" data-key="courses" data-index={row.index} disabled={readOnly}>
            {t('Edit')}
          </button>
          <button type="button" className="danger" data-action="delete" data-key="courses" data-index={row.index} disabled={readOnly}>
            {t('Delete')}
          </button>
        </div>
      </td>
    </tr>
  );
}

// Folded away at first; it keeps whatever the user opened while the list redraws.
function IntakeRegister({ register }: { register: Page['register'] }) {
  return (
    <details className="panel">
      <summary>{t('Faculty intake register · Department spreadsheet (#2) columns')}</summary>
      <div className="panel-content">
        <p className="muted">
          {t(
            'Mirrors the 18 columns collected from faculties via the internal intake system alongside catalogue ECTS. Instructor and Room columns record initial faculty requests; review placements in Schedule review or edit them per section.',
          )}
        </p>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t('Faculty intake register; scroll horizontally for all columns')}>
          <table className="intake-register">
            <thead>
              <tr>
                {register.columns.map((label) => (
                  <th scope="col" key={label}>
                    {t(label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {register.rows.map((row) => (
                <tr data-intake-index={row.index} key={row.index}>
                  {row.cells.map((value, column) => (
                    <td key={column}>
                      {column === 0 ? (
                        <a className="text-link" href={'#courses/edit/' + row.index}>
                          {value}
                        </a>
                      ) : value !== '' ? (
                        value
                      ) : (
                        <span className="muted">{t('Not supplied')}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  );
}

// The page's changes to its filters and order. A capacity must be a nonnegative whole number (or
// blank), and the minimum cannot exceed the maximum; a refused value is undone.
function actions(refuse: () => void) {
  const refuseWith = (message: string) => {
    notify(message);
    now(refuse);
  };
  return {
    clearFilters: () => courseView.clear(),
    // Search runs as you type.
    setQuery: (query: string) => courseView.set({ query }),
    setFilter(key: Filter, value: string) {
      if (['min', 'max'].includes(key) && value !== '' && !/^\d+$/.test(value.trim())) return refuseWith('Enter a nonnegative whole capacity, or leave it blank.');
      const next = { ...courseView.get(), [key]: value };
      if (next.min !== '' && next.max !== '' && Number(next.min) > Number(next.max)) return refuseWith('Minimum capacity cannot exceed maximum capacity.');
      courseView.set({ [key]: value });
    },
    setSort: (sort: string) => courseView.set({ sort }),
    // A column heading: ascending first, then descending.
    sortColumn: (key: string) => courseView.set((state) => ({ sort: state.sort === key ? key + '-desc' : key })),
  };
}
