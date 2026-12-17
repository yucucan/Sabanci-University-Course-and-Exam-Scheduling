import { useField } from '../fields.js';
import { t } from '../i18n.js';
import { studio, useTimetable } from './store.js';
import Calendar from '../Calendar.jsx';
import Editor from './Editor.jsx';

// Weekly timetable (#timetable): focus on a classroom, a teacher or a course and edit placements on
// the calendar. State and checks: timetableStudio and studioCommit (proposal.js) through
// timetable-bridge.js.
const MODES = [
  ['classroom', 'Classroom Timetable'],
  ['instructor', 'Instructor Timetable'],
  ['course', 'Course Timetable'],
];
const FOCUS = [
  ['classroom', 'timetable-classroom', 'Classroom', 'All classrooms', 'classroom'],
  ['instructor', 'timetable-instructor', 'Teaching staff', 'All teaching staff', 'instructor'],
  ['course', 'timetable-course', 'Courses', 'All enabled courses', 'course'],
];
const STEP_TITLES = { classroom: 'classroom', instructor: 'instructor', course: 'course' };

export default function TimetablePage() {
  const [v, ref] = useTimetable();
  return (
    <div ref={ref}>
      <div className="page-heading">
        <div>
          <h1>{t('Weekly timetable')}</h1>
          <p>{t('Focus on a classroom, instructor, or course to inspect and edit its weekly schedule directly.')}</p>
        </div>
      </div>
      <StudioBar v={v} />
      <Summary v={v} />
      <div className="timetable-studio-grid">
        <section className="panel">
          <div className="section-heading">
            <h2>{v.title}</h2>
            <small>
              {t(
                v.paint
                  ? 'Click any :40 slot to cycle Available → Preferred → Unavailable'
                  : '08:40–19:30 · click a block to edit or click an empty slot to assign',
              )}
            </small>
          </div>
          <Calendar model={v.calendar} onSelect={(key) => studio().select(key, true)} onSlot={(slot) => studio().clickSlot(slot)} />
        </section>
        <Editor editor={v.editor} />
      </div>
      <Awaiting v={v} />
    </div>
  );
}

function StudioBar({ v }) {
  const bridge = studio();
  return (
    <section className="panel timetable-studio-bar">
      <div className="panel-content">
        <div className="studio-mode-row">
          <div className="studio-mode-tabs" role="tablist" aria-label={t('Timetable focus mode')}>
            {MODES.map(([mode, label]) => (
              <button key={mode} type="button" className={v.mode === mode ? 'is-active' : undefined} data-studio-mode={mode} onClick={() => bridge.setMode(mode)}>
                {t(label)}
              </button>
            ))}
            {v.allCampusTab && (
              <button type="button" className={v.mode === 'all' ? 'is-active' : undefined} data-studio-mode="all" onClick={() => bridge.setMode('all')}>
                {t('All-Campus')}
              </button>
            )}
          </div>
          {v.canPaint && (
            <button type="button" id="studio-paint-btn" className={v.paint ? 'primary' : undefined} aria-pressed={v.paint} onClick={() => bridge.togglePaint()}>
              ✎ {t('Paint Availability')}
              {v.paint ? ' (ON)' : ''}
            </button>
          )}
        </div>
        {v.buildings && (
          <div className="studio-building-pills">
            {v.buildings.map((b) => (
              <button
                key={b.value}
                type="button"
                className={'chip' + (v.building === b.value ? ' is-active' : '')}
                aria-pressed={v.building === b.value}
                data-studio-bldg={b.value}
                onClick={() => bridge.setBuilding(b.value)}
              >
                {b.label}
              </button>
            ))}
          </div>
        )}
        {v.departments && <Departments v={v} />}
        <div className="filter-bar studio-selectors">
          {FOCUS.map(([kind, id, label, all]) => (
            <Focus key={kind} v={v} kind={kind} id={id} label={label} all={all} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Departments({ v }) {
  const field = useField(v, v.department, (el) => studio().setDepartment(el.value));
  return (
    <div className="studio-building-pills">
      <label style={{ minWidth: 210 }}>
        {t('Department')}
        <select id="studio-dept-filter" ref={field}>
          <option value="">
            {t('All departments')} ({v.staffCount})
          </option>
          {v.departments.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function Focus({ v, kind, id, label, all }) {
  const field = useField(v, v.filters[kind], (el) => studio().setFocus(kind, el.value));
  return (
    <div className="studio-stepper-wrap">
      <label>
        {t(label)}
        <select id={id} ref={field}>
          <option value="">{t(all)}</option>
          {v.choices[kind].map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {v.steppers[kind] && (
        <div className="studio-step-btns">
          <button type="button" data-studio-step="-1" title={t('Previous ' + STEP_TITLES[kind])} aria-label={t('Previous ' + STEP_TITLES[kind])} onClick={() => studio().step(-1)}>
            ◀
          </button>
          <button type="button" data-studio-step="1" title={t('Next ' + STEP_TITLES[kind])} aria-label={t('Next ' + STEP_TITLES[kind])} onClick={() => studio().step(1)}>
            ▶
          </button>
        </div>
      )}
    </div>
  );
}

function Summary({ v }) {
  return (
    <div className="timetable-summary">
      <span>
        <b>{v.scheduled}</b> {t('scheduled sessions')}
      </span>
      <span>
        <b>{v.awaiting}</b> {t('awaiting a time')}
      </span>
      <label className="weekend-switch">
        <input id="show-weekends" type="checkbox" checked={v.weekends} onChange={(e) => studio().setWeekends(e.target.checked)} />{' '}
        {t('Show weekends')}
      </label>
      <button id="clear-timetable-focus" type="button" onClick={() => studio().clearFocus()}>
        {t('Clear filters')}
      </button>
      <button id="print-timetable" type="button" onClick={() => studio().print()}>
        {t('Print timetable')}
      </button>
    </div>
  );
}

function Awaiting({ v }) {
  return (
    <details className="panel" open>
      <summary>{t('Awaiting a time')}</summary>
      <div className="panel-content">
        {v.unplaced.length > 0 && (
          <p>
            <button type="button" className="primary" data-open-fit-all>
              {t('Find ways to fit unplaced sessions →')}
            </button>
          </p>
        )}
        {v.unplaced.map((s) => (
          <div className="unscheduled-row" key={s.key}>
            <div>
              <strong>{s.name}</strong>
              <small>{s.detail}</small>
            </div>
            <div className="actions">
              <button type="button" className="tag" data-studio-pick={s.key} onClick={() => studio().select(s.key, false)}>
                {t('Place in studio')}
              </button>
              <a className="tag" href={'#courses/edit/' + s.courseIndex}>
                {t('Edit course →')}
              </a>
            </div>
          </div>
        ))}
        {!v.unplaced.length && <p>{t('All created sessions have an assigned time. Catalogue entries without sections are not scheduled offerings.')}</p>}
      </div>
    </details>
  );
}
