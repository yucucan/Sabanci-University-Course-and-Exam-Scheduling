import { useEffect, useMemo, useRef, useState } from 'react';
import { data, days, notify } from '../core/app.ts';
import { unavailableHours } from '../core/workspace.ts';
import { sessionStaff, staffName } from '../core/staff.ts';
import { semesters } from '../core/shared.ts';
import type { ReviewedRun, RunMode } from '../core/semester-types.ts';
import { useModel, useShownResult } from '../hooks.ts';
import { current, choices, selectedSession, sessionsOf, timetable, type SessionEdit, type View } from '../timetable/model.ts';
import {
  allSessions, classTitle, dayText, findings, fittingRooms, freeStarts, isScheduled, kindOf, kindTitle, minutes, num, personName, roomsAt, seatsText, sessionKey, studentsText, who, type Session,
} from './model.ts';
import { assistantsTeach, checkSolver, courseRun, setAssistantsTeach, useSolver } from './run.ts';
import { useSemesters } from './App.tsx';
import { Combo, Icon, Modal, Segments, Side, Switch, type Choice } from './ui.tsx';
import { Key, Week } from './week.tsx';
import { tFailure } from '../serverText.ts';
import { capital, N, percent, T } from './text.ts';

/** The choices of the picker: rooms with their seats, people, and courses. */
export function viewChoices(view: View): Choice[] {
  if (view === 'room') return data.classrooms.map((r) => ({ value: r.code, label: r.code, note: seatsText(r.capacity) }));
  if (view === 'person') {
    const byName = new Map(data.instructors.map((p) => [staffName(p), p]));
    return choices.person().map((name) => ({ value: name, label: who(name), note: byName.get(name)?.department }));
  }
  return choices.course().map((code) => ({ value: code, label: code }));
}
/** What a class block shows, for a room's, a person's or a course's week. */
export function blockText(view: View, capacity = 0) {
  const lead = (s: Session) => who(s.instructor) || T('No instructor');
  const room = (s: Session) => s.classroom || T('No classroom');
  return {
    right: (s: Session) => (view === 'room' && capacity ? `${num(s.demand)} / ${num(capacity)}` : num(s.demand)),
    lines: (s: Session): [string, string] => (view === 'room' ? [kindOf(s), lead(s)] : view === 'person' ? [kindOf(s), room(s)] : [`${kindOf(s)}, ${room(s)}`, lead(s)]),
  };
}
const VIEWS: () => [View, string][] = () => [['room', T('Classroom')], ['person', T('Person')], ['course', T('Course')]];

export function Timetable() {
  const s = useSemesters();
  const [creating, setCreating] = useState(location.hash === '#timetable/create');
  const result = s.results.courses;
  // A class that is open keeps a result back; who asks for a new timetable is done with it.
  const create = () => { timetable.select(''); setCreating(true); };
  useEffect(() => { if (creating) timetable.select(''); }, []); // the link of the other pages opens it at once
  const [showResult, setShowResult] = useShownResult(result?.id, creating || Boolean(selectedSession()));
  const running = s.jobs.find((j) => j.kind === 'courses' && ['queued', 'running'].includes(j.status));
  const m = useModel(() => {
    const at = { ...current() };
    const sessions = sessionsOf(at.view, at.value);
    const room = at.view === 'room' ? data.classrooms.find((r) => r.code === at.value) : undefined;
    const person = at.view === 'person' ? data.instructors.find((p) => staffName(p) === at.value) : undefined;
    const f = findings();
    return { ...at, sessions, room, person, chosen: selectedSession(), unplacedList: f.unplaced, clashes: new Set(f.problems.flatMap((p) => p.sessions.map(sessionKey))) };
  }, []);
  const targets = useMemo(() => (m.chosen ? freeStarts(m.chosen, m.room) : new Map()), [m]);

  if (result && showResult && !creating) return <Result run={result} onLook={() => setShowResult(false)} onRetry={() => setCreating(true)} creating={creating} />;
  const text = blockText(m.view, m.room?.capacity);
  const waiting = m.sessions.filter((x) => !isScheduled(x));
  return (
    <>
      <div className="head">
        <h1>{T('Timetable')}</h1>
        <Segments label={T('Show the week of')} value={m.view} choices={VIEWS()} onChange={(v) => timetable.show(v)} />
        <div className="stepper">
        <Combo label={T('Choose')} width={264} value={m.value} choices={viewChoices(m.view)} onChange={(v) => timetable.show(m.view, v)} />
        <button type="button" className="icon" aria-label={T('Previous')} onClick={() => timetable.step(-1)}>{Icon.left}</button>
        <button type="button" className="icon" aria-label={T('Next')} onClick={() => timetable.step(1)}>{Icon.right}</button>
        </div>
        {m.room && <span className="muted nw spare">{seatsText(m.room.capacity)}</span>}
        <span className="grow" />
        {m.unplacedList.length > 0 && <button type="button" onClick={() => timetable.listUnplaced(!m.unplaced)}>{N(m.unplacedList.length, '{n} class without a time', '{n} classes without a time')}</button>}
        <button type="button" className="spare" onClick={() => window.print()}>{T('Print')}</button>
        {result ? <button type="button" className="primary" onClick={() => setShowResult(true)}>{T('Show the result')}</button>
          : running ? <button type="button" onClick={() => void semesters.stopRun(running.id)}>{T('Stop creating')}</button>
          : <button type="button" className="primary" onClick={create}>{T('Create timetable')}</button>}
      </div>
      <h2 className="sr">{m.view === 'person' ? who(m.value) : m.value}</h2>
      {running && s.waiting && <p className="notice" role="status" style={{ marginTop: 16 }}><span>{T('This has not started yet. It waits for another semester to finish, or the solver program is not running on the server. You can stop it and try again later.')}</span></p>}
      <div style={{ height: 12 }} />
      {waiting.length > 0 && m.view !== 'room' && (
        <div className="notice"><span>{T('Without a time yet: {list}', { list: waiting.map(classTitle).join(', ') })}</span>{waiting.length === 1 && <button type="button" onClick={() => timetable.select(sessionKey(waiting[0]))}>{T('Choose a time')}</button>}</div>
      )}
      <Week sessions={m.sessions} entity={m.room || m.person} selected={m.selected} clashes={m.clashes} right={text.right} lines={text.lines}
        onPick={(x) => timetable.select(m.selected === sessionKey(x) ? '' : sessionKey(x))}
        slots={m.chosen ? { free: (key) => targets.has(key), kind: 'free', label: T('Move here'), onPick: (day, start) => moveTo(m.chosen!, day, start, targets.get(day + '-' + minutes(start))?.end, m.room?.code) } : undefined} />
      <Key sessions={m.sessions} />
      {m.chosen && <EditPanel key={JSON.stringify([m.chosen.course, m.chosen.kind, m.chosen.name, m.chosen.meetingIndex, m.chosen.day, m.chosen.start, m.chosen.classroom, m.chosen.instructor, m.chosen.fixedTime])} session={m.chosen} free={targets.size > 0} here={Boolean(m.room)} />}
      {m.unplaced && !m.chosen && <Unplaced list={m.unplacedList} />}
      {creating && <CreateDialog onClose={() => { setCreating(false); if (location.hash === '#timetable/create') history.replaceState(null, '', '#timetable'); }} />}
    </>
  );
}

/** Moves a class to a free time; without its own room it takes the best fitting one. */
function moveTo(s: Session, day: string, start: string, end: string | undefined, room?: string) {
  const free = roomsAt(s, day, start, end || '');
  const own = room || (free.some((r) => r.code === s.classroom) ? s.classroom! : free[0]?.code || s.classroom || '');
  timetable.move(s, { day, start, end, room: own });
}

function Unplaced({ list }: { list: Session[] }) {
  return (
    <Side title={T('Without a time')} sub={T('Choose a class to give it a day, time and classroom.')} onClose={() => timetable.listUnplaced(false)}>
      {list.slice(0, 200).map((s) => (
        <div className="li" key={sessionKey(s)}><button type="button" className="link" onClick={() => timetable.open(s)}>{classTitle(s)}</button><span className="muted nw">{studentsText(s.demand)}</span></div>
      ))}
      {list.length > 200 && <p className="muted">{T('and {n} more', { n: list.length - 200 })}</p>}
    </Side>
  );
}

function EditPanel({ session: s, free: canMove, here }: { session: Session; free: boolean; here: boolean }) {
  const [edit, setEdit] = useState<SessionEdit>({ day: s.day || '', start: s.start || '', end: s.end || '', classroom: s.classroom || '', instructor: s.instructor || '', fixedTime: Boolean(s.fixedTime) });
  const set = (change: Partial<SessionEdit>) => setEdit((e) => ({ ...e, ...change }));
  const lists = useMemo(() => {
    const times = timetable.times(s).map((b) => ({ value: `${b.day} ${b.start} ${b.end}`, label: `${dayText(b.day)} ${b.start} – ${b.end}` }));
    const people = viewChoices('person').map((c) => ({ ...c, note: undefined }));
    return { times, people };
  }, [s]);
  const free = useMemo(() => roomsAt(s, edit.day, edit.start, edit.end), [s, edit.day, edit.start, edit.end]);
  const rooms = useMemo((): Choice[] => {
    const open = new Set(free.map((r) => r.code)), big = new Set(fittingRooms(s).map((r) => r.code));
    const state = (code: string) => (open.has(code) || code === s.classroom ? 0 : big.has(code) ? 1 : 2);
    return [...data.classrooms].sort((a, b) => state(a.code) - state(b.code) || a.capacity - b.capacity)
      .map((r) => ({ value: r.code, label: r.code, note: seatsText(r.capacity), group: [T('Free at this time'), T('In use at this time'), T('Too small or without the equipment')][state(r.code)] }));
  }, [s, free]);
  const own = data.classrooms.find((r) => r.code === edit.classroom);
  const better = free.filter((r) => r.code !== edit.classroom && (!own || r.capacity < own.capacity || own.capacity < s.demand)).slice(0, 4);
  const changed = edit.day !== (s.day || '') || edit.start !== (s.start || '') || edit.classroom !== (s.classroom || '') || edit.instructor !== (s.instructor || '') || edit.fixedTime !== Boolean(s.fixedTime);
  return (
    <Side title={s.course} sub={<>{kindTitle(s)}, {studentsText(s.demand)}. <a className="link" href={`#courses/${s.courseIndex}`}>{T('Open course')}</a></>} onClose={() => timetable.select('')}>
      <label className="f">{T('Instructor')}<Combo label={T('Instructor')} value={edit.instructor} placeholder={T('Choose an instructor')} choices={lists.people} onChange={(instructor) => set({ instructor })} /></label>
      <label className="f">{T('Day and time')}<Combo label={T('Day and time')} value={edit.day ? `${edit.day} ${edit.start} ${edit.end}` : ''} placeholder={T('Choose a day and time')} choices={lists.times} onChange={(v) => { const [day, start, end] = v.split(' '); set({ day, start, end }); }} /></label>
      <label className="f">{T('Classroom')}<Combo label={T('Classroom')} value={edit.classroom} placeholder={T('Choose a classroom')} choices={rooms} onChange={(classroom) => set({ classroom })} />{own && <small>{seatsText(own.capacity)}</small>}</label>
      {better.length > 0 && (
        <>
          <h2>{own ? T('Better fitting classrooms, free at this time') : T('Classrooms free at this time')}</h2>
          {better.map((r) => <div className="li" key={r.code}><button type="button" className="link" onClick={() => set({ classroom: r.code })}>{r.code}</button><span className="muted">{seatsText(r.capacity)}</span></div>)}
        </>
      )}
      <div style={{ margin: '22px 0 0' }}><Switch on={edit.fixedTime} disabled={!edit.day} onChange={(fixedTime) => set({ fixedTime })}>{T('Lock this time')}</Switch></div>
      <div className="acts" style={{ display: 'flex', flexWrap: 'wrap' }}>
        <button type="button" className="primary" disabled={!changed || !edit.day || !edit.classroom || !edit.instructor} onClick={() => timetable.save(s, edit)}>{T('Save')}</button>
        {isScheduled(s) && <button type="button" onClick={() => timetable.unplace(s)}>{T('Remove from timetable')}</button>}
      </div>
      <p className="muted" style={{ marginTop: 18, fontSize: 14 }}>{canMove ? T('The framed hours in the week are free for this class. Choose one to move it there.') : here ? T('No other hour is free for this class in this classroom.') : T('No other hour is free for this class.')}</p>
    </Side>
  );
}

// --- Creating a timetable -----------------------------------------------------------------------------

function CreateDialog({ onClose }: { onClose: () => void }) {
  const s = useSemesters();
  const { solver } = useSolver();
  const counts = useModel(() => { const f = findings(); return { unplaced: f.unplaced.length + f.noRoom.length, problems: f.problems.length, locked: allSessions().filter((x) => x.fixedTime).length }; }, []);
  const [mode, setMode] = useState<RunMode>(counts.unplaced || !counts.problems ? 'fill' : 'fix');
  const [minutesMax, setMinutes] = useState('10');
  const [margin, setMargin] = useState('0');
  const [more, setMore] = useState(false);
  const [teach, setTeach] = useState(assistantsTeach());
  useEffect(() => { void checkSolver(); }, []);
  const modes: [RunMode, string, string][] = [
    ['fill', T('Fill in what is missing'), T('Placed classes stay, unless they are in a conflict.')],
    ['fix', T('Fix the conflicts'), T('A few more classes may move, as few as possible.')],
    ['restart', T('Start over'), counts.locked ? N(counts.locked, 'Everything is placed again, except {n} locked time.', 'Everything is placed again, except {n} locked times.') : T('Everything is placed again.')],
  ];
  if (!s.online)
    return <Modal title={T('Create timetable')} onClose={onClose}><p style={{ margin: '16px 0 24px' }}>{T('Open the site from its address, not from the file, to create a timetable.')}</p><button type="button" onClick={onClose}>{T('Close')}</button></Modal>;
  return (
    <Modal title={T('Create timetable')} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setAssistantsTeach(teach);
        // Whether the solver is ready decides what is asked for.
        if (!solver) await checkSolver();
        if (await semesters.run('courses', courseRun(mode, { minutes: Number(minutesMax), margin: Number(margin) }))) { onClose(); notify(T('Creating the timetable. You can keep working.')); }
      }}>
        <fieldset style={{ margin: '20px 0 14px' }}>
          <legend className="sr">{T('What to do')}</legend>
          {modes.map(([value, title, note]) => <label className="choice" key={value}><input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} /><span><b>{title}</b><small>{note}</small></span></label>)}
        </fieldset>
        <div className="li"><span>{T('Assistants teach the labs and recitations')}</span><Switch label={T('Assistants teach the labs and recitations')} on={teach} onChange={setTeach} /></div>
        <div className="li"><label htmlFor="most-time">{T('Longest time')}</label><select id="most-time" style={{ width: 150 }} value={minutesMax} onChange={(e) => setMinutes(e.target.value)}>{['2', '5', '10', '15'].map((n) => <option key={n} value={n}>{T('{n} minutes', { n })}</option>)}</select></div>
        {more ? <div className="li"><label htmlFor="spare">{T('Spare seats in each classroom')}<small>{T('Room for students who register late.')}</small></label><select id="spare" style={{ width: 150 }} value={margin} onChange={(e) => setMargin(e.target.value)}>{['0', '5', '10', '20'].map((n) => <option key={n} value={n}>{n === '0' ? T('None') : percent(n)}</option>)}</select></div>
          : <div className="li"><button type="button" className="link" onClick={() => setMore(true)}>{T('Other options')}</button></div>}
        {solver && !solver.ready && <p className="notice" style={{ marginTop: 14 }}><span>{T('The solver is not ready on this computer, so the built-in search is used. It can leave more classes without a place.')}</span></p>}
        <p className="muted" style={{ marginTop: 10 }}>{T('You can keep working meanwhile. Nothing changes until you accept the result.')}</p>
        <div className="acts" style={{ display: 'flex' }}><button className="primary" disabled={s.busy}>{T('Create')}</button><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
      </form>
    </Modal>
  );
}

const count = (value: unknown) => (typeof value === 'number' ? value : 0);
function Result({ run, onLook, onRetry }: { run: ReviewedRun; onLook: () => void; onRetry: () => void; creating: boolean }) {
  const [changes, setChanges] = useState(false);
  const top = useRef<HTMLHeadingElement>(null);
  const now = useModel(() => {
    const f = findings(), names = new Set(allSessions().map((s) => s.name)), out = new Set([...f.unplaced, ...f.noRoom].map((s) => s.name));
    return { placed: names.size - out.size, unplaced: out.size, problems: f.problems.length };
  }, []);
  const report = run.report || {}, m = report.metrics || run.metrics || {};
  if (run.status === 'failed')
    return (
      <div className="result">
        <h1>{T('The timetable could not be created')}</h1>
        <p className="lead" style={{ margin: '14px 0 26px' }}>{tFailure(run.error)}</p>
        <div className="acts" style={{ margin: 0 }}><button type="button" className="primary big" onClick={onRetry}>{T('Try again')}</button><button type="button" className="big" onClick={() => void semesters.drop('courses')}>{T('Close')}</button></div>
      </div>
    );
  const fresh = { placed: count(m.placed), unplaced: count(m.unplaced), problems: (report.violations || []).length };
  // Every class with a place counts first, then fewer conflicts; equal means the present one stays.
  const better = fresh.problems === 0 && (fresh.unplaced < now.unplaced || (fresh.unplaced === now.unplaced && fresh.problems < now.problems));
  const headline = better ? T('We recommend the new timetable') : T('We recommend keeping the current timetable');
  const less = now.problems - fresh.problems, more = fresh.unplaced - now.unplaced;
  const reasons = [
    less > 0 ? N(less, 'The new timetable resolves {n} conflict', 'The new timetable resolves {n} conflicts') : less < 0 ? N(-less, 'The new timetable adds {n} conflict', 'The new timetable adds {n} conflicts') : '',
    more > 0 ? N(more, '{n} class would lose its place', '{n} classes would lose their place') : more < 0 ? N(-more, '{n} more class gets a place', '{n} more classes get a place') : '',
  ].filter(Boolean);
  const sentence = reasons.length === 2 ? T(better ? '{a}, and {b}.' : '{a}, but {b}.', { a: reasons[0], b: reasons[1] }) : reasons.length ? capital(reasons[0]) + '.' : T('Both have the same number of placed classes and conflicts.');
  const left = report.teamModel?.leftOut || report.leftOut || [];
  const row = (label: string, a: number | '', b: number, bad?: boolean) => <tr><td>{label}</td><td className="r">{a === '' ? '' : num(a)}</td><td className={'r' + (bad ? ' no' : '')}>{num(b)}</td></tr>;
  const use = <button type="button" key="use" className={'big' + (better ? ' primary' : '')} disabled={fresh.problems > 0} onClick={() => void semesters.applyRun('courses')}>{T('Use the new timetable')}</button>;
  const keep = <button type="button" key="keep" className={'big' + (better ? '' : ' primary')} onClick={() => void semesters.drop('courses')}>{T('Keep the current timetable')}</button>;
  return (
    <div className={left.length ? 'split' : ''}>
      <div className="result">
        <h1 ref={top}>{headline}</h1>
        <p className="lead" style={{ marginTop: 14 }}>{sentence}</p>
        <table className="cmp">
          <thead><tr><th /><th className="r">{T('Current')}</th><th className="r">{T('New')}</th></tr></thead>
          <tbody>
            {row(T('Sections with a place'), now.placed, fresh.placed)}
            {row(T('Sections without a place'), now.unplaced, fresh.unplaced, fresh.unplaced > now.unplaced)}
            {row(T('Conflicts'), now.problems, fresh.problems, fresh.problems > now.problems)}
            {row(T('Moved to another day'), '', count(report.disruption?.dayChanges))}
          </tbody>
        </table>
        <div className="acts" style={{ margin: '32px 0 0' }}>{better ? [use, keep] : [keep, use]}<button type="button" className="big" aria-expanded={changes} onClick={() => setChanges(!changes)}>{changes ? T('Hide the changes') : T('See the changes')}</button></div>
        <p style={{ marginTop: 18 }}><button type="button" className="link" onClick={onLook}>{T('Look at the current timetable first')}</button></p>
        {changes && <Changes report={report.changes || []} />}
      </div>
      {left.length > 0 && <WhyLeft left={left} onRetry={onRetry} />}
    </div>
  );
}

function Changes({ report }: { report: Record<string, unknown>[] }) {
  const byName = new Map(allSessions().map((s) => [s.name, s]));
  const place = (value: unknown) => {
    const [, day, start, end, room] = /^([A-Z]+) (\S+) (\S+)(?: (.*))?$/.exec(String(value)) || [];
    return day ? `${dayText(day)} ${start} – ${end}${room ? ', ' + room : ''}` : T('No place');
  };
  const [shown, setShown] = useState(50);
  return (
    <div className="scroll" style={{ marginTop: 26 }}>
      {report.length ? <table>
        <thead><tr><th>{T('Class')}</th><th>{T('Current')}</th><th>{T('New')}</th></tr></thead>
        <tbody>{report.slice(0, shown).map((c, i) => <tr key={i}><td className="name">{byName.has(String(c.name)) ? classTitle(byName.get(String(c.name))!) : String(c.name)}</td><td>{place(c.before)}</td><td>{place(c.after)}</td></tr>)}</tbody>
      </table> : <p className="muted">{T('No class changes its day, time or classroom.')}</p>}
      {report.length > shown && <p style={{ marginTop: 14 }}><button type="button" onClick={() => setShown(shown + 100)}>{T('Show more')}</button></p>}
    </div>
  );
}

function WhyLeft({ left, onRetry }: { left: { section: string; reason: string }[]; onRetry: () => void }) {
  const m = useModel(() => {
    const byName = new Map(allSessions().map((s) => [s.name, s]));
    // The person most of the classes without a place depend on, with too few open hours for all of theirs.
    const load = new Map<string, number>();
    for (const item of left) for (const p of byName.get(item.section) ? sessionStaff(byName.get(item.section)!) : []) load.set(p.email, (load.get(p.email) || 0) + 1);
    const [email, n = 0] = [...load].sort((a, b) => b[1] - a[1])[0] || [];
    const person = data.instructors.find((p) => p.email === email);
    const open = person ? data.timeStructure.filter((t) => !unavailableHours(person, days.indexOf(t.day), t.start, t.end).length).length : 0;
    const all = person ? new Set(sessionsOf('person', staffName(person)).map((s) => s.name)).size : 0;
    return { names: left.map((item) => (byName.has(item.section) ? { s: byName.get(item.section)!, reason: item.reason } : null)).filter((x) => x !== null), person: n >= 3 && person ? personName(person) : '', all, open };
  }, [left]);
  const teach = useModel(assistantsTeach, []);
  return (
    <div style={{ paddingTop: 8 }}>
      <h2>{T('Why was there no room?')}</h2>
      {m.person && <p style={{ margin: '12px 0 20px' }}>{T('{person} has {all} sections, but only {open} teaching hours a week are open for them.', { person: m.person, all: m.all, open: m.open })} {!teach && T('If assistants teach some of these, say so and try again.')}</p>}
      <div className="li"><span>{T('Assistants teach the labs and recitations')}</span><Switch label={T('Assistants teach the labs and recitations')} on={teach} onChange={setAssistantsTeach} /></div>
      {m.names.slice(0, 8).map(({ s }) => <div className="li" key={s.name} style={{ fontSize: 15 }}><span>{classTitle(s)}</span><span className="muted nw">{studentsText(s.demand)}</span></div>)}
      {m.names.length > 8 && <p className="muted" style={{ marginTop: 10 }}>{T('and {n} more', { n: m.names.length - 8 })}</p>}
      <p style={{ marginTop: 20 }}><button type="button" onClick={onRetry}>{T('Try again')}</button></p>
    </div>
  );
}
