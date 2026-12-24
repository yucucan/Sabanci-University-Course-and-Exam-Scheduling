import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { t, tDay } from '../i18n.ts';
import RecordFields from '../RecordFields.tsx';
import { usualSlots } from '../core/university.ts';
import { clock } from '../core/workspace.ts';
import { closeDialog, useRecordDialog } from './dialogState.ts';
import { now } from '../hooks.ts';
import type { Meeting } from '../../../shared/workspace.ts';
import type { RecordDialogModel } from '../core/record-models.ts';

// The Add / Edit dialog of a record (#editor). Model: recordDialogModel (records.ts). The fields are
// uncontrolled and saved by the workspace's submit handler (app.ts), which reads them by name,
// together with the extra meetings ([data-meetings]).
// The form element stays between openings; its fields are drawn afresh for each one. Each change
// in the dialog is drawn at once (`now`), so code that reads the form right after a click or a
// change sees it.
export default function RecordDialog() {
  const v = useRecordDialog();
  const m = v.model;
  return (
    <form id="edit-form">
      <div className="dialog-heading">
        <h2 id="dialog-title">{m && t(m.title)}</h2>
        <button type="button" id="close-dialog" aria-label={t('records.close')} onClick={closeDialog}>
          ×
        </button>
      </div>
      {v.error && (
        <p className="dialog-error" role="alert">
          {v.error}
        </p>
      )}
      <div id="fields" className="form-grid">
        <Fragment key={v.opening}>{m && <Fields m={m} />}</Fragment>
      </div>
      <div className="dialog-actions">
        <button type="button" id="cancel" onClick={closeDialog}>
          {t('records.cancel')}
        </button>
        <button className="primary" type="submit">
          {t('records.saveChanges')}
        </button>
      </div>
    </form>
  );
}

const Fields = ({ m }: { m: RecordDialogModel }) => (
  <>
    {m.hint && <p>{t(m.hint)}</p>}
    <RecordFields fields={m.fields} />
    {m.meetings && <Meetings meetings={m.meetings} />}
  </>
);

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
      <legend>{t('records.additionalWeeklyMeetings')}</legend>
      <p>{t('records.useASeparateMeetingFor')}</p>
      <div data-meetings="">
        {rows.map(({ id, source }) => {
          // A saved meeting that waits for a time stays so until a day is chosen.
          const waiting = !source.day && Boolean(source.blocks);
          return (
          <div className="meeting-fields" key={id} data-meeting-source={JSON.stringify(source)} data-fixed-time={source.fixedTime === true ? 'true' : undefined}>
            <label>
              {t('common.day')}
              <select
                data-meeting-field="day"
                defaultValue={source.day || (waiting ? '' : meetings.days[0].toUpperCase())}
                ref={(el) => {
                  if (el && focus.current === id) focus.current = el;
                }}
              >
                {waiting && <option value="">{t('common.unassigned')}</option>}
                {meetings.days.map((day) => (
                  <option value={day.toUpperCase()} key={day}>
                    {tDay(day)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('records.start')}
              <input data-meeting-field="start" type="time" defaultValue={source.start || (waiting ? '' : clock(usualSlots()[0].start))} required={!waiting} />
            </label>
            <label>
              {t('records.end')}
              <input data-meeting-field="end" type="time" defaultValue={source.end || (waiting ? '' : clock(usualSlots()[0].end))} required={!waiting} />
            </label>
            <label>
              {t('records.room')}
              <select data-meeting-field="classroom" defaultValue={source.classroom || ''}>
                <option value="">{t('records.noRoomYet')}</option>
                {meetings.rooms.map((code) => (
                  <option value={code} key={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => now(() => setRows((list) => list.filter((row) => row.id !== id)))}>
              {t('records.removeMeeting')}
            </button>
          </div>
          );
        })}
      </div>
      <button type="button" data-add-meeting="" onClick={add}>
        {t('records.addMeeting')}
      </button>
    </fieldset>
  );
}
