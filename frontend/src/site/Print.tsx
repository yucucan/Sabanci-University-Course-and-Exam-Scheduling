import { memo, startTransition, useEffect, useState } from 'react';
import { data } from '../core/app.ts';
import { staffName } from '../core/staff.ts';
import { now, useModel } from '../hooks.ts';
import { sessionsOf } from '../timetable/model.ts';
import { allSessions, isScheduled, personName, seatsText, type Session } from './model.ts';
import { blockText } from './Timetable.tsx';
import { useSemesters } from './App.tsx';
import { Combo, Segments } from './ui.tsx';
import { Key, Week } from './week.tsx';
import { N, T } from './text.ts';

interface Page { value: string; title: string; note: string; capacity: number; sessions: Session[] }
const Sheet = memo(function Sheet({ page: p, kind, name }: { page: Page; kind: 'room' | 'person'; name: string }) {
  const text = blockText(kind, p.capacity);
  return <section className="sheet"><h1>{p.title} <span className="muted" style={{ fontSize: 15, fontWeight: 400 }}>{[name, p.note].filter(Boolean).join(', ')}</span></h1><Week sessions={p.sessions} right={text.right} lines={text.lines} hour={48} /><Key sessions={p.sessions} /></section>;
});

/** The timetable on paper or as PDF: one landscape page for each room or person. */
export function PrintPage({ view }: { view: string }) {
  const kind = view === 'person' ? 'person' : 'room', { name } = useSemesters();
  const [one, setOne] = useState('');
  const pages = useModel((): Page[] => {
    const pool = allSessions().filter(isScheduled);
    const list = kind === 'room' ? data.classrooms.map((r) => ({ value: r.code, title: r.code, note: seatsText(r.capacity), capacity: r.capacity })) : data.instructors.map((p) => ({ value: staffName(p), title: personName(p), note: p.department, capacity: 0 }));
    return list.map((x) => ({ ...x, sessions: sessionsOf(kind, x.value, pool) })).filter((x) => x.sessions.length).sort((a, b) => a.title.localeCompare(b.title, 'tr', { numeric: true }));
  }, [kind]);
  const shown = one ? pages.filter((p) => p.value === one) : pages;
  // A few sheets at a time, so that the page answers meanwhile; all of them once it is printed.
  const [drawn, setDrawn] = useState(4);
  useEffect(() => {
    if (drawn >= shown.length) return;
    const timer = setTimeout(() => startTransition(() => setDrawn((n) => n + 4)), 20);
    return () => clearTimeout(timer);
  }, [drawn, shown.length]);
  useEffect(() => {
    const all = () => now(() => setDrawn(Infinity));
    window.addEventListener('beforeprint', all);
    return () => window.removeEventListener('beforeprint', all);
  }, []);
  return (
    <>
      <div className="no-print">
        <div className="head"><h1>{T('Timetable as PDF')}</h1>
          <Segments label={T('One page for each')} value={kind} choices={[['room', T('Classroom')], ['person', T('Person')]]} onChange={(v) => { setOne(''); location.hash = 'print/' + v; }} />
          <Combo label={T('Which')} width={230} value={one} choices={[{ value: '', label: kind === 'room' ? T('All classrooms') : T('All people') }, ...pages.map((p) => ({ value: p.value, label: p.title }))]} onChange={setOne} />
          <span className="grow" /><button type="button" className="primary" disabled={!shown.length} onClick={() => window.print()}>{T('Save as PDF or print')}</button></div>
        <p className="muted" style={{ margin: '10px 0 26px' }}>{N(shown.length, '{n} page.', '{n} pages.')} {T('In the print window, choose “Save as PDF” as the printer.')}</p>
      </div>
      {shown.slice(0, drawn).map((p) => <Sheet key={p.value} page={p} kind={kind} name={name} />)}
    </>
  );
}
