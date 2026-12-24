import { useMemo, useState } from 'react';
import { data, days, foldSearch, persist, render } from '../core/app.ts';
import { checkpoint, clock, lessonHours, unavailableHours } from '../core/workspace.ts';
import { staffName } from '../core/staff.ts';
import { useModel } from '../hooks.ts';
import { timetable } from '../timetable/model.ts';
import { allSessions, busyHours, facultyNames, facultyOfPerson, grouped, hoursText, minutes, openStarts, personName, slotEnd, staffEmails } from './model.ts';
import { blockText } from './Timetable.tsx';
import { Bar, Empty, Found, Head, Icon, listed, Pick, Search, sorted, usePages } from './ui.tsx';
import { Key, Mini, Week } from './week.tsx';
import { N, nameText, T } from './text.ts';

export function Staff() {
  const [query, setQuery] = useState(''), [faculty, setFaculty] = useState(''), [load, setLoad] = useState(''), [sort, setSort] = useState('name');
  const m = useModel(() => {
    const byPerson = grouped(allSessions(), staffEmails);
    const rows = data.instructors.map((person, index) => {
      const sessions = byPerson.get(person.email) || [];
      return { person, index, name: personName(person), sessions, courses: [...new Set(sessions.map((s) => s.course))], hours: busyHours(sessions), faculty: facultyOfPerson(person) };
    });
    return { rows, faculties: facultyNames(rows.map((r) => r.faculty)), most: Math.max(12, ...rows.map((r) => r.hours)) };
  }, []);
  const found = useMemo(() => {
    const q = foldSearch(query.trim());
    return sorted(m.rows.filter((r) => (!q || foldSearch(r.name + ' ' + r.courses.join(' ')).includes(q)) && (!faculty || r.faculty === faculty) && (!load || (load === 'none' ? !r.sessions.length : load === 'away' ? Object.values(r.person.availability || {}).includes('Unavailable') : r.hours >= Number(load)))), sort,
      (r, key) => (key === 'hours' ? r.hours : r.person.surname === '(coded)' ? r.name : r.person.surname + ' ' + r.person.name));
  }, [m, query, faculty, load, sort]);
  const [rows, pager] = usePages(found, [query, faculty, load, sort].join('|'));
  return (
    <>
      <div className="head"><h1>{T('Teaching staff')}</h1><span className="grow" /><button type="button" data-action="add" data-key="instructors">{T('Add person')}</button></div>
      <div className="tools">
        <Search value={query} onChange={setQuery} label={T('Search by name or course')} />
        <Pick label={T('Faculty')} value={faculty} onChange={setFaculty} choices={m.faculties} />
        <Pick label={T('Weekly hours')} value={load} onChange={setLoad} choices={[{ value: 'none', label: T('Without classes') }, ...[6, 10, 15, 20].map((n) => ({ value: String(n), label: T('{n} hours or more', { n }) })), { value: 'away', label: T('Has unavailable hours') }]} />
        <Found found={found.length} total={m.rows.length} one="{n} person" many="{n} people" />
      </div>
      {rows.length ? (
        <div className="scroll"><table>
          <Head sort={sort} onSort={setSort} columns={[{ text: T('Name'), key: 'name' }, { text: T('Week') }, { text: T('Courses') }, { text: T('Faculty') }, { text: T('Weekly hours'), key: 'hours' }]} />
          <tbody>{rows.map((r) => (
            <tr className="go" key={r.index} onClick={() => { location.hash = 'staff/' + r.index; }}>
              <td className="name"><a href={'#staff/' + r.index}>{r.name}</a></td><td><Mini sessions={r.sessions} /></td><td>{listed(r.courses, 3)}</td><td>{nameText(r.faculty)}</td><td className="nw"><Bar value={r.hours} max={m.most} width={90} />{hoursText(r.hours)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={m.rows.length ? T('No one matches') : T('No one here yet')} action={m.rows.length ? <button type="button" onClick={() => { setQuery(''); setFaculty(''); setLoad(''); }}>{T('Clear the search')}</button> : <button type="button" className="primary" data-action="add" data-key="instructors">{T('Add person')}</button>} />}
      {pager}
    </>
  );
}

type Table = 'instructors' | 'classrooms';
/** An hour of a person or a room becomes unavailable, or open again. */
export const markSlots = (table: Table, index: number) => ({
  free: (key: string) => !openStarts().size || openStarts().has(key), kind: 'mark' as const, label: T('Mark'),
  onPick: (day: string, start: string) => {
    const d = days.findIndex((x) => x.toUpperCase() === day);
    checkpoint();
    const entity = data[table][index], hours = (entity.availability ||= {}), marked = unavailableHours(entity, d, start, clock(slotEnd(minutes(start))));
    if (marked.length) for (const hour of marked) delete hours[`${d}-${hour}`];
    else for (const hour of lessonHours(day, start)) hours[`${d}-${hour}`] = 'Unavailable';
    persist();
    render();
  },
});
/** What to do while hours are being marked, and a way to clear them all. */
export function Availability({ on, table, index }: { on: boolean; table: Table; index: number }) {
  const n = useModel(() => data.timeStructure.filter((s) => unavailableHours(data[table][index], days.indexOf(s.day), s.start, s.end).length).length || Object.values(data[table][index]?.availability || {}).filter((v) => v === 'Unavailable').length, [table, index]);
  if (!on) return <div style={{ height: 12 }} />;
  return (
    <div className="notice" style={{ marginTop: 14 }}><span>{T('Choose the hours to mark them, and choose them again to open them.')} {N(n, '{n} hour is marked.', '{n} hours are marked.')}</span>
      {n > 0 && <button type="button" onClick={() => { checkpoint(); const hours = data[table][index].availability!; for (const key of Object.keys(hours)) if (hours[key] === 'Unavailable') delete hours[key]; persist(); render(); }}>{T('Clear all')}</button>}</div>
  );
}

export function PersonPage({ index }: { index: number }) {
  const [marking, setMarking] = useState(false);
  const m = useModel(() => {
    const person = data.instructors[index];
    return person ? { person, sessions: allSessions().filter((s) => staffEmails(s).includes(person.email)) } : null;
  }, [index]);
  if (!m) return <Empty title={T('This person is no longer here')} action={<a className="btn" href="#staff">{T('All teaching staff')}</a>} />;
  const text = blockText('person'), waiting = m.sessions.filter((s) => !s.day).length;
  return (
    <>
      <a className="back" href="#staff">{Icon.left} {T('Teaching staff')}</a>
      <div className="head">
        <h1>{personName(m.person)}</h1><span className="muted" style={{ fontSize: 16 }}>{[nameText(facultyOfPerson(m.person)), T('{n} hours a week', { n: busyHours(m.sessions) })].filter(Boolean).join(', ')}</span>
        <span className="grow" /><button type="button" onClick={() => window.print()}>{T('Print')}</button><button type="button" data-action="edit" data-key="instructors" data-index={index}>{T('Edit details')}</button>
        <button type="button" className="primary" onClick={() => setMarking(!marking)}>{marking ? T('Done') : T('Mark unavailable hours')}</button>
      </div>
      <Availability on={marking} table="instructors" index={index} />
      {waiting > 0 && !marking && <p className="notice"><span>{N(waiting, '{n} class has no time yet.', '{n} classes have no time yet.')}</span><button type="button" onClick={() => timetable.goTo('person', staffName(m.person))}>{T('Open in the timetable')}</button></p>}
      <Week sessions={m.sessions} entity={m.person} right={(s) => N(s.demand, '{n} student', '{n} students')} lines={text.lines} onPick={marking ? undefined : (s) => timetable.open(s)} slots={marking ? markSlots('instructors', index) : undefined} />
      <Key sessions={m.sessions} />
    </>
  );
}
