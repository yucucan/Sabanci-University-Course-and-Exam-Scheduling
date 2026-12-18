import { clone, data, esc, notify, persist, render, schemas, setData, validate } from './app.ts';
import { allSessions, checkpoint, sessionLabel, sessionType, validateImport, validateTeachingPlacement } from './workspace.ts';
import { normalizePlanningData } from './planning.ts';
import { inspectWorkspace } from './schedule-review.ts';
import type { TableKey, Workspace } from '../../../shared/workspace';
import type { FormRecord } from './app.ts';
import { expose } from './expose.ts';

type CsvCell = string | number | boolean | null | undefined;
/** A CSV row by column name. */
type CsvValues = Record<string, string | undefined>;
/** What a CSV row becomes: the table, the fields that identify the record, and the record. */
type StagedRecord = [TableKey, string[], FormRecord];
/** A row that will be added or updated. */
interface StagedRow { line: number; key: TableKey; record: FormRecord; label: string; action: string }


const inventoryColumns = ['Record_Type','Code_Or_From','Name_Or_To','Campus','Building','Classroom_Type','Capacity','Turnaround_Gap_Min','Travel_Min','Slot_Window','Availability','Exam_Capacity','Equipment'];
const intakeCsvFields = [
  ['Course','code'],['Course Title','name'],['SU Credit','credits'],['Catalogue ECTS','catalogEcts'],
  ['Open Status','openStatus'],['Double Coded Course','doubleCodedCourse'],['Special Approval','specialApproval'],
  ['Total Hrs/Week','weeklyHours'],['Dist. Of Hours','patterns'],['Capacity','capacity'],['Number Of Sections','plannedSections'],
  ['Capacity Of Section','sectionCapacity'],['Part Of Term','partOfTerm'],['Course Notes','notes'],
  ['Course Coreq. Rel.','corequisites'],['Instructors','instructorRequest'],['Class Reqs','classRequirements'],
  ['Correction Status','correctionStatus'],['Room','roomRequest'],['Subject','department'],['In Schedule','scheduleStatus'],
  ['Term Distributions','distributions']
];
const formulaPrefix = /^(?:\s*[=+\-@]|[\t\r])/;

function csvString(headers: string[], rows: CsvCell[][]) {
  const cell = (value: CsvCell) => {
    let text = String(value ?? '');
    if (typeof value === 'string' && (formulaPrefix.test(text) || text.startsWith("'"))) text = "'" + text;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n');
}

function downloadCsvFile(filename: string, headers: string[], rows: CsvCell[][]) {
  const url = URL.createObjectURL(new Blob([csvString(headers, rows)], {type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function universityCsvRows() {
  return ([
    ...data.campuses.map(r => ['Campus',r.name]),
    ...data.buildings.map(r => ['Building',r.name,'',r.campus]),
    ...data.classroomTypes.map(r => ['Classroom_Type',r.name]),
    ...data.classrooms.map(r => ['Classroom',r.code,r.name,r.campus,r.building,r.type,r.capacity,r.gap,'','',r.availability&&Object.keys(r.availability).length?JSON.stringify(r.availability):'',r.examCapacity??'',r.equipment??'']),
    ...data.buildingTravel.map(r => ['Building_Travel',r.from,r.to,'','','','','',r.minutes]),
    ...data.campusTravel.map(r => ['Campus_Travel',r.from,r.to,'','','','','',r.minutes]),
    ...data.campusBuildingTravel.map(r => ['Campus_Building_Travel',r.from,r.to,'','','','','',r.minutes]),
    ...data.timeStructure.map(r => ['Time_Structure',r.day,`${r.start}-${r.end}`])
  ] as CsvCell[][]).map(row => inventoryColumns.map((_,index)=>row[index]??''));
}

function departmentCsvRows() {
  return data.courses.map(course => intakeCsvFields.map(([,key]) => key === 'distributions' ? JSON.stringify(course.distributions) : (course as FormRecord)[key]));
}

function exportUniversitySpreadsheetCsv() {
  downloadCsvFile('university-inventory.csv', inventoryColumns, universityCsvRows());
}

function exportDepartmentIntakeCsv() {
  downloadCsvFile('department-intake.csv', intakeCsvFields.map(([label])=>label), departmentCsvRows());
}

function exportScheduleCsv() {
  downloadCsvFile('current-schedule.csv', ['Section','Type','Course','Day','Start','End','Room','Demand','Instructor','TA','LA','Fixed Time'],
    allSessions().map(s=>[sessionLabel(s),sessionType(s),s.course,s.day,s.start,s.end,s.classroom,s.demand,s.instructor,s.teachingAssistant,s.learningAssistant,s.fixedTime===true?'Yes':'No']));
}

function readCsv(text: string) {
  const input = text.replace(/^\uFEFF/, '');
  const rows: {line: number, cells: string[]}[] = [];
  let line = 1, rowLine = 1, row: string[] = [], value = '', quoted = false, closed = false;
  const pushCell = () => { row.push(value); value = ''; closed = false; };
  const pushRow = () => {
    pushCell();
    if (row.some(cell => cell.trim())) rows.push({line:rowLine, cells:row});
    row = [];
  };
  for (let i=0; i<input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i+1] === '"') { value += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else { value += char; if (char === '\n') line++; }
    } else if (char === ',') pushCell();
    else if (char === '\n' || char === '\r') {
      pushRow();
      if (char === '\r' && input[i+1] === '\n') i++;
      rowLine = ++line;
    } else if (char === '"' && !value && !closed) quoted = true;
    else {
      if (closed || char === '"') throw new Error(`Row ${rowLine}: unexpected text after a quoted field or unescaped quote.`);
      value += char;
    }
  }
  if (quoted) throw new Error(`Row ${rowLine}: unclosed quoted field.`);
  pushRow();
  return rows;
}

function inventoryCsvRecord(row: CsvValues): StagedRecord {
  const code = row.Code_Or_From?.trim(), name = row.Name_Or_To?.trim();
  const travel = {from:code, to:name, minutes:csvNumber(row.Travel_Min,'Travel_Min')};
  switch (row.Record_Type) {
    case 'Campus': return ['campuses',['name'],{name:code}];
    case 'Building': return ['buildings',['name'],{name:code,campus:row.Campus?.trim()}];
    case 'Classroom_Type': return ['classroomTypes',['name'],{name:code}];
    case 'Classroom': {
      const room: FormRecord = {code,name,campus:row.Campus?.trim(),building:row.Building?.trim(),type:row.Classroom_Type?.trim(),capacity:csvNumber(row.Capacity,'Capacity'),gap:csvNumber(row.Turnaround_Gap_Min,'Turnaround_Gap_Min')};
      // An empty Availability cell clears the room's restrictions; a missing column keeps them.
      if (row.Availability !== undefined) room.availability = row.Availability.trim() ? JSON.parse(row.Availability) : {};
      if (row.Exam_Capacity !== undefined) {
        const seats = csvNumber(row.Exam_Capacity,'Exam_Capacity');
        if (seats === '') room.examCapacity = undefined; else room.examCapacity = seats;
      }
      if (row.Equipment !== undefined) room.equipment = row.Equipment.trim() || undefined;
      return ['classrooms',['code'],room];
    }
    case 'Building_Travel': return ['buildingTravel',['from','to'],travel];
    case 'Campus_Travel': return ['campusTravel',['from','to'],travel];
    case 'Campus_Building_Travel': return ['campusBuildingTravel',['from','to'],travel];
    case 'Time_Structure': {
      const range = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(name || '');
      if (!range) throw new Error('Name_Or_To must contain a time range such as 08:40-09:30.');
      const [,start,end] = range;
      return ['timeStructure',['day','start','end'],{day:code,start,end}];
    }
    default: throw new Error(`Unknown record type “${row.Record_Type}”.`);
  }
}

function csvNumber(value: string | undefined, label: string): number | '' {
  if (value===undefined || value.trim()==='') return '';
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} must be a number.`);
  return number;
}

function courseCsvRecord(row: CsvValues, candidate: Workspace): StagedRecord {
  const code = row.Course!.trim();
  const prior = candidate.courses.find(course => course.code === code);
  const record: FormRecord = {...(prior || {sections:[],labs:[],distributions:[],scheduleStatus:'On',patterns:''}),code};
  for (const [label,key] of intakeCsvFields) {
    if (row[label] === undefined || key === 'code') continue;
    if (key === 'distributions') { record.distributions = row[label] ? JSON.parse(row[label]) : []; continue; }
    const spec = schemas.courses.find(field=>field.key===key);
    record[key] = spec?.type === 'number' ? csvNumber(row[label],label) : key === 'notes' ? row[label] : row[label]!.trim();
  }
  if (!record.department) record.department = code.match(/^[A-Z]+/)?.[0] || '';
  return ['courses',['code'],record];
}

function stageSpreadsheet(kind: string, text: string) {
  const result = {baseline:JSON.stringify(data), candidate:null as Workspace | null, rows:[] as StagedRow[], errors:[] as string[]};
  try {
    const rows = readCsv(text);
    const headers = rows.shift()?.cells.map(s=>s.trim()) || [];
    const required = kind==='inventory' ? ['Record_Type','Code_Or_From','Name_Or_To'] : ['Course','Course Title'];
    const missing = required.filter(label=>!headers.includes(label));
    if (missing.length) throw new Error(`Missing required columns: ${missing.join(', ')}.`);
    if (new Set(headers).size!==headers.length || headers.includes('')) throw new Error('Column names must be unique and nonblank.');
    if (!rows.length) throw new Error('Add at least one data row.');
    if (rows.length>10000) throw new Error('Use at most 10,000 data rows.');
    const next = clone(data), seen = new Set();
    for (const row of rows) {
      try {
        if (row.cells.length!==headers.length) throw new Error(`Expected ${headers.length} columns, found ${row.cells.length}.`);
        const values: CsvValues = Object.fromEntries(headers.map((key,i)=>{
          const value=row.cells[i];
          return [key,value.startsWith("'")&&(value[1]==="'"||formulaPrefix.test(value.slice(1)))?value.slice(1):value];
        }));
        const [key,identity,record] = kind==='inventory' ? inventoryCsvRecord(values) : courseCsvRecord(values,next);
        const id = JSON.stringify([key,...identity.map(field=>record[field])]);
        if (seen.has(id)) throw new Error('Duplicate record in this file.');
        seen.add(id);
        const table = next[key] as FormRecord[];
        const index = table.findIndex(existing=>identity.every(field=>existing[field]===record[field]));
        const before = index===-1?null:table[index];
        const merged: FormRecord = {...before,...record};
        for (const field of Object.keys(merged)) if (merged[field] === undefined) delete merged[field];
        if (index===-1) table.push(merged); else table[index]=merged;
        // Compare field by field so key order and kept fields such as _id do not count as a change.
        const same = (a: unknown,b: unknown) => JSON.stringify(a)===JSON.stringify(b);
        const action = !before ? 'Add' : Object.keys(record).every(field => same(before[field], merged[field])) && Object.keys(before).every(field => field in merged) ? 'Unchanged' : 'Update';
        result.rows.push({line:row.line,key,record:merged,label:identity.map(field=>record[field]).join(' · '),action});
      } catch (error) { result.errors.push(`Row ${row.line}: ${(error as Error).message}`); }
    }
    normalizePlanningData(next);
    inspectWorkspace(next, () => {
      for (const row of result.rows) {
        const message = validate(row.record,row.key) || validateTeachingPlacement(row.record,row.key);
        if (message) result.errors.push(`Row ${row.line}: ${message}`);
        if (row.key==='courses' && (!Array.isArray(row.record.distributions) || row.record.distributions.some((r: FormRecord)=>!r || validate(r,'distributions')))) {
          result.errors.push(`Row ${row.line}: invalid term distributions.`);
        }
        const availability = row.record.availability;
        if (availability!==undefined && (!availability || typeof availability!=='object' || Array.isArray(availability) ||
          Object.entries(availability).some(([slot,state])=>!/^[0-6]-([0-9]|1[0-9]|2[0-3])$/.test(slot)||!['Available','Preferred','Unavailable'].includes(state as string)))) {
          result.errors.push(`Row ${row.line}: invalid room availability.`);
        }
      }
    });
    if (!result.errors.length) result.candidate = validateImport(next);
  } catch (error) { result.errors.push((error as Error).message); }
  return result;
}

function openSpreadsheetModal() {
  const modal = document.querySelector<HTMLDialogElement>('#spreadsheet-dialog')!;
  modal.innerHTML = `<div class="dialog-heading"><h2 id="spreadsheet-dialog-title">Spreadsheet import and export</h2><button type="button" id="close-spreadsheet-dialog" aria-label="Close">×</button></div>
    <p>Download a CSV to see the available columns. Imports add or update matching records and keep existing sections and labs. Review the rows before applying changes.</p>
    <div class="spreadsheet-modal-grid">
    <section class="spreadsheet-card"><h3>University inventory</h3><p>Rooms, buildings, availability, travel times, and all configured teaching blocks.</p><button type="button" data-export-uni-csv>Download inventory CSV</button><label>Import inventory CSV<input type="file" accept=".csv,text/csv" data-csv-kind="inventory"></label></section>
    <section class="spreadsheet-card"><h3>Department intake</h3><p>Course details, semester inclusion, and term distributions.</p><button type="button" data-export-dept-csv>Download intake CSV</button><label>Import intake CSV<input type="file" accept=".csv,text/csv" data-csv-kind="intake"></label></section>
    <section class="spreadsheet-card"><h3>Schedule and backup</h3><button type="button" data-export-schedule-csv>Download schedule CSV</button><button type="button" id="modal-export-json">Export workspace JSON</button><button type="button" id="modal-import-json">Import workspace JSON</button></section></div>
    <div id="csv-preview" aria-live="polite"></div>`;
  modal.showModal();
  modal.querySelector<HTMLButtonElement>('#close-spreadsheet-dialog')!.onclick = () => modal.close();
  for (const action of ['import','export']) modal.querySelector<HTMLButtonElement>(`#modal-${action}-json`)!.onclick = () => { modal.close(); document.querySelector<HTMLButtonElement>(`#${action}`)!.click(); };
  const preview = modal.querySelector<HTMLElement>('#csv-preview')!;
  let latest = 0;
  for (const input of modal.querySelectorAll<HTMLInputElement>('[data-csv-kind]')) input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const version = ++latest;
    preview.textContent = 'Reading CSV…';
    try {
      if (!/\.csv$/i.test(file.name) || file.size>5*1024*1024) throw new Error('Choose a CSV file smaller than 5 MB.');
      const contents = await file.text();
      if (version!==latest || !modal.open || !preview.isConnected) return;
      const staged = stageSpreadsheet(input.dataset.csvKind!, contents);
      const changed = staged.rows.filter(r=>r.action!=='Unchanged').length;
      preview.innerHTML = `<h3>Import review</h3><p>${esc(file.name)} · ${staged.rows.length} rows read · ${changed} additions or updates</p>
        ${staged.errors.length?`<ul role="alert">${staged.errors.slice(0,30).map(error=>`<li>${esc(error)}</li>`).join('')}</ul>`:''}
        ${staged.errors.length>30?`<p>${staged.errors.length-30} further errors</p>`:''}
        ${staged.rows.length?`<div class="table-wrap"><table><thead><tr><th>CSV row</th><th>Record</th><th>Action</th></tr></thead><tbody>${staged.rows.slice(0,50).map(r=>`<tr><td>${r.line}</td><td>${esc(r.label)}</td><td>${r.action}</td></tr>`).join('')}</tbody></table></div>`:''}
        ${staged.rows.length>50?'<p>Showing the first 50 rows.</p>':''}<button type="button" class="primary" id="apply-csv" ${staged.candidate&&changed?'':'disabled'}>Apply CSV changes</button>`;
      preview.querySelector<HTMLButtonElement>('#apply-csv')!.onclick = () => {
        if (!staged.candidate || !changed) return;
        if (staged.baseline !== JSON.stringify(data)) { preview.textContent='The workspace changed. Select the CSV again to review it.'; return; }
        checkpoint();
        setData(staged.candidate);
        const saved = persist();
        modal.close();
        render();
        if(saved)notify('CSV changes applied. Use Undo to recover your previous records.');
      };
    } catch (error) {
      if (version===latest && preview.isConnected) preview.textContent = (error as Error).message;
    } finally { if (version===latest) input.value = ''; }
  };
}


export { inventoryColumns, intakeCsvFields, formulaPrefix, csvString, downloadCsvFile, universityCsvRows, departmentCsvRows, exportUniversitySpreadsheetCsv, exportDepartmentIntakeCsv, exportScheduleCsv, readCsv, inventoryCsvRecord, csvNumber, courseCsvRecord, stageSpreadsheet, openSpreadsheetModal };
// For the scripts and checks that still read these as globals.
expose({ inventoryColumns, intakeCsvFields, formulaPrefix, csvString, downloadCsvFile, universityCsvRows, departmentCsvRows, exportUniversitySpreadsheetCsv, exportDepartmentIntakeCsv, exportScheduleCsv, readCsv, inventoryCsvRecord, csvNumber, courseCsvRecord, stageSpreadsheet, openSpreadsheetModal });
