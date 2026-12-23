import { Component, useEffect, useLayoutEffect, useReducer, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { data } from '../core/app.ts';
import { shell } from '../core/react-shell.ts';
import { semesters } from '../core/shared.ts';
import { ask } from '../core/confirm.ts';
import { useModel } from '../hooks.ts';
import { findings, personName, seatsText } from './model.ts';
import { exportExams, exportSemester } from './book.ts';
import { centre, Combo, Cover, Icon, Menu, Modal, Thumb } from './ui.tsx';
import { Overview } from './Overview.tsx';
import { Timetable } from './Timetable.tsx';
import { Problems } from './Problems.tsx';
import { Exams } from './Exams.tsx';
import { CoursePage, Courses } from './Courses.tsx';
import { Classrooms, RoomPage } from './Classrooms.tsx';
import { PersonPage, Staff } from './Staff.tsx';
import { Rules } from './Rules.tsx';
import { Settings } from './Settings.tsx';
import { Help } from './Help.tsx';
import { History } from './History.tsx';
import { NewSemester, UpdateFromExcel } from './NewSemester.tsx';
import { PrintPage } from './Print.tsx';
import { getLang } from '../i18n.ts';
import { N, T } from './text.ts';

export function useSemesters() {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => semesters.subscribe(refresh), []);
  return semesters.snapshot();
}

const TABS: [string, () => string][] = [
  ['overview', () => T('Overview')], ['timetable', () => T('Timetable')], ['problems', () => T('Problems')], ['exams', () => T('Exams')],
  ['courses', () => T('Courses')], ['classrooms', () => T('Classrooms')], ['staff', () => T('Teaching staff')], ['rules', () => T('Rules')],
];

/** The number of conflicts for the tab: counted after the page has drawn, once for a burst of changes. */
function useConflicts(): number {
  const tick = useSyncExternalStore((l) => shell.subscribe(l), () => shell.view().tick);
  const [n, setN] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setN(findings().problems.length), 250);
    return () => clearTimeout(timer);
  }, [tick]);
  return n;
}

export default function App() {
  const { route } = useSyncExternalStore((l) => shell.subscribe(l), shell.view);
  const s = useSemesters();
  const [page = '', ...rest] = route.split('/');
  // Without a semester there is nothing to look at yet: the page starts with an Excel file.
  const starting = s.online && s.ready && !s.term && !s.error;
  const full = page === 'new' || starting;
  // Before the other effects: they measure the header, which this hides or shows.
  useLayoutEffect(() => { document.body.classList.toggle('full', full); }, [full]);
  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  if (!s.ready) return <Frame page={page}><div className="empty running"><i /> {T('Opening your semester…')}</div></Frame>;
  if (s.error) return <Frame page={page}><div className="empty"><h1>{T('Your semesters could not be opened')}</h1><p style={{ margin: '12px 0 18px' }}>{s.error}</p><button type="button" className="primary" onClick={() => location.reload()}>{T('Try again')}</button></div></Frame>;
  if (full) return <Guard key="new"><NewSemester first={!s.terms.length} /></Guard>;
  const index = Number(rest[0]);
  const known = TABS.some(([key]) => key === page) || ['settings', 'help', 'history', 'print'].includes(page);
  return (
    <Frame page={known ? page : 'overview'}>
      <Guard key={(s.term || '') + route + getLang()}>
        {page === 'timetable' ? <Timetable />
          : page === 'problems' ? <Problems />
          : page === 'exams' ? <Exams view={rest[0] || ''} />
          : page === 'courses' ? (rest[0] ? <CoursePage index={index} /> : <Courses />)
          : page === 'classrooms' ? (rest[0] && rest[0] !== 'use' ? <RoomPage index={index} /> : <Classrooms use={rest[0] === 'use'} />)
          : page === 'staff' ? (rest[0] ? <PersonPage index={index} /> : <Staff />)
          : page === 'rules' ? <Rules view={rest[0] || ''} />
          : page === 'settings' ? <Settings view={rest[0] || ''} />
          : page === 'help' ? <Help />
          : page === 'history' ? <History />
          : page === 'print' ? <PrintPage view={rest[0] || 'room'} />
          : <Overview />}
      </Guard>
    </Frame>
  );
}

/** A page that fails leaves the rest of the site working. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="empty"><h1>{T('This page could not be shown')}</h1><p style={{ margin: '12px 0 18px' }}>{T('Your data is safe. Reload the page to try again.')}</p><button type="button" className="primary" onClick={() => location.reload()}>{T('Reload')}</button></div>;
  }
}

function Frame({ page, children }: { page: string; children: ReactNode }) {
  const top = document.getElementById('top'), spine = document.getElementById('spine');
  const s = useSemesters();
  const id = s.term || 'defterdar', name = s.name || T('Fall 2026');
  useEffect(() => { const skip = document.querySelector('.skip-link'); if (skip) skip.textContent = T('Skip to the page'); });
  return (
    <>
      {spine && createPortal(<Cover id={id} name={name} width={240} height={1800} options={{ big: 60, small: 70, whirl: 5, strip: [60, 24] }} className="" />, spine)}
      {top && createPortal(<Top page={page} />, top)}
      {children}
    </>
  );
}

function Top({ page }: { page: string }) {
  const s = useSemesters();
  const conflicts = useConflicts();
  const [dialog, setDialog] = useState<'rename' | 'update' | ''>('');
  const run = s.jobs.find((j) => j.kind !== 'import' && ['queued', 'running'].includes(j.status));
  const at = page.split('/')[0];
  // On a phone the tabs scroll sideways: the open one comes into view.
  useEffect(() => {
    const tabs = document.querySelector<HTMLElement>('.tabs'), open = tabs?.querySelector<HTMLElement>('[aria-current]');
    if (tabs && open) centre(tabs, open);
  }, [at]);
  return (
    <>
      <div className="r1">
        <a className="logo" href="#overview">Defterdar</a>
        {s.online && <SemesterMenu s={s} onDialog={setDialog} />}
        {run && <a className="plain running" href={run.kind === 'courses' ? '#timetable' : '#exams'} title={run.kind === 'courses' ? T('Creating the timetable…') : T('Placing exams…')}><i /> <span>{run.kind === 'courses' ? T('Creating the timetable…') : T('Placing exams…')}</span></a>}
        <SiteSearch />
        <button type="button" className="plain" disabled={!s.canUndo} onClick={() => void semesters.undo()}>{T('Undo')}</button>
        <ExportMenu name={s.name} />
        <a className="plain" href="#settings" aria-current={at === 'settings' ? 'page' : undefined}>{T('Settings')}</a>
        <a className="plain" href="#help" aria-current={at === 'help' ? 'page' : undefined}>{T('Help')}</a>
      </div>
      <nav className="tabs" aria-label={T('Pages')}>
        {TABS.map(([key, text]) => (
          <a key={key} href={'#' + key} aria-current={at === key ? 'page' : undefined}><span data-text={text()}>{text()}</span>{key === 'problems' && conflicts > 0 && <b aria-label={N(conflicts, '{n} conflict', '{n} conflicts')}>{conflicts}</b>}</a>
        ))}
      </nav>
      {s.saveError && (
        <div className="notice bad" role="alert">
          <span>{T('Your last change is not saved.')} {s.saveError}</span>
          <button type="button" onClick={() => void semesters.retrySave()}>{T('Save again')}</button>
          <button type="button" onClick={() => ask({ text: T('Give up the change that could not be saved?'), action: 'semester.giveUp', danger: true }, () => void semesters.discardEdits())}>{T('Give up the change')}</button>
        </div>
      )}
      {dialog === 'rename' && <Rename id={s.term!} name={s.name} onClose={() => setDialog('')} />}
      {dialog === 'update' && <UpdateFromExcel name={s.name} onClose={() => { semesters.stopReading(); setDialog(''); }} onDone={() => setDialog('')} />}
    </>
  );
}

function SemesterMenu({ s, onDialog }: { s: ReturnType<typeof semesters.snapshot>; onDialog: (d: 'rename' | 'update') => void }) {
  if (!s.term) return null;
  return (
    <Menu className="plain sem" button={<><Thumb id={s.term} name={s.name} /><span>{s.name}</span> {Icon.down}</>}>
      {(close) => (
        <>
          <div className="list">
            {s.terms.map((entry) => (
              <button type="button" className="item" key={entry.id} disabled={s.busy} onClick={() => { close(); if (entry.id !== s.term) void semesters.open(entry.id); }}>
                <Thumb id={entry.id} name={entry.name} />
                <span><b>{entry.name}</b><small>{N(entry.id === s.term ? data.courses.length : entry.courses || 0, '{n} course', '{n} courses')}</small></span>
                {entry.id === s.term && <em>{T('Open')}</em>}
              </button>
            ))}
          </div>
          <hr />
          <a className="item link" href="#new">{T('New semester')}</a>
          <hr />
          <button type="button" className="item" onClick={() => { close(); onDialog('update'); }}>{T('Update from Excel')}</button>
          <a className="item" href="#history">{T('Change history')}</a>
          <button type="button" className="item" onClick={() => { close(); onDialog('rename'); }}>{T('Rename')}</button>
          <button type="button" className="item no" onClick={() => { close(); ask({ text: T('Delete {name}? Its timetable, exams and change history are removed, and this cannot be undone.', { name: s.name }), action: 'semester.delete', danger: true }, () => void semesters.remove(s.term!)); }}>{T('Delete semester')}</button>
        </>
      )}
    </Menu>
  );
}

function Rename({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [value, setValue] = useState(name);
  return (
    <Modal title={T('Rename semester')} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (value.trim() && (await semesters.rename(id, value.trim()))) onClose(); }}>
        <label className="f" style={{ marginTop: 20 }}>{T('Semester name')}<input value={value} maxLength={120} autoFocus required onChange={(e) => setValue(e.target.value)} /></label>
        <div className="acts"><button className="primary">{T('Save')}</button><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
      </form>
    </Modal>
  );
}

function ExportMenu({ name }: { name: string }) {
  const title = name || T('Fall 2026');
  return (
    <Menu right button={<>{T('Export')} {Icon.down}</>}>
      {(close) => (
        <>
          <button type="button" className="item" onClick={() => { close(); exportSemester(title); }}><span><b>{T('Whole semester, Excel')}</b><small>{T('Same sheets and columns as the file you uploaded')}</small></span></button>
          <a className="item" href="#print/room"><span><b>{T('Timetable, PDF')}</b><small>{T('One page per classroom or person')}</small></span></a>
          <button type="button" className="item" disabled={!data.exams.length} onClick={() => { close(); exportExams(title); }}><span><b>{T('Exam list, Excel')}</b><small>{T('Dates, times and classrooms')}</small></span></button>
        </>
      )}
    </Menu>
  );
}

function SiteSearch() {
  const choices = useModel(() => [
    ...data.courses.map((c, i) => ({ value: 'courses/' + i, label: c.code, note: c.name === c.code ? '' : c.name, group: T('Courses') })),
    ...data.classrooms.map((r, i) => ({ value: 'classrooms/' + i, label: r.code, note: seatsText(r.capacity), group: T('Classrooms') })),
    ...data.instructors.map((p, i) => ({ value: 'staff/' + i, label: personName(p), note: p.department, group: T('Teaching staff') })),
  ], []);
  return <Combo search label={T('Search course, classroom or person')} value="" choices={choices} onChange={(v) => { location.hash = v; }} />;
}
