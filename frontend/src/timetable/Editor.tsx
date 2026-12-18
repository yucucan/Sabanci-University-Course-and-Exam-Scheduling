import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { t } from '../i18n.ts';
import { studio } from './store.ts';
import type { EditorView } from './model.ts';

type Of<T extends EditorView['type']> = Extract<EditorView, { type: T }>;

// The studio's side panel: edit the selected session, assign a session to an empty slot, or a
// summary of the focused classroom or person.
export default function Editor({ editor }: { editor: EditorView }) {
  if (editor.type === 'edit') return <EditPlacement key={editor.key + '|' + editor.version} e={editor} />;
  if (editor.type === 'assign') return <AssignSlot e={editor} />;
  if (editor.type === 'room' || editor.type === 'person') return <FocusSummary e={editor} />;
  return (
    <aside className="panel timetable-editor-card">
      <div className="section-heading">
        <h2>{t('Timetable Editor')}</h2>
      </div>
      <div className="panel-content">
        <p className="muted">
          {t('Select a classroom or an instructor, or click any class block on the calendar to edit its day, time slot, room, or instructor directly.')}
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
            {t('Close ×')}
          </button>
        )}
        {aside}
      </div>
      <div className="panel-content">{children}</div>
    </aside>
  );
}

function EditPlacement({ e }: { e: Of<'edit'> }) {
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
    <Card title={t('Edit Placement')} label={t('Edit selected session')} onClose={() => studio().deselect()}>
      <div className="editor-session-meta">
        <strong>{e.label}</strong>
        <span>{e.course}</span>
        <div className="editor-badges">
          <span className="tag">
            {e.demand} {t('students')}
          </span>
          <span className="tag">{e.room ? `${e.room.code} · ${e.room.capacity} ${t('seats')}` : t('No room')}</span>
        </div>
      </div>
      <form id="studio-edit-form" className="studio-form" onSubmit={submit}>
        <label>
          {t('Day')}
          <select name="day" value={day} onChange={(ev) => setDay(ev.target.value)}>
            {e.days.map((d) => (
              <option key={d.value} value={d.value}>
                {t(d.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Time slot')}
          <select name="slot" value={slotValue} onChange={(ev) => setSlot(ev.target.value)}>
            {slots.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Classroom')}
          <select name="classroom" defaultValue={e.classroom}>
            <option value="">{t('Unassigned')}</option>
            <optgroup label={`${t('Fits')} ${e.demand} ${t('students')}`}>
              {e.fitRooms.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </optgroup>
            {e.smallRooms.length > 0 && (
              <optgroup label={t('Smaller rooms')}>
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
          {t('Lead instructor')}
          <select name="instructor" defaultValue={e.instructor}>
            <option value="">{t('Unassigned')}</option>
            {e.staff.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="weekend-switch">
          <input type="checkbox" name="fixedTime" defaultChecked={e.fixedTime} /> {t('Lock meeting time')}
        </label>
        <div className="studio-form-actions">
          <button type="submit" className="primary">
            {t('Save placement')}
          </button>
          <button type="button" data-studio-unplace onClick={() => studio().unplace()}>
            {t('Unplace time')}
          </button>
        </div>
      </form>
      <p className="studio-tip">{t('Tip: Click any highlighted green slot on the calendar to move this class in one click.')}</p>
      <a className="text-link" href={'#courses/edit/' + e.courseIndex}>
        {t('Open full course record')} ↗
      </a>
    </Card>
  );
}

function AssignSlot({ e }: { e: Of<'assign'> }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    studio().place(String(new FormData(event.currentTarget).get('sessionKey') || ''));
  };
  return (
    <Card title={`${t('Assign')} ${t(e.day)} ${e.start}`} onClose={() => studio().clearSlot()}>
      <p className="muted">
        {t('Place a section into')} <strong>{e.target}</strong> ({t(e.day)} {e.start}–{e.end}).
      </p>
      <form id="studio-place-slot-form" className="studio-form" onSubmit={submit}>
        <label>
          {t('Session')}
          <select name="sessionKey">
            {e.candidates.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="primary">
          {t('Assign here')}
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
          {t(room ? 'Full room view' : 'Full staff view')} ↗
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
              {e.hours} {t('hrs/week')}
            </strong>{' '}
            {t('booked across')} {e.sessions.length} {t('session(s)')}.{' '}
            {t('Click any class block to move its time or room, or turn on Paint Availability.')}
          </>
        ) : (
          <>
            {t('Target')}: {e.target} {t('hrs/day')}.{' '}
            {t('Click any class block to edit its slot, or toggle Paint Availability to mark preferred/unavailable hours.')}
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
        {!e.sessions.length && <p className="muted">{t(room ? 'No scheduled classes in this classroom.' : 'No scheduled classes for this person.')}</p>}
      </div>
    </Card>
  );
}
