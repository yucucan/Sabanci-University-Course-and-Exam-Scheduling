import type { CSSProperties } from 'react';
import { useMemo, useState } from 'react';
import { courseIsEnabled, data, foldSearch, notify, persist, render } from '../core/app.ts';
import { checkpoint, workbookBlockPolicy } from '../core/workspace.ts';
import { useModel } from '../hooks.ts';
import type { Course } from '../../../shared/workspace.ts';
import { timetable } from '../timetable/model.ts';
import { allSessions, classTitle, facultyNames, facultyOf, findings, groupName, grouped, isScheduled, kindOf, num, sessionKey, timeText, who, type Session } from './model.ts';
import { Empty, Found, Head, Icon, listed, Pick, Search, sorted, Switch, usePages } from './ui.tsx';
import { Mini } from './week.tsx';
import { N, T } from './text.ts';

/** Students of a course: those of its lectures, or of its other sections when it has none. */
export const studentsOf = (c: Course) => (c.sections.length ? c.sections : c.labs).reduce((n, s) => n + (Number(s.demand) || 0), 0);
export function setCourseOn(course: Course, on: boolean) {
  checkpoint();
  course.scheduleStatus = on ? 'On' : 'Off';
  const saved = persist();
  render();
  if (saved) notify(on ? T('{course} is taught this term.', { course: course.code }) : T('{course} is off this term. Its sections left the timetable.', { course: course.code }));
}
type Status = 'conflict' | 'unplaced' | 'placed' | 'off' | 'empty';

export function Courses() {
  const [query, setQuery] = useState(''), [faculty, setFaculty] = useState(''), [status, setStatus] = useState(''), [sort, setSort] = useState('course');
  const m = useModel(() => {
    const byCourse = grouped(allSessions(), (s) => [s.courseIndex]), clashes = new Map<number, number>();
    for (const p of findings().problems) for (const i of new Set(p.sessions.length ? p.sessions.map((s) => s.courseIndex) : [p.courseIndex])) clashes.set(i, (clashes.get(i) || 0) + 1);
    const rows = data.courses.map((course, index) => {
      const sessions = byCourse.get(index) || [], on = courseIsEnabled(course), waiting = sessions.filter((s) => !isScheduled(s) || !s.classroom).length;
      const own = (course.sections.length ? course.sections : course.labs).map((s) => who(s.instructor)).filter(Boolean);
      const state: Status = !on ? 'off' : !sessions.length ? 'empty' : clashes.get(index) ? 'conflict' : waiting ? 'unplaced' : 'placed';
      return { course, index, sessions, on, state, waiting, clashes: clashes.get(index) || 0, people: [...new Set(own)], faculty: facultyOf(course), students: studentsOf(course), sections: course.sections.length + course.labs.length };
    });
    return { rows, faculties: facultyNames(rows.map((r) => r.faculty)) };
  }, []);
  const found = useMemo(() => {
    const q = foldSearch(query.trim());
    return sorted(m.rows.filter((r) => (!q || foldSearch([r.course.code, r.course.name, ...r.people].join(' ')).includes(q)) && (!faculty || r.faculty === faculty) && (!status || r.state === status)), sort,
      (r, key) => (key === 'students' ? r.students : key === 'sections' ? r.sections : r.course.code));
  }, [m, query, faculty, status, sort]);
  const [rows, pager] = usePages(found, [query, faculty, status, sort].join('|'));
  return (
    <>
      <div className="head"><h1>{T('Courses')}</h1><span className="grow" /><button type="button" data-action="add" data-key="courses">{T('Add course')}</button></div>
      <div className="tools">
        <Search value={query} onChange={setQuery} label={T('Search courses')} />
        <Pick label={T('Faculty')} value={faculty} onChange={setFaculty} choices={m.faculties} />
        <Pick label={T('Status')} value={status} onChange={setStatus} choices={[{ value: 'conflict', label: T('Has a conflict') }, { value: 'unplaced', label: T('Needs a place') }, { value: 'placed', label: T('Placed') }, { value: 'off', label: T('Off this term') }, { value: 'empty', label: T('No sections') }]} />
        <Found found={found.length} total={m.rows.length} one="{n} course" many="{n} courses" />
      </div>
      {rows.length ? (
        <div className="scroll"><table>
          <Head sort={sort} onSort={setSort} columns={[{ text: T('Course'), key: 'course', width: 165 }, { text: T('Week') }, { text: T('Sections'), key: 'sections', right: true }, { text: T('Students'), key: 'students', right: true }, { text: T('Instructor') }, { text: T('Status') }, { text: T('On this term') }]} />
          <tbody>{rows.map((r) => (
            <tr className={'go' + (r.on ? '' : ' off')} key={r.index} onClick={() => { location.hash = 'courses/' + r.index; }}>
              <td className="name"><a href={'#courses/' + r.index}>{r.course.code}</a>{r.course.name !== r.course.code && <div className="muted" style={{ fontWeight: 400, fontSize: 13, whiteSpace: 'normal' }}>{r.course.name}</div>}</td>
              <td><Mini sessions={r.on ? r.sessions : []} /></td><td className="r">{num(r.sections)}</td><td className="r">{num(r.students)}</td><td>{listed(r.people)}</td>
              <td className="nw">{r.state === 'conflict' ? <span className="no">{N(r.clashes, '{n} conflict', '{n} conflicts')}</span> : r.state === 'unplaced' ? <span className="no">{N(r.waiting, '{n} class needs a place', '{n} classes need a place')}</span> : r.state === 'off' ? T('Not in the timetable') : r.state === 'empty' ? T('No sections') : T('Placed')}</td>
              <td onClick={(e) => e.stopPropagation()}><Switch label={T('{course} is on this term', { course: r.course.code })} on={r.on} onChange={(on) => setCourseOn(r.course, on)} /></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={m.rows.length ? T('No course matches') : T('No courses yet')} action={m.rows.length ? <button type="button" onClick={() => { setQuery(''); setFaculty(''); setStatus(''); }}>{T('Clear the search')}</button> : <button type="button" className="primary" data-action="add" data-key="courses">{T('Add course')}</button>} />}
      {pager}
    </>
  );
}

/** Courses that the same students take in the same term: the workbook's groups and "different time" rules. */
export function togetherWith(code: string): Map<string, string[]> {
  const groups = new Map<string, Set<string>>();
  for (const row of data.modelInputs?.course?.tables?.academic_blocks || []) {
    const id = String(row.block);
    if (workbookBlockPolicy(id) === 'Off') continue;
    groups.set(id, (groups.get(id) || new Set()).add(String(row.course)));
  }
  for (const rule of data.standardRules) if (rule.type === 'Different Time' && rule.blockPolicy !== 'Off') groups.set(rule.name, new Set(rule.elements.split(',').map((x) => x.trim())));
  const map = new Map<string, string[]>();
  for (const [id, codes] of groups) if (codes.has(code)) for (const other of codes) if (other !== code) map.set(other, [...(map.get(other) || []), id]);
  return map;
}
const groupLabel = (id: string) => { const { program, term } = groupName(id); return term ? T('{program}, semester {term}', { program, term }) : program; };

export function CoursePage({ index }: { index: number }) {
  const m = useModel(() => {
    const course = data.courses[index];
    if (!course) return null;
    const sessions = allSessions().filter((s) => s.courseIndex === index);
    return { course, sessions, on: courseIsEnabled(course), problems: findings().problems.filter((p) => p.courseIndex === index || p.sessions.some((s) => s.courseIndex === index)), together: [...togetherWith(course.code)].sort((a, b) => a[0].localeCompare(b[0])), department: data.departments.find((d) => d.abbreviation === course.department) };
  }, [index]);
  if (!m) return <Empty title={T('This course is no longer here')} action={<a className="btn" href="#courses">{T('All courses')}</a>} />;
  const { course } = m;
  const rows = [...course.sections.map((s, i) => ({ s: { ...s, kind: 'Section' }, key: 'sections' as const, i })), ...course.labs.map((s, i) => ({ s: { ...s, kind: 'Lab' }, key: 'labs' as const, i }))];
  const hours = Math.max(0, ...rows.filter((r) => r.key === 'sections').map((r) => String(r.s.pattern || course.patterns || '').split(',')[0].split('+').reduce((n, v) => n + (Number(v) || 0), 0)));
  const facts: [string, string][] = [
    [T('Department'), m.department?.name || course.department], [T('Faculty'), facultyOf(course) || T('Not set')], [T('Expected students'), num(studentsOf(course))],
    ...(hours ? [[T('Lecture hours a week'), num(hours)] as [string, string]] : []), ...(course.credits ? [[T('Credits'), String(course.credits)] as [string, string]] : []),
    [T('Level'), Number(/\d+/.exec(course.code)?.[0]?.slice(0, 1) || 0) >= 5 ? T('Graduate') : T('Undergraduate')],
  ];
  const sessionsOf = (key: string, i: number) => m.sessions.filter((s) => s.sessionIndex === i && s.kind === (key === 'labs' ? 'Lab' : 'Section'));
  return (
    <>
      <a className="back" href="#courses">{Icon.left} {T('Courses')}</a>
      <div className="head">
        <h1>{course.code}</h1>{course.name !== course.code && <span className="muted" style={{ fontSize: 17 }}>{course.name}</span>}
        <span className="grow" />
        <span style={{ marginRight: 10 }}><Switch on={m.on} onChange={(on) => setCourseOn(course, on)}>{T('On this term')}</Switch></span>
        <button type="button" data-action="edit" data-key="courses" data-index={index}>{T('Edit details')}</button>
        <DeleteCourse index={index} />
      </div>
      {m.problems.map((p) => <div className="notice bad" style={{ marginTop: 16 }} key={p.key}><span>{p.title}.</span><button type="button" onClick={() => (p.sessions[0] ? timetable.open(p.sessions.find((s) => s.courseIndex === index) || p.sessions[0]) : (location.hash = 'problems'))}>{T('Fix')}</button></div>)}
      <div className="split" style={{ '--aside': '330px', marginTop: 14 } as CSSProperties}>
        <div>
          <div className="head"><h2>{T('Sections')}</h2><span className="grow" /><button type="button" data-action="add" data-key="sections" data-parent={index}>{T('Add section')}</button><button type="button" data-action="add" data-key="labs" data-parent={index}>{T('Add lab or recitation')}</button></div>
          {rows.length ? (
            <div className="scroll"><table>
              <Head columns={[{ text: T('Type') }, { text: T('Day and time') }, { text: T('Classroom') }, { text: T('Instructor') }, { text: T('Students'), right: true }, { text: '' }]} />
              <tbody>{rows.map(({ s, key, i }) => {
                const meetings = sessionsOf(key, i) as Session[];
                return (
                  <tr key={key + i}>
                    <td className="name">{meetings[0] ? classTitle(meetings[0]).slice(course.code.length + 1).replace(/^./, (c) => c.toUpperCase()) : kindOf(s)}</td>
                    <td className="nw">{meetings.map((x) => <div key={sessionKey(x)}><button type="button" className="link" onClick={() => timetable.open(x)}>{timeText(x)}</button></div>)}{!meetings.length && <span className="muted">{T('Not in the timetable')}</span>}</td>
                    <td>{meetings.map((x) => <div key={sessionKey(x)}>{x.classroom || <span className="muted">{T('No classroom')}</span>}</div>)}</td>
                    <td>{who(s.instructor) || <span className="muted">{T('No instructor')}</span>}</td><td className="r">{num(s.demand)}</td>
                    <td className="nw" style={{ textAlign: 'right' }}><button type="button" className="link" data-action="edit" data-key={key} data-index={i} data-parent={index}>{T('Edit')}</button> <button type="button" className="link del" style={{ marginLeft: 14 }} data-action="delete" data-key={key} data-index={i} data-parent={index}>{T('Delete')}</button></td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <p className="muted" style={{ margin: '12px 0' }}>{T('This course has no sections yet.')}</p>}
          <h2 className="gap">{T('Courses taken together')}</h2>
          <p className="muted" style={{ margin: '4px 0 6px' }}>{T('The same students take these in the same term, so their times must not overlap.')}</p>
          {m.together.map(([code, ids]) => { const i = data.courses.findIndex((c) => c.code === code); return <div className="li" key={code}>{i < 0 ? <b style={{ fontSize: 16 }}>{code}</b> : <a className="link" href={'#courses/' + i}>{code}</a>}<span style={{ textAlign: 'right' }}>{listed([...new Set(ids.map(groupLabel))], 3)}</span></div>; })}
          {!m.together.length && <p>{T('None.')} <a className="link" href="#rules/together">{T('Add a group')}</a></p>}
        </div>
        <div>
          <h2 style={{ marginBottom: 8 }}>{T('Details')}</h2>
          {facts.map(([name, value]) => <div className="li" style={{ fontSize: 15 }} key={name}><span className="muted">{name}</span><b style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'normal', textAlign: 'right' }}>{value}</b></div>)}
        </div>
      </div>
    </>
  );
}

function DeleteCourse({ index }: { index: number }) {
  // The page goes back to the list once the course is really gone.
  const course = data.courses[index];
  return <button type="button" data-action="delete" data-key="courses" data-index={index} onClick={() => { const watch = setInterval(() => { if (!data.courses.some((c) => c.code === course.code)) { clearInterval(watch); if (location.hash === '#courses/' + index) location.hash = 'courses'; } else if (!document.querySelector('dialog[open]')) clearInterval(watch); }, 150); }}>{T('Delete course')}</button>;
}
