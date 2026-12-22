import { render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { setLang } from '../i18n.ts';
import type { SemesterSnapshot } from '../core/shared-session.ts';
import { boot } from '../test/boot.ts';
import type { ReviewedRun } from './types.ts';

let RunReview: typeof import('./RunReview.tsx').default;
beforeAll(async () => {
  await boot('small');
  RunReview = (await import('./RunReview.tsx')).default;
});
afterEach(() => setLang('en'));

const snapshot = { role: 'owner', revision: 3, inspectedSection: '' } as SemesterSnapshot;
const run: ReviewedRun = {
  id: '1',
  kind: 'courses',
  revision: 3,
  status: 'ready',
  report: {
    method: 'Bounded time-placement search, followed by fixed-time room optimization. Whole-schedule optimality is unproven.',
    metrics: { sections: 2, placed: 1, unplaced: 1 },
    findings: ['CS 201-A — No eligible room'],
    changes: [{ name: 'Open', part: 1, before: 'Unplaced', after: 'MONDAY 08:40 09:30 FENS G077' }],
    weights: { moved: 10 },
    diagnostics: {
      summary: '1 of 2 sections could not fit under the current constraints.',
      unplacedCount: 1,
      unplacedGroups: [{ course: 'CS 201', type: 'Lecture', unplaced: 1, blockingConstraint: 'Classroom capacity shortfall', details: 'Needs 90 seats (demand 90), largest matching room holds 60.' }],
    },
  },
};

test('a report reads in Turkish, with records keeping their names', () => {
  setLang('tr');
  const { container } = render(<RunReview s={snapshot} run={run} />);
  screen.getByText('CS 201-A — Uygun derslik yok');
  screen.getByText('2 şubeden 1 tanesi mevcut kısıtlarla sığmadı.');
  screen.getByText('Derslik kapasitesi yetersiz');
  screen.getByText('PAZARTESİ 08:40 09:30 FENS G077');
  screen.getByText('Yerleşmedi');
  screen.getByText('Open'); // a section's name, not the word
  screen.getByText('taşıma (moved)');
  expect(container.textContent).not.toMatch(/Bounded|Unplaced|could not|blockingConstraint|courses|ready/);
});

test('a report stays as the solver wrote it in English', () => {
  render(<RunReview s={snapshot} run={run} />);
  screen.getByText('CS 201-A — No eligible room');
  screen.getByText('blockingConstraint');
  screen.getByText('moved');
});
