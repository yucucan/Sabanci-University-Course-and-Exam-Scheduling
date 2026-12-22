import { useField } from '../fields.ts';
import { t, type MessageKey } from '../i18n.ts';
import { studio, useTimetable } from './store.ts';
import Calendar from '../Calendar.tsx';
import Editor from './Editor.tsx';
import type { FocusKind, TimetableView } from './model.ts';

// Weekly timetable (#timetable): focus on a classroom, a teacher or a course and edit placements on
// the calendar. State and checks: timetableStudio and studioCommit (proposal.ts), called
// from ./model.ts.
const MODES = [
  ['classroom', 'common.classroomTimetable'],
  ['instructor', 'common.instructorTimetable'],
  ['course', 'common.courseTimetable'],
] as const;
const FOCUS = [
  ['classroom', 'timetable-classroom', 'common.classroom', 'timetable.allClassrooms', 'classroom'],
  ['instructor', 'timetable-instructor', 'common.teachingStaff', 'exams.allTeachingStaff', 'instructor'],
  ['course', 'timetable-course', 'app.courses', 'timetable.allEnabledCourses', 'course'],
] as const;
const STEP_TITLES = {
  classroom: ['occupancy.previousClassroom', 'occupancy.nextClassroom'],
  instructor: ['timetable.previousInstructor', 'timetable.nextInstructor'],
  course: ['timetable.previousCourse', 'timetable.nextCourse'],
} satisfies Record<FocusKind, [MessageKey, MessageKey]>;

export default function TimetablePage() {
  const v = useTimetable();
  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>{t('timetable.weeklyTimetable')}</h1>
          <p>{t('timetable.focusOnAClassroomInstructor')}</p>
        </div>
      </div>
      <StudioBar v={v} />
      <Summary v={v} />
      <div className="timetable-studio-grid">
        <section className="panel">
          <div className="section-heading">
            <h2>{v.title}</h2>
            <small>
              {v.paint ? t('timetable.clickAny40SlotTo') : t('timetable.08401930Click')}
            </small>
          </div>
          <Calendar model={v.calendar} onSelect={(key) => studio().select(key, true)} onSlot={(slot) => studio().clickSlot(slot)} />
        </section>
        <Editor editor={v.editor} readOnly={v.readOnly} />
      </div>
      <Awaiting v={v} />
    </div>
  );
}

function StudioBar({ v }: { v: TimetableView }) {
  const actions = studio();
  return (
    <section className="panel timetable-studio-bar">
      <div className="panel-content">
        <div className="studio-mode-row">
          <div className="studio-mode-tabs" role="tablist" aria-label={t('timetable.timetableFocusMode')}>
            {MODES.map(([mode, label]) => (
              <button key={mode} type="button" className={v.mode === mode ? 'is-active' : undefined} data-studio-mode={mode} onClick={() => actions.setMode(mode)}>
                {t(label)}
              </button>
            ))}
            {v.allCampusTab && (
              <button type="button" className={v.mode === 'all' ? 'is-active' : undefined} data-studio-mode="all" onClick={() => actions.setMode('all')}>
                {t('timetable.allCampus')}
              </button>
            )}
          </div>
          {v.canPaint && (
            <button type="button" id="studio-paint-btn" className={v.paint ? 'primary' : undefined} aria-pressed={v.paint} disabled={v.readOnly} onClick={() => actions.togglePaint()}>
              ✎ {t('timetable.paintAvailability')}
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
                onClick={() => actions.setBuilding(b.value)}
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

function Departments({ v }: { v: TimetableView }) {
  const field = useField(v, v.department, (el) => studio().setDepartment(el.value));
  return (
    <div className="studio-building-pills">
      <label style={{ minWidth: 210 }}>
        {t('common.department')}
        <select id="studio-dept-filter" ref={field}>
          <option value="">
            {t('common.allDepartments')} ({v.staffCount})
          </option>
          {(v.departments ?? []).map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function Focus({ v, kind, id, label, all }: { v: TimetableView; kind: FocusKind; id: string; label: MessageKey; all: MessageKey }) {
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
          <button type="button" data-studio-step="-1" title={t(STEP_TITLES[kind][0])} aria-label={t(STEP_TITLES[kind][0])} onClick={() => studio().step(-1)}>
            ◀
          </button>
          <button type="button" data-studio-step="1" title={t(STEP_TITLES[kind][1])} aria-label={t(STEP_TITLES[kind][1])} onClick={() => studio().step(1)}>
            ▶
          </button>
        </div>
      )}
    </div>
  );
}

function Summary({ v }: { v: TimetableView }) {
  return (
    <div className="timetable-summary">
      <span>
        <b>{v.scheduled}</b> {t('timetable.scheduledSessions')}
      </span>
      <span>
        <b>{v.awaiting}</b> {t('timetable.awaitingATime')}
      </span>
      <label className="weekend-switch">
        <input id="show-weekends" type="checkbox" checked={v.weekends} onChange={(e) => studio().setWeekends(e.target.checked)} />{' '}
        {t('common.showWeekends')}
      </label>
      <button id="clear-timetable-focus" type="button" onClick={() => studio().clearFocus()}>
        {t('common.clearFilters')}
      </button>
      <button id="print-timetable" type="button" onClick={() => studio().print()}>
        {t('common.printTimetable')}
      </button>
    </div>
  );
}

function Awaiting({ v }: { v: TimetableView }) {
  return (
    <details className="panel" open>
      <summary>{t('timetable.awaitingATime2')}</summary>
      <div className="panel-content">
        {v.unplaced.length > 0 && (
          <p>
            <button type="button" className="primary" data-open-fit-all>
              {t('timetable.findWaysToFitUnplaced')}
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
                {t('timetable.placeInStudio')}
              </button>
              <a className="tag" href={'#courses/edit/' + s.courseIndex}>
                {t('timetable.editCourse')}
              </a>
            </div>
          </div>
        ))}
        {!v.unplaced.length && <p>{t('timetable.allCreatedSessionsHaveAn')}</p>}
      </div>
    </details>
  );
}
