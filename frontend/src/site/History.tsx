import { useEffect } from 'react';
import { ask } from '../core/confirm.ts';
import { semesters } from '../core/shared.ts';
import { useSemesters } from './App.tsx';
import { Empty, usePages } from './ui.tsx';
import { getLang } from '../i18n.ts';
import { T } from './text.ts';

const LABELS: Record<string, () => string> = {
  'Manual edit': () => T('Change on the site'), 'Applied course run': () => T('New timetable'), 'Applied exam run': () => T('New exam plan'), 'Applied import': () => T('Update from Excel'),
};
/** The server's own words for a revision, in the site's. */
export const revisionText = (label: string): string => {
  if (LABELS[label]) return LABELS[label]();
  if (/^(create|initial|start|new)/i.test(label)) return T('Semester created');
  if (/undo|undid/i.test(label)) return T('Change undone');
  if (/import/i.test(label)) return T('Update from Excel');
  if (/exam/i.test(label)) return T('New exam plan');
  if (/course|run|timetable|schedule/i.test(label)) return T('New timetable');
  return T('Change on the site');
};
const when = (value: string) => new Date(value).toLocaleString(getLang() === 'tr' ? 'tr' : 'en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export function History() {
  const s = useSemesters();
  useEffect(() => { void semesters.loadHistory(); }, [s.term, s.revision]);
  const [rows, pager] = usePages(s.history, s.term || '');
  return (
    <>
      <div className="head"><h1>{T('Change history')}</h1><span className="muted">{s.name}</span></div>
      <p className="muted" style={{ margin: '6px 0 14px' }}>{T('Undo takes back that one change and keeps the later ones.')}</p>
      {rows.length ? <div style={{ maxWidth: 860 }}>{rows.map((r) => (
        <div className="li" key={r.revision}><span>{revisionText(r.label)}<small>{when(r.saved_at)}</small></span>
          {r.revision > 1 && <button type="button" disabled={s.busy || s.pending} onClick={() => ask({ text: T('Take back this change from {time}?', { time: when(r.saved_at) }), action: 'app.undo' }, () => void semesters.undo(r.revision))}>{T('Undo')}</button>}</div>
      ))}{pager}</div> : <Empty title={T('No changes yet')} />}
    </>
  );
}
