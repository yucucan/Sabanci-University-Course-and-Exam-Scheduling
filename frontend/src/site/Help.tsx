import type { CSSProperties } from 'react';
import { downloadSample } from './book.ts';
import { T } from './text.ts';

export function Help() {
  const steps = [
    [T('Load your Excel file'), T('Choose “New semester” in the semester menu and drop your course file. Your exam file can go with it.')],
    [T('Create the timetable'), T('Choose “Create timetable” on the Timetable page. You see the result next to the current timetable, and nothing changes until you accept it.')],
    [T('Fix the problems'), T('The Problems page offers a free time and classroom for each conflict.')],
    [T('Export'), T('Take the finished semester as Excel or PDF from the Export menu.')],
  ];
  const sheets = [
    ['sections', T('Sections, instructors and student numbers')], ['published_meetings', T('Published days, times and classrooms')], ['rooms', T('Classrooms and their seats')],
    ['academic_blocks', T('Courses taken together')], ['instructor_unavailability', T('Hours when someone cannot teach')],
  ];
  return (
    <>
      <div className="head"><h1>{T('Help')}</h1></div>
      <div className="split" style={{ '--aside': '440px', marginTop: 12 } as CSSProperties}>
        <ol className="steps" style={{ listStyle: 'none', margin: 0, padding: 0 }}>{steps.map(([title, text], i) => <li key={title}><b>{i + 1}</b><span><h2>{title}</h2>{text}</span></li>)}</ol>
        <div>
          <h2 style={{ marginBottom: 6 }}>{T('What goes in the Excel file?')}</h2>
          {sheets.map(([name, text]) => <div className="li" key={name}><span><b style={{ fontSize: 15 }}>{name}</b><small>{text}</small></span></div>)}
          <p style={{ marginTop: 22 }}><button type="button" onClick={() => void downloadSample()}>{T('Download the sample file')}</button></p>
        </div>
      </div>
    </>
  );
}
