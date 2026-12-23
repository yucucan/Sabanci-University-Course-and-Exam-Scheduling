import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clone, data, days, downloadJson, notify, persist, render, setData } from '../core/app.ts';
import { ask } from '../core/confirm.ts';
import { checkpoint, clock, minutes, validateImport } from '../core/workspace.ts';
import { semesters } from '../core/shared.ts';
import { setTheme, subscribeTheme, theme, type Theme } from '../core/themes.ts';
import type { TableKey, WeekDay, Workspace } from '../../../shared/workspace.ts';
import { useModel } from '../hooks.ts';
import { useSemesters } from './App.tsx';
import { dayText, shortDay } from './model.ts';
import { checkSolver, useSolver } from './run.ts';
import { Segments } from './ui.tsx';
import { chooseLang, getLang, type Lang } from '../i18n.ts';
import { N, nameText, T } from './text.ts';

const PAGES: () => [string, string, () => ReactNode][] = () => [
  ['look', T('Language and colours'), () => <Look />],
  ['hours', T('Teaching hours'), () => <Hours />],
  ['buildings', T('Buildings and campus'), () => <><Records table="buildings" title={T('Buildings')} add={T('Add building')} text={(r) => [r.name, N(data.classrooms.filter((c) => c.building === r.name).length, '{n} classroom', '{n} classrooms')]} /><Records gap table="campuses" title={T('Campuses')} add={T('Add campus')} text={(r) => [r.name, '']} /></>],
  ['departments', T('Departments and faculties'), () => <><Records table="departments" title={T('Departments')} add={T('Add department')} text={(r) => [r.name === r.abbreviation ? r.name : `${r.abbreviation}, ${nameText(r.name)}`, nameText(r.faculty)]} /><Records gap table="faculties" title={T('Faculties')} add={T('Add faculty')} text={(r) => [nameText(r.name), '']} /></>],
  ['rooms', T('Classroom types'), () => <Records table="classroomTypes" title={T('Classroom types')} add={T('Add type')} text={(r) => [r.name, N(data.classrooms.filter((c) => c.type === r.name).length, '{n} classroom', '{n} classrooms')]} />],
  ['travel', T('Travel time'), () => <><p className="muted" style={{ marginBottom: 14 }}>{T('No one gets two classes in a row in places that are further apart than the break.')}</p><Records table="buildingTravel" title={T('Between buildings')} add={T('Add time')} text={(r) => [T('{from} to {to}', { from: r.from, to: r.to }), N(Number(r.minutes), '{n} minute', '{n} minutes')]} /><Records gap table="campusTravel" title={T('Between campuses')} add={T('Add time')} text={(r) => [T('{from} to {to}', { from: r.from, to: r.to }), N(Number(r.minutes), '{n} minute', '{n} minutes')]} /></>],
  ['solver', T('Timetable maker'), () => <Maker />],
  ['backup', T('Backup'), () => <Backup />],
];

export function Settings({ view }: { view: string }) {
  const pages = PAGES(), page = pages.find(([key]) => key === view) || pages[0];
  return (
    <>
      <div className="head"><h1>{T('Settings')}</h1></div>
      <div className="settings">
        <nav aria-label={T('Settings')}>{pages.map(([key, text]) => <a key={key} href={'#settings/' + key} aria-current={key === page[0] ? 'page' : undefined}>{text}</a>)}</nav>
        <div key={page[0]}>{page[2]()}</div>
      </div>
    </>
  );
}
const Row = ({ text, note, children }: { text: ReactNode; note?: ReactNode; children?: ReactNode }) => <div className="li rule"><span>{text}{note && <small>{note}</small>}</span>{children}</div>;

const LOOKS: () => [Theme, string, string][] = () => [
  ['light', T('Light'), T('White paper and green')], ['dark', T('Dark'), T('Deep green for the evening')],
  ['iznik', T('İznik'), T('White tile, cobalt and turquoise')], ['erguvan', T('Erguvan'), T('Judas tree purple')],
  ['lacivert', T('Lacivert'), T('Night blue and gold')], ['contrast', T('High contrast'), T('Black, white and yellow')],
  ['auto', T('Same as computer'), T('Light by day, dark when the computer is')],
];
function Look() {
  const chosen = useSyncExternalStore(subscribeTheme, theme);
  return (
    <>
      <h2>{T('Language and colours')}</h2>
      <Row text={T('Language')}><Segments<Lang> label={T('Language')} value={getLang()} choices={[['tr', 'Türkçe'], ['en', 'English']]} onChange={(v) => { chooseLang(v); render(); }} /></Row>
      <h2 className="gap" id="colours">{T('Colours')}</h2>
      <div className="themes" role="radiogroup" aria-labelledby="colours">
        {LOOKS().map(([value, name, note]) => (
          <label key={value}>
            <input type="radio" name="theme" value={value} checked={chosen === value} aria-label={name} onChange={() => setTheme(value)} />
            {/* A small page in the theme's own colours. */}
            <span className="look" aria-hidden="true">{(value === 'auto' ? ['light', 'dark'] : [value]).map((own) => <span key={own} data-theme={own}>{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</span>)}</span>
            {name}<small>{note}</small>
          </label>
        ))}
      </div>
    </>
  );
}

function Hours() {
  const m = useModel(() => {
    const starts = [...new Set([...Array.from({ length: 11 }, (_, i) => 520 + i * 60), ...data.timeStructure.map((s) => minutes(s.start))])].sort((a, b) => a - b);
    const open = new Map(data.timeStructure.map((s) => [s.day + s.start, s]));
    return { starts, open };
  }, []);
  const toggle = (day: WeekDay, start: string) => {
    checkpoint();
    const found = m.open.get(day + start);
    if (found) data.timeStructure = data.timeStructure.filter((s) => s !== found);
    else data.timeStructure.push({ day, start, end: clock(minutes(start) + 50) });
    persist();
    render();
  };
  return (
    <>
      <h2>{T('Teaching hours')}</h2>
      <p className="muted">{T('Classes can be placed in the marked hours. Choose an hour to open or close it.')}</p>
      <div className="hours">
        <span />{days.map((d) => <b key={d} style={{ fontSize: 13, textAlign: 'center' }}>{shortDay(d)}</b>)}
        {m.starts.map((at) => [<span key={at} className="muted" style={{ fontSize: 13, alignSelf: 'center' }}>{clock(at)}</span>, ...days.map((d) => <button type="button" key={d + at} aria-pressed={m.open.has(d + clock(at))} aria-label={`${dayText(d)} ${clock(at)}`} onClick={() => toggle(d, clock(at))}>{m.open.has(d + clock(at)) ? T('Open') : ''}</button>)])}
      </div>
    </>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function Records({ table, title, add, text, gap }: { table: TableKey; title: string; add: string; text: (r: any) => [string, string]; gap?: boolean }) {
  const rows = useModel(() => (data[table] as object[]).map((row, index) => ({ index, text: text(row) })), [table]);
  return (
    <section className={gap ? 'gap' : ''}>
      <div className="head"><h2>{title}</h2><span className="grow" /><button type="button" data-action="add" data-key={table}>{add}</button></div>
      {rows.map(({ index, text: [name, note] }) => (
        <div className="li" key={index} style={{ padding: '12px 0' }}><span>{name}{note && <small>{note}</small>}</span>
          <span className="nw"><button type="button" className="link" data-action="edit" data-key={table} data-index={index} aria-label={T('Edit {name}', { name })}>{T('Edit')}</button><button type="button" className="link" style={{ marginLeft: 18 }} data-action="delete" data-key={table} data-index={index} aria-label={T('Delete {name}', { name })}>{T('Delete')}</button></span></div>
      ))}
      {!rows.length && <p className="muted" style={{ padding: '10px 0' }}>{T('Nothing here yet.')}</p>}
    </section>
  );
}

function Maker() {
  const { solver, checking } = useSolver(), { online } = useSemesters();
  useEffect(() => { if (!solver) void checkSolver(); }, []);
  const why: Record<string, string> = {
    missing: T('Gurobi is not installed here. Timetables are made with the built-in search, which works without a licence.'),
    limited: T('The Gurobi licence on this computer is the small trial one. Timetables are made with the built-in search until a full licence is added.'),
    licence: T('No valid Gurobi licence was found. Timetables are made with the built-in search until one is added.'),
  };
  return (
    <>
      <h2>{T('Timetable maker')}</h2>
      <Row text={T('Gurobi licence')} note={!online ? T('Can be checked when the site is opened from its address.') : solver ? T('Checked at {time}.', { time: solver.checked.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) }) : ''}>
        <span style={{ display: 'flex', gap: 16, alignItems: 'center' }}>{solver && !checking && (solver.ready ? <span className="yes">{T('Ready')}</span> : <span className="muted nw">{T('Not connected')}</span>)}{online && <button type="button" disabled={checking} onClick={() => void checkSolver(true)}>{checking ? T('Checking…') : T('Check again')}</button>}</span>
      </Row>
      {solver && !solver.ready && <p style={{ marginTop: 16, maxWidth: '62ch' }}>{why[solver.reason] || why.missing}</p>}
    </>
  );
}

function Backup() {
  const { online, cloud } = useSemesters();
  async function save() {
    try {
      downloadJson(`defterdar-backup-${new Date().toISOString().slice(0, 10)}.json`, online ? await semesters.backup() : data);
    } catch (e) { notify((e as Error).message); }
  }
  async function load(file: File) {
    try {
      const value = JSON.parse(await file.text());
      const list: { name: string; state: Workspace }[] = value?.defterdarBackup === 1 && Array.isArray(value.semesters) ? value.semesters : [{ name: file.name.replace(/\.json$/i, ''), state: value }];
      const checked = list.map((s) => ({ name: String(s.name).slice(0, 120) || T('Semester'), state: validateImport(s.state) }));
      if (online) ask({ text: N(checked.length, 'Add {n} semester from this backup? Your present semesters stay.', 'Add {n} semesters from this backup? Your present semesters stay.'), action: 'semester.addBackup' }, () => void semesters.restore(checked));
      else ask({ text: T('Replace what is open now with this backup?'), action: 'semester.addBackup' }, () => { checkpoint(); setData(clone(checked[0].state)); persist(); render(); });
    } catch (e) { notify(T('This file is not a Defterdar backup.') + ' ' + ((e as Error).name === 'SyntaxError' ? '' : (e as Error).message)); }
  }
  return (
    <>
      <h2>{T('Backup')}</h2>
      <Row text={T('Backup of all semesters')} note={T('Use it when you change computers.')}>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}><button type="button" onClick={() => void save()}>{T('Download backup')}</button>
          <label className="btn">{T('Load a backup')}<input type="file" accept=".json,application/json" className="sr" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file); }} /></label></span>
      </Row>
      {cloud && <Row text={T('Session')}><form method="post" action="/logout" onSubmit={(e) => { e.preventDefault(); void fetch('/logout', { method: 'POST' }).finally(() => location.assign('/login')); }}><button>{T('Sign out')}</button></form></Row>}
    </>
  );
}
