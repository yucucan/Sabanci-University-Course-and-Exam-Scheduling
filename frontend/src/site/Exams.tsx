import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { data, days, followHooks, foldSearch, notify, persist, render, type WhereNow } from '../core/app.ts';
import { ask } from '../core/confirm.ts';
import { checkpoint, clock, minutes } from '../core/workspace.ts';
import {
  computeProctorWorkloadMap, examDayIndex, teachingActiveOn, eligibleProctorsForBooking, examCohortIndex, examFindings, examGradingViolation, examIsAssigned, examOverlap, examProctors, examRoomList, examSeats,
  examTeachingSessions, setGradingRule,
  examAssistants, examAssistantsEntered, examGradingDays,
} from '../core/exams.ts';
import { semesters } from '../core/shared.ts';
import type { Exam, ExamWindow } from '../../../shared/workspace.ts';
import { finalsDays, teachingDays, usualSlots } from '../core/university.ts';
import { getLang } from '../i18n.ts';
import { tFailure } from '../serverText.ts';
import { useModel, useShownResult } from '../hooks.ts';
import { facultyNames, facultyOf, num, personName, seatsText, siteRules, studentsText } from './model.ts';
import { useSemesters } from './App.tsx';
import { Bar, Combo, Empty, Found, Head, listed, Modal, Pick, Search, Segments, Side, sorted, Switch, usePages } from './ui.tsx';
import { heat } from './week.tsx';
import { N, T } from './text.ts';

export const examName = (e: Pick<Exam, 'sourceExam' | 'course'> & Partial<Pick<Exam, 'type' | 'number'>>) =>
  (e.sourceExam || e.course).replace(/\s*\/\s*/g, ' / ') + (e.type !== 'Midterm' ? '' : ', ' + (e.number ? T('midterm {n}', { n: e.number }) : T('midterm')));
type Kind = Exam['type'];
const ofKind = (type: Kind | undefined) => (type ? data.exams.filter((e) => e.type === type) : data.exams);
const format = (options: Intl.DateTimeFormatOptions) => (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString(getLang() === 'tr' ? 'tr' : 'en-GB', { timeZone: 'UTC', ...options });
const dayMonth = format({ day: 'numeric', month: 'long' }), shortDay = format({ day: 'numeric', month: 'short' }), weekday = format({ weekday: 'short' }), fullDay = format({ day: 'numeric', month: 'long', weekday: 'long' });
const DAY_MS = 86_400_000, isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);
/** The days from the first day of the university's week to a date. */
const inWeek = (date: string) => (new Date(date + 'T00:00:00Z').getUTCDay() - SUNDAY_FIRST.indexOf(teachingDays()[0]) + 7) % 7;
const SUNDAY_FIRST = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekOf = (date: string) => isoDay(Date.parse(date) - inWeek(date) * DAY_MS);

export function Exams({ view }: { view: string }) {
  const s = useSemesters();
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const [placing, setPlacing] = useState(false);
  const [periods, setPeriods] = useState(false);
  const result = s.results.exams, running = s.jobs.find((j) => j.kind === 'exams' && ['queued', 'running'].includes(j.status));
  const [showResult, setShowResult] = useShownResult(result?.id, open !== null || placing || periods);
  useEffect(() => {
    const follow = (now: WhereNow) => setOpen((at) => { const index = typeof at === 'number' ? now('exams', at) : at; return index === -1 ? null : index; });
    followHooks.push(follow);
    return () => { followHooks.splice(followHooks.indexOf(follow), 1); };
  }, []);
  const page = ['midterms', 'list', 'grading'].includes(view) ? view : 'calendar', kind: Kind = page === 'midterms' ? 'Midterm' : 'Final';
  const total = useModel(() => ({ exams: data.exams.length, midterms: ofKind('Midterm').length }), []);
  if (result && showResult) return <ExamResult onLook={() => setShowResult(false)} onRetry={() => { setShowResult(false); setPlacing(true); }} />;
  return (
    <>
      <div className="head">
        <h1>{T('Exams')}</h1>
        <Segments label={T('Show')} value={page} choices={[['calendar', T('Finals')], ['midterms', T('Midterms')], ['list', T('List')], ['grading', T('Grading load')]]} onChange={(v) => { location.hash = v === 'calendar' ? 'exams' : 'exams/' + v; }} />
        <span className="grow" />
        <button type="button" onClick={() => setPeriods(true)}>{T('Exam periods')}</button>
        <button type="button" onClick={() => setOpen('new')}>{T('Add exam')}</button>
        {result ? <button type="button" className="primary" onClick={() => setShowResult(true)}>{T('Show the result')}</button>
          : running ? <button type="button" onClick={() => void semesters.stopRun(running.id)}>{T('Stop placing')}</button>
          : <button type="button" className="primary" disabled={!total.exams} onClick={() => (data.examWindows.some((w) => ofKind(w.type).length) ? setPlacing(true) : setPeriods(true))}>{T('Place exams')}</button>}
      </div>
      {running && s.waiting && <p className="notice" role="status" style={{ marginTop: 16 }}><span>{T('This has not started yet. It waits for another semester to finish, or the solver program is not running on the server. You can stop it and try again later.')}</span></p>}
      {!total.exams ? <Empty title={T('No exams yet')} action={<button type="button" className="primary" onClick={() => setOpen('new')}>{T('Add exam')}</button>}>{T('Add them one by one, or update the semester from your exam file in the semester menu.')}</Empty>
        : page === 'list' ? <List open={open} onOpen={setOpen} /> : page === 'grading' ? <Grading open={open} onOpen={setOpen} /> : page === 'midterms' ? <Midterms onOpen={setOpen} onPeriods={() => setPeriods(true)} /> : <Calendar onOpen={setOpen} onPeriods={() => setPeriods(true)} />}
      {open !== null && (open === 'new' || data.exams[open]) && <ExamPanel key={open === 'new' ? open : ((data.exams[open] as { _id?: string })._id || open) + JSON.stringify(formOf(data.exams[open]))} index={open} onClose={() => setOpen(null)} />}
      {placing && <PlaceDialog first={kind} onClose={() => setPlacing(false)} onPeriods={() => { setPlacing(false); setPeriods(true); }} />}
      {periods && <Periods first={kind} onClose={() => setPeriods(false)} />}
    </>
  );
}

/** The periods of one kind of exam: one for each date, start and end. */
function periodRows(type: Kind) {
  const rows = new Map<string, { date: string; start: string; end: string }>();
  for (const w of data.examWindows) if (w.type === type) rows.set(w.date + w.start + w.end, { date: w.date, start: w.start, end: w.end });
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}
/** How many exams break a rule, for the overview. */
export const examsWrong = () => (['Final', 'Midterm'] as const).reduce((n, type) => n + placedOf(type).wrong.length, 0);
/** The exams of one kind with a place, how many have none, and the ones that break a rule. */
function placedOf(type: Kind) {
  const all = data.exams.map((exam, index) => ({ exam, index })).filter(({ exam }) => exam.type === type), placed = all.filter(({ exam }) => examIsAssigned(exam));
  const teaching = examTeachingSessions(type), cohorts = examCohortIndex();
  const wrong = placed.map(({ exam, index }) => ({ exam, index, text: examFindings(exam, index, data.exams, teaching, cohorts) })).filter((x) => x.text.length);
  return { total: all.length, placed, left: all.length - placed.length, wrong };
}
type Row = { exam: Exam; index: number };

/** The exams of one sitting or day, in two columns. */
function Sitting({ title, rows, onOpen, times }: { title: string; rows: Row[]; onOpen: (i: number) => void; times?: boolean }) {
  const [all, setAll] = useState(false), shown = all ? rows : rows.slice(0, 14), half = Math.ceil(shown.length / 2);
  const column = (part: Row[]) => (
    <div className="scroll"><table>
      <thead><tr><th>{T('Exam')}</th>{times && <th>{T('Time')}</th>}<th className="r">{T('Students')}</th><th>{T('Classrooms')}</th></tr></thead>
      <tbody>{part.map(({ exam, index }) => <tr className="go" key={index} onClick={() => onOpen(index)}><td className="name"><button type="button">{examName(exam)}</button></td>{times && <td className="nw">{exam.start} – {exam.end}</td>}<td className="r">{num(exam.demand)}</td><td>{listed(examRoomList(exam), 3)}</td></tr>)}</tbody>
    </table></div>
  );
  return (
    <>
      <h2 className="gap" style={{ marginBottom: 2 }}>{title} <span className="muted" style={{ fontWeight: 400, fontSize: 15, marginLeft: 10 }}>{N(rows.length, '{n} exam', '{n} exams')}</span></h2>
      <div className="cols" style={{ marginTop: 0, gap: '0 60px' }}>{column(shown.slice(0, half))}{shown.length > half && column(shown.slice(half))}</div>
      {rows.length > shown.length && <p style={{ marginTop: 14 }}><button type="button" onClick={() => setAll(true)}>{T('Show all {n}', { n: rows.length })}</button></p>}
    </>
  );
}
function Notes({ left, wrong, onOpen }: { left: number; wrong: (Row & { text: string[] })[]; onOpen: (i: number) => void }) {
  return (
    <>
      {left > 0 && <p className="notice" style={{ marginTop: 16 }}><span>{N(left, '{n} exam has no time yet.', '{n} exams have no time yet.')}</span><a className="link" href="#exams/list">{T('See the list')}</a></p>}
      {wrong.length > 0 && <Wrong rows={wrong} onOpen={onOpen} />}
    </>
  );
}

/** Midterms are held all through the term, beside the classes: one row for each week. */
function Midterms({ onOpen, onPeriods }: { onOpen: (i: number) => void; onPeriods: () => void }) {
  const [picked, setPicked] = useState('');
  const m = useModel(() => {
    const got = placedOf('Midterm'), open = new Set(periodRows('Midterm').map((p) => p.date)), cells = new Map<string, Row[]>();
    for (const x of got.placed) cells.set(x.exam.date!, [...(cells.get(x.exam.date!) || []), x]);
    const dates = [...new Set([...open, ...cells.keys()])].sort(), weeks: string[] = [];
    for (let at = dates.length ? Date.parse(weekOf(dates[0])) : Infinity; at <= Date.parse(dates.at(-1) || ''); at += 7 * DAY_MS) weeks.push(isoDay(at));
    const columns = [...new Set([...teachingDays().map((d) => (SUNDAY_FIRST.indexOf(d) - SUNDAY_FIRST.indexOf(teachingDays()[0]) + 7) % 7), ...dates.map(inWeek)])].sort((a, b) => a - b);
    const students = (rows?: Row[]) => (rows || []).reduce((n, x) => n + x.exam.demand, 0);
    return { ...got, open, cells, weeks, columns, students, most: Math.max(1, ...[...cells.values()].map(students)) };
  }, []);
  const at = m.cells.has(picked) ? picked : [...m.cells.keys()].sort()[0] || '';
  const list = [...(m.cells.get(at) || [])].sort((a, b) => a.exam.start!.localeCompare(b.exam.start!) || b.exam.demand - a.exam.demand);
  if (!m.total && !m.open.size) return <Empty title={T('No midterms yet')}>{T('Add each midterm as an exam of the type Midterm. They are held through the term, while classes go on.')}</Empty>;
  if (!m.weeks.length) return <Empty title={T('No days for midterms yet')} action={<button type="button" className="primary" onClick={onPeriods}>{T('Add days for midterms')}</button>}>{T('Say from which day to which day midterms can be held. Then they can be placed.')}</Empty>;
  return (
    <>
      <Notes left={m.left} wrong={m.wrong} onOpen={onOpen} />
      <div className="scroll"><div className="exam-days" style={{ gridTemplateColumns: `70px repeat(${m.columns.length}, minmax(92px, 1fr))`, minWidth: 70 + m.columns.length * 97 }}>
        <div />
        {m.columns.map((c) => <div className="d" key={c}><b>{format({ weekday: 'long' })(isoDay(Date.parse(m.weeks[0]) + c * DAY_MS))}</b></div>)}
        {m.weeks.map((week) => [
          <div className="h" key={week}>{shortDay(week)}</div>,
          ...m.columns.map((c) => {
            const day = isoDay(Date.parse(week) + c * DAY_MS), cell = m.cells.get(day);
            if (!cell) return m.open.has(day) ? <button type="button" key={day} disabled aria-label={`${dayMonth(day)}: ${T('no exams')}`} /> : <div className="none" key={day} />;
            return <button type="button" key={day} aria-label={`${fullDay(day)}: ${N(cell.length, '{n} exam', '{n} exams')}, ${studentsText(m.students(cell))}`} style={heat((0.92 * m.students(cell)) / m.most) as CSSProperties} aria-pressed={day === at} onClick={() => setPicked(day)}><b>{N(cell.length, '{n} exam', '{n} exams')}</b>{studentsText(m.students(cell))}</button>;
          }),
        ])}
      </div></div>
      {list.length > 0 && <Sitting key={at} title={fullDay(at)} rows={list} onOpen={onOpen} times />}
    </>
  );
}

function Calendar({ onOpen, onPeriods }: { onOpen: (i: number) => void; onPeriods: () => void }) {
  const [picked, setPicked] = useState('');
  const m = useModel(() => {
    const periods = periodRows('Final'), got = placedOf('Final'), { placed } = got;
    const dates = [...new Set([...periods.map((p) => p.date), ...placed.map((x) => x.exam.date!)])].sort();
    const starts = [...new Set([...periods.map((p) => p.start), ...placed.map((x) => x.exam.start!)])].sort();
    const cells = new Map<string, { exams: typeof placed; students: number }>();
    for (const x of placed) {
      const key = x.exam.date + ' ' + x.exam.start, cell = cells.get(key) || { exams: [], students: 0 };
      cell.exams.push(x);
      cell.students += x.exam.demand;
      cells.set(key, cell);
    }
    return { ...got, periods, dates, starts, cells, most: Math.max(1, ...[...cells.values()].map((c) => c.students)) };
  }, []);
  const first = [...m.cells].sort((a, b) => a[0].localeCompare(b[0]))[0]?.[0] || '';
  const at = m.cells.has(picked) ? picked : first;
  const list = [...(m.cells.get(at)?.exams || [])].sort((a, b) => b.exam.demand - a.exam.demand);
  if (!m.dates.length) return <Empty title={T('No finals period yet')} action={<button type="button" className="primary" onClick={onPeriods}>{T('Add the finals period')}</button>}>{T('Say on which days and hours finals can be held. Then they can be placed.')}</Empty>;
  const [date, start] = at.split(' ');
  return (
    <>
      <Notes left={m.left} wrong={m.wrong} onOpen={onOpen} />
      <div className="scroll"><div className="exam-days" style={{ gridTemplateColumns: `52px repeat(${m.dates.length}, minmax(92px, 1fr))`, minWidth: 52 + m.dates.length * 97 }}>
        <div />
        {m.dates.map((d) => <div className="d" key={d}><b>{dayMonth(d)}</b><span className="muted">{weekday(d)}</span></div>)}
        {m.starts.map((from) => [
          <div className="h" key={from}>{from}<br />{m.periods.find((p) => p.start === from)?.end}</div>,
          ...m.dates.map((d) => {
            const key = d + ' ' + from, cell = m.cells.get(key);
            if (!cell) return m.periods.some((p) => p.date === d && p.start === from) ? <button type="button" key={key} disabled aria-label={`${dayMonth(d)} ${from}: ${T('no exams')}`} /> : <div className="none" key={key} />;
            return <button type="button" key={key} style={heat((0.92 * cell.students) / m.most) as CSSProperties} aria-pressed={key === at} onClick={() => setPicked(key)}><b>{N(cell.exams.length, '{n} exam', '{n} exams')}</b>{studentsText(cell.students)}</button>;
          }),
        ])}
      </div></div>
      {list.length > 0 && <Sitting key={at} title={`${dayMonth(date)}, ${start} – ${list[0].exam.end}`} rows={list} onOpen={onOpen} />}
    </>
  );
}

function Wrong({ rows, onOpen }: { rows: { exam: Exam; index: number; text: string[] }[]; onOpen: (i: number) => void }) {
  const [all, setAll] = useState(false);
  return (
    <div className="problem" style={{ padding: '18px 24px' }}>
      <h2 style={{ fontSize: 18 }}>{N(rows.length, '{n} exam breaks a rule', '{n} exams break a rule')}</h2>
      {rows.slice(0, all ? 100 : 3).map(({ exam, index, text }) => <p key={index} style={{ marginTop: 6 }}><button type="button" className="link" onClick={() => onOpen(index)}>{examName(exam)}</button> {text[0]}</p>)}
      {rows.length > 3 && !all && <p style={{ marginTop: 10 }}><button type="button" onClick={() => setAll(true)}>{T('Show all {n}', { n: rows.length })}</button></p>}
    </div>
  );
}

function List({ open, onOpen }: { open: number | 'new' | null; onOpen: (i: number) => void }) {
  const [query, setQuery] = useState(''), [kind, setKind] = useState(''), [faculty, setFaculty] = useState(''), [day, setDay] = useState(''), [sort, setSort] = useState('exam');
  const m = useModel(() => {
    const byCode = new Map(data.courses.map((c) => [c.code, c]));
    const rows = data.exams.map((exam, index) => ({ exam, index, name: examName(exam), faculty: byCode.has(exam.course) ? facultyOf(byCode.get(exam.course)!) : '' }));
    return { rows, faculties: facultyNames(rows.map((r) => r.faculty)), days: [...new Set(data.exams.filter(examIsAssigned).map((e) => e.date!))].sort() };
  }, []);
  const found = useMemo(() => {
    const q = foldSearch(query.trim());
    return sorted(m.rows.filter((r) => (!q || foldSearch(r.name + ' ' + examRoomList(r.exam).join(' ')).includes(q)) && (!kind || r.exam.type === kind) && (!faculty || r.faculty === faculty) && (!day || (day === 'none' ? !examIsAssigned(r.exam) : r.exam.date === day))), sort,
      (r, key) => (key === 'students' ? r.exam.demand : key === 'date' ? (r.exam.date || '9') + (r.exam.start || '') : r.name));
  }, [m, query, kind, faculty, day, sort]);
  const [rows, pager] = usePages(found, [query, kind, faculty, day, sort].join('|'));
  return (
    <>
      <div className="tools">
        <Search value={query} onChange={setQuery} label={T('Search exams')} />
        <Pick label={T('Type')} value={kind} onChange={setKind} choices={[{ value: 'Final', label: T('Finals') }, { value: 'Midterm', label: T('Midterms') }]} />
        <Pick label={T('Faculty')} value={faculty} onChange={setFaculty} choices={m.faculties} />
        <Pick label={T('Day')} value={day} onChange={setDay} choices={[...m.days.map((d) => ({ value: d, label: fullDay(d) })), { value: 'none', label: T('No time yet') }]} />
        <Found found={found.length} total={m.rows.length} one="{n} exam" many="{n} exams" />
      </div>
      {rows.length ? (
        <div className="scroll"><table>
          <Head sort={sort} onSort={setSort} columns={[{ text: T('Exam'), key: 'exam' }, { text: T('Students'), key: 'students', right: true }, { text: T('Date'), key: 'date' }, { text: T('Time') }, { text: T('Classrooms') }]} />
          <tbody>{rows.map(({ exam, index, name }) => (
            <tr className={'go' + (open === index ? ' at' : '')} key={index} onClick={() => onOpen(index)}>
              <td className="name"><button type="button">{name}</button></td><td className="r">{num(exam.demand)}</td>
              <td className="nw">{exam.date ? fullDay(exam.date) : <span className="muted">{T('No time yet')}</span>}</td><td className="nw">{exam.start && exam.end ? `${exam.start} – ${exam.end}` : ''}</td><td>{listed(examRoomList(exam), 4)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={T('No exam matches')} action={<button type="button" onClick={() => { setQuery(''); setKind(''); setFaculty(''); setDay(''); }}>{T('Clear the search')}</button>} />}
      {pager}
    </>
  );
}

/** The fields save when they are left; Enter does the same. */
const saveOnEnter = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur(); };
/** A half-typed or refused value goes back to the saved one. */
function saveRule(field: HTMLInputElement, rule: 'gradingDeadline' | 'maxGradingLoad', saved: string) {
  if (field.validity.badInput || (field.value !== saved && !setGradingRule(rule, field.value))) field.value = saved;
}
function Grading({ open, onOpen }: { open: number | 'new' | null; onOpen: (i: number) => void }) {
  const m = useModel(() => {
    const rules = data.modelInputs?.exam, deadline = String(rules?.gradingDeadline || ''), limit = Number(rules?.maxGradingLoad || 0);
    const rows = data.exams.map((exam, index) => ({ exam, index })).filter(({ exam }) => exam.type === 'Final' && examIsAssigned(exam)).map(({ exam, index }) => {
      const days = examGradingDays(exam, exam.date!), helpers = examAssistants(exam);
      return { exam, index, days, helpers, load: helpers && days && days > 0 ? exam.demand / (helpers * days) : null, wrong: examGradingViolation(exam, exam.date) };
    }).sort((a, b) => Number(Boolean(b.wrong)) - Number(Boolean(a.wrong)) || (b.load ?? 0) - (a.load ?? 0));
    return { deadline, limit, rows, over: rows.filter((r) => r.wrong).length, alone: rows.filter((r) => !r.helpers).length, most: Math.max(limit * 1.3, 1, ...rows.map((r) => r.load || 0)) };
  }, []);
  const [rows, pager] = usePages(m.rows, '');
  return (
    <>
      <div className="tools" style={{ alignItems: 'flex-end', gap: 24, marginBottom: 18 }}>
        <label className="f" style={{ margin: 0 }}>{T('Grades are due on')}<input type="date" key={m.deadline} defaultValue={m.deadline} onKeyDown={saveOnEnter} style={{ width: 200 }} onBlur={(e) => saveRule(e.target, 'gradingDeadline', m.deadline)} /></label>
        <label className="f" style={{ margin: 0 }}>{T('Most papers for one assistant a day')}<input type="number" min={1} key={m.limit} defaultValue={m.limit || ''} onKeyDown={saveOnEnter} style={{ width: 200, display: 'block' }} onBlur={(e) => saveRule(e.target, 'maxGradingLoad', String(m.limit || ''))} /></label>
        {m.rows.length > 0 && m.limit > 0 && (m.over > 0 || m.rows.every((r) => r.days !== null)) && <span className={m.over ? 'no' : m.alone ? 'muted' : 'yes'} style={{ fontSize: 17, paddingBottom: 9 }}>{m.over ? N(m.over, '{n} exam is over the limit', '{n} exams are over the limit') : m.alone ? N(m.alone, '{n} exam has no assistants to grade it', '{n} exams have no assistants to grade them') : T('Every exam is under the limit')}</span>}
      </div>
      {!m.rows.length ? <Empty title={T('No final exam has a date yet')}>{T('Place the exams first. Then this page shows how much there is to grade each day.')}</Empty> : (
        <div className="scroll"><table>
          <Head columns={[{ text: T('Exam') }, { text: T('Students'), right: true }, { text: T('Assistants'), right: true }, { text: T('Exam day') }, { text: T('Days to grade'), right: true }, { text: T('Papers for one assistant a day') }]} />
          <tbody>{rows.map((r) => (
            <tr className={'go' + (open === r.index ? ' at' : '')} key={r.index} onClick={() => onOpen(r.index)}>
              <td className="name"><button type="button">{examName(r.exam)}</button></td><td className="r">{num(r.exam.demand)}</td><td className="r">{r.helpers || <span className="muted">{T('none')}</span>}</td><td className="nw">{dayMonth(r.exam.date!)}</td>
              <td className="r">{r.days ?? ''}</td><td className="nw">{r.load !== null ? <><Bar value={r.load} max={m.most} width={220} over={Boolean(r.wrong)} /><span className={r.wrong ? 'no' : ''}>{num(Number(r.load.toFixed(1)))}</span></> : <span className={r.wrong ? 'no' : 'muted'}>{r.days === null ? T('Enter the date grades are due') : r.days > 0 ? T('No assistants yet') : T('No day left to grade')}</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {pager}
    </>
  );
}

// --- The panel of one exam ----------------------------------------------------------------------------

interface Form { course: string; type: Exam['type']; number: string; demand: string; duration: string; taCount: string; days: string; period: string; rooms: string[]; proctors: Record<string, string> }
export function formOf(exam: Exam | undefined): Form {
  if (!exam) return { course: '', type: 'Final', number: '', demand: '', duration: '120', taCount: '', days: '', period: '', rooms: [], proctors: {} };
  return {
    course: exam.course, type: exam.type, number: String(exam.number || ''), demand: String(exam.demand), duration: String(exam.duration), taCount: examAssistantsEntered(exam), days: String(exam.minGradingDays || ''),
    period: exam.date && exam.start ? exam.date + ' ' + exam.start : '', rooms: examRoomList(exam),
    proctors: Object.fromEntries([[exam.classroom || '', exam.invigilator || ''], ...(exam.roomDetails || []).map((d) => [d.room, d.staff || ''])].filter(([room]) => room)),
  };
}
/** The exam as the panel's form leaves it. */
export function examFrom(form: Form, old?: Exam): Exam {
  const [date = '', start = ''] = form.period.split(' '), duration = Number(form.duration), [first = '', ...others] = form.rooms;
  const range = (room: string) => old?.roomDetails?.find((d) => d.room === room)?.range || '';
  const imported = (old as { assistantCount?: number } | undefined)?.assistantCount !== undefined && form.taCount !== examAssistantsEntered(old!);
  const { number: _, ...before } = old || {};
  return {
    // An imported exam has its number of assistants twice; a changed one replaces both.
    ...before, ...(form.type === 'Midterm' && form.number ? { number: Number(form.number) } : {}), ...(imported ? { assistantCount: form.taCount === '' ? undefined : Number(form.taCount) } : {}), course: form.course, type: form.type, demand: Number(form.demand), duration, taCount: form.taCount === '' ? '' : Number(form.taCount), minGradingDays: form.days === '' ? '' : Number(form.days),
    date, start, end: start ? clock(minutes(start) + duration) : '', classroom: first, extraRooms: others, invigilator: form.proctors[first] || '',
    roomDetails: form.rooms.map((room, i) => ({ room, staff: i ? form.proctors[room] || '' : '', range: range(room) })).filter((d) => d.staff || d.range),
  } as Exam;
}

function ExamPanel({ index: which, onClose }: { index: number | 'new'; onClose: () => void }) {
  const adding = which === 'new', index = adding ? data.exams.length : which, exam = adding ? undefined : data.exams[index];
  const [form, setForm] = useState(() => formOf(exam));
  const [error, setError] = useState('');
  const set = (change: Partial<Form>) => { setError(''); setForm((f) => ({ ...f, ...change })); };
  const draft = examFrom(form, exam);
  const m = useModel(() => {
    const placed = Boolean(draft.date && draft.start && draft.duration > 0);
    const sameTime = placed ? data.exams.filter((e, i) => i !== index && examIsAssigned(e) && e.date === draft.date && examOverlap(e, draft)) : [];
    const day = placed ? days[examDayIndex(draft.date!)].toUpperCase() : '';
    const classes = placed ? examTeachingSessions(draft.type).filter((c) => c.day === day && teachingActiveOn(c, draft.date!) && examOverlap(c, draft)) : [];
    const busy = new Set([...sameTime.flatMap(examRoomList), ...classes.map((c) => c.classroom!)]);
    const rooms = [...data.classrooms].sort((a, b) => Number(busy.has(a.code)) - Number(busy.has(b.code)) || examSeats(b) - examSeats(a));
    const people = placed && form.rooms.length ? eligibleProctorsForBooking({ exam: draft, examIndex: index, assignedEmail: '' } as Parameters<typeof eligibleProctorsForBooking>[0], examTeachingSessions(draft.type), computeProctorWorkloadMap()) : [];
    const own = new Set(examProctors(draft));
    const list = [...data.exams];
    list[index] = draft;
    return {
      rooms: rooms.map((r) => ({ value: r.code, label: r.code, note: seatsText(examSeats(r)), group: busy.has(r.code) ? T('In use at this time') : T('Free at this time') })),
      people: people.filter((p) => p.eligible || own.has(p.person.email)).map((p) => ({ value: p.person.email, label: personName(p.person), note: N(p.duties, '{n} duty', '{n} duties') })),
      seats: form.rooms.reduce((n, code) => n + (data.classrooms.find((r) => r.code === code) ? examSeats(data.classrooms.find((r) => r.code === code)!) : 0), 0),
      wrong: placed && form.rooms.length ? examFindings(draft, index, list, examTeachingSessions(draft.type), examCohortIndex()) : [],
      periods: periodRows('Final').filter((p) => minutes(p.end) - minutes(p.start) >= draft.duration || p.date + ' ' + p.start === form.period).map((p) => ({ value: p.date + ' ' + p.start, label: `${fullDay(p.date)}, ${p.start}` })),
    };
  }, [JSON.stringify(form)]);
  const periods = form.period && !m.periods.some((p) => p.value === form.period) ? [{ value: form.period, label: `${fullDay(form.period.split(' ')[0])}, ${form.period.split(' ')[1]}` }, ...m.periods] : m.periods;
  const [date = '', start = ''] = form.period.split(' '), at = (day: string, time: string) => set(day || time ? { period: `${day} ${time}` } : { period: '', rooms: [], proctors: {} });
  const enough = m.seats >= Number(form.demand || 0);

  function save() {
    if (adding && !data.courses.some((c) => c.code === form.course)) return setError(T('Choose a course.'));
    if (!(Number.isInteger(draft.demand) && draft.demand > 0)) return setError(T('Enter the number of students.'));
    if (!(Number.isInteger(draft.duration) && draft.duration > 0 && draft.duration < 1440)) return setError(T('Enter the length in minutes.'));
    if (draft.taCount !== '' && !(Number.isInteger(draft.taCount) && Number(draft.taCount) >= 0)) return setError(T('Enter the number of assistants as a whole number.'));
    if (draft.minGradingDays !== '' && !(Number.isInteger(draft.minGradingDays) && Number(draft.minGradingDays) >= 0)) return setError(T('Enter the days to grade as a whole number.'));
    if (draft.number !== undefined && !(Number.isInteger(draft.number) && Number(draft.number) > 0)) return setError(T('Enter the number of the midterm as 1, 2 or 3.'));
    if (draft.date && !draft.start || draft.start && !draft.date) return setError(T('Enter both the day and the time.'));
    if (draft.start && minutes(draft.start) + draft.duration >= 1440) return setError(T('The exam must end on the same day.'));
    if (draft.date && !draft.classroom) return setError(T('Choose a classroom, or leave the time empty as well.'));
    if (draft.classroom && !draft.date) return setError(T('Choose a time, or remove the classrooms.'));
    const write = () => {
      checkpoint();
      if (adding) data.exams.push(draft); else data.exams[index] = draft;
      const saved = persist();
      render();
      if (saved) notify(adding ? T('{exam} was added.', { exam: examName(draft) }) : T('{exam} was saved.', { exam: examName(draft) }));
      onClose();
    };
    if (m.wrong.length) ask({ text: m.wrong.join('\n') + '\n\n' + T('Save anyway?'), action: 'notice.saveAnywayButton' }, write);
    else write();
  }
  const remove = () => ask({ text: T('Delete the exam {exam}?', { exam: examName(exam!) }), action: 'common.delete', danger: true }, () => {
    checkpoint();
    data.exams.splice(index, 1);
    const saved = persist();
    render();
    if (saved) notify(T('The exam was deleted.'));
    onClose();
  });
  const room = (code: string) => data.classrooms.find((r) => r.code === code);
  return (
    <Side title={!exam ? T('New exam') : examName(exam)} sub={!exam ? T('Its time and classrooms can wait until the exams are placed.') : `${exam.type === 'Final' ? T('Final exam') : T('Midterm exam')}, ${studentsText(exam.demand)}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        {error && <p className="dialog-error" role="alert">{error}</p>}
        {adding && <label className="f">{T('Course')}<Combo label={T('Course')} value={form.course} placeholder={T('Choose a course')} choices={data.courses.map((c) => ({ value: c.code, label: c.code }))} onChange={(course) => {
          const c = data.courses.find((x) => x.code === course), students = c?.sections.reduce((n, s) => n + s.demand, 0);
          set({ course, ...(form.demand ? {} : { demand: students ? String(students) : '' }) });
        }} /></label>}
        <div className="two">
          <label className="f">{T('Students')}<input type="number" min={1} value={form.demand} onChange={(e) => set({ demand: e.target.value })} /></label>
          <label className="f">{T('Length in minutes')}<input type="number" min={1} value={form.duration} onChange={(e) => set({ duration: e.target.value })} /></label>
          <label className="f">{T('Assistants who grade')}<input type="number" min={0} value={form.taCount} onChange={(e) => set({ taCount: e.target.value })} /></label>
          <label className="f">{T('Fewest days to grade')}<input type="number" min={0} value={form.days} onChange={(e) => set({ days: e.target.value })} /></label>
          <label className="f">{T('Type')}<select value={form.type} onChange={(e) => set({ type: e.target.value as Exam['type'] })}><option value="Final">{T('Final')}</option><option value="Midterm">{T('Midterm')}</option></select></label>
          {form.type === 'Midterm' && <label className="f">{T('Which midterm')}<input type="number" min={1} value={form.number} onChange={(e) => set({ number: e.target.value })} /></label>}
        </div>
        {form.type === 'Midterm' ? (
          <div className="two">
            <label className="f">{T('Day')}<input type="date" value={date} onChange={(e) => at(e.target.value, start)} /></label>
            <label className="f">{T('Starts at')}<input type="time" value={start} onChange={(e) => at(date, e.target.value)} />{draft.end && <small>{T('Ends at {time}', { time: draft.end })}</small>}</label>
          </div>
        ) : <label className="f">{T('Day and time')}<select value={form.period} onChange={(e) => set({ period: e.target.value, ...(e.target.value ? {} : { rooms: [], proctors: {} }) })}><option value="">{T('No time yet')}</option>{periods.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>{draft.end && <small>{T('Ends at {time}', { time: draft.end })}</small>}</label>}
        {form.period && (
          <>
            <h2>{T('Classrooms and proctors')}</h2>
            <p className={enough ? 'muted' : 'no'}>{T('{seats} for {students}', { seats: seatsText(m.seats), students: studentsText(Number(form.demand || 0)) })}</p>
            <div className="rooms-edit">
              {form.rooms.map((code) => (
                <div key={code}>
                  <div className="top"><span><b>{code}</b> <span className="muted">{room(code) ? seatsText(examSeats(room(code)!)) : ''}</span></span><button type="button" className="link" onClick={() => set({ rooms: form.rooms.filter((r) => r !== code), proctors: Object.fromEntries(Object.entries(form.proctors).filter(([r]) => r !== code)) })}>{T('Remove')}</button></div>
                  <div style={{ marginTop: 8 }}><Combo label={T('Proctor in {room}', { room: code })} placeholder={T('Choose a proctor')} value={form.proctors[code] || ''} choices={[{ value: '', label: T('No proctor') }, ...m.people.filter((p) => p.value === form.proctors[code] || !form.rooms.some((r) => form.proctors[r] === p.value))]} onChange={(email) => set({ proctors: { ...form.proctors, [code]: email } })} /></div>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 14 }}><Combo label={T('Add a classroom')} value="" choices={m.rooms.filter((r) => !form.rooms.includes(r.value))} onChange={(code) => set({ rooms: [...form.rooms, code] })} /></div>
          </>
        )}
        {m.wrong.length > 0 && <div className="notice bad" style={{ marginTop: 18, display: 'block' }}>{m.wrong.map((text) => <p key={text}>{text}</p>)}</div>}
        <div className="acts" style={{ display: 'flex' }}><button className="primary">{adding ? T('Add exam') : T('Save')}</button>{adding ? <button type="button" onClick={onClose}>{T('Cancel')}</button> : <button type="button" onClick={remove}>{T('Delete exam')}</button>}</div>
      </form>
    </Side>
  );
}

// --- Periods, placing and the result ------------------------------------------------------------------

/** What an exam type is called in the two dialogs below. */
const kinds = (): [Kind, string][] => [['Final', T('Finals')], ['Midterm', T('Midterms')]];

/**
 * Finals have one period of some days, with fixed sittings. Midterms can be on any teaching day of the term:
 * a day has its first and last hour, and the exams start when it suits the classes.
 */
function Periods({ first, onClose }: { first: Kind; onClose: () => void }) {
  const [type, setType] = useState(first), rows = useModel(() => periodRows(type), [type]);
  const hours = useModel(() => { const all = data.timeStructure.length ? data.timeStructure.flatMap((s) => [s.start, s.end]).sort() : usualSlots().flatMap((s) => [clock(s.start), clock(s.end)]); return { start: all[0], end: all.at(-1)! }; }, []);
  const [day, setDay] = useState({ from: '', to: '' }), [sitting, setSitting] = useState({ start: '09:00', end: '11:30' }), [open, setOpen] = useState(hours);
  const [error, setError] = useState('');
  const final = type === 'Final', { start, end } = final ? sitting : open, setHours = (change: Partial<typeof open>) => (final ? setSitting : setOpen)((h) => ({ ...h, ...change }));
  const within = (r: { date: string; start: string; end: string }) => data.exams.filter((e) => e.type === type && e.date === r.date && e.start && (final ? e.start === r.start : e.start >= r.start && e.start < r.end)).length;
  const change = (work: () => void) => { checkpoint(); work(); persist(); render(); };
  function add() {
    if (!day.from) return setError(T('Choose the first day.'));
    if (!start || !end || start >= end) return setError(T('The end must be after the start.'));
    const last = day.to || day.from, most = final ? 60 : 200;
    if (last < day.from || Date.parse(last) - Date.parse(day.from) > most * DAY_MS) return setError(T('Choose a last day within {n} days of the first one.', { n: most }));
    setError('');
    change(() => {
      for (let at = Date.parse(day.from); at <= Date.parse(last); at += DAY_MS) {
        const date = isoDay(at);
        if (!final && !teachingDays().includes(SUNDAY_FIRST[new Date(at).getUTCDay()])) continue;
        if (!data.examWindows.some((w) => w.type === type && w.date === date && w.start === start && w.end === end)) data.examWindows.push({ type, date, start, end, ...(final ? { officialPeriod: true } : {}) } as ExamWindow);
      }
    });
  }
  const remove = (gone: typeof rows) => {
    const keys = new Set(gone.map((r) => r.date + r.start + r.end));
    const work = () => change(() => { data.examWindows = data.examWindows.filter((w) => !(w.type === type && keys.has(w.date + w.start + w.end))); });
    const n = gone.reduce((sum, r) => sum + within(r), 0);
    if (n) ask({ text: N(n, '{n} exam is in this period. Remove the period anyway?', '{n} exams are in this period. Remove the period anyway?'), action: 'records.remove', danger: true }, work);
    else work();
  };
  // Finals are listed by day, the days for midterms by week.
  const groups = [...new Set(rows.map((r) => (final ? r.date : weekOf(r.date))))].map((key) => ({ key, rows: rows.filter((r) => (final ? r.date : weekOf(r.date)) === key) }));
  const name = (r: { date: string; start: string; end: string }) => (final ? `${r.start} – ${r.end}` : `${weekday(r.date)} ${shortDay(r.date)}`);
  return (
    <Modal title={T('Exam periods')} onClose={onClose}>
      <div style={{ margin: '14px 0 12px' }}><Segments label={T('Type')} value={type} choices={kinds()} onChange={(v) => { setError(''); setType(v); setDay({ from: '', to: '' }); }} /></div>
      <p className="muted" style={{ margin: '0 0 20px' }}>{final ? T('Finals are held in one period after the classes, about {n} days long. Add each sitting of a day once.', { n: finalsDays() }) : T('Midterms are held through the term, while classes go on. Choose the first and the last day they can be on; only teaching days are added. Remove holidays below.')}</p>
      {error && <p className="dialog-error" role="alert">{error}</p>}
      <form onSubmit={(e) => { e.preventDefault(); add(); }}>
        <div className="two">
          <label className="f">{T('First day')}<input type="date" value={day.from} onChange={(e) => { const from = e.target.value, at = Date.parse(from); setDay((d) => ({ from, to: d.to || !final || Number.isNaN(at) ? d.to : isoDay(at + (finalsDays() - 1) * DAY_MS) })); }} /></label>
          <label className="f">{T('Last day')}<input type="date" value={day.to} min={day.from} onChange={(e) => setDay({ ...day, to: e.target.value })} /></label>
          <label className="f">{final ? T('Starts at') : T('Earliest start')}<input type="time" value={start} onChange={(e) => setHours({ start: e.target.value })} /></label>
          <label className="f">{final ? T('Ends at') : T('Latest end')}<input type="time" value={end} onChange={(e) => setHours({ end: e.target.value })} /></label>
        </div>
        <button className="primary">{final ? T('Add period') : T('Add days')}</button>
      </form>
      <div style={{ marginTop: 22 }}>
        {groups.map((g) => (
          <div className="li" key={g.key} style={{ alignItems: 'flex-start' }}><span className="nw">{final ? fullDay(g.key) : [...new Set(g.rows.map((r) => `${r.start} – ${r.end}`))].join(', ')}</span>
            <span className="fixes" style={{ justifyContent: 'flex-end' }}>{g.rows.map((r) => <button type="button" key={r.date + r.start + r.end} aria-label={T('Remove {time}', { time: `${fullDay(r.date)} ${r.start} – ${r.end}` })} title={T('Remove')} onClick={() => remove([r])}>{name(r)} <span aria-hidden="true" className="muted">×</span></button>)}</span></div>
        ))}
        {!rows.length && <p className="muted">{final ? T('There are no exam periods yet.') : T('There are no days for midterms yet.')}</p>}
      </div>
      <div className="acts" style={{ display: 'flex' }}><button type="button" onClick={onClose}>{T('Done')}</button>{rows.length > 1 && <button type="button" className="link" onClick={() => remove(rows)}>{T('Remove all')}</button>}</div>
    </Modal>
  );
}

function PlaceDialog({ first, onClose, onPeriods }: { first: Kind; onClose: () => void; onPeriods: () => void }) {
  const s = useSemesters();
  const [again, setAgain] = useState(false), [classes, setClasses] = useState(siteRules().classesDuringExams === true);
  const [type, setType] = useState<Kind>(() => (ofKind(first).length ? first : first === 'Final' ? 'Midterm' : 'Final'));
  const m = useModel(() => ({ exams: ofKind(type).length, placed: ofKind(type).filter(examIsAssigned).length, periods: data.examWindows.some((w) => w.type === type) }), [type]);
  if (!s.online) return <Modal title={T('Place exams')} onClose={onClose}><p style={{ margin: '16px 0 24px' }}>{T('Open the site from its address, not from the file, to place the exams.')}</p><button type="button" onClick={onClose}>{T('Close')}</button></Modal>;
  const final = type === 'Final';
  return (
    <Modal title={T('Place exams')} onClose={onClose}>
      <div style={{ margin: '14px 0 12px' }}><Segments label={T('Type')} value={type} choices={kinds()} onChange={(v) => { setType(v); setAgain(false); }} /></div>
      <p style={{ margin: '0 0 12px' }}>{final ? T('Each exam gets a period and enough classrooms. Students never have two exams at the same time.') : T('Each midterm gets a day, an hour and enough classrooms, outside the class hours of its own course, rooms and proctors. Midterms of the same students are spread over the weeks.')}</p>
      {!m.exams ? <p className="notice"><span>{final ? T('There are no finals yet.') : T('There are no midterms yet.')}</span></p>
        : !m.periods ? <p className="notice"><span>{final ? T('The finals period is not entered yet.') : T('The days for midterms are not entered yet.')}</span><button type="button" className="link" onClick={onPeriods}>{T('Exam periods')}</button></p> : null}
      {m.placed > 0 && <div className="li"><span>{T('Place the exams that have a time again too')}<small>{N(m.placed, '{n} exam has a time now.', '{n} exams have a time now.')}</small></span><Switch label={T('Place the exams that have a time again too')} on={again} onChange={setAgain} /></div>}
      {final && <div className="li"><span>{T('Classes continue during the exams')}<small>{T('Keeps exams out of the class hours of their rooms and people.')}</small></span><Switch label={T('Classes continue during the exams')} on={classes} onChange={setClasses} /></div>}
      <p className="muted" style={{ marginTop: 14 }}>{T('Nothing changes until you accept the result.')}</p>
      <div className="acts" style={{ display: 'flex' }}><button type="button" className="primary" disabled={s.busy || !m.exams || !m.periods} onClick={async () => { if (await semesters.run('exams', { seconds: 60, avoidTeaching: final ? classes : siteRules().classesDuringExams === true, reschedule: again, examType: type })) onClose(); }}>{T('Place exams')}</button><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
    </Modal>
  );
}

function ExamResult({ onLook, onRetry }: { onLook: () => void; onRetry: () => void }) {
  const run = useSemesters().results.exams!, report = run.report || {}, m = report.metrics || run.metrics || {}, type = run.settings?.examType;
  const now = useModel(() => { const mine = ofKind(type), placed = mine.filter(examIsAssigned); return { exams: mine.length, placed: placed.length, rooms: mine.filter((e) => e.extraRooms?.length).length }; }, [type]);
  if (run.status === 'failed')
    return <div className="result"><h1>{T('The exams could not be placed')}</h1><p className="lead" style={{ margin: '14px 0 26px' }}>{tFailure(run.error)}</p><div className="acts" style={{ margin: 0 }}><button type="button" className="primary big" onClick={onRetry}>{T('Try again')}</button><button type="button" className="big" onClick={() => void semesters.drop('exams')}>{T('Close')}</button></div></div>;
  const placed = Number(m.placed || 0), wrong = (report.violations || []).length, better = !wrong && placed > now.placed;
  // How the exams spread over the days: one crowded day is worth knowing before accepting.
  const days = new Map<string, number>();
  for (const a of report.allocations || []) if (a.date) days.set(String(a.date), (days.get(String(a.date)) || 0) + 1);
  const [busiest, n = 0] = [...days].sort((a, b) => b[1] - a[1])[0] || [];
  const use = <button type="button" key="use" className={'big' + (better ? ' primary' : '')} disabled={wrong > 0} onClick={() => void semesters.applyRun('exams')}>{T('Use the new exam plan')}</button>;
  const keep = <button type="button" key="keep" className={'big' + (better ? '' : ' primary')} onClick={() => void semesters.drop('exams')}>{T('Keep the current plan')}</button>;
  return (
    <div className="result">
      <h1>{placed === Number(m.exams) && !wrong ? T('Every exam has a place') : better ? T('The new plan places more exams') : T('We recommend keeping the current plan')}</h1>
      <table className="cmp"><thead><tr><th /><th className="r">{T('Current')}</th><th className="r">{T('New')}</th></tr></thead><tbody>
        <tr><td>{T('Exams with a place')}</td><td className="r">{num(now.placed)}</td><td className="r">{num(placed)}</td></tr>
        <tr><td>{T('Exams without a place')}</td><td className="r">{num(now.exams - now.placed)}</td><td className={'r' + (m.unplaced ? ' no' : '')}>{num(Number(m.unplaced || 0))}</td></tr>
        <tr><td>{T('Exams in more than one classroom')}</td><td className="r">{num(now.rooms)}</td><td className="r">{num(Number(m.multiRoom || 0))}</td></tr>
      </tbody></table>
      {type === 'Midterm' && placed > 0 && <ul style={{ margin: '22px 0 0', paddingLeft: 20 }}><li>{T('Midterms in the fullest week: {n}', { n: num(Number(m.midtermsInFullestWeek || 0)) })}</li><li>{T('Students with two midterms in one week: {n}', { n: num(Number(m.sameWeekShared || 0)) })}</li><li>{T('Students who miss a class of another course: {n}', { n: num(Number(m.missedClassShared || 0)) })}</li></ul>}
      {type !== 'Midterm' && busiest && n > placed / 2 && days.size > 1 && <p className="notice" style={{ marginTop: 22, maxWidth: 760 }}><span>{T('{n} of {placed} exams are on {day}.', { n, placed, day: fullDay(busiest) })}</span></p>}
      <div className="acts" style={{ margin: '32px 0 0' }}>{better ? [use, keep] : [keep, use]}</div>
      <p style={{ marginTop: 18 }}><button type="button" className="link" onClick={onLook}>{T('Look at the current plan first')}</button></p>
    </div>
  );
}
