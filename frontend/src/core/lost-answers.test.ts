// A request can reach the server although its answer does not come back. Sending it again must not
// change anything twice, nor be refused.
import { expect, test, vi } from 'vitest';
import { boot } from '../test/boot.ts';

type Fields = Record<string, any>;
const reply = (value: unknown, status = 200) => ({ ok: status === 200, status, json: async () => JSON.parse(JSON.stringify(value)) });
const toast = () => document.querySelector('#toast')!.textContent;

test('a request whose answer was lost is sent again as the same request', async () => {
  let state: any, rev = 1, lose = '', hold: Promise<void> | null = null;
  let jobs: Fields[] = [];
  const done = new Map<string, number>(), calls: Fields[] = [];
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    if (url.startsWith('/api/health')) return reply({ mode: 'local' });
    const b = JSON.parse(init.body), a: string = b.action;
    calls.push(b);
    state ??= window.EXAMPLE_DATA;
    if (a === 'session') return reply({ user: { id: 'u' } });
    if (a === 'list') return reply({ terms: [{ id: 't1', name: 'One' }] });
    if (a === 'open') return reply({ state, revision: rev, name: 'One' });
    if (a === 'runs') return reply({ jobs });
    if (a === 'run') return reply(jobs.find((j) => j.id === b.job));
    if (['save', 'apply', 'enqueue'].includes(a) && !done.has(b.operation)) {
      if (a === 'save' && b.revision !== rev) return reply({ error: 'Another planner changed the workspace. Your draft is available to export.' }, 409);
      if (a === 'apply' && jobs.find((j) => j.id === b.job)?.status !== 'ready') return reply({ error: 'This result is no longer available. Create it again.' }, 409);
      if (a === 'save') state = b.state;
      if (a === 'apply') jobs = jobs.map((j) => ({ ...j, status: 'applied' }));
      if (a === 'enqueue') jobs = [{ id: b.operation, kind: b.kind, status: 'ready', report: {}, metrics: {} }];
      else rev++;
      done.set(b.operation, rev);
      if (hold) await hold;
    }
    if (lose === a) { lose = ''; throw TypeError('network'); }
    return reply({ state, revision: rev, operationRevision: done.get(b.operation), id: b.operation });
  });
  Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 Chrome/140', configurable: true });
  await boot('small');
  const core = await import('./app.ts'), { semesters } = await import('./shared.ts');
  await vi.waitFor(() => expect(semesters.snapshot().ready).toBe(true));

  // Two edits, and the answer to the first save is lost.
  let go!: () => void;
  hold = new Promise((r) => (go = r));
  lose = 'save';
  core.data.courses[0].name = 'first';
  core.persist();
  core.data.courses[0].name = 'second';
  core.persist();
  go();
  await vi.waitFor(() => expect(semesters.snapshot().saveError).not.toBe(''));
  hold = null;
  await semesters.retrySave();
  await vi.waitFor(() => expect(semesters.snapshot().pending).toBe(false));
  expect([semesters.snapshot().saveError, state.courses[0].name, rev]).toEqual(['', 'second', 3]);

  // Starting a run and accepting its result, each with a lost answer.
  lose = 'enqueue';
  expect(await semesters.run('courses', { seconds: 60 })).toBe(false);
  expect(await semesters.run('courses', { seconds: 60 })).toBe(true);
  expect(new Set(calls.filter((c) => c.action === 'enqueue').map((c) => c.operation)).size).toBe(1);
  lose = 'apply';
  expect(await semesters.applyRun('courses')).toBe(false);
  expect([await semesters.applyRun('courses'), semesters.snapshot().revision, rev], toast()!).toEqual([true, 4, 4]);
}, 20_000);
