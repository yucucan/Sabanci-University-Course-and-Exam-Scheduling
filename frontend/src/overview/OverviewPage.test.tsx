// The Overview: room-load grid, KPI cards, the first findings, quick actions and the planning cycle.
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';

let app: Awaited<ReturnType<typeof boot>>;
let findings: number;
beforeAll(async () => {
  app = await boot();
  const { loadPresentationExample } = await import('../core/proposal.ts');
  const { scheduleIssues } = await import('../core/staff.ts');
  loadPresentationExample(true);
  findings = scheduleIssues().length;
  app.route('dashboard');
});

test('draws its parts once, with at most five findings and their total', () => {
  const main = app.main;
  expect(main.querySelectorAll('.overview-view-tabs a.is-active')).toHaveLength(1);
  expect(main.querySelectorAll('.hero-mini-load .mini-cell')).toHaveLength(20);
  expect(main.querySelectorAll('.stats a.stat').length).toBeGreaterThanOrEqual(4);
  expect(main.querySelectorAll('.overview-action-grid .overview-action-card')).toHaveLength(4);
  expect(main.querySelectorAll('.planning-workflow .planning-stages li')).toHaveLength(6);
  expect(main.querySelectorAll('.dashboard-columns .issue-card').length).toBeLessThanOrEqual(5);
  expect(main.querySelector('.dashboard-columns .count-badge')!.textContent).toBe(String(findings));
  app.render();
  expect(main.querySelectorAll('.planning-workflow')).toHaveLength(1);
});
