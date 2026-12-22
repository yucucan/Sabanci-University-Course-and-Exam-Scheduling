import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { t, tDay } from '../i18n.ts';
import { studio } from './store.ts';
import type { EditorView } from './model.ts';

type Of<T extends EditorView['type']> = Extract<EditorView, { type: T }>;

// The studio's side panel: edit the selected session, assign a session to an empty slot, or a
// summary of the focused classroom or person.
export default function Editor({ editor, readOnly = false }: { editor: EditorView; readOnly?: boolean }) {
  if (editor.type === 'edit') return <EditPlacement key={editor.key + '|' + editor.version} e={editor} readOnly={readOnly} />;
  if (editor.type === 'assign') return <AssignSlot e={editor} readOnly={readOnly} />;
  if (editor.type === 'room' || editor.type === 'person') return <FocusSummary e={editor} />;
  return (
    <aside className="panel timetable-editor-card">
      <div className="section-heading">
        <h2>{t('timetable.timetableEditor')}</h2>
      </div>
      <div className="panel-content">
        <p className="muted">
          {t('timetable.selectAClassroomOrAn')}
        </p>
      </div>
    </aside>
  );
}

interface CardProps {
  title: string;
  onClose?: () => void;
  aside?: ReactNode;
  children: ReactNode;
  label?: string;
}

function Card({ title, onClose, aside, children, label }: CardProps) {
  return (
    <aside className="panel timetable-editor-card" aria-label={label}>
      <div className="section-heading">
        <h2>{title}</h2>
        {onClose && (
          <button type="button" className="text-link" onClick={onClose}>
            {t('timetable.close')}
          </button>
        )}
        {aside}
      </div>
      <div className="panel-content">{children}</div>
    </aside>
  );
}

function EditPlacement({ e, readOnly }: { e: Of<'edit'>; readOnly: boolean }) {
  const [day, setDay] = useState(e.day);
  // The time slots follow the chosen day; the saved slot stays selected when that day offers it.
  const slots = useMemo(() => (day === e.day ? e.slots : studio().slots(day)), [day, e]);
  const [slot, setSlot] = useState(e.slot);
  const slotValue = slots.some((s) => s.value === slot) ? slot : slots[0]?.value || '';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    studio().save({
      day,
      slot: slotValue,
      classroom: String(form.get('classroom') || ''),
      instructor: String(form.get('instructor') || ''),
      fixedTime: form.has('fixedTime'),
    });
  };
  return (
    <Card title={t('timetable.editPlacement')} label={t('timetable.editSelectedSession')} onClose={() => studio().deselect()}>
      <div className="editor-session-meta">
        <strong>{e.label}</strong>
        <span>{e.course}</span>
        <div className="editor-badges">
          <span className="tag">
            {e.demand} {t('timetable.students')}
          </span>
          <span className="tag">{e.room ? `${e.room.code} · ${e.room.capacity} ${t('common.seats')}` : t('common.noRoom')}</span>
        </div>
      </div>
      <form id="studio-edit-form" className="studio-form" onSubmit={submit}>
        <label>
          {t('common.day')}
          <select name="day" value={day} onChange={(ev) => setDay(ev.target.value)}>
            {e.days.map((d) => (
              <option key={d.value} value={d.value}>
                {tDay(d.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('timetable.timeSlot')}
          <select name="slot" value={slotValue} onChange={(ev) => setSlot(ev.target.value)}>
            {slots.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('common.classroom')}
          <select name="classroom" defaultValue={e.classroom}>
            <option value="">{t('common.unassigned')}</option>
            <optgroup label={`${t('timetable.fits')} ${e.demand} ${t('timetable.students')}`}>
              {e.fitRooms.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </optgroup>
            {e.smallRooms.length > 0 && (
              <optgroup label={t('timetable.smallerRooms')}>
                {e.smallRooms.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label>
          {t('common.leadInstructor')}
          <select name="instructor" defaultValue={e.instructor}>
            <option value="">{t('common.unassigned')}</option>
            {e.staff.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="weekend-switch">
          <input type="checkbox" name="fixedTime" defaultChecked={e.fixedTime} /> {t('timetable.lockMeetingTime')}
        </label>
        <div className="studio-form-actions">
          <button type="submit" className="primary" disabled={readOnly}>
            {t('timetable.savePlacement')}
          </button>
          <button type="button" data-studio-unplace disabled={readOnly} onClick={() => studio().unplace()}>
            {t('timetable.unplaceTime')}
          </button>
        </div>
      </form>
      <p className="studio-tip">{t('timetable.tipClickAnyHighlightedGreen')}</p>
      <a className="text-link" href={'#courses/edit/' + e.courseIndex}>
        {t('timetable.openFullCourseRecord')} ↗
      </a>
    </Card>
  );
}

function AssignSlot({ e, readOnly }: { e: Of<'assign'>; readOnly: boolean }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    studio().place(String(new FormData(event.currentTarget).get('sessionKey') || ''));
  };
  return (
    <Card title={`${t('timetable.assign')} ${tDay(e.day)} ${e.start}`} onClose={() => studio().clearSlot()}>
      <p className="muted">
        {t('timetable.placeASectionInto')} <strong>{e.target}</strong> ({tDay(e.day)} {e.start}–{e.end}).
      </p>
      <form id="studio-place-slot-form" className="studio-form" onSubmit={submit}>
        <label>
          {t('timetable.session')}
          <select name="sessionKey" disabled={readOnly}>
            {e.candidates.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="primary" disabled={readOnly}>
          {t('timetable.assignHere')}
        </button>
      </form>
    </Card>
  );
}

function FocusSummary({ e }: { e: Of<'room'> | Of<'person'> }) {
  const room = e.type === 'room';
  return (
    <Card
      title={e.title}
      aside={
        <a href={e.href}>
          {room ? t('timetable.fullRoomView') : t('timetable.fullStaffView')} ↗
        </a>
      }
    >
      <div className="editor-badges" style={{ marginBottom: 10 }}>
        {e.tags.map((tag) => (
          <span className="tag" key={tag}>
            {tag}
          </span>
        ))}
      </div>
      <p className="muted">
        {room ? (
          <>
            <strong>
              {e.hours} {t('timetable.hrsWeek')}
            </strong>{' '}
            {t('timetable.bookedAcross')} {e.sessions.length} {t('timetable.sessionS')}.{' '}
            {t('timetable.clickAnyClassBlockTo2')}
          </>
        ) : (
          <>
            {t('timetable.target')}: {e.target} {t('timetable.hrsDay')}.{' '}
            {t('timetable.clickAnyClassBlockTo')}
          </>
        )}
      </p>
      <div className="studio-session-list">
        {e.sessions.map((s) => (
          <button type="button" className="studio-session-item" key={s.key} data-studio-pick={s.key} onClick={() => studio().select(s.key, false)}>
            <strong>{s.label}</strong>
            <span>{s.detail}</span>
          </button>
        ))}
        {!e.sessions.length && <p className="muted">{room ? t('timetable.noScheduledClassesInThis') : t('timetable.noScheduledClassesForThis')}</p>}
      </div>
    </Card>
  );
}
