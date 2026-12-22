// Schedule review, Room comparison and Capacity comparison: the comparison weights, a room repair,
// candidate generation and Apply, locked times, and the ways to fit everything from Schedule checks.
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, change, click, one } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let workspace: typeof import('../core/workspace.ts');
let review: typeof import('../core/schedule-review.ts');
let occupancy: typeof import('../core/occupancy.ts');
let proposal: typeof import('../core/proposal.ts');
let scheduleIssues: typeof import('../core/staff.ts').scheduleIssues;
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  workspace = await import('../core/workspace.ts');
  review = await import('../core/schedule-review.ts');
  occupancy = await import('../core/occupancy.ts');
  proposal = await import('../core/proposal.ts');
  ({ scheduleIssues } = await import('../core/staff.ts'));
});

const snapshot = () => JSON.stringify(core.data);
const value = (selector: string) => one<HTMLInputElement>(selector).value;
const findSession = (name: string) => workspace.allSessions().find((s) => s.name === name)!;

test('the seat and building weights stay complementary and refuse values out of range', () => {
  app.route('planning/session');
  change('#planning-seat-weight', '23');
  expect(occupancy.planningView.spaceWeight).toBe(23);
  expect(value('#planning-building-weight')).toBe('77');
  change('#planning-building-weight', '12');
  expect(value('#planning-seat-weight')).toBe('88');
  expect(value('#planning-weight')).toBe('88');
  change('#planning-seat-weight', '101');
  expect(value('#planning-seat-weight')).toBe('88');
  change('#planning-seat-weight', '0');
  expect(occupancy.planningView.spaceWeight).toBe(0);
});

test('Room comparison repairs an overflowing section on the presentation scenario, and Undo restores it', () => {
  const before = snapshot();
  proposal.loadPresentationExample();
  expect(workspace.validateImport(core.clone(core.data)).courses).toHaveLength(40);
  const overflow = () => scheduleIssues().some((i) => i.title === 'Room capacity overflow' && i.description.includes('IE311.B'));
  expect(overflow()).toBe(true);
  occupancy.planningView.session = occupancy.sessionKey(findSession('IE311.B'));
  app.route('planning/session');
  const repair = one<HTMLButtonElement>('[data-apply-room="DEMO-103"]');
  expect(repair.disabled).toBe(false);
  repair.click();
  expect(overflow()).toBe(false);
  click('#undo');
  click('#undo');
  expect(snapshot()).toBe(before);
});

describe('Schedule review', () => {
  test('a candidate changes nothing until Apply; Capacity comparison shows before and after', () => {
    app.route('planning');
    proposal.loadPresentationExample(true);
    const manual = snapshot();
    const issues = scheduleIssues().length;
    click('[data-generate-schedule]');
    expect(snapshot()).toBe(manual);
    expect(review.scheduleReview!.issues.length).toBeLessThan(issues);
    expect(all('#schedule-changes tbody tr').length).toBeGreaterThan(0);
    click('[data-apply-schedule-review]');
    expect(snapshot()).not.toBe(manual);
    expect(review.scheduleComparison!.after.seatFillPct).toBe(proposal.computeScheduleMetrics().seatFillPct);
    app.route('planning/counterfactual');
    expect(app.main.textContent).toContain('Before changes');
    expect(app.main.textContent).toContain('Free seat-hours');
    click('#undo');
    expect(snapshot()).toBe(manual);
  });

  test('a fixed time stays put, and a post-registration review moves nothing', () => {
    core.data.courses.find((c) => c.code === 'MATH101')!.sections[0].fixedTime = true;
    const math = findSession('MATH101.A');
    const fixed = workspace.sessionRecord(review.buildScheduleReview('initial', 70).candidate, math);
    expect([fixed.day, fixed.start]).toEqual([math.day, math.start]);
    const candidate = review.buildScheduleReview('postreg', 70).candidate;
    expect(workspace.allSessions().every((s) => {
      const next = workspace.sessionRecord(candidate, s);
      return next.day === s.day && next.start === s.start && next.end === s.end;
    })).toBe(true);
  });
});

describe('ways to fit everything', () => {
  let before: string;
  beforeAll(() => {
    const cs201 = core.data.courses.find((c) => c.code === 'CS201')!.sections.find((s) => s.name === 'CS201.B')!;
    cs201.demand = 300;
    core.data.standardRules.push(
      { name: 'Separate CS201 and MATH101', type: 'Different Day', elements: 'CS201,MATH101', enforcement: 'Hard', importance: 50 },
      { name: 'Keep unrelated hard rule', type: 'Different Time', elements: 'IE311.A,ENS208.A', enforcement: 'Hard', importance: 50 },
    );
    before = snapshot();
  });

  test('Schedule checks names the section that cannot fit, and why', () => {
    app.route('issues');
    const panel = one('#fit-diagnostics-panel');
    expect(panel.textContent).toMatch(/CS201\.B/);
    expect(panel.textContent).toMatch(/Capacity\/type shortfall/);
  });

  test('the section inspector tells an impossible section apart, and its hash follows the inputs', () => {
    const inspected = review.inspectWorkspaceSection('CS201.B')!;
    expect(inspected.tier).toBe('tier1_individual_impossible');
    expect(inspected.sectionInevitable).toBe(true);
    const hash = review.workspaceInputHash();
    core.data.classrooms[0].capacity += 1;
    expect(review.workspaceInputHash()).not.toBe(hash);
    core.data.classrooms[0].capacity -= 1;
    expect(review.workspaceInputHash()).toBe(hash);
    click('[data-inspect-session="CS201.B"]');
    expect(value('#workspace-inspect-section')).toBe('CS201.B');
    click('[data-compare-fit-ways]');
    expect(all('.ways-comparison-table tbody tr')).toHaveLength(5);
  }, 60_000); // Comparing the ways to fit runs the scheduler several times.

  test('Fit all is offered on the Overview, the timetable and the checks', () => {
    for (const page of ['dashboard', 'timetable', 'issues']) {
      app.route(page);
      expect(document.querySelector('[data-open-fit-all]'), page).not.toBeNull();
    }
  });

  test('Fit all previews the fewest rule changes, applies them, and undoes', () => {
    click('[data-open-fit-all]');
    expect(location.hash).toBe('#planning');
    expect(snapshot()).toBe(before);
    const fit = review.scheduleReview!;
    expect(fit.fitAllMode).toBe(true);
    expect(fit.after.unplacedSessions).toBe(0);
    expect(fit.after.overflowSections).toBe(0);
    expect(fit.constraintChanges!.length).toBeGreaterThan(0);
    expect(all('#schedule-changes .constraint-changes-table tbody tr').length).toBeGreaterThan(0);
    const apply = one<HTMLButtonElement>('[data-apply-schedule-review]');
    expect(apply.disabled).toBe(false);
    apply.click();
    expect(proposal.computeScheduleMetrics().unplacedSessions).toBe(0);
    expect(workspace.validateImport(core.clone(core.data)).courses).toHaveLength(40);
    expect(core.data.standardRules.find((r) => r.name === 'Keep unrelated hard rule')!.enforcement).toBe('Hard');
    click('#undo');
    expect(snapshot()).toBe(before);
  }, 20_000); // runs the whole Fit all search: about 3 s locally, over 5 s on a busy CI runner
});

test('Repair fixes a room clash by changing rooms only, and its scorecard says so', () => {
  const saved = core.clone(core.data);
  core.setData(core.clone(window.EXAMPLE_DATA));
  try {
    // CS201.A and IE311.A in the same room at the same time, with different teachers.
    const cs201 = core.data.courses.find((c) => c.code === 'CS201')!.sections[0];
    const ie311 = core.data.courses.find((c) => c.code === 'IE311')!.sections[0];
    Object.assign(ie311, { day: cs201.day, start: cs201.start, end: cs201.end, classroom: cs201.classroom });
    app.route('planning');
    click('[data-repair-schedule]');
    expect(document.querySelector('#disruption-scorecard')).not.toBeNull();
    const disruption = review.scheduleReview!.disruption!;
    expect(disruption.roomOnlyCount).toBeGreaterThanOrEqual(1);
    expect(disruption.sameDayTimeCount).toBe(0);
    expect(disruption.dayChangeCount).toBe(0);
  } finally {
    review.setScheduleReview(null);
    core.setData(saved);
    core.render();
  }
});
