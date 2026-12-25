import { courseIsEnabled, data, days, notify } from '../core/app.ts';
import { blockMinutes, breakMinutes, protectedHours, teachingDays, usualSlots } from '../core/university.ts';
import { calendarHours, clock, isScheduled, lessonHours, minutes, unavailableHours } from '../core/workspace.ts';
import { examAssistants, examIsAssigned, examProctors, examRoomList } from '../core/exams.ts';
import { unplacedPatternParts } from '../core/placement.ts';
import { staffName } from '../core/staff.ts';
import type { Classroom, Exam, Meeting, Session as Section, WorkbookRow } from '../../../shared/workspace.ts';
import { personName, who } from './model.ts';
import { download, workbook, type Cell, type Sheet } from './xlsx.ts';
import { getLang, t, type MessageKey } from '../i18n.ts';
import { N, T } from './text.ts';

// The Excel files the site hands out. The whole semester goes back into the sheets and columns of the
// files it was imported from (prototype/workbooks.py reads both), with today's times, rooms and people.

type Tables = Record<string, WorkbookRow[]>;
const SHORT = days.map((d) => d.slice(0, 3));
/** The columns of each sheet, for tables the imported file did not have. */
const COURSE_SHEETS: Record<string, string> = {
  sections: 'section codes course type instructor dist_of_hours expected_enrollment class_req double_coded quota enrollment_source',
  published_meetings: 'section part day start_slot length room',
  rooms: 'room capacity equipment capacity_source',
  academic_blocks: 'block course source',
  instructor_unavailability: 'instructor day slot',
  instructor_preferences: 'instructor day slot penalty',
  fixed_times: 'section part day start_slot',
  common_hours: 'day slot',
  time_grid: 'day slot label',
  weights: 'name weight',
};
const EXAM_SHEETS: Record<string, string> = {
  exams: 'exam level lecture_sections students hours teaching_assistants grading_load',
  exam_slots: 'date weekday start end',
  shared_students: 'exam_a exam_b shared_students block basis',
  exam_rooms: 'room capacity capacity_source',
  real_2025_schedule: 'course',
  comparison: 'schedule',
  model_schedule: 'exam date start rooms students',
  midterms: 'exam number students hours teaching_assistants',
  midterm_slots: 'date start end',
  midterm_schedule: 'exam number date start rooms students',
  weights: 'name weight',
};
/** `extra`: columns to add to a sheet of the file that does not have them. */
function sheets(columns: Record<string, string>, source: Tables, now: Tables, extra: Record<string, string[]> = {}): Sheet[] {
  const names = [...new Set([...Object.keys(source), ...Object.keys(columns)])];
  return names.map((name) => {
    const rows = now[name] || source[name] || [];
    const head = [...new Set([...Object.keys(source[name]?.[0] || {}), ...(source[name]?.length ? [] : (columns[name] || '').split(' ').filter(Boolean)), ...(extra[name] || [])])];
    return { name, rows: [head, ...rows.map((row) => head.map((key) => row[key]))] };
  });
}
type Extra = { fromDate?: string; toDate?: string; staffPolicy?: string };
const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');
/** The file's own row with what changed on the site. */
const updated = (row: WorkbookRow | undefined, now: WorkbookRow): WorkbookRow => {
  const next = { ...row };
  for (const [key, value] of Object.entries(now)) if (!row || !same(row[key], value)) next[key] = value;
  return next;
};

/** The numbered teaching hours of the workbook, from its own list or from the teaching hours here. */
function gridOf(tables: Tables) {
  const listed = tables.time_grid || [], startOf = (r: WorkbookRow) => String(r.label).split('-')[0];
  const known = new Set(listed.map((r) => r.day + startOf(r)));
  let rows = listed;
  // Hours opened here that the file does not list: the days are numbered again, with them.
  if (!listed.length || data.timeStructure.some((s) => !known.has(s.day.slice(0, 3) + s.start))) {
    const ends = new Map([...data.timeStructure.map((s): [string, string] => [s.start, s.end]), ...listed.map((r) => String(r.label).split('-') as [string, string])]);
    const used = SHORT.filter((day, i) => teachingDays().includes(days[i]) || listed.some((r) => r.day === day) || data.timeStructure.some((s) => s.day === days[i]));
    rows = used.flatMap((day) => [...ends].sort(([a], [b]) => a.localeCompare(b)).map(([start, end], slot) => ({ day, slot, label: `${start}-${end}` })));
  }
  const slot = new Map(rows.map((r) => [r.day + startOf(r), Number(r.slot)]));
  const before = new Map(listed.map((r) => [`${r.day} ${r.slot}`, startOf(r)]));
  /** A row of the file that names one of its hours, with the number that hour has now. */
  const moved = (r: WorkbookRow): WorkbookRow => {
    const key = 'slot' in r ? 'slot' : 'start_slot';
    return r.day && key in r ? { ...r, [key]: slot.get(r.day + (before.get(`${r.day} ${r[key]}`) || '')) ?? r[key] } : r;
  };
  return { rows, slot, moved };
}
const meetingsOf = (s: Section): Meeting[] => [s, ...(s.additionalMeetings || [])];
const blocksOf = (m: Meeting) => (isScheduled(m as { day: string; start: string; end: string }) ? Math.max(1, Math.round((minutes(m.end!) - minutes(m.start!) + breakMinutes()) / blockMinutes())) : m.blocks || 1);

/** "2+1": the hours of each meeting; a class that was never placed takes those of its course. */
function hoursOf(s: Section, courseIndex: number, lab: boolean): string {
  const meetings = meetingsOf(s);
  if (meetings.length > 1 || s.blocks || s.day) return meetings.map(blocksOf).join('+');
  return unplacedPatternParts({ ...s, kind: lab ? 'Lab' : 'Section', courseIndex }).join('+');
}
/** Two courses that use one section name; the files name every section once. */
function sharedName(): { name: string; a: string; b: string } | null {
  const seen = new Map<string, string>();
  for (const c of data.courses.filter(courseIsEnabled)) for (const s of [...c.sections, ...c.labs]) {
    const other = seen.get(s.name);
    if (other && other !== c.code) return { name: s.name, a: other, b: c.code };
    seen.set(s.name, c.code);
  }
  return null;
}

/** The classes of the last file with a time that is no teaching hour, which its sheets cannot name. */
const unwritten: string[] = [];
export function courseBook(): Sheet[] {
  const source = (data.modelInputs?.course?.tables || {}) as Tables;
  const grid = gridOf(source);
  const rowOf = new Map((source.sections || []).map((r) => [r.section, r]));
  const roomRow = new Map((source.rooms || []).map((r) => [r.room, r]));
  unwritten.length = 0;
  const sections: WorkbookRow[] = [], meetings: WorkbookRow[] = [], fixed: WorkbookRow[] = [];
  const byEmail = new Map(data.instructors.map((p) => [p.email, p]));
  // What the file has no column for is added to it where a class uses it.
  const labs = data.courses.filter(courseIsEnabled).flatMap((c) => c.labs);
  // A column of the file stays in use, so that what was taken away here is gone from it as well.
  const has = (table: string, key: string) => Boolean(source[table]?.[0] && key in source[table][0]);
  const linked = has('sections', 'linked_section') || labs.some((l) => l.linkedSection), alternate = has('sections', 'alternate_weeks_from') || labs.some((l) => l.scheduleType === 'Biweekly' && l.weekAnchor);
  const all = data.courses.filter(courseIsEnabled).flatMap((c) => [...c.sections, ...c.labs]) as Extra[];
  const added = ([['from_date', 'fromDate'], ['to_date', 'toDate'], ['staff_policy', 'staffPolicy']] as const).filter(([column, key]) => has('sections', column) || all.some((s) => s[key]));
  const roomType = (r: Classroom) => (String(r.equipment || '').includes('lab') ? 'Laboratory' : 'Classroom');
  const typed = has('rooms', 'room_type') || data.classrooms.some((r) => r.type !== (roomRow.get(r.code)?.category || roomType(r)));
  for (const course of data.courses.filter(courseIsEnabled))
    for (const [list, lab] of [[course.sections, false], [course.labs, true]] as const)
      for (const s of list as (Section & { activityType?: string; equipment?: string; linkedSection?: string; scheduleType?: string; weekAnchor?: string })[]) {
        const row = rowOf.get(s.name);
        const team = [who(s.instructor), ...[s.teachingAssistant, s.learningAssistant].map((email) => (email && byEmail.has(email) ? personName(byEmail.get(email)!) : ''))].filter(Boolean);
        if (!s.instructor && team.length) team.unshift(''); // ";Tia": an assistant, and no lead yet
        const written = String(row?.instructor || '').split(';').map((v) => v.trim().replace(/\s+/g, ' '));
        sections.push(updated(row, {
          section: s.name, codes: s.codes || course.code, course: course.code,
          type: s.sourceType || (lab ? (s.activityType === 'Recitation' ? 'recitation' : 'lab') : 'lecture'),
          instructor: row && written.slice(0, 3).join(';') === team.join(';') ? row.instructor : team.join(';') || null,
          dist_of_hours: hoursOf(s, data.courses.indexOf(course), lab), expected_enrollment: s.demand, class_req: s.equipment || null,
          ...(row ? {} : { enrollment_source: 'website' }),
          ...(linked ? { linked_section: s.linkedSection || null } : {}), ...(alternate ? { alternate_weeks_from: (s.scheduleType === 'Biweekly' && s.weekAnchor) || null } : {}),
          ...Object.fromEntries(added.map(([column, key]) => [column, (s as Extra)[key] || null])),
        }));
        meetingsOf(s).forEach((m, part) => {
          const day = SHORT[days.findIndex((d) => d.toUpperCase() === m.day)], start_slot = grid.slot.get(day + m.start);
          if (!m.day || start_slot === undefined) return void (m.day && unwritten.push(s.name));
          meetings.push({ section: s.name, part, day, start_slot, length: blocksOf(m), room: m.classroom || null });
          if (m.fixedTime) fixed.push({ section: s.name, part, day, start_slot });
        });
      }
  // The lessons that an import closes with just these hours. An hour left over goes to the lesson that has most of it.
  const away = data.instructors.flatMap((p) => days.flatMap((day, d) => {
    const lessons = data.timeStructure.filter((s) => s.day === day).sort((a, b) => a.start.localeCompare(b.start));
    const left = new Set(unavailableHours(p, d, '00:00', '23:59')), closed = new Set(lessons.filter((s) => lessonHours(day, s.start).every((hour) => left.has(hour))));
    for (const s of closed) for (const [hour] of calendarHours(s.start, s.end)) left.delete(hour);
    for (const hour of left) {
      const part = (s: (typeof lessons)[0]) => calendarHours(s.start, s.end).find(([h]) => h === hour)?.[1] || 0;
      const most = lessons.reduce((best, s) => (part(s) > part(best) ? s : best), lessons[0]);
      if (most && part(most)) closed.add(most);
    }
    return lessons.filter((s) => closed.has(s)).map((s) => ({ instructor: personName(p), day: SHORT[d], slot: grid.slot.get(SHORT[d] + s.start) }));
  }));
  const open = new Set(data.timeStructure.map((s) => s.day.slice(0, 3) + s.start));
  // The other sheets go back as they came, with the numbers their hours have now.
  const kept = Object.fromEntries(Object.entries(source).map(([name, rows]) => [name, rows.map(grid.moved)]));
  return sheets(COURSE_SHEETS, source, {
    ...kept,
    sections, published_meetings: meetings, fixed_times: fixed, time_grid: grid.rows,
    instructor_unavailability: away,
    common_hours: grid.rows.filter((r) => !open.has(r.day + String(r.label).split('-')[0])).map((r) => ({ day: r.day, slot: r.slot })),
    rooms: data.classrooms.map((r) => updated(roomRow.get(r.code), { room: r.code, capacity: r.capacity, equipment: r.equipment || null, ...(roomRow.has(r.code) ? {} : { capacity_source: 'website' }), ...(source.rooms?.[0] && 'building' in source.rooms[0] ? { building: r.building } : {}), ...(typed ? { room_type: r.type } : {}) })),
  }, { sections: [...(linked ? ['linked_section'] : []), ...(alternate ? ['alternate_weeks_from'] : []), ...added.map(([column]) => column)], rooms: typed ? ['room_type'] : [] });
}

const weekday = (date: string) => SHORT[(new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7];
export function examBook(): Sheet[] {
  const source = (data.modelInputs?.exam?.tables || {}) as Tables;
  const rowOf = new Map((source.exams || []).map((r) => [r.exam, r])), roomRow = new Map((source.exam_rooms || []).map((r) => [r.room, r]));
  const finals = data.exams.filter((e) => e.type === 'Final');
  // Each exam of the file has a name of its own: a second final of a course becomes "CS 201 / 2".
  const labels = new Map<Exam, string>(), taken = new Set(finals.map((e) => e.sourceExam).filter(Boolean));
  for (const e of finals) {
    let name = e.sourceExam || e.course;
    for (let n = 2; !e.sourceExam && taken.has(name); n++) name = `${e.course} / ${n}`;
    taken.add(name);
    labels.set(e, name);
  }
  const label = (e: Exam) => labels.get(e)!;
  // A midterm keeps the name of its course's exam, which shared_students uses, and has a number.
  const midterms = data.exams.filter((e) => e.type === 'Midterm').map((exam) => ({ exam, name: exam.sourceExam || exam.course, number: Number(exam.number) || 0 })), numbers = new Set<string>();
  for (const m of [...midterms].sort((a, b) => Number(!a.number) - Number(!b.number))) {
    let n = m.number || 1;
    while (numbers.has(`${m.name} ${n}`)) n++;
    m.number = n;
    numbers.add(`${m.name} ${n}`);
    taken.add(m.name);
  }
  const days = data.examWindows.filter((w) => w.type === 'Midterm'), withMidterms = midterms.length > 0 || days.length > 0;
  const { midterms: _a, midterm_slots: _b, midterm_schedule: _c, ...finalSheets } = EXAM_SHEETS;
  const placed = finals.filter(examIsAssigned), used = new Set([...placed, ...data.exams.filter((e) => e.type === 'Midterm' && examIsAssigned(e))].flatMap(examRoomList));
  // The import reads the days to grade under any of these titles.
  const daysTitle = ['grading_days', 'min_grading_days', 'gradingDays'].find((k) => k in (source.exams?.[0] || {})) || 'grading_days';
  const withDays = finals.some((e) => e.minGradingDays);
  const known = (r: WorkbookRow, ...keys: string[]) => keys.every((k) => taken.has(String(r[k])));
  return sheets(withMidterms || source.midterms ? EXAM_SHEETS : finalSheets, source, {
    exams: finals.map((e) => updated(rowOf.get(label(e)), { exam: label(e), students: e.demand, hours: Math.round((e.duration / 60) * 100) / 100, teaching_assistants: examAssistants(e), ...(withDays || rowOf.get(label(e))?.[daysTitle] ? { [daysTitle]: Number(e.minGradingDays) || null } : {}), ...(rowOf.has(label(e)) ? {} : { grading_load: 0 }) })),
    // Of two that begin together, the longer one.
    exam_slots: data.examWindows.filter((w, i, all) => w.type === 'Final' && !all.some((o, j) => o.type === 'Final' && o.date === w.date && o.start === w.start && (o.end > w.end || o.end === w.end && j < i))).map((w) => ({ date: w.date, weekday: weekday(w.date), start: w.start, end: w.end })),
    exam_rooms: data.classrooms.filter((r) => roomRow.has(r.code) || used.has(r.code) || !source.exam_rooms?.length).map((r) => updated(roomRow.get(r.code), { room: r.code, capacity: Number.isInteger(r.examCapacity) ? r.examCapacity : r.capacity, ...(roomRow.has(r.code) ? {} : { capacity_source: 'website' }) })),
    // The file's own rows about exams that were deleted here would make it unreadable.
    shared_students: (source.shared_students || []).filter((r) => known(r, 'exam_a', 'exam_b')),
    model_schedule: !placed.length ? (source.model_schedule || []).filter((r) => known(r, 'exam')) : placed.map((e) => ({ exam: label(e), date: e.date, start: e.start, rooms: examRoomList(e).join(', '), students: e.demand })),
    ...(withMidterms ? {
      midterms: midterms.map(({ exam, name, number }) => ({ exam: name, number, students: exam.demand, hours: Math.round((exam.duration / 60) * 100) / 100, teaching_assistants: examAssistants(exam) })),
      midterm_slots: days.map((w) => ({ date: w.date, start: w.start, end: w.end })),
      midterm_schedule: midterms.filter(({ exam }) => examIsAssigned(exam)).map(({ exam, name, number }) => ({ exam: name, number, date: exam.date, start: exam.start, rooms: examRoomList(exam).join(', '), students: exam.demand })),
    } : {}),
  }, { exam_slots: ['end'], ...(withDays ? { exams: [daysTitle] } : {}) });
}

const fileName = (title: string, part: string) => `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${part}.xlsx`;
/** Downloads the files; false, with the reason on the page, when they could not be read back. */
export async function exportSemester(title: string): Promise<boolean> {
  const twice = sharedName();
  if (twice) {
    notify(T('{a} and {b} both have a section called {name}. Give them different names, then download again.', twice));
    return false;
  }
  const courses = courseBook(), left = [...new Set(unwritten)];
  download(fileName(title, T('Courses').toLocaleLowerCase(getLang())), await workbook(courses));
  if (data.exams.length) {
    download(fileName(title, T('Exams').toLocaleLowerCase(getLang())), await workbook(examBook()));
    notify(T('Two files were downloaded: courses and exams.'));
  } else notify(T('The Excel file was downloaded.'));
  if (left.length) notify(T('The file was downloaded, but it cannot hold a time that is not one of the teaching hours. These classes are in it without a time: {list}', { list: left.join(', ') }));
  return true;
}
export function examList(): Sheet {
  const byEmail = new Map(data.instructors.map((p) => [p.email, p]));
  const rows = [...data.exams].sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.start || '').localeCompare(b.start || '') || a.course.localeCompare(b.course));
  return {
    name: T('Exams'),
    rows: [
      [T('Exam'), T('Type'), T('Date'), T('Day'), T('Start'), T('End'), T('Classrooms'), T('Students'), T('Proctors')],
      ...rows.map((e): Cell[] => [e.sourceExam || e.course, T(e.type), e.date || '', e.date ? t(('day.' + weekday(e.date).toLowerCase()) as MessageKey) : '', e.start || '', e.end || '', examRoomList(e).join(', '), e.demand, examProctors(e).map((email) => who(byEmail.has(email) ? staffName(byEmail.get(email)!) : email)).join(', ')]),
    ],
  };
}
export async function exportExams(title: string) {
  download(fileName(title, T('exam list')), await workbook([examList()]));
}

/** A small invented semester in the layout the import reads, to look at or to fill in. */
export function sampleBook(): Sheet[] {
  const starts = usualSlots().map((s) => `${clock(s.start)}-${clock(s.end)}`);
  const week = teachingDays().map((day) => day.slice(0, 3));
  const section = (name: string, course: string, type: string, person: string, hours: string, students: number, need = ''): Cell[] => [name, course, course, type, person, hours, students, need || null, null, null, 'sample'];
  const head = (key: string) => COURSE_SHEETS[key].split(' ');
  const sections = [
    section('MATH101.A', 'MATH 101', 'lecture', 'Ada Sample', '2+1', 90), section('MATH101.R1', 'MATH 101', 'recitation', 'Can Sample', '1', 45), section('MATH101.R2', 'MATH 101', 'recitation', 'Can Sample', '1', 45),
    section('CS201.A', 'CS 201', 'lecture', 'Bora Sample', '2+1', 60), section('CS201.L1', 'CS 201', 'lab', 'Can Sample', '2', 30, 'lab'), section('CS201.L2', 'CS 201', 'lab', 'Deniz Sample', '2', 30, 'lab'),
    section('ECON201.A', 'ECON 201', 'lecture', 'Ece Sample', '3', 70), section('PSY201.A', 'PSY 201', 'lecture', 'Fatma Sample', '2+1', 40)];
  // Hours in which the university holds no classes, and two in which Ece Sample is away.
  const usual = usualSlots(), last = week[week.length - 1];
  const shut = protectedHours().flatMap((p) => p.slots.map((s): Cell[] => [p.day.slice(0, 3), usual.findIndex((u) => u.start === s.start)]));
  const away = [starts.length - 2, starts.length - 1].map((slot): Cell[] => ['Ece Sample', last, slot]);
  // Each meeting takes the first hours of a day in which its room, its teacher and the students of the plan are free.
  const taken = new Set([...shut.map(([day, slot]) => `all ${day} ${slot}`), ...away.map((row) => row.join(' '))]);
  const meetings = sections.flatMap(([name, , course, type, person, hours, students, need]) => String(hours).split('+').map((h, part): Cell[] => {
    const room = need ? 'LAB 1' : Number(students) > 50 ? 'HALL A' : 'ROOM 1';
    const who = ['all', room, String(person), ...(type === 'lecture' && ['MATH 101', 'CS 201'].includes(String(course)) ? ['plan'] : []), ...(type === 'lecture' ? [] : [`${course} lecture`])];
    const cells = (day: string, slot: number) => Array.from({ length: Number(h) }, (_, i) => `${day} ${slot + i}`);
    const place = week.flatMap((day) => starts.slice(Number(h) - 1).map((_, slot) => ({ day, slot })))
      .find(({ day, slot }) => !taken.has(`${name} ${day}`) && cells(day, slot).every((cell) => who.every((x) => !taken.has(`${x} ${cell}`))))!;
    taken.add(`${name} ${place.day}`);
    for (const cell of cells(place.day, place.slot)) for (const x of [...who.slice(1), ...(type === 'lecture' ? [`${course} lecture`] : [])]) if (type === 'lecture' || !x.endsWith(' lecture')) taken.add(`${x} ${cell}`);
    return [name, part, place.day, place.slot, Number(h), room];
  }));
  return [
    { name: 'README', rows: [['sheet', 'what it holds'], ['sections', 'One row for each section, lab and recitation. dist_of_hours: 2+1 is a two-hour and a one-hour meeting.'], ['published_meetings', 'Day, first hour (start_slot) and classroom of each meeting. Leave out what has no time yet.'], ['time_grid', 'The teaching hours; slot 0 is the first hour of the day.'], ['common_hours', 'Hours without classes.'], ['academic_blocks', 'Courses that the same students take together.'], ['instructor_unavailability', 'Hours when someone cannot teach.'], ['fixed_times', 'Meetings that must stay at their time.'], ['weights', 'How much each preference counts. May stay empty.']] },
    { name: 'sections', rows: [head('sections'), ...sections] },
    { name: 'published_meetings', rows: [head('published_meetings'), ...meetings] },
    { name: 'rooms', rows: [head('rooms'), ['HALL A', 120, 'projector', 'sample'], ['ROOM 1', 50, 'projector', 'sample'], ['LAB 1', 36, 'lab', 'sample']] },
    { name: 'academic_blocks', rows: [head('academic_blocks'), ['PLAN_CS_S1', 'MATH 101', 'sample'], ['PLAN_CS_S1', 'CS 201', 'sample']] },
    { name: 'instructor_unavailability', rows: [head('instructor_unavailability'), ...away] },
    { name: 'instructor_preferences', rows: [head('instructor_preferences')] },
    { name: 'fixed_times', rows: [head('fixed_times')] },
    { name: 'common_hours', rows: [head('common_hours'), ...shut] },
    { name: 'time_grid', rows: [head('time_grid'), ...week.flatMap((day) => starts.map((label, slot): Cell[] => [day, slot, label]))] },
    { name: 'weights', rows: [head('weights')] },
  ];
}
export const downloadSample = async () => download('Defterdar sample semester.xlsx', await workbook(sampleBook()));
