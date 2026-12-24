import type { CSSProperties } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { data, days, foldSearch } from '../core/app.ts';
import { unavailableHours } from '../core/workspace.ts';
import { useModel } from '../hooks.ts';
import { timetable } from '../timetable/model.ts';
import { allSessions, clock, dayText, grouped, hoursText, isScheduled, minutes, num, openStarts, seatsText, slotEnd, weekDays, weekHours, weekSlots, type Session } from './model.ts';
import { roomsInUse } from './Overview.tsx';
import { Availability, markSlots } from './Staff.tsx';
import { Bar, Empty, Found, Head, Icon, Pick, Search, Segments, sorted, usePages } from './ui.tsx';
import { Heat, Key, Mini, Week } from './week.tsx';
import { blockText } from './Timetable.tsx';
import { percent, T } from './text.ts';

let chosen = '';
/** The hour that the "How full" page opens with. */
export const showHour = (day: string, start: string) => { chosen = day + '-' + minutes(start); };

/** Rooms that are open and have no class from start to end. */
export function freeRooms(day: string, start: string, end: string, pool: Session[] = allSessions()) {
  const busy = new Set(pool.filter((s) => isScheduled(s) && s.day === day && s.start < end && start < s.end).map((s) => s.classroom));
  const index = days.findIndex((d) => d.toUpperCase() === day);
  return data.classrooms.filter((r) => !busy.has(r.code) && !unavailableHours(r, index, start, end).length);
}
const Tabs = ({ use }: { use: boolean }) => <Segments label={T('Show')} value={use ? 'use' : 'list'} choices={[['list', T('List')], ['use', T('How full')]]} onChange={(v) => { location.hash = v === 'use' ? 'classrooms/use' : 'classrooms'; }} />;

export function Classrooms({ use }: { use: boolean }) {
  return use ? <HowFull /> : <RoomList />;
}

function RoomList() {
  const [query, setQuery] = useState(''), [building, setBuilding] = useState(''), [seats, setSeats] = useState(''), [day, setDay] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [sort, setSort] = useState('room');
  const m = useModel(() => {
    const byRoom = grouped(allSessions(), (s) => [s.classroom || '']);
    const buildings = new Map(data.buildings.map((b) => [b.name, b.name]));
    const rows = data.classrooms.map((room, index) => { const sessions = byRoom.get(room.code) || []; return { room, index, sessions, hours: weekHours(sessions) }; });
    return { rows, buildings: [...buildings.keys()].sort((a, b) => a.localeCompare(b, 'tr')).map((v) => ({ value: v, label: v })), open: Math.max(1, openStarts().size || weekDays().length * weekSlots().length) };
  }, []);
  const hours = weekSlots().map((at) => ({ value: clock(at), label: clock(at) })), ends = weekSlots().map((at) => clock(slotEnd(at))).filter((v) => !from || v > from);
  const end = to && to > from ? to : ends[1] || ends[0] || '';
  const free = useModel(() => (day && from ? new Set(freeRooms(day, from, end).map((r) => r.code)) : null), [day, from, end]);
  const found = useMemo(() => {
    const q = foldSearch(query.trim());
    return sorted(m.rows.filter((r) => (!q || foldSearch(r.room.code + ' ' + r.room.name).includes(q)) && (!building || r.room.building === building) && (!seats || r.room.capacity >= Number(seats)) && (!free || free.has(r.room.code))), sort,
      (r, key) => (key === 'seats' ? r.room.capacity : key === 'use' ? r.hours : r.room.code));
  }, [m, query, building, seats, free, sort]);
  const [rows, pager] = usePages(found, [query, building, seats, day, from, end, sort].join('|'));
  return (
    <>
      <div className="head"><h1>{T('Classrooms')}</h1><Tabs use={false} /><span className="grow" /><button type="button" data-action="add" data-key="classrooms">{T('Add classroom')}</button></div>
      <div className="tools">
        <Search value={query} onChange={setQuery} label={T('Search classrooms')} />
        <Pick label={T('Building')} value={building} onChange={setBuilding} choices={m.buildings} />
        <Pick label={T('Seats')} value={seats} onChange={setSeats} choices={[30, 50, 75, 100, 150, 200].map((n) => ({ value: String(n), label: T('{n} or more', { n }) }))} />
        <b style={{ fontWeight: 600, marginLeft: 14 }}>{T('Free on')}</b>
        <Pick label={T('Any day')} value={day} onChange={(v) => { setDay(v); if (v && !from) setFrom(hours[2]?.value || hours[0].value); if (!v) { setFrom(''); setTo(''); } }} choices={weekDays().map((d) => ({ value: d.toUpperCase(), label: dayText(d) }))} />
        {day && <><Pick label={T('From')} value={from} onChange={(v) => { setFrom(v || hours[0].value); if (to <= v) setTo(''); }} choices={hours} /><Pick label={T('To')} value={end} onChange={setTo} choices={ends.map((v) => ({ value: v, label: v }))} />
          <button type="button" className="icon plain" aria-label={T('Clear the free hours')} onClick={() => { setDay(''); setFrom(''); setTo(''); }}>{Icon.close}</button></>}
        <Found found={found.length} total={m.rows.length} one="{n} classroom" many="{n} classrooms" />
      </div>
      {rows.length ? (
        <div className="scroll"><table>
          <Head sort={sort} onSort={setSort} columns={[{ text: T('Classroom'), key: 'room' }, { text: T('Building') }, { text: T('Seats'), key: 'seats', right: true }, { text: T('Week') }, { text: T('Hours in use each week'), key: 'use' }]} />
          <tbody>{rows.map((r) => (
            <tr className="go" key={r.index} onClick={() => { location.hash = 'classrooms/' + r.index; }}>
              <td className="name"><a href={'#classrooms/' + r.index}>{r.room.code}</a></td><td>{r.room.building}</td><td className="r">{num(r.room.capacity)}</td><td><Mini sessions={r.sessions} /></td>
              <td className="nw"><Bar value={r.hours} max={m.open} width={180} />{hoursText(r.hours)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={m.rows.length ? T('No classroom matches') : T('No classrooms yet')} action={m.rows.length ? <button type="button" onClick={() => { setQuery(''); setBuilding(''); setSeats(''); setDay(''); setFrom(''); setTo(''); }}>{T('Clear the search')}</button> : <button type="button" className="primary" data-action="add" data-key="classrooms">{T('Add classroom')}</button>} />}
      {pager}
    </>
  );
}

function HowFull() {
  const m = useModel(() => ({ use: roomsInUse(), rooms: data.classrooms.length || 1 }), []);
  const first = [...openStarts()][0] || 'MONDAY-520';
  const [at, setAt] = useState(chosen || first);
  const [all, setAll] = useState(false);
  useEffect(() => { chosen = ''; }, []);
  useEffect(() => setAll(false), [at]);
  const [day, start] = [at.split('-')[0], Number(at.split('-')[1])];
  const free = useModel(() => freeRooms(day, clock(start), clock(slotEnd(start))).sort((a, b) => b.capacity - a.capacity), [at]);
  const most = useModel(() => { let n = 1; for (const d of weekDays()) for (const h of weekSlots()) n = Math.max(n, m.use(d.toUpperCase(), clock(h))); return n; }, [m]);
  // Rooms marked as closed at this hour are neither in use nor free.
  const busy = m.use(day, clock(start)), shut = Math.max(0, data.classrooms.length - busy - free.length);
  return (
    <>
      <div className="head"><h1>{T('Classrooms')}</h1><Tabs use /></div>
      <div className="split" style={{ '--aside': '340px' } as CSSProperties}>
        <Heat tall label={T('Share of the classrooms in use')} picked={at} cell={(d, h) => { const n = m.use(d, h); return { share: n / most, text: percent(Math.round((100 * n) / m.rooms)) }; }} onPick={(d, h) => setAt(d + '-' + minutes(h))} />
        <div>
          <h2>{dayText(day)} {clock(start)} – {clock(slotEnd(start))}</h2>
          <p className="muted" style={{ margin: '4px 0 10px' }}>{T('{busy} classrooms in use, {free} free', { busy, free: free.length })}{shut > 0 && T(', {n} closed', { n: shut })}</p>
          {free.slice(0, all ? 500 : 11).map((r) => <div className="li" style={{ fontSize: 15, padding: '11px 0' }} key={r.code}><button type="button" className="link" onClick={() => timetable.goTo('room', r.code)}>{r.code}</button><span className="muted">{seatsText(r.capacity)}</span></div>)}
          {free.length > 11 && !all && <p style={{ marginTop: 14 }}><button type="button" className="link" onClick={() => setAll(true)}>{T('Show all')}</button></p>}
        </div>
      </div>
    </>
  );
}

export function RoomPage({ index }: { index: number }) {
  const [marking, setMarking] = useState(false);
  const m = useModel(() => { const room = data.classrooms[index]; return room ? { room, sessions: allSessions().filter((s) => s.classroom === room.code) } : null; }, [index]);
  if (!m) return <Empty title={T('This classroom is no longer here')} action={<a className="btn" href="#classrooms">{T('All classrooms')}</a>} />;
  const text = blockText('room', m.room.capacity);
  return (
    <>
      <a className="back" href="#classrooms">{Icon.left} {T('Classrooms')}</a>
      <div className="head">
        <h1>{m.room.code}</h1><span className="muted" style={{ fontSize: 16 }}>{[m.room.building, seatsText(m.room.capacity), T('{n} hours a week', { n: weekHours(m.sessions) })].join(', ')}</span>
        <span className="grow" /><button type="button" onClick={() => window.print()}>{T('Print')}</button><button type="button" data-action="edit" data-key="classrooms" data-index={index}>{T('Edit details')}</button>
        <button type="button" className={marking ? 'primary' : ''} onClick={() => setMarking(!marking)}>{marking ? T('Done') : T('Mark closed hours')}</button>
      </div>
      <Availability on={marking} table="classrooms" index={index} />
      <Week sessions={m.sessions} entity={m.room} right={text.right} lines={text.lines} onPick={marking ? undefined : (s) => timetable.open(s)} slots={marking ? markSlots('classrooms', index) : undefined} />
      <Key sessions={m.sessions} />
    </>
  );
}
