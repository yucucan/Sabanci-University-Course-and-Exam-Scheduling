// The Overview: the next step for each state of the semester, the progress beside it, findings by
// kind, the week's room load, and the planning cycle.
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';

let app: Awaited<ReturnType<typeof boot>>;
let findings: { severity: string; title: string }[];
const next = () => app.main.querySelector('.overview-next h2')!.textContent;
const action = () => app.main.querySelector('.overview-next .primary')!.getAttribute('href');

beforeAll(async () => {
  app = await boot();
  const { loadPresentationExample } = await import('../core/proposal.ts');
  const { scheduleIssues } = await import('../core/staff.ts');
  loadPresentationExample(true);
  findings = scheduleIssues();
  app.route('dashboard');
});

test('draws its parts once', () => {
  app.render();
  const main = app.main;
  expect(main.querySelectorAll('.overview-next')).toHaveLength(1);
  expect(main.querySelectorAll('.stats a.stat')).toHaveLength(4);
  expect(main.querySelectorAll('.planning-workflow .planning-stages li')).toHaveLength(6);
});

test('findings are grouped by kind, hard conflicts first, with their total', () => {
  const main = app.main;
  const kinds = new Set(findings.map((f) => f.severity + f.title));
  const groups = [...main.querySelectorAll('.overview-findings details')];
  expect(groups).toHaveLength(Math.min(5, kinds.size));
  const severities = groups.map((g) => g.className);
  expect(severities).toEqual([...severities].sort((a, b) => Number(b === 'error') - Number(a === 'error')));
  expect(main.querySelector('.overview-findings .section-heading a')!.textContent).toContain(String(findings.length));
  for (const g of groups) expect(g.querySelectorAll('li a[href^="#courses/edit/"]').length).toBeLessThanOrEqual(5);
});

test('a block of the room load opens in Room occupancy', async () => {
  const cell = app.main.querySelector<HTMLButtonElement>('.overview-load .heat-cell')!;
  expect(cell.textContent).toMatch(/^\d+%$/);
  cell.click();
  expect(location.hash).toBe('#occupancy');
  app.render();
  expect(app.main.querySelectorAll('.heat-cell.is-selected')).toHaveLength(1);
});

describe('the next step', () => {
  test('sessions without a time come first', () => {
    app.route('dashboard');
    expect(next()).toMatch(/^Next, find a time for \d+ sessions?\.$/);
    expect(action()).toBe('#planning');
  });

  test('then hard conflicts, exams, and nothing', async () => {
    const { data } = await import('../core/app.ts'); // The practice scenario replaced the one app holds.
    const only = (courses: typeof data.courses, exams: typeof data.exams) => {
      Object.assign(data, { courses, exams });
      app.render();
    };
    const [course] = structuredClone(data.courses);
    Object.assign(course, { labs: [], distributions: [], scheduleStatus: 'On' });
    const exam = { ...structuredClone(window.EXAMPLE_DATA.exams[0]), course: course.code };
    const placed = { ...course.sections[0], additionalMeetings: [], day: 'TUESDAY' as const, start: '10:40', end: '12:30' };
    const room = data.classrooms.find((r) => r.code === placed.classroom)!;
    Object.assign(data, { orderRules: [], standardRules: [] });

    only([{ ...course, sections: [{ ...placed, demand: room.capacity + 1 }] }], [exam]);
    expect(next()).toBe('Every session is placed. Next, resolve 1 hard conflict.');
    expect(action()).toBe('#issues');

    only([{ ...course, sections: [{ ...placed, demand: room.capacity }] }], [{ ...exam, date: '', start: '', end: '', classroom: '' }]);
    expect(next()).toBe('The timetable is ready. Next, place 1 exam.');
    expect(action()).toBe('#exam-allocation');

    only(data.courses, []);
    expect(next()).toBe('Everything is placed, with no hard conflicts.');

    only([], []);
    expect(next()).toBe('This semester has no teaching sessions yet.');
    expect(action()).toBe('#semesters');
  });
});
