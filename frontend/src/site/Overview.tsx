import { data, courseIsEnabled } from '../core/app.ts';
import { examIsAssigned } from '../core/exams.ts';
import { useModel } from '../hooks.ts';
import { clock, findings, minutes, slotEnd, weekDays, weekSlots, allSessions, isScheduled, num } from './model.ts';
import { examsWrong } from './Exams.tsx';
import { downloadSample } from './book.ts';
import { showHour } from './Classrooms.tsx';
import { Heat } from './week.tsx';
import { Empty } from './ui.tsx';
import { N, T } from './text.ts';

/** How many of the listed classrooms are in use at each teaching hour. */
export function roomsInUse(): (day: string, start: string) => number {
  const known = new Set(data.classrooms.map((r) => r.code)), used = new Map<string, Set<string>>(), hours = weekSlots();
  for (const s of allSessions()) {
    if (!isScheduled(s) || !s.classroom || !known.has(s.classroom)) continue;
    for (const at of hours) {
      if (!(at < minutes(s.end) && minutes(s.start) < slotEnd(at))) continue;
      const key = s.day + '-' + at;
      if (!used.has(key)) used.set(key, new Set());
      used.get(key)!.add(s.classroom);
    }
  }
  return (day, start) => used.get(day + '-' + minutes(start))?.size || 0;
}

export function Overview() {
  const m = useModel(() => {
    const f = findings(), use = roomsInUse();
    const total = allSessions().length, rooms = data.classrooms.length;
    let most = 1;
    for (const day of weekDays()) for (const at of weekSlots()) most = Math.max(most, use(day.toUpperCase(), clock(at)));
    return { f, use, examsWrong: examsWrong(), total, placed: total - f.unplaced.length, rooms, most, exams: data.exams.length, placedExams: data.exams.filter(examIsAssigned).length, courses: data.courses.filter(courseIsEnabled).length };
  }, []);
  if (!m.total)
    return <Empty title={T('This semester has no classes yet')} action={<div style={{ display: 'flex', gap: 12 }}><a className="btn primary" href="#courses">{T('Add courses')}</a><button type="button" onClick={() => void downloadSample()}>{T('Download a sample file')}</button></div>}>{T('Update it from an Excel file in the semester menu, or add the courses here.')}</Empty>;
  const problems = m.f.problems.length, unplaced = m.f.unplaced.length, noRoom = m.f.noRoom.length;
  const first = unplaced ? N(unplaced, '{n} class still needs a time.', '{n} classes still need a time.') : noRoom ? T('Every class has a time.') : T('Every class has a place.');
  const second = problems ? N(problems, 'There is {n} conflict to resolve.', 'There are {n} conflicts to resolve.') : unplaced || m.examsWrong ? '' : T('There are no conflicts.');
  return (
    <div className="over">
      <div>
        <h1><span>{first}</span> <span>{second}</span></h1>
        <div className="acts">
          {problems ? <a className="btn primary big" href="#problems">{problems === 1 ? T('Fix the conflict') : T('Fix the conflicts')}</a>
            : unplaced ? <a className="btn primary big" href="#timetable/create">{T('Create timetable')}</a>
            : m.placedExams < m.exams ? <a className="btn primary big" href="#exams">{T('Place the exams')}</a> : <a className="btn primary big" href="#timetable">{T('Open timetable')}</a>}
          {(problems > 0 || unplaced > 0 || m.placedExams < m.exams) && <a className="btn big" href="#timetable">{T('Open timetable')}</a>}
        </div>
        <div className="li"><span>{T('Classes with a time')}</span><b>{num(m.placed)} / {num(m.total)}</b></div>
        {m.f.noRoom.length > 0 && <div className="li"><span>{T('Classes without a classroom')}</span><b><a className="link" style={{ fontSize: 19 }} href="#problems">{num(m.f.noRoom.length)}</a></b></div>}
        <div className="li"><span>{T('Conflicts')}</span><b className={problems ? 'no' : ''}>{num(problems)}</b></div>
        {m.exams > 0 && <div className="li"><span>{T('Exams with a time')}</span><b>{num(m.placedExams)} / {num(m.exams)}</b></div>}
        {m.examsWrong > 0 && <div className="li"><span>{T('Exams that break a rule')}</span><b className="no"><a className="link" style={{ fontSize: 19 }} href="#exams">{num(m.examsWrong)}</a></b></div>}
        {m.placedExams < m.exams && <div className="li"><span /><a className="link" href="#exams">{T('Place the exams')}</a></div>}
      </div>
      <div>
        <h2>{T('How full the week is')}</h2>
        <p className="muted">{N(m.rooms, 'How many of the {n} classroom is in use each hour. Choose an hour to see the details.', 'How many of the {n} classrooms are in use each hour. Choose an hour to see the details.')}</p>
        <Heat label={T('Classrooms in use')} cell={(day, start) => { const n = m.use(day, start); return { share: n / m.most, text: n }; }} onPick={(day, start) => { showHour(day, start); location.hash = 'classrooms/use'; }} />
      </div>
    </div>
  );
}
