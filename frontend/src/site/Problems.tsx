import { useState } from 'react';
import { data } from '../core/app.ts';
import { useModel } from '../hooks.ts';
import { timetable } from '../timetable/model.ts';
import { classTitle, findings, freePlaces, isScheduled, kindOf, placeText, roomsAt, seatsText, sessionKey, studentsText, timeText, type Advice, type Problem, type Session } from './model.ts';
import { Empty } from './ui.tsx';
import { N, T } from './text.ts';

export function Problems() {
  const m = useModel(findings, []);
  const [shown, setShown] = useState(10);
  const [suggest, setSuggest] = useState(15);
  const [waits, setWaits] = useState(15);
  const waiting = [...m.unplaced, ...m.noRoom];
  if (!m.problems.length && !waiting.length && !m.advice.length)
    return <><div className="head"><h1>{T('Problems')}</h1></div><Empty title={T('Nothing to fix')} action={<a className="btn primary" href="#timetable">{T('Open timetable')}</a>}>{T('Every class has a time and a classroom, and there are no conflicts.')}</Empty></>;
  return (
    <>
      <div className="head"><h1>{T('Problems')}</h1><span className="muted">{m.problems.length ? N(m.problems.length, '{n} conflict', '{n} conflicts') : T('No conflicts')}</span></div>
      {m.problems.slice(0, shown).map((p) => <Conflict key={p.key} problem={p} />)}
      {m.problems.length > shown && <button type="button" onClick={() => setShown(shown + 20)}>{T('Show more conflicts')}</button>}
      {waiting.length > 0 && (
        <section className="gap">
          <h2>{N(waiting.length, '{n} class needs a place', '{n} classes need a place')}</h2>
          <p className="muted">{T('Give each one a place here, or let “Create timetable” fill them all in.')} <a className="link" href="#timetable/create">{T('Create timetable')}</a></p>
          {waiting.slice(0, waits).map((s) => <Waiting key={sessionKey(s)} session={s} />)}
          {waiting.length > waits && <p style={{ marginTop: 14 }}><button type="button" onClick={() => setWaits(waits + 25)}>{T('Show more')}</button></p>}
        </section>
      )}
      {m.advice.length > 0 && (
        <section className="gap">
          <h2>{T('Suggestions')}</h2>
          <p className="muted">{T('These are not errors. Most are classes in rooms much larger than they need.')}</p>
          {m.advice.slice(0, suggest).map((a) => <Suggestion key={a.key} advice={a} />)}
          {m.advice.length > suggest && <p style={{ marginTop: 14 }}><button type="button" onClick={() => setSuggest(suggest + 25)}>{T('Show more')}</button></p>}
        </section>
      )}
    </>
  );
}

function Conflict({ problem: p }: { problem: Problem }) {
  const [easy, other] = p.sessions;
  const m = useModel(() => {
    if (!easy) return null;
    if (['Missing instructor', 'Missing classroom', 'Room capacity overflow', 'Classroom unavailable'].includes(p.kind)) return { rooms: p.kind === 'Missing instructor' ? [] : roomsAt(easy).slice(0, 3), places: [], move: easy };
    // The smaller class first; the other one when it has nowhere to go.
    const places = freePlaces(easy, 2);
    if (places.length || !other) return { rooms: [], places, move: easy };
    return { rooms: [], places: freePlaces(other, 2), move: other };
  }, [p.key]);
  return (
    <section className="problem">
      <h2>{p.title}</h2>
      <p>{p.text}</p>
      {m && m.places.length > 0 && <h3>{T('Free places for {a}', { a: classTitle(m.move) })}</h3>}
      {m && m.rooms.length > 0 && <h3>{T('Classrooms free at this time')}</h3>}
      {m && !m.places.length && !m.rooms.length && isScheduled(easy) && p.kind !== 'Missing instructor' && <h3>{T('No free place was found for this class. “Create timetable” can make room by moving a few others.')}</h3>}
      <div className="acts" style={{ marginTop: m && (m.places.length || m.rooms.length) ? 0 : 18 }}>
        {m?.places.map((place, i) => <button type="button" key={placeText(place)} className={i ? '' : 'primary'} onClick={() => timetable.move(m.move, { day: place.day, start: place.start, end: place.end, room: place.room?.code })}>{T('Move to {place}', { place: placeText(place) })}</button>)}
        {m?.rooms.map((r, i) => <button type="button" key={r.code} className={i ? '' : 'primary'} onClick={() => timetable.setRoom(easy, r.code)}>{r.code}, {seatsText(r.capacity)}</button>)}
        {m ? <button type="button" onClick={() => timetable.open(m.move)}>{p.kind === 'Missing instructor' ? T('Choose an instructor') : T('Choose another time')}</button> : <a className="btn" href={`#courses/${p.courseIndex}`}>{T('Open course')}</a>}
      </div>
    </section>
  );
}

function Waiting({ session: s }: { session: Session }) {
  return (
    <div className="li">
      <span><b>{classTitle(s)}</b><small>{studentsText(s.demand)}. {isScheduled(s) ? T('{time}, no classroom', { time: timeText(s) }) : T('No time yet')}</small></span>
      <button type="button" onClick={() => timetable.open(s)}>{isScheduled(s) ? T('Choose a classroom') : T('Choose a time')}</button>
    </div>
  );
}

function Suggestion({ advice: a }: { advice: Advice }) {
  const [open, setOpen] = useState(false);
  const s = a.session;
  const rooms = useModel(() => {
    if (!open) return [];
    const now = data.classrooms.find((r) => r.code === s.classroom)?.capacity ?? Infinity;
    return roomsAt(s).filter((r) => r.code !== s.classroom && r.capacity < now).slice(0, 4);
  }, [open, a.key]);
  return (
    <div className="li" style={{ alignItems: 'flex-start' }}>
      <span><b>{s.course} {kindOf(s).toLowerCase()}</b><small>{a.text}. {timeText(s)}</small></span>
      {!a.roomy ? <button type="button" onClick={() => timetable.open(s)}>{T('Open')}</button>
        : !open ? <button type="button" onClick={() => setOpen(true)}>{T('Suggest a room')}</button>
        : rooms.length ? <span className="fixes" style={{ justifyContent: 'flex-end' }}>{rooms.map((r) => <button type="button" key={r.code} onClick={() => timetable.setRoom(s, r.code)}>{r.code}, {seatsText(r.capacity)}</button>)}</span>
        : <span className="muted">{T('No smaller room is free at this time.')}</span>}
    </div>
  );
}
