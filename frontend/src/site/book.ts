import { courseIsEnabled, data, days, notify } from '../core/app.ts';
import { isScheduled, minutes } from '../core/workspace.ts';
import { examIsAssigned, examProctors, examRoomList } from '../core/exams.ts';
import { staffName } from '../core/staff.ts';
import type { Exam, Meeting, Session as Section, WorkbookRow } from '../../../shared/workspace.ts';
import { personName, who } from './model.ts';
import { download, workbook, type Cell, type Sheet } from './xlsx.ts';
import { getLang } from '../i18n.ts';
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
  exam_slots: 'date weekday start',
  shared_students: 'exam_a exam_b shared_students block basis',
  exam_rooms: 'room capacity capacity_source',
  real_2025_schedule: 'course',
  comparison: 'schedule',
  model_schedule: 'exam date start rooms students',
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
const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');
/** The file's own row with what changed on the site. */
const updated = (row: WorkbookRow | undefined, now: WorkbookRow): WorkbookRow => {
  const next = { ...row };
  for (const [key, value] of Object.entries(now)) if (!row || !same(row[key], value)) next[key] = value;
  return next;
};

/** The numbered teaching hours of the workbook, from its own list or from the teaching hours here. */
function gridOf(tables: Tables) {
  let rows = tables.time_grid || [];
  if (!rows.length) {
    const starts = [...new Set(data.timeStructure.map((s) => s.start))].sort();
    const used = SHORT.filter((_, i) => i < 5 || data.timeStructure.some((s) => s.day === days[i]));
    rows = used.flatMap((day) => starts.map((start, slot) => ({ day, slot, label: `${start}-${data.timeStructure.find((s) => s.start === start)!.end}` })));
  }
  const slot = new Map(rows.map((r) => [r.day + String(r.label).split('-')[0], Number(r.slot)]));
  return { rows, slot };
}
const meetingsOf = (s: Section): Meeting[] => [s, ...(s.additionalMeetings || [])];
const blocksOf = (m: Meeting) => (isScheduled(m as { day: string; start: string; end: string }) ? Math.max(1, Math.round((minutes(m.end!) - minutes(m.start!) + 10) / 60)) : m.blocks || 1);

export function courseBook(): Sheet[] {
  const source = (data.modelInputs?.course?.tables || {}) as Tables;
  const grid = gridOf(source);
  const rowOf = new Map((source.sections || []).map((r) => [r.section, r]));
  const roomRow = new Map((source.rooms || []).map((r) => [r.room, r]));
  const sections: WorkbookRow[] = [], meetings: WorkbookRow[] = [], fixed: WorkbookRow[] = [];
  const byEmail = new Map(data.instructors.map((p) => [p.email, p]));
  for (const course of data.courses.filter(courseIsEnabled))
    for (const [list, lab] of [[course.sections, false], [course.labs, true]] as const)
      for (const s of list as (Section & { activityType?: string; equipment?: string })[]) {
        const row = rowOf.get(s.name);
        const team = [who(s.instructor), ...[s.teachingAssistant, s.learningAssistant].map((email) => (email && byEmail.has(email) ? personName(byEmail.get(email)!) : ''))].filter(Boolean);
        const written = String(row?.instructor || '').split(';').map((v) => v.trim().replace(/\s+/g, ' '));
        sections.push(updated(row, {
          section: s.name, codes: s.codes || course.code, course: course.code,
          type: s.sourceType || (lab ? (s.activityType === 'Recitation' ? 'recitation' : 'lab') : 'lecture'),
          instructor: row && written.slice(0, 3).join(';') === team.join(';') ? row.instructor : team.join(';') || null,
          dist_of_hours: meetingsOf(s).map(blocksOf).join('+'), expected_enrollment: s.demand, class_req: s.equipment || null,
          ...(row ? {} : { enrollment_source: 'website' }),
        }));
        meetingsOf(s).forEach((m, part) => {
          const day = SHORT[days.findIndex((d) => d.toUpperCase() === m.day)], start_slot = grid.slot.get(day + m.start);
          if (!m.day || start_slot === undefined) return;
          meetings.push({ section: s.name, part, day, start_slot, length: blocksOf(m), room: m.classroom || null });
          if (m.fixedTime) fixed.push({ section: s.name, part, day, start_slot });
        });
      }
  const away = data.instructors.flatMap((p) => Object.entries(p.availability || {}).filter(([, v]) => v === 'Unavailable').flatMap(([key]) => {
    const [day, hour] = key.split('-').map(Number);
    const at = grid.rows.find((r) => r.day === SHORT[day] && Number(String(r.label).split(':')[0]) === hour);
    return at ? [{ instructor: personName(p), day: SHORT[day], slot: at.slot }] : [];
  }));
  const open = new Set(data.timeStructure.map((s) => s.day.slice(0, 3) + s.start));
  return sheets(COURSE_SHEETS, source, {
    sections, published_meetings: meetings, fixed_times: fixed, time_grid: grid.rows,
    instructor_unavailability: away,
    common_hours: grid.rows.filter((r) => !open.has(r.day + String(r.label).split('-')[0])).map((r) => ({ day: r.day, slot: r.slot })),
    rooms: data.classrooms.map((r) => updated(roomRow.get(r.code), { room: r.code, capacity: r.capacity, equipment: r.equipment || null, ...(roomRow.has(r.code) ? {} : { capacity_source: 'website' }), ...(source.rooms?.[0] && 'building' in source.rooms[0] ? { building: r.building } : {}) })),
  });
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
  const placed = finals.filter(examIsAssigned), used = new Set(placed.flatMap(examRoomList));
  // The import reads the days to grade under any of these titles.
  const daysTitle = ['grading_days', 'min_grading_days', 'gradingDays'].find((k) => k in (source.exams?.[0] || {})) || 'grading_days';
  const withDays = finals.some((e) => e.minGradingDays);
  const known = (r: WorkbookRow, ...keys: string[]) => keys.every((k) => taken.has(String(r[k])));
  return sheets(EXAM_SHEETS, source, {
    exams: finals.map((e) => updated(rowOf.get(label(e)), { exam: label(e), students: e.demand, hours: Math.round((e.duration / 60) * 100) / 100, teaching_assistants: Number(e.taCount || 0), ...(withDays || rowOf.get(label(e))?.[daysTitle] ? { [daysTitle]: Number(e.minGradingDays) || null } : {}), ...(rowOf.has(label(e)) ? {} : { grading_load: 0 }) })),
    exam_slots: data.examWindows.filter((w, i, all) => w.type === 'Final' && all.findIndex((o) => o.type === 'Final' && o.date === w.date && o.start === w.start) === i).map((w) => ({ date: w.date, weekday: weekday(w.date), start: w.start })),
    exam_rooms: data.classrooms.filter((r) => roomRow.has(r.code) || used.has(r.code) || !source.exam_rooms?.length).map((r) => updated(roomRow.get(r.code), { room: r.code, capacity: Number.isInteger(r.examCapacity) ? r.examCapacity : r.capacity, ...(roomRow.has(r.code) ? {} : { capacity_source: 'website' }) })),
    // The file's own rows about exams that were deleted here would make it unreadable.
    shared_students: (source.shared_students || []).filter((r) => known(r, 'exam_a', 'exam_b')),
    model_schedule: !placed.length ? (source.model_schedule || []).filter((r) => known(r, 'exam')) : placed.map((e) => ({ exam: label(e), date: e.date, start: e.start, rooms: examRoomList(e).join(', '), students: e.demand })),
  }, withDays ? { exams: [daysTitle] } : {});
}

const fileName = (title: string, part: string) => `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${part}.xlsx`;
export async function exportSemester(title: string) {
  download(fileName(title, T('Courses').toLocaleLowerCase(getLang())), await workbook(courseBook()));
  if (data.exams.length) {
    download(fileName(title, T('Exams').toLocaleLowerCase(getLang())), await workbook(examBook()));
    const midterms = data.exams.filter((e) => e.type !== 'Final').length;
    notify(T('Two files were downloaded: courses and exams.') + (midterms ? ' ' + N(midterms, '{n} midterm exam is only in the exam list and the backup.', '{n} midterm exams are only in the exam list and the backup.') : ''));
  } else notify(T('The Excel file was downloaded.'));
}
export function examList(): Sheet {
  const byEmail = new Map(data.instructors.map((p) => [p.email, p]));
  const rows = [...data.exams].sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.start || '').localeCompare(b.start || '') || a.course.localeCompare(b.course));
  return {
    name: T('Exams'),
    rows: [
      [T('Exam'), T('Type'), T('Date'), T('Day'), T('Start'), T('End'), T('Classrooms'), T('Students'), T('Proctors')],
      ...rows.map((e): Cell[] => [e.sourceExam || e.course, e.type, e.date || '', e.date ? weekday(e.date) : '', e.start || '', e.end || '', examRoomList(e).join(', '), e.demand, examProctors(e).map((email) => who(byEmail.has(email) ? staffName(byEmail.get(email)!) : email)).join(', ')]),
    ],
  };
}
export async function exportExams(title: string) {
  download(fileName(title, T('exam list')), await workbook([examList()]));
}

/** A small invented semester in the layout the import reads, to look at or to fill in. */
export function sampleBook(): Sheet[] {
  const starts = Array.from({ length: 11 }, (_, i) => `${String(8 + i).padStart(2, '0')}:40-${String(9 + i).padStart(2, '0')}:30`);
  const week = SHORT.slice(0, 5);
  const section = (name: string, course: string, type: string, person: string, hours: string, students: number, need = ''): Cell[] => [name, course, course, type, person, hours, students, need || null, null, null, 'sample'];
  const head = (key: string) => COURSE_SHEETS[key].split(' ');
  return [
    { name: 'README', rows: [['sheet', 'what it holds'], ['sections', 'One row for each section, lab and recitation. dist_of_hours: 2+1 is a two-hour and a one-hour meeting.'], ['published_meetings', 'Day, first hour (start_slot) and classroom of each meeting. Leave out what has no time yet.'], ['time_grid', 'The teaching hours; slot 0 is the first hour of the day.'], ['common_hours', 'Hours without classes.'], ['academic_blocks', 'Courses that the same students take together.'], ['instructor_unavailability', 'Hours when someone cannot teach.'], ['fixed_times', 'Meetings that must stay at their time.'], ['weights', 'How much each preference counts. May stay empty.']] },
    { name: 'sections', rows: [head('sections'),
      section('MATH101.A', 'MATH 101', 'lecture', 'Ada Sample', '2+1', 90), section('MATH101.R1', 'MATH 101', 'recitation', 'Can Sample', '1', 45), section('MATH101.R2', 'MATH 101', 'recitation', 'Can Sample', '1', 45),
      section('CS201.A', 'CS 201', 'lecture', 'Bora Sample', '2+1', 60), section('CS201.L1', 'CS 201', 'lab', 'Can Sample', '2', 30, 'lab'), section('CS201.L2', 'CS 201', 'lab', 'Deniz Sample', '2', 30, 'lab'),
      section('ECON201.A', 'ECON 201', 'lecture', 'Ece Sample', '3', 70), section('PSY201.A', 'PSY 201', 'lecture', 'Fatma Sample', '2+1', 40)] },
    { name: 'published_meetings', rows: [head('published_meetings'),
      ['MATH101.A', 0, 'Mon', 1, 2, 'HALL A'], ['MATH101.A', 1, 'Wed', 1, 1, 'HALL A'], ['MATH101.R1', 0, 'Thu', 3, 1, 'ROOM 1'], ['MATH101.R2', 0, 'Thu', 4, 1, 'ROOM 1'],
      ['CS201.A', 0, 'Tue', 2, 2, 'HALL A'], ['CS201.A', 1, 'Thu', 2, 1, 'HALL A'], ['CS201.L1', 0, 'Fri', 1, 2, 'LAB 1'], ['CS201.L2', 0, 'Fri', 6, 2, 'LAB 1'],
      ['ECON201.A', 0, 'Mon', 5, 3, 'HALL A'], ['PSY201.A', 0, 'Tue', 6, 2, 'ROOM 1']  , ['PSY201.A', 1, 'Thu', 6, 1, 'ROOM 1']] },
    { name: 'rooms', rows: [head('rooms'), ['HALL A', 120, 'projector', 'sample'], ['ROOM 1', 50, 'projector', 'sample'], ['LAB 1', 36, 'lab', 'sample']] },
    { name: 'academic_blocks', rows: [head('academic_blocks'), ['PLAN_CS_S1', 'MATH 101', 'sample'], ['PLAN_CS_S1', 'CS 201', 'sample']] },
    { name: 'instructor_unavailability', rows: [head('instructor_unavailability'), ['Ece Sample', 'Fri', 6], ['Ece Sample', 'Fri', 7]] },
    { name: 'instructor_preferences', rows: [head('instructor_preferences')] },
    { name: 'fixed_times', rows: [head('fixed_times')] },
    { name: 'common_hours', rows: [head('common_hours'), ['Fri', 4], ['Fri', 5]] },
    { name: 'time_grid', rows: [head('time_grid'), ...week.flatMap((day) => starts.map((label, slot): Cell[] => [day, slot, label]))] },
    { name: 'weights', rows: [head('weights')] },
  ];
}
export const downloadSample = async () => download('Defterdar sample semester.xlsx', await workbook(sampleBook()));
