// What the server does when the solver, a file or a request misbehaves, and when several come at once.
import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../scripts/migrations';
import { site } from '../scripts/site';
import { calculate, runNext } from '../scripts/worker';
import { checked, emptyWorkspace } from '../server/workspace-state';

type Row = Record<string, any>;
let db: PGlite, server: http.Server, folder: string;
const python = process.env.PYTHON_BIN;
const posix = process.platform === 'win32' ? { skip: 'the stand-in solvers are shell scripts' } : {};

before(async () => {
  db = new PGlite();
  await migrate(db, (sql) => db.exec(sql));
  server = site(db as never, 'worker-secret', () => {}, 'operator-key');
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  folder = await mkdtemp(path.join(os.tmpdir(), 'defterdar-worker-'));
});
after(async () => {
  if (python === undefined) delete process.env.PYTHON_BIN;
  else process.env.PYTHON_BIN = python;
  server.closeAllConnections();
  server.close();
  await db.close();
  await rm(folder, { recursive: true });
});

async function post(body: string, headers: Row = { 'content-type': 'application/json' }) {
  const res = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/api/planner`, { method: 'POST', headers, body });
  return { code: res.status, value: (await res.json()) as Row };
}
const call = (action: string, fields: Row = {}) => post(JSON.stringify({ action, ...fields }));
const rooms = (n: number) =>
  checked({
    ...emptyWorkspace(), campuses: [{ name: 'Main' }], buildings: [{ name: 'B1', campus: 'Main' }], classroomTypes: [{ name: 'Classroom' }],
    classrooms: Array.from({ length: n }, (_, i) => ({ code: 'R' + i, name: 'R' + i, capacity: 50, type: 'Classroom', campus: 'Main', building: 'B1', gap: 0 })),
  });
const semester = async (state: unknown = rooms(1)) => (await call('create', { name: 'T', operation: randomUUID(), state })).value.term as string;
const enqueue = async (term: string, fields: Row = {}) =>
  (await call('enqueue', { term, revision: 1, operation: randomUUID(), kind: 'courses', settings: { seconds: 1 }, ...fields })).value.id as string;
const job = async (id: string) => (await db.query('SELECT * FROM defterdar.jobs WHERE id=$1', [id])).rows[0] as Row;
/** A program that takes the place of Python. */
async function solver(script: string) {
  const file = path.join(folder, randomUUID() + '.sh');
  await writeFile(file, '#!/bin/sh\n' + script);
  await chmod(file, 0o755);
  process.env.PYTHON_BIN = file;
}

test('a request that is too large, broken or of another kind is refused and the server goes on', async () => {
  assert.equal((await post('{"action":"list","x":"' + 'x'.repeat(16_000_001) + '"}')).code, 413);
  for (const body of ['', '{', '[]', 'null', '"x"', '{"action":"list"}x', '\u0000']) assert.equal((await post(body)).code, 400, JSON.stringify(body));
  assert.equal((await post('{}', { 'content-type': 'text/plain' })).code, 415);
  assert.equal((await post('{"action":"list"}', { 'content-type': 'application/json', origin: 'https://elsewhere.test' })).code, 403);
  assert.equal((await call('list')).code, 200);
});

test('files that are not a workbook fail with a reason and change nothing', async () => {
  if (python === undefined) delete process.env.PYTHON_BIN;
  else process.env.PYTHON_BIN = python;
  const term = await semester();
  const books = [Buffer.from('not a workbook'), Buffer.from('PK\u0003\u0004 cut short'), Buffer.from('<html></html>'), Buffer.alloc(200_000, 7)];
  for (const book of books) {
    const id = await enqueue(term, { kind: 'import', settings: {}, upload: book.toString('base64') });
    assert.ok(await runNext(db as never));
    const row = await job(id);
    assert.deepEqual([row.status, row.upload, row.lease], ['failed', null, null]);
    assert.ok(row.error.length > 10 && !/Traceback|File "/.test(row.error), row.error);
  }
  assert.equal((await call('enqueue', { term, revision: 1, operation: randomUUID(), kind: 'import', settings: {}, upload: 'A'.repeat(3_000_001) })).code, 400);
  assert.equal((await call('open', { term })).value.revision, 1);
});

test('whatever the solver does wrong, the run fails with a reason and the next one starts', posix, async () => {
  const term = await semester();
  const cases: [string, RegExp][] = [
    ['cat >/dev/null; exit 1', /stopped before it had a result/],
    ['cat >/dev/null; echo "banner" >&2; echo "DEFTERDAR-ERROR: ValueError: no rooms" >&2; exit 1', /^ValueError: no rooms$/],
    ['cat >/dev/null; echo \'{"candidate":\'', /did not arrive whole/],
    ['cat >/dev/null', /did not arrive whole/],
    ['cat >/dev/null; echo "{}"', /./], // no timetable in the answer
    ['cat >/dev/null; echo \'{"candidate":{"courses":7}}\'', /./],
    ['cat >/dev/null; yes 0123456789 | head -c 17000000', /./], // more than the site accepts
    ['kill -9 $$', /stopped before it had a result/],
    ['exit 1', /stopped before it had a result/], // ends before it has read the semester
  ];
  for (const [script, reason] of cases) {
    await solver(script);
    const id = await enqueue(term);
    assert.ok(await runNext(db as never));
    const row = await job(id);
    assert.deepEqual([row.status, row.result, row.lease], ['failed', null, null], script);
    assert.match(row.error, reason, script);
  }
  assert.equal(await runNext(db as never), false);
});

test('a run with broken rules is never offered', posix, async () => {
  const state = rooms(1), term = await semester(state);
  await writeFile(path.join(folder, 'answer.json'), JSON.stringify({ candidate: state, violations: ['Two classes in R0'], metrics: { unplaced: 0 } }));
  await solver(`cat >/dev/null; cat ${path.join(folder, 'answer.json')}`);
  const id = await enqueue(term);
  await runNext(db as never);
  assert.deepEqual([(await job(id)).status, (await call('apply', { term, job: id, operation: randomUUID() })).code], ['failed', 409]);
  assert.equal((await call('open', { term })).value.revision, 1);
});

/** Whether the program is still there two seconds after it was told to stop. */
async function alive(pid: number) {
  for (let i = 0; i < 80; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    await new Promise((done) => setTimeout(done, 25));
  }
  return true;
}
async function started(file: string) {
  for (let i = 0; i < 200; i++) {
    const pid = Number(await readFile(file, 'utf8').catch(() => ''));
    if (pid) return pid;
    await new Promise((done) => setImmediate(() => setTimeout(done, 25)));
  }
  throw Error('the stand-in solver did not start');
}

test('the solver gets the configuration of the university', posix, async () => {
  await solver(`echo "{\\"file\\":\\"$UNIVERSITY_CONFIG\\"}"`);
  process.env.UNIVERSITY_CONFIG = '/elsewhere.json';
  try { assert.deepEqual(await calculate({}, new AbortController().signal), { file: '/elsewhere.json' }); }
  finally { delete process.env.UNIVERSITY_CONFIG; }
});

test('an answer that comes after the run was cancelled is thrown away', posix, async () => {
  const term = await semester(), pidFile = path.join(folder, 'late.pid'), answer = path.join(folder, 'late.json'), go = path.join(folder, 'late.go');
  await writeFile(answer, JSON.stringify({ candidate: rooms(2), metrics: {} }));
  await solver(`cat > /dev/null; echo $$ > ${pidFile}; while [ ! -f ${go} ]; do sleep 0.02; done; cat ${answer}`);
  const id = await enqueue(term), run = runNext(db as never);
  await started(pidFile);
  assert.equal((await call('cancel', { term, job: id })).code, 200);
  await writeFile(go, '');
  await run; // it answers before the next heartbeat could have stopped it
  const row = await job(id);
  assert.deepEqual([row.status, row.result], ['cancelled', null]);
});

test('cancelling a run stops the solver', posix, async () => {
  const term = await semester(), pidFile = path.join(folder, 'cancel.pid');
  await solver(`echo $$ > ${pidFile}; exec sleep 60`);
  const id = await enqueue(term), run = runNext(db as never);
  const pid = await started(pidFile);
  assert.equal((await call('cancel', { term, job: id })).code, 200);
  await run; // the next heartbeat, at most 10 seconds later
  assert.deepEqual([(await job(id)).status, await alive(pid)], ['cancelled', false]);
});

test('a solver that never ends is stopped at the limit', posix, async () => {
  const term = await semester(), pidFile = path.join(folder, 'limit.pid');
  await solver(`echo $$ > ${pidFile}; exec sleep 60`);
  const id = await enqueue(term), real = globalThis.setTimeout;
  let limit: (() => void) | undefined, after = 0;
  mock.method(globalThis, 'setTimeout', ((f: () => void, ms: number, ...rest: unknown[]) => {
    if (ms < 100_000) return real(f, ms, ...rest);
    [limit, after] = [f, ms];
    return real(() => {}, 0);
  }) as typeof setTimeout);
  const run = runNext(db as never), pid = await started(pidFile);
  assert.equal(after, 181_000);
  limit!();
  await run;
  mock.restoreAll();
  const row = await job(id);
  assert.deepEqual([row.status, await alive(pid)], ['failed', false]);
  assert.match(row.error, /longer than its limit/);
});

test('two workers never take the same run', posix, async () => {
  const log = path.join(folder, 'runs.log');
  await solver(`cat | grep -o '"id":"[^"]*"' | head -1 >> ${log}; exit 1`);
  const terms = await Promise.all([1, 2].map(() => semester()));
  const ids = await Promise.all([0, 1, 0, 1, 0, 1].map((t) => enqueue(terms[t])));
  const worker = async () => { while (await runNext(db as never)); };
  await Promise.all([worker(), worker(), worker()]);
  const ran = (await readFile(log, 'utf8')).trim().split('\n').map((line) => line.slice(6, -1));
  assert.deepEqual(ran.sort(), ids.sort());
});

test('changes sent at the same moment are all kept, and a repeated request counts once', async () => {
  const base = rooms(12), term = await semester(base);
  const edits = base.classrooms.map((_: unknown, i: number) => {
    const state = structuredClone(base);
    state.classrooms[i].capacity = 100 + i;
    return { term, revision: 1, operation: randomUUID(), state };
  });
  const answers = await Promise.all([...edits, ...edits].map((e) => call('save', e)));
  assert.deepEqual([...new Set(answers.map((a) => a.code))], [200]);
  const now = (await call('open', { term })).value;
  assert.equal(now.revision, 13);
  assert.deepEqual(now.state.classrooms.map((r: Row) => r.capacity), base.classrooms.map((_: unknown, i: number) => 100 + i));
  const operation = randomUUID();
  const created = await Promise.all(Array.from({ length: 8 }, () => call('create', { name: 'Once', operation, state: base })));
  assert.equal(new Set(created.map((c) => c.value.term)).size, 1);
});
