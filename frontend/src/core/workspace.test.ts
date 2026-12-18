// The workspace models on the Sabancı starting workspace, without drawing pages: the catalogue, import,
// the starting checks, teaching blocks, staff and block policies, equality rules, exam proctors, the shared
// fixture, and the spreadsheets.
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import type { Exam, ExamWindow } from '../../../shared/workspace';

let core: typeof import('../core/app.ts');
let workspace: typeof import('./workspace.ts');
let review: typeof import('./schedule-review.ts');
let exams: typeof import('./exams.ts');
let sheets: typeof import('./spreadsheet-io.ts');
let scheduleIssues: typeof import('./staff.ts').scheduleIssues;
beforeAll(async () => {
  await boot();
  core = await import('./app.ts');
  workspace = await import('./workspace.ts');
  review = await import('./schedule-review.ts');
  exams = await import('./exams.ts');
  sheets = await import('./spreadsheet-io.ts');
  ({ scheduleIssues } = await import('./staff.ts'));
});

const course = (code: string) => core.data.courses.find((c) => c.code === code)!;
/** Runs a change on a copy of the workspace, and gives back what it returns. */
const onCopy = <T>(change: () => T): T => review.inspectWorkspace(core.clone(core.data), change);

describe('the starting workspace', () => {
  test('holds the 40 foundational courses, with their catalogue details', () => {
    expect(core.data.courses).toHaveLength(40);
    expect(new Set(core.data.courses.map((c) => c.code)).size).toBe(40);
    expect(course('CS202')).toMatchObject({ name: 'Data Structures', catalogEcts: 6, credits: 3 });
    expect(course('IF100').name).toBe('Computational Approaches to Problem Solving');
    expect(core.data.courses.some((c) => /^[A-Z]+4/.test(c.code))).toBe(false);
    expect(core.data.courses.some((c) => ['CS408', 'ME480', 'ME481'].includes(c.code))).toBe(false);
  });

  test('imports unchanged, including an empty capacity and edited rules', () => {
    expect(workspace.validateImport(core.clone(core.data)).courses).toHaveLength(40);
    expect(onCopy(() => {
      const data = core.data as unknown as Record<string, any>;
      data.courses[0].capacity = '';
      data.buildingTravel = [{ ...data.buildingTravel[0], minutes: 10 }];
      data.hardConstraints = data.hardConstraints.slice(0, 8);
      data.hardConstraints[0].requirement = 'Use the email to identify the assigned staff member.';
      return JSON.stringify(workspace.validateImport(core.data)) === JSON.stringify(core.data);
    })).toBe(true);
    expect(typeof window.WorkspaceSchema!.validateWorkspaceImport).toBe('function');
  });

  test('starts with no findings, and keeps Friday prayer time free', () => {
    expect(scheduleIssues()).toHaveLength(0);
    expect(review.configuredBlocks(110).some((s) => s.day === 'FRIDAY' && s.start < '14:30' && s.end > '12:40')).toBe(false);
    expect(onCopy(() => {
      const s = workspace.allSessions().find(workspace.isScheduled)!;
      Object.assign(workspace.sessionRecord(core.data, s), { day: 'FRIDAY', start: '11:40', end: '13:30' });
      return scheduleIssues().some((i) => i.title === 'Meeting outside configured teaching hours');
    })).toBe(true);
  });

  test('teaching blocks: three blocks run 08:40–11:30, and nothing is four blocks long', () => {
    expect(workspace.teachingBlockCount('08:40', '11:30')).toBe(3);
    expect(review.configuredBlocks(170).some((s) => s.start === '08:40' && s.end === '11:30')).toBe(true);
    expect(review.configuredBlocks(230)).toHaveLength(0);
  });
});

describe('schedule checks', () => {
  test('staff policies and academic blocks decide which overlaps count', () => {
    expect(onCopy(() => {
      const cs = course('CS201');
      cs.sections.push({ ...core.clone(cs.sections[0]), name: 'CS201.B', classroom: 'DEMO-201' });
      const overlaps = () => scheduleIssues().filter((i) => i.title === 'Instructor overlap').length;
      // The same instructor twice at once is an overlap, unless both sections are team-taught.
      const before = overlaps();
      cs.sections[0].staffPolicy = 'Team-Taught Pool';
      cs.sections[1].staffPolicy = 'Team-Taught Pool';
      const team = overlaps();
      // A lab run by its coordinator does not hold the lead instructor.
      const cs202 = course('CS202');
      Object.assign(cs202.labs[0], { day: cs202.sections[0].day, start: cs202.sections[0].start, end: cs202.sections[0].end });
      const coordinatorBefore = overlaps();
      cs202.labs[0].staffPolicy = 'Coordinator Only';
      const coordinatorAfter = overlaps();
      // A multi-section block is infeasible until some pair of sections fits together.
      const math = course('MATH101');
      Object.assign(math.sections[0], { day: cs.sections[0].day, start: cs.sections[0].start, end: cs.sections[0].end });
      const rule = core.data.standardRules.find((r) => r.elements.includes('CS201') && r.elements.includes('MATH101'))!;
      rule.blockPolicy = 'Multi-Section Choice';
      const infeasible = () => scheduleIssues().some((i) => i.title.startsWith('Academic block cohort infeasibility:'));
      const blocked = infeasible();
      cs.sections[1].day = 'THURSDAY';
      return [before >= 1, team, coordinatorBefore >= 1, coordinatorAfter, blocked, infeasible(),
        workspace.validateImport(core.data).standardRules.some((r) => r.blockPolicy === 'Multi-Section Choice')];
    })).toEqual([true, 0, true, 0, true, false, true]);
  });

  test('both equality rules follow Hard and Soft', () => {
    const findings = onCopy(() => {
      core.data.standardRules.push(
        { name: 'Match days', type: 'Same Day', elements: 'CS201,MATH101', enforcement: 'Hard', importance: 50 },
        { name: 'Match starts', type: 'Same Time', elements: 'CS201,CS202.A', enforcement: 'Soft', importance: 50 },
      );
      return scheduleIssues();
    });
    expect(findings.some((i) => i.title.includes('Match days') && i.severity === 'error')).toBe(true);
    expect(findings.some((i) => i.title.includes('Match starts') && i.severity === 'warning')).toBe(true);
  });

  test('surname ranges split the alphabet, and an unplaced 2+1 pattern splits into its meetings', () => {
    const ranges = exams.splitSurnameRanges([{ examCapacity: 50 }, { examCapacity: 50 }] as Parameters<typeof exams.splitSurnameRanges>[0]);
    expect(ranges).toHaveLength(2);
    expect(ranges[1].endsWith('Z')).toBe(true);
    const parts = review.unplacedPatternParts({ kind: 'Section', courseIndex: core.data.courses.findIndex((c) => c.code === 'CS201'), pattern: '2+1' } as Parameters<typeof review.unplacedPatternParts>[0]);
    expect(parts).toEqual([110, 50]);
  });
});

test('the shared two-room fixture: one proctor for two rooms is refused, two are accepted', () => {
  // The same fixture is checked by the Python verifier (prototype/verify_exams).
  const fixture = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'prototype', 'fixtures', 'two_room_duplicate_proctor.json'), 'utf8')) as
    { window: ExamWindow; exam: Exam; distinctProctor: string };
  const result = onCopy(() => {
    core.data.examWindows = [fixture.window];
    core.data.exams = [fixture.exam];
    const refused = core.validate(fixture.exam, 'exams', 0);
    const duplicate = exams.examFindings(fixture.exam, 0, core.data.exams, []);
    const fixed = { ...fixture.exam, roomDetails: [{ ...fixture.exam.roomDetails![0], staff: fixture.distinctProctor }] };
    core.data.exams = [fixed];
    return { refused, duplicate, accepted: core.validate(fixed, 'exams', 0), findings: exams.examFindings(fixed, 0, core.data.exams, []) };
  });
  expect(result.refused).toBeTruthy();
  expect(result.duplicate.some((f) => f.includes('different staff member'))).toBe(true);
  expect(result.accepted).toBe('');
  expect(result.findings).toHaveLength(0);
});

test('the complete spreadsheets read back without errors', () => {
  expect(sheets.universityCsvRows().filter((r) => r[0] === 'Time_Structure')).toHaveLength(75);
  expect(sheets.stageSpreadsheet('inventory', sheets.csvString(sheets.inventoryColumns, sheets.universityCsvRows())).errors).toHaveLength(0);
  const intake = sheets.csvString(sheets.intakeCsvFields.map(([label]) => label), sheets.departmentCsvRows());
  expect(sheets.stageSpreadsheet('intake', intake).errors).toHaveLength(0);
});
