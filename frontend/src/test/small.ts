import type { WeekDay, Workspace } from '../../../shared/workspace.ts';

// A small semester made by hand, so that a test can say exactly what is wrong with it.

type Row = Record<string, unknown>;
export interface Small {
  days?: string[];
  /** Teaching hours of every day, as [start, end] in minutes. */
  slots?: [number, number][];
  people?: Row[];
  rooms?: Row[];
  courses: (Row & { code: string; sections?: Row[]; labs?: Row[] })[];
  rules?: Row;
  order?: Row[];
  groups?: Row[];
  inputs?: Row;
}
export const at = (day: string, start: string, end: string, classroom = 'R0'): Row => ({ day, start, end, classroom });
export const clockOf = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

/** Three people (Ada L, Bob M, Cem K) and three rooms (R0 to R2) of 40 seats; without `slots`, six hours from 08:40. */
export async function small(o: Small) {
  const [app, workspace] = [await import('../core/app.ts'), await import('../core/workspace.ts')];
  const slots = o.slots || Array.from({ length: 6 }, (_, i): [number, number] => [520 + i * 60, 570 + i * 60]);
  const days = (o.days || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) as WeekDay[];
  const section = (r: Row) => ({ demand: 20, instructor: 'Ada L', teachingAssistant: '', learningAssistant: '', day: '', start: '', end: '', classroom: '', ...r });
  const lab = (r: Row) => section({ scheduleType: 'Weekly', linkedSection: '', pattern: '', activityType: 'Lab', ...r });
  const state = {
    ...Object.fromEntries(window.WorkspaceSchema!.WORKSPACE_TABLE_KEYS!.map((key: string) => [key, []])),
    campuses: [{ name: 'C' }], buildings: [{ name: 'B', campus: 'C' }], faculties: [{ name: 'F' }],
    departments: [{ name: 'CS', abbreviation: 'CS', faculty: 'F' }], classroomTypes: [{ name: 'Lecture' }],
    timeStructure: days.flatMap((day) => slots.map(([a, b]) => ({ day, start: clockOf(a), end: clockOf(b) }))),
    instructors: ['Ada L', 'Bob M', 'Cem K'].map((p, i) => ({ name: p.split(' ')[0], surname: p.split(' ')[1], email: `${i}@x.edu`, role: 'Instructor', faculty: 'F', department: 'CS', min: 0, max: 10, ...o.people?.[i] })),
    classrooms: [0, 1, 2].map((i) => ({ code: `R${i}`, name: `R${i}`, capacity: 40, type: 'Lecture', campus: 'C', building: 'B', gap: 0, ...o.rooms?.[i] })),
    courses: o.courses.map((c) => ({ name: c.code, department: 'CS', patterns: '', scheduleStatus: 'On', distributions: [], ...c, sections: (c.sections || []).map(section), labs: (c.labs || []).map(lab) })),
    orderRules: (o.order || []).map((r, i) => ({ name: `order ${i}`, enforcement: 'Hard', importance: 50, ...r })),
    standardRules: (o.groups || []).map((r, i) => ({ name: `rule ${i}`, enforcement: 'Hard', importance: 50, ...r })),
    modelInputs: { ...o.inputs, university: { days, rules: o.rules || {} } },
  };
  app.setData(workspace.validateImport(state) as Workspace);
  const session = (name: string, meeting = 0) => workspace.allSessions().find((s) => s.name === name && (s.meetingIndex || 0) === meeting)!;
  return { session };
}
