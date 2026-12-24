// The semester connection (shared.ts) against a server that answers late, drops a request, or has moved on.
import { fireEvent } from '@testing-library/react';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { boot } from '../test/boot.ts';

type Fields = Record<string, any>;
let calls: Fields[] = [];
let jobs: Fields[] = [];
let drops: Record<string, number> = {}; // how many of the next requests of an action are lost
let gates: Record<string, Promise<void>> = {}; // an action, or the content of a file, that has to wait
let solver: Promise<void>;
let solverAnswers: () => void;
let app: Awaited<ReturnType<typeof boot>>;
let semesters: typeof import('./shared.ts').semesters;
const reply = (value: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => JSON.parse(JSON.stringify(value)) });
const gate = () => {
  let go!: () => void;
  return { closed: new Promise<void>((done) => (go = done)), open: go };
};

beforeAll(async () => {
  ({ closed: solver, open: solverAnswers } = gate());
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    if (url.startsWith('/api/health')) return reply({ mode: 'local' });
    if (url.startsWith('/api/solver')) return solver.then(() => reply({ ready: true, reason: '' }));
    const b = JSON.parse(init.body), action: string = b.action;
    calls.push(b);
    if (drops[action] > 0) { drops[action]--; throw TypeError('network'); }
    await gates[action];
    if (b.upload) await gates[atob(b.upload)];
    const state = window.EXAMPLE_DATA;
    if (action === 'session') return reply({ user: { id: 'u' } });
    if (action === 'list') return reply({ terms: [{ id: 't1', name: 'One' }] });
    if (action === 'open') return reply({ state, revision: 1, name: 'One' });
    if (action === 'runs') return reply({ jobs });
    if (action === 'run') return reply(jobs.find((j) => j.id === b.job) || { id: b.job, status: 'ready', report: {} });
    if (action === 'create') return reply({ term: 'draft1' });
    if (action === 'apply') return reply({ state, revision: 2, operationRevision: 2 });
    return reply({});
  });
  Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 Chrome/140', configurable: true });
  app = await boot('small');
  ({ semesters } = await import('./shared.ts'));
  await vi.waitFor(() => expect(semesters.snapshot().ready).toBe(true));
});
beforeEach(() => { calls = []; jobs = []; drops = {}; gates = {}; });
const running = { id: 'j1', kind: 'courses', status: 'running', revision: 1 };
const until = (check: () => void) => vi.waitFor(check, { timeout: 9000, interval: 50 });

test('Create waits for the answer whether the solver is ready', async () => {
  app.route('timetable');
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
  fireEvent.click(buttons().find((b) => b.textContent === 'Create timetable')!);
  fireEvent.submit(buttons().find((b) => b.textContent === 'Create')!.closest('form')!);
  await new Promise((done) => setTimeout(done, 100));
  expect(calls.filter((c) => c.action === 'enqueue')).toEqual([]);
  solverAnswers();
  await until(() => expect(calls.find((c) => c.action === 'enqueue')?.settings).toMatchObject({ engine: 'team', leaveOut: true, seconds: 600 }));
});

test('a run is followed even when the first request after starting it is lost', async () => {
  jobs = [running];
  drops.runs = 1;
  expect(await semesters.run('courses', { seconds: 60 })).toBe(true);
  await until(() => expect(semesters.snapshot().jobs.map((j) => j.id)).toEqual(['j1']));
}, 20_000);

test('the result of a run arrives although the request for it was lost once', async () => {
  jobs = [running];
  await semesters.stopRun('none');
  jobs = [{ ...running, status: 'ready', report: {}, metrics: {} }];
  drops.run = 1;
  await until(() => expect(semesters.snapshot().results.courses?.id).toBe('j1'));
}, 20_000);

test('reading a file goes on after a lost request', async () => {
  drops.run = 2;
  await semesters.read([new File(['AAA'], 'a.xlsx')], 'update');
  expect(semesters.snapshot().reading?.status).toBe('ready');
  semesters.stopReading();
}, 20_000);

test('the file that is applied is the one on the page, not one cancelled before', async () => {
  const late = gate();
  gates.AAA = late.closed;
  const first = semesters.read([new File(['AAA'], 'a.xlsx')], 'update');
  await until(() => expect(calls.some((c) => c.upload === btoa('AAA'))).toBe(true));
  semesters.stopReading();
  await semesters.read([new File(['BBB'], 'b.xlsx')], 'update');
  late.open();
  await first;
  await semesters.applyUpdate();
  const jobOf = (text: string) => calls.find((c) => c.upload === btoa(text))!.operation;
  expect(calls.find((c) => c.action === 'apply')!.job).toBe(jobOf('BBB'));
  expect(new Set(calls.filter((c) => c.action === 'cancel').map((c) => c.job))).toEqual(new Set([jobOf('AAA')]));
}, 20_000);

test('a new semester cancelled while it is being made is removed', async () => {
  const late = gate();
  gates.create = late.closed;
  const read = semesters.read([new File(['CCC'], 'c.xlsx')], 'new');
  await until(() => expect(calls.some((c) => c.action === 'create')).toBe(true));
  semesters.stopReading();
  late.open();
  await read;
  expect(calls.filter((c) => ['delete', 'enqueue'].includes(c.action)).map((c) => [c.action, c.term])).toEqual([['delete', 'draft1']]);
}, 20_000);
