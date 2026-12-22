import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { SemesterSnapshot } from '../core/shared-session.ts';
import { boot } from '../test/boot.ts';
import type { Job } from './types.ts';

// The page draws the session's snapshot (src/core/shared.ts); here the test supplies it.
let Page: typeof import('./SemestersPage.tsx').default;
let session: typeof import('../core/shared.ts').sharedSemester;
let snapshot: SemesterSnapshot;
const runs: Job[] = Array.from({ length: 10 }, (_, i) => ({ id: String(i), kind: 'courses', revision: 2, status: i ? 'applied' : 'ready', metrics: { sections: 20, placed: 19 } }));

beforeAll(async () => {
  await boot('small');
  session = (await import('../core/shared.ts')).sharedSemester;
  Page = (await import('./SemestersPage.tsx')).default;
  vi.spyOn(session, 'snapshot').mockImplementation(() => snapshot);
});
beforeEach(() => {
  snapshot = {
    initialized: true, error: '', message: '', user: { email: 'Local planner', local: true }, term: null, savedName: '', role: null, revision: null,
    pending: false, saving: false, busy: false, terms: [{ id: 'a', name: 'Fall test', role: 'owner' }], jobs: [], revisions: [], report: null,
    comparison: null, historicalArchive: null, choosingAccount: false, loginEmail: '', inspectedSection: '', pollNote: '',
  };
});
const open = (more: Partial<SemesterSnapshot> = {}) => Object.assign(snapshot, { term: 'a', savedName: 'Fall test', role: 'owner', revision: 2, ...more });

test('without a semester the page offers the ways into one', () => {
  render(<Page />);
  expect(screen.getByRole('button', { name: 'Open semester' })).toBeTruthy();
  expect(screen.queryByText('Generate a schedule')).toBeNull();
});

test('an open semester comes first, and the ways into another are folded', () => {
  open();
  render(<Page />);
  const other = screen.getByText('Open, create or join another semester').closest('details')!;
  expect(other.open).toBe(false);
  expect(screen.getByRole('heading', { name: 'Fall test' }).compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('the run form shows the fields of the chosen schedule and still sends the others', async () => {
  open();
  render(<Page />);
  const shown = (name: string) => !document.querySelector(`.run-form [name="${name}"]`)!.closest('[hidden]');
  expect([shown('freezeTimes'), shown('avoidTeaching'), shown('rel_examSoftConflicts')]).toEqual([true, false, false]);
  await userEvent.selectOptions(screen.getByLabelText('Schedule'), 'exams');
  expect([shown('freezeTimes'), shown('avoidTeaching'), shown('rel_examSoftConflicts')]).toEqual([false, true, true]);
  const sent = new FormData(document.querySelector<HTMLFormElement>('.run-form')!);
  expect([sent.get('kind'), sent.get('avoidTeaching'), sent.get('capacityMargin')]).toEqual(['exams', 'on', '0']);
});

test('recent runs are listed, and the rest on request', async () => {
  open({ jobs: runs });
  render(<Page />);
  const rows = () => document.querySelectorAll('#semester-jobs tbody tr').length;
  expect(rows()).toBe(8);
  expect(screen.getAllByText('19 / 20')).toHaveLength(8);
  await userEvent.click(screen.getByRole('button', { name: 'Show all 10 runs' }));
  expect(rows()).toBe(10);
});

test('a viewer can review runs but not start, discard or undo one', () => {
  open({ role: 'viewer', jobs: runs, revisions: [{ revision: 2, label: 'Edit', email: 'a@b.c', saved_at: '2026-12-22T10:00:00Z' }] });
  render(<Page />);
  expect(screen.getAllByRole('button', { name: 'Review' })).toHaveLength(8);
  for (const name of ['Generate preview', 'Discard run', 'Undo change']) expect(screen.queryByRole('button', { name })).toBeNull();
});
