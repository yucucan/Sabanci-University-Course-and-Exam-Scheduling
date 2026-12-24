import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { courseIsEnabled, data, foldSearch, notify, persist, render } from '../core/app.ts';
import { ask } from '../core/confirm.ts';
import { BLOCK_TEAM_RULE, checkpoint, workbookBlockPolicy } from '../core/workspace.ts';
import { clashWeightsModel, prefillClashWeights, removeClashWeight, setBlockPolicy, setClashWeight } from '../core/planning.ts';
import { clock } from '../core/workspace.ts';
import { protectedHours } from '../core/university.ts';
import { useModel } from '../hooks.ts';
import type { TimeBlock } from '../../../shared/workspace.ts';
import { dayText, findings, groupName, siteRules, type Level } from './model.ts';
import { assistantsTeach, levelOf, setAssistantsTeach, setRules, type Preference } from './run.ts';
import { Combo, Empty, Found, Modal, Search, Segments, Switch, usePages } from './ui.tsx';
import { N, T } from './text.ts';

export function Rules({ view }: { view: string }) {
  const page = ['together', 'weights'].includes(view) ? view : 'general';
  const [adding, setAdding] = useState(false);
  const pairs = useModel(() => clashWeightsModel().rows.length, []);
  return (
    <>
      <div className="head">
        <h1>{T('Rules')}</h1>
        <Segments label={T('Show')} value={page} choices={[['general', T('General')], ['together', T('Courses taken together')], ['weights', T('Clash weights')]]} onChange={(v) => { location.hash = v === 'general' ? 'rules' : 'rules/' + v; }} />
        <span className="grow" />
        {page === 'weights' && pairs > 0 && <button type="button" onClick={() => prefillClashWeights()}>{T('Auto-fill')}</button>}
        {page !== 'general' && <button type="button" className="primary" onClick={() => setAdding(true)}>{page === 'weights' ? T('Add pair') : T('Add group')}</button>}
      </div>
      {page === 'general' ? <General /> : page === 'together' ? <Together adding={adding} onAdded={() => setAdding(false)} /> : <Weights adding={adding} onAdded={() => setAdding(false)} />}
    </>
  );
}

const Row = ({ text, note, children }: { text: string; note?: string; children: ReactNode }) => <div className="li rule"><span>{text}{note && <small>{note}</small>}</span>{children}</div>;
type Protected = ReturnType<typeof protectedHours>[number];
const covers = (p: Protected, start: string) => p.slots.some((x) => clock(x.start) === start);
const isOpen = (p: Protected) => data.timeStructure.some((s) => s.day === p.day && covers(p, s.start));
function setProtected(p: Protected, closed: boolean) {
  checkpoint();
  if (closed) data.timeStructure = data.timeStructure.filter((s) => !(s.day === p.day && covers(p, s.start)));
  else data.timeStructure.push(...p.slots.filter((x) => !data.timeStructure.some((s) => s.day === p.day && s.start === clock(x.start))).map((x): TimeBlock => ({ day: p.day, start: clock(x.start), end: clock(x.end) })));
  persist();
  render();
}

function General() {
  const m = useModel(() => ({ rules: siteRules(), shut: protectedHours().filter((p) => data.timeStructure.some((s) => covers(p, s.start))).map((p) => ({ p, closed: !isOpen(p) })), teach: assistantsTeach(), faculty: data.modelInputs?.course?.tables?.faculty_hours?.length, levels: ['moved', 'room_change', 'instructor_pref', 'faculty_hour', 'morning_rec'].map((k) => levelOf(k as Preference)) }), []);
  const always = <span className="muted nw" style={{ fontSize: 14 }}>{T('Always on')}</span>;
  const rule = (key: 'unavailability' | 'capacity' | 'together', label: string) => <Switch label={label} on={m.rules[key] !== false} onChange={(on) => setRules({ [key]: on })} />;
  const level = (key: Preference, text: string, note?: string) => (
    <Row text={text} note={note}><Segments<Level> label={text} value={levelOf(key)} choices={[['low', T('Low')], ['medium', T('Medium')], ['high', T('High')]]} onChange={(v) => setRules({ levels: { ...m.rules.levels, [key]: v } })} /></Row>
  );
  return (
    <div className="cols">
      <div>
        <h2>{T('Always followed')}</h2>
        <Row text={T('No one has two classes at the same time')}>{always}</Row>
        <Row text={T('A classroom holds one class at a time')}>{always}</Row>
        <Row text={T('A lab or recitation never overlaps its own lecture')}>{always}</Row>
        {m.shut.map(({ p, closed }) => {
          const text = T('No classes on {day} between {start} and {end}', { day: dayText(p.day), start: p.start, end: p.end });
          return <Row key={p.day + p.start} text={text}><Switch label={text} on={closed} onChange={(on) => setProtected(p, on)} /></Row>;
        })}
        <Row text={T('No classes in unavailable hours')} note={T('Mark the hours on the page of each person or classroom.')}>{rule('unavailability', T('No classes in unavailable hours'))}</Row>
        <Row text={T('Courses taken together do not overlap')}>{rule('together', T('Courses taken together do not overlap'))}</Row>
        <Row text={T('A class gets a room with enough seats')}>{rule('capacity', T('A class gets a room with enough seats'))}</Row>
        <Row text={T('Assistants teach the labs and recitations')} note={T('Then a lab may overlap another class of the course’s instructor.')}><Switch label={T('Assistants teach the labs and recitations')} on={m.teach} onChange={setAssistantsTeach} /></Row>
      </div>
      <div>
        <h2>{T('Followed where possible')}</h2>
        {level('moved', T('Keep the published times'))}
        {level('room_change', T('Keep the published classrooms'))}
        {level('instructor_pref', T('Avoid hours that instructors do not want'), T('From the instructor_preferences sheet of your Excel file.'))}
        {Boolean(m.faculty) && level('faculty_hour', T('Keep the faculty meeting hours free'))}
        {level('morning_rec', T('No labs or recitations early in the morning'))}
      </div>
    </div>
  );
}

interface Group { id: string; program: string; term: string; courses: string[]; policy: string; kind: 'standardRule' | 'workbookBlock'; index?: number; conflicts: number }
function groupList(): Group[] {
  const clashes = new Map<string, number>();
  for (const p of findings().problems) { const id = /^Academic block (?:violation|cohort infeasibility): (.*)$/.exec(p.kind)?.[1]; if (id) clashes.set(id, (clashes.get(id) || 0) + 1); }
  const blocks = new Map<string, string[]>();
  for (const row of data.modelInputs?.course?.tables?.academic_blocks || []) blocks.set(String(row.block), [...new Set([...(blocks.get(String(row.block)) || []), String(row.course)])]);
  return [
    ...[...blocks].map(([id, courses]): Group => ({ id, ...groupName(id), courses, policy: workbookBlockPolicy(id), kind: 'workbookBlock', conflicts: clashes.get(id) || 0 })),
    ...data.standardRules.map((r, index) => ({ r, index })).filter(({ r }) => r.type === 'Different Time').map(({ r, index }): Group => ({ id: r.name, program: r.name, term: '', courses: r.elements.split(',').map((x) => x.trim()), policy: r.blockPolicy || 'All-Pairs', kind: 'standardRule', index, conflicts: clashes.get(r.name) || 0 })),
  ].sort((a, b) => a.program.localeCompare(b.program, 'tr') || a.term.localeCompare(b.term));
}
/** The stored policies as choices a planner can tell apart. */
const POLICIES = (kind: Group['kind']): [string, string][] => [
  [kind === 'workbookBlock' ? BLOCK_TEAM_RULE : 'Multi-Section Choice', T('At least one section fits')],
  ['All-Pairs', T('No sections overlap at all')], ['Lectures Only', T('Only lectures must not overlap')], ['Soft (Weighted)', T('May overlap, avoided where possible')],
  ...(kind === 'workbookBlock' ? [['Multi-Section Choice', T('One free combination of sections')] as [string, string]] : []),
];

/** A group added here can go again; those of the Excel file can only be switched off. */
const removeGroup = (g: Group) => ask({ text: T('Delete the group {name}?', { name: g.program }), action: 'common.delete', danger: true }, () => {
  checkpoint();
  data.standardRules.splice(g.index!, 1);
  const saved = persist();
  render();
  if (saved) notify(T('The group was deleted.'));
});

function Together({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const [query, setQuery] = useState('');
  const groups = useModel(groupList, []);
  const found = useMemo(() => { const q = foldSearch(query.trim()); return groups.filter((g) => !q || foldSearch([g.id, g.program, ...g.courses].join(' ')).includes(q)); }, [groups, query]);
  const [rows, pager] = usePages(found, query);
  const off = useModel(() => siteRules().together === false, []);
  const own = groups.some((g) => g.kind === 'standardRule');
  return (
    <>
      <p className="muted" style={{ margin: '18px 0 0', fontSize: 16 }}>{T('The same students take the courses of a row in the same term. Courses in the rows that are on do not overlap.')}</p>
      {off && <p className="notice" style={{ marginTop: 14 }}><span>{T('This rule is switched off for all groups on the General page.')}</span></p>}
      <div className="tools"><Search value={query} onChange={setQuery} label={T('Search programs or courses')} /><Found found={found.length} total={groups.length} one="{n} group" many="{n} groups" /></div>
      {rows.length ? (
        <div className="scroll"><table>
          <thead><tr><th>{T('Program')}</th><th>{T('Semester')}</th><th>{T('Courses')}</th><th>{T('Rule')}</th><th>{T('Status')}</th><th>{T('On')}</th>{own && <th />}</tr></thead>
          <tbody>{rows.map((g) => (
            <tr key={g.kind + g.id} className={g.policy === 'Off' ? 'off' : ''}>
              <td style={{ fontWeight: 600 }}>{g.program}</td><td className="nw">{g.term ? T('Semester {n}', { n: g.term }) : <span className="muted">–</span>}</td><td>{g.courses.join(', ')}</td>
              <td><select style={{ width: 300, minHeight: 36, fontSize: 14 }} aria-label={T('Rule for {name}', { name: g.program })} disabled={g.policy === 'Off'} value={g.policy === 'Off' ? POLICIES(g.kind)[0][0] : g.policy} onChange={(e) => setBlockPolicy(g, e.target.value)}>{POLICIES(g.kind).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></td>
              <td className="nw">{g.policy === 'Off' ? T('Off') : g.conflicts ? <a className="no" href="#problems">{N(g.conflicts, '{n} conflict', '{n} conflicts')}</a> : T('Fits')}</td>
              <td><Switch label={T('{name} is on', { name: g.program })} on={g.policy !== 'Off'} onChange={(on) => setBlockPolicy(g, on ? POLICIES(g.kind)[0][0] : 'Off')} /></td>
              {own && <td className="nw" style={{ textAlign: 'right' }}>{g.kind === 'standardRule' && <button type="button" className="link del" aria-label={T('Delete {name}', { name: g.program })} onClick={() => removeGroup(g)}>{T('Delete')}</button>}</td>}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={groups.length ? T('No group matches') : T('No groups yet')}>{groups.length ? '' : T('Add the courses that a program’s students take in the same term.')}</Empty>}
      {pager}
      {adding && <AddGroup onClose={onAdded} />}
    </>
  );
}

const courseChoices = (skip: string[] = []) => data.courses.filter((c) => courseIsEnabled(c) && !skip.includes(c.code)).map((c) => ({ value: c.code, label: c.code }));
function AddGroup({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(''), [courses, setCourses] = useState<string[]>([]), [error, setError] = useState('');
  function save() {
    const id = name.trim();
    if (!id) return setError(T('Name the group, for example “Economics, year 3”.'));
    if (courses.length < 2) return setError(T('Choose at least two courses.'));
    if (groupList().some((g) => g.id === id)) return setError(T('There is already a group with this name.'));
    checkpoint();
    data.standardRules.push({ name: id, type: 'Different Time', elements: courses.join(', '), enforcement: 'Hard', importance: 50, blockPolicy: 'Multi-Section Choice' });
    const saved = persist();
    render();
    if (saved) notify(T('The group was added.'));
    onClose();
  }
  return (
    <Modal title={T('Add group')} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }} style={{ minHeight: 330 }}>
        {error && <p className="dialog-error" role="alert" style={{ marginTop: 14 }}>{error}</p>}
        <label className="f" style={{ marginTop: 18 }}>{T('Name')}<input value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} /></label>
        <label className="f">{T('Courses')}<Combo label={T('Add a course')} value="" choices={courseChoices(courses)} onChange={(code) => setCourses([...courses, code])} /></label>
        {courses.map((code) => <div className="li" key={code} style={{ padding: '8px 0' }}><b style={{ fontSize: 16 }}>{code}</b><button type="button" className="link" onClick={() => setCourses(courses.filter((c) => c !== code))}>{T('Remove')}</button></div>)}
        <div className="acts" style={{ display: 'flex' }}><button className="primary">{T('Add group')}</button><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
      </form>
    </Modal>
  );
}

function Weights({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const [query, setQuery] = useState('');
  const rows = useModel(() => clashWeightsModel().rows, []);
  const found = useMemo(() => { const words = foldSearch(query.trim()).split(/\s*[,&]\s*/).filter(Boolean); return rows.filter((r) => words.every((w) => foldSearch(r.courseA).includes(w) || foldSearch(r.courseB).includes(w))); }, [rows, query]);
  const [shown, pager] = usePages(found, query);
  return (
    <>
      <p className="muted" style={{ margin: '18px 0 0', fontSize: 16, maxWidth: 820 }}>{T('These pairs of courses may overlap, but the higher the weight, the harder the timetable tries to keep them apart. 0 does not matter, 100 matters most.')}</p>
      <div className="tools"><Search value={query} onChange={setQuery} label={T('Search courses')} /><Found found={found.length} total={rows.length} one="{n} pair" many="{n} pairs" /></div>
      {shown.length ? (
        <div className="scroll"><table>
          <thead><tr><th>{T('Course')}</th><th>{T('Course')}</th><th className="r">{T('Shared students')}</th><th>{T('Weight')}</th><th /></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.courseA + r.courseB}>
              <td className="name">{r.courseA}</td><td className="name">{r.courseB}</td><td className="r">{r.historicalCount ?? ''}</td>
              <td><Weight a={r.courseA} b={r.courseB} weight={r.weight} /></td>
              <td style={{ textAlign: 'right' }}><button type="button" className="link" aria-label={T('Remove {a} and {b}', { a: r.courseA, b: r.courseB })} onClick={() => removeClashWeight(r.courseA, r.courseB)}>{T('Remove')}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={rows.length ? T('No pair matches') : T('No pairs yet')} action={rows.length ? <button type="button" onClick={() => setQuery('')}>{T('Clear the search')}</button> : <button type="button" className="primary" onClick={() => prefillClashWeights()}>{T('Auto-fill')}</button>}>{rows.length ? '' : T('Auto-fill finds the pairs from the students that courses share in your Excel files.')}</Empty>}
      {pager}
      {adding && <AddPair onClose={onAdded} />}
    </>
  );
}
function Weight({ a, b, weight }: { a: string; b: string; weight: number }) {
  const [value, setValue] = useState(String(weight));
  useEffect(() => setValue(String(weight)), [weight]);
  const save = (v = value) => { if (v !== String(weight) && !setClashWeight(a, b, v)) setValue(String(weight)); };
  const label = T('Weight of {a} and {b}', { a, b });
  return (
    <div className="weight">
      <input type="range" min={0} max={100} step={5} value={Number(value) || 0} aria-label={label} onChange={(e) => setValue(e.target.value)} onPointerUp={() => save()} onKeyUp={() => save()} onBlur={() => save()} />
      <input type="number" min={0} max={100} value={value} aria-label={label} onChange={(e) => setValue(e.target.value)} onBlur={() => save()} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
    </div>
  );
}
function AddPair({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState(''), [b, setB] = useState(''), [weight, setWeight] = useState('50'), [error, setError] = useState('');
  function save() {
    if (!a || !b) return setError(T('Choose two courses.'));
    const w = Number(weight);
    if (weight === '' || !Number.isInteger(w) || w < 0 || w > 100) return setError(T('Enter a whole number from 0 to 100.'));
    const write = () => { if (setClashWeight(a, b, weight)) onClose(); };
    const old = clashWeightsModel().rows.find((r) => [r.courseA, r.courseB].sort().join() === [a, b].sort().join());
    if (old) ask({ text: T('This pair is in the list with weight {weight}. Change it?', { weight: old.weight }), action: 'common.save' }, write);
    else write();
  }
  return (
    <Modal title={T('Add pair')} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }} style={{ minHeight: 330 }}>
        {error && <p className="dialog-error" role="alert" style={{ marginTop: 14 }}>{error}</p>}
        <div className="two" style={{ marginTop: 18 }}>
          <label className="f">{T('First course')}<Combo label={T('First course')} placeholder={T('Choose a course')} value={a} choices={courseChoices([b])} onChange={setA} /></label>
          <label className="f">{T('Second course')}<Combo label={T('Second course')} placeholder={T('Choose a course')} value={b} choices={courseChoices([a])} onChange={setB} /></label>
        </div>
        <label className="f">{T('Weight, 0 to 100')}<input type="number" min={0} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} style={{ maxWidth: 140, display: 'block' }} /></label>
        <div className="acts" style={{ display: 'flex' }}><button className="primary">{T('Add pair')}</button><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
      </form>
    </Modal>
  );
}
