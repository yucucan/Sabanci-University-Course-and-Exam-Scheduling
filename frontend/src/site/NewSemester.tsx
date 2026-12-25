import { useState, type ReactNode } from 'react';
import { data } from '../core/app.ts';
import { semesters, type Reading } from '../core/shared.ts';
import { useModel } from '../hooks.ts';
import { downloadSample } from './book.ts';
import { useSemesters } from './App.tsx';
import { Cover, Icon, Modal } from './ui.tsx';
import { num } from './model.ts';
import { tServer } from '../serverText.ts';
import { N, T } from './text.ts';

/** "Fall 2026" from a file called Course_Data_Fall2026.xlsx. */
export function guessName(files: string[]): string {
  const text = files.join(' '), year = /(20\d\d)/.exec(text)?.[1] || '';
  const term = /fall|autumn|güz|guz/i.test(text) ? T('Fall') : /spring|bahar/i.test(text) ? T('Spring') : /summer|yaz/i.test(text) ? T('Summer') : '';
  return [term, year].filter(Boolean).join(' ');
}
function Drop({ onFiles, many, small }: { onFiles: (files: File[]) => void; many?: boolean; small?: boolean }) {
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => { const files = [...(list || [])].slice(0, many ? 2 : 1); if (files.length) onFiles(files); };
  return (
    <div className={'drop' + (over ? ' over-it' : '') + (small ? ' small' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
      {T('Drop your Excel file here')}
      <label className={'btn primary' + (small ? '' : ' big')}>{T('Choose file')}<input type="file" accept=".xlsx" multiple={many} className="sr" onChange={(e) => { take(e.target.files); e.target.value = ''; }} /></label>
    </div>
  );
}
const Reads = ({ reading }: { reading: Reading }) => <p className="running" role="status" style={{ marginTop: 26, fontSize: 17 }}><i /> {T('Reading {files}…', { files: reading.files.join(T(' and ')) })}</p>;

function Layout({ title, sub, id, children }: { title: string; sub: string; id: string; children: ReactNode }) {
  return (
    <div className="cover-page">
      <div className="art"><Cover id={id} name={title} width={520} height={900} className="" /><div className="plate"><b>{title}</b><span>{sub}</span></div></div>
      <div className="body">{children}</div>
    </div>
  );
}

export function NewSemester({ first }: { first: boolean }) {
  const s = useSemesters(), reading = s.reading?.mode === 'new' ? s.reading : null;
  const [name, setName] = useState<string | null>(null);
  const back = !first && <a className="back" href="#overview" onClick={() => semesters.stopReading()}>{Icon.left} {T('Back to your semesters')}</a>;
  if (reading?.status === 'ready' && reading.state) {
    const value = name ?? guessName(reading.files);
    return <Layout title={value || T('New semester')} sub={T('Course timetable')} id={'new' + value}>{back}<Ready reading={reading} value={value} onName={setName} busy={s.busy} taken={s.terms.some((t) => t.name === value.trim())} /></Layout>;
  }
  return (
    <Layout title="Defterdar" sub={T('Courses and exams')} id="defterdar">
      {back}
      <div>
        <h1>{T('New semester')}</h1>
        <p className="lead">{T('Load your course file. If you have an exam file too, drop both together.')}</p>
        {!s.online ? <p className="notice" style={{ marginTop: 24 }}><span>{T('Open the site from its address, not from the file, to load an Excel file.')}</span></p>
          : reading?.status === 'reading' ? <><Reads reading={reading} /><p style={{ marginTop: 20 }}><button type="button" onClick={() => semesters.stopReading()}>{T('Cancel')}</button></p></> : (
            <>
              {reading?.status === 'failed' && <p className="notice bad" role="alert" style={{ marginTop: 24 }}><span>{reading.error}</span></p>}
              <Drop many onFiles={(files) => { setName(null); void semesters.read(files, 'new'); }} />
              <button type="button" className="link" onClick={() => void downloadSample()}>{T('Download the sample file')}</button>
            </>
          )}
      </div>
    </Layout>
  );
}

/** What the import says about the file, without the sentence that every report has. */
const notesOf = (reading: Reading | null) => (reading?.report.findings || []).filter((f) => !/^Matching records are updated/.test(f)).map(tServer);

function Ready({ reading, value, onName, busy, taken }: { reading: Reading; value: string; onName: (v: string) => void; busy: boolean; taken: boolean }) {
  const [show, setShow] = useState(false);
  const w = reading.state!;
  const all = w.courses.flatMap((c) => [...c.sections, ...c.labs]);
  const noRoom = all.flatMap((s) => [s, ...(s.additionalMeetings || [])].filter((m) => m.day && !m.classroom).map(() => s.name)), noTime = all.filter((s) => !s.day).map((s) => s.name);
  const notes = notesOf(reading);
  const counts: [number, string, string][] = [[w.courses.length, T('course'), T('courses')], [all.length, T('section'), T('sections')], [w.classrooms.length, T('classroom'), T('classrooms')], [w.instructors.length, T('teacher'), T('teachers')], ...(w.exams.length ? [[w.exams.length, T('exam'), T('exams')] as [number, string, string]] : [])];
  return (
    <div>
      <h1>{T('The file is ready')}</h1>
      <p className="lead">{T(reading.files.length > 1 ? '{files} were read and no column is missing.' : '{files} was read and no column is missing.', { files: reading.files.join(T(' and ')) })}</p>
      <div className="nums">{counts.map(([n, one, many]) => <div key={many}><b>{num(n)}</b>{n === 1 ? one : many}</div>)}</div>
      {noRoom.length + noTime.length + notes.length > 0 && (
        <div className="notice"><span>{[noRoom.length && N(noRoom.length, '{n} class has a time, but its classroom is not in the file’s classroom list.', '{n} classes have a time, but their classrooms are not in the file’s classroom list.'), noTime.length && N(noTime.length, '{n} section has no time yet.', '{n} sections have no time yet.'), !noRoom.length && !noTime.length && notes[0]].filter(Boolean).join(' ')}</span>
          <button type="button" className="link" aria-expanded={show} onClick={() => setShow(!show)}>{show ? T('Hide') : T('Show')}</button></div>
      )}
      {show && <div className="muted" style={{ maxHeight: 180, overflow: 'auto' }}>{[...new Set([...noRoom, ...noTime])].slice(0, 200).join(', ')}{notes.map((n) => <p key={n} style={{ marginTop: 8 }}>{n}</p>)}</div>}
      <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) void semesters.finishNew(value.trim()); }}>
        <label className="f">{T('Semester name')}<input value={value} maxLength={120} required placeholder={T('Fall') + ' 2027'} onChange={(e) => onName(e.target.value)} />{taken && <small>{T('You already have a semester with this name.')}</small>}</label>
        <div className="acts" style={{ margin: '30px 0 0' }}><button className="primary big" disabled={busy}>{T('Create semester')}</button><button type="button" className="big" onClick={() => semesters.stopReading()}>{T('Choose another file')}</button></div>
      </form>
    </div>
  );
}

/** Reads a newer file over the open semester; nothing changes until it is accepted. */
export function UpdateFromExcel({ name, onClose, onDone }: { name: string; onClose: () => void; onDone: () => void }) {
  const s = useSemesters(), reading = s.reading?.mode === 'update' ? s.reading : null;
  const m = useModel(() => new Set(data.courses.flatMap((c) => [...c.sections, ...c.labs].map((x) => x.name))), []);
  const changes = (reading?.report.changes || []) as { table?: string; name?: string; change?: string }[];
  const kinds: [string, (n: number) => string][] = [
    ['sections', (n) => N(n, '{n} section', '{n} sections')], ['published_meetings', (n) => N(n, '{n} time or classroom', '{n} times or classrooms')], ['rooms', (n) => N(n, '{n} classroom', '{n} classrooms')],
    ['exams', (n) => N(n, '{n} exam', '{n} exams')], ['exam_slots', (n) => N(n, '{n} exam period', '{n} exam periods')], ['exam_rooms', (n) => N(n, '{n} exam classroom', '{n} exam classrooms')],
  ];
  const lines = kinds.map(([table, text]) => { const n = changes.filter((c) => c.table === table && c.change !== 'absent from new source').length; return n ? text(n) : ''; }).filter(Boolean);
  const notes = notesOf(reading);
  const gone = changes.filter((c) => c.table === 'sections' && c.change === 'absent from new source' && m.has(String(c.name)));
  return (
    <Modal title={T('Update {name} from Excel', { name })} onClose={onClose}>
      {reading?.status === 'reading' ? <Reads reading={reading} />
        : reading?.status === 'ready' ? (
          <>
            {lines.length ? <><p style={{ margin: '16px 0 6px' }}>{T('The file changes:')}</p>{lines.map((l) => <div className="li" key={l}>{l}</div>)}</> : <p style={{ margin: '16px 0' }}>{T('The file has nothing new. Accepting it brings back the file’s times and classrooms.')}</p>}
            {gone.length > 0 && <p className="notice" style={{ marginTop: 14 }}><span>{N(gone.length, '{n} section is not in the new file. It stays in the semester.', '{n} sections are not in the new file. They stay in the semester.')}</span></p>}
            {notes.map((n) => <p className="muted" key={n} style={{ marginTop: 14 }}>{n}</p>)}
            <p className="muted" style={{ marginTop: 14 }}>{T('Times, classrooms and instructors in the file replace the ones here. You can undo the update.')}</p>
            <div className="acts" style={{ display: 'flex' }}><button type="button" className="primary" disabled={s.busy} onClick={async () => { if (await semesters.applyUpdate()) onDone(); }}>{T('Update semester')}</button><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
          </>
        ) : (
          <>
            {reading?.status === 'failed' && <p className="dialog-error" role="alert" style={{ marginTop: 16 }}>{reading.error}</p>}
            <Drop small onFiles={(files) => void semesters.read(files, 'update')} />
            <div className="acts" style={{ display: 'flex' }}><button type="button" onClick={onClose}>{T('Cancel')}</button></div>
          </>
        )}
    </Modal>
  );
}
