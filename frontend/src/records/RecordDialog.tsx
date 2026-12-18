import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { t } from '../i18n.ts';
import RecordFields from '../RecordFields.tsx';
import { closeDialog, useRecordDialog } from './dialogState.ts';
import { now } from '../hooks.ts';
import type { Meeting } from '../../../shared/workspace.ts';
import type { RecordDialogModel, RecordField } from '../core/record-models.ts';

// The Add / Edit dialog of a record (#editor). Model: recordDialogModel (records.ts). The fields are
// uncontrolled and saved by the workspace's submit handler (app.ts), which reads them by name,
// together with the extra meetings ([data-meetings]) and exam room coverage ([data-coverage-room]).
// The form element stays between openings; its fields are drawn afresh for each one. Each change
// in the dialog is drawn at once (`now`), so code that reads the form right after a click or a
// change sees it.
export default function RecordDialog() {
  const v = useRecordDialog();
  const m = v.model;
  return (
    <form id="edit-form">
      <div className="dialog-heading">
        <h2 id="dialog-title">{m && `${t(m.adding ? 'Add' : 'Edit')} · ${t(m.title)}`}</h2>
        <button type="button" id="close-dialog" aria-label={t('Close')} onClick={closeDialog}>
          ×
        </button>
      </div>
      {v.error && (
        <p className="dialog-error" role="alert">
          {t(v.error)}
        </p>
      )}
      <div id="fields" className="form-grid">
        <Fragment key={v.opening}>{m && <Fields m={m} />}</Fragment>
      </div>
      <div className="dialog-actions">
        <button type="button" id="cancel" onClick={closeDialog}>
          {t('Cancel')}
        </button>
        <button className="primary" type="submit">
          {t('Save changes')}
        </button>
      </div>
    </form>
  );
}

function Fields({ m }: { m: RecordDialogModel }) {
  // The exam's first room (Classroom) and extra rooms decide which rooms need coverage.
  const initial = String(m.fields.find((f) => f.key === 'classroom')?.value || '');
  const [room, setRoom] = useState(initial);
  const [extra, setExtra] = useState<string[]>(m.examRooms?.extra || []);
  const onSelect = (key: string, el: HTMLSelectElement) => {
    if (key === 'classroom') now(() => setRoom(el.value));
  };
  return (
    <>
      {m.hint && <p className={m.hint.className}>{t(m.hint.text)}</p>}
      <RecordFields fields={m.fields} onSelect={onSelect} custom={m.staffPicker ? { staffEmails: (field: RecordField) => <StaffPicker field={field} /> } : {}} />
      {m.examRooms && (
        <>
          <label>
            {t('Additional exam rooms')}
            <select name="extraRooms" multiple defaultValue={m.examRooms.extra} onChange={(e) => now(() => setExtra(Array.from(e.target.selectedOptions, (o) => o.value)))}>
              {m.examRooms.rooms.map((code) => (
                <option value={code} key={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <RoomCoverage examRooms={m.examRooms} rooms={room ? [...new Set([room, ...extra])] : []} />
        </>
      )}
      {m.meetings && <Meetings meetings={m.meetings} />}
    </>
  );
}

// A proctor and an optional surname range for each extra room of the exam.
function RoomCoverage({ examRooms, rooms }: { examRooms: NonNullable<RecordDialogModel['examRooms']>; rooms: string[] }) {
  const details = new Map(examRooms.details.map((d) => [d.room, d]));
  return (
    <fieldset className="meeting-editor" hidden={!rooms.length}>
      <legend>{t('Room coverage')}</legend>
      {rooms.map((code, i) => {
        const detail = details.get(code);
        return (
          <div data-coverage-room={code} key={code}>
            <strong>{code}</strong>{' '}
            {i === 0 ? (
              t('Primary room uses the assigned invigilator.')
            ) : (
              <label>
                {t('Proctor')}{' '}
                <select defaultValue={detail?.staff || ''}>
                  <option value="">{t('Unassigned')}</option>
                  {examRooms.staff.map((p) => (
                    <option value={p.email} key={p.email}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('Surname range (optional)')} <input maxLength={100} defaultValue={detail?.range || ''} />
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}

// Extra weekly meetings of a section or lab, one per part of a split pattern such as 2 + 1.
let nextMeeting = 0;
function Meetings({ meetings }: { meetings: NonNullable<RecordDialogModel['meetings']> }) {
  const [rows, setRows] = useState(() => meetings.list.map((source) => ({ id: nextMeeting++, source })));
  // The id of a meeting just added, then its Day list, which is focused once drawn.
  const focus = useRef<number | HTMLSelectElement | null>(null);
  useLayoutEffect(() => {
    if (focus.current instanceof HTMLSelectElement) focus.current.focus();
    focus.current = null;
  });
  function add(event: MouseEvent<HTMLButtonElement>) {
    const room = (event.currentTarget.form?.elements.namedItem('classroom') as HTMLSelectElement | null)?.value || '';
    const id = nextMeeting++;
    focus.current = id;
    now(() => setRows((list) => [...list, { id, source: { classroom: room } as Partial<Meeting> }]));
  }
  return (
    <fieldset className="meeting-editor">
      <legend>{t('Additional weekly meetings')}</legend>
      <p>{t('Use a separate meeting for each part of a split pattern such as 2 + 1 or 2 + 2. Each meeting can occupy one, two, or three consecutive teaching blocks.')}</p>
      <div data-meetings="">
        {rows.map(({ id, source }) => (
          <div className="meeting-fields" key={id} data-meeting-source={JSON.stringify(source)} data-fixed-time={source.fixedTime === true ? 'true' : undefined}>
            <label>
              {t('Day')}
              <select
                data-meeting-field="day"
                defaultValue={source.day || meetings.days[0].toUpperCase()}
                ref={(el) => {
                  if (el && focus.current === id) focus.current = el;
                }}
              >
                {meetings.days.map((day) => (
                  <option value={day.toUpperCase()} key={day}>
                    {t(day)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Start')}
              <input data-meeting-field="start" type="time" defaultValue={source.start || '08:40'} required />
            </label>
            <label>
              {t('End')}
              <input data-meeting-field="end" type="time" defaultValue={source.end || '09:30'} required />
            </label>
            <label>
              {t('Room')}
              <select data-meeting-field="classroom" defaultValue={source.classroom || ''}>
                <option value="">{t('No room yet')}</option>
                {meetings.rooms.map((code) => (
                  <option value={code} key={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => now(() => setRows((list) => list.filter((row) => row.id !== id)))}>
              {t('Remove meeting')}
            </button>
          </div>
        ))}
      </div>
      <button type="button" data-add-meeting="" onClick={add}>
        {t('Add meeting')}
      </button>
    </fieldset>
  );
}

// A constraint's teaching staff: the list keeps its form name (staffEmails) but is hidden; staff
// are added one at a time from a picker, or the constraint is marked independent of staff.
function StaffPicker({ field }: { field: RecordField }) {
  const [selected, setSelected] = useState<string[]>(Array.isArray(field.value) ? field.value : []);
  const [independent, setIndependent] = useState(field.value.length === 0);
  const [pick, setPick] = useState('');
  const picker = useRef<HTMLSelectElement>(null);
  const options = field.options || [];
  const available = options.filter((o) => !selected.includes(o.value));
  const chosen = options.filter((o) => selected.includes(o.value));
  useLayoutEffect(() => {
    picker.current?.setCustomValidity(!independent && !selected.length ? t('Add a staff member or select Independent of teaching staff.') : '');
  });
  const addStaff = () => {
    const value = picker.current?.value;
    if (!value) return;
    now(() => {
      setSelected((list) => [...list, value]);
      setPick('');
    });
    picker.current?.focus();
  };
  return (
    <>
      <label hidden>
        {t(field.label)}
        <select name="staffEmails" multiple size={5} value={selected} disabled={independent} onChange={() => {}}>
          {options.map((o) => (
            <option value={o.value} key={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="constraint-staff-picker">
        <legend>{t('Teaching staff')}</legend>
        <label className="constraint-independent">
          <input
            type="checkbox"
            checked={independent}
            onChange={(e) => {
              now(() => setIndependent(e.target.checked));
              if (!e.target.checked) setTimeout(() => picker.current?.focus());
            }}
          />{' '}
          {t('Independent of teaching staff')}
        </label>
        <div className="constraint-staff-controls" hidden={independent}>
          <ul className="constraint-staff-members" aria-label={t('Linked teaching staff')} hidden={!chosen.length}>
            {chosen.map((o) => (
              <li key={o.value}>
                <span>{o.label}</span>{' '}
                <button
                  type="button"
                  data-remove-staff={o.value}
                  aria-label={`${t('Remove')} ${o.label}`}
                  onClick={() => {
                    now(() => setSelected((list) => list.filter((v) => v !== o.value)));
                    picker.current?.focus();
                  }}
                >
                  {t('Remove')}
                </button>
              </li>
            ))}
          </ul>
          <div className="constraint-staff-add">
            <label>
              {t('Add teaching staff')}
              <select ref={picker} aria-describedby="constraint-staff-picker-help" disabled={independent} value={pick} onChange={(e) => now(() => setPick(e.target.value))}>
                <option value="">{t(available.length ? 'Choose a staff member' : 'No more staff to add')}</option>
                {available.map((o) => (
                  <option value={o.value} key={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={!pick} onClick={addStaff}>
              {t('Add')}
            </button>
          </div>
          <small id="constraint-staff-picker-help">{t('Choose a staff member and select Add.')}</small>
        </div>
      </fieldset>
    </>
  );
}
