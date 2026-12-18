// Schedule checks on the presentation scenario, which has hard conflicts and advisories.
import { beforeAll, describe, expect, test } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { boot } from '../test/boot.ts';
import type { Issue } from '../IssueCard.tsx';

let app: Awaited<ReturnType<typeof boot>>;
let issues: Issue[];
beforeAll(async () => {
  app = await boot();
  const { loadPresentationExample } = await import('../core/proposal.ts');
  const { scheduleIssues } = await import('../core/staff.ts');
  loadPresentationExample(true);
  issues = scheduleIssues();
  app.route('issues');
});

const cards = () => [...document.querySelectorAll('#issues-list-body .issue-card')];
const severity = (name: RegExp) => screen.getByRole('button', { name });

describe('Schedule checks', () => {
  test('lists every finding, with the hard conflicts counted on their filter', () => {
    const hard = issues.filter((i) => i.severity === 'error').length;
    expect(issues.length).toBeGreaterThan(hard);
    expect(hard).toBeGreaterThan(0);
    expect(cards()).toHaveLength(issues.length);
    expect(severity(/^Hard conflicts/).textContent).toBe(`Hard conflicts (${hard})`);
    expect(window.__lastIssuesSummary!.len).toBe(issues.length);
  });

  test('the severity filter narrows the list and stays while the page redraws', async () => {
    const hard = issues.filter((i) => i.severity === 'error').length;
    await userEvent.click(severity(/^Hard conflicts/));
    expect(cards()).toHaveLength(hard);
    expect(cards().every((card) => card.classList.contains('error'))).toBe(true);
    expect(severity(/^Hard conflicts/).getAttribute('aria-pressed')).toBe('true');
    app.render();
    expect(cards()).toHaveLength(hard);
    await userEvent.click(severity(/^Advisories/));
    expect(cards()).toHaveLength(issues.length - hard);
  });

  test('the category counts never exceed the findings; leaving the page resets the filter', () => {
    const categoryTotal = [...document.querySelectorAll('[data-check-category] strong')].reduce((n, el) => n + Number(el.textContent), 0);
    expect(categoryTotal).toBeLessThanOrEqual(issues.length);
    app.route('dashboard');
    app.route('issues');
    expect(cards()).toHaveLength(issues.length);
  });
});
