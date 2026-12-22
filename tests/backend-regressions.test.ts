// Regression tests for bugs found in the December 2026 review. Each test failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { Database } from '../server/database';
import { createAppGate } from '../server/app-gate';
import { transaction } from '../server/transactions';
import { checked, emptyWorkspace } from '../server/workspace-state';
import { site } from '../scripts/site';
import { runNext } from '../scripts/worker';

const PASSWORD = 'test-only-password-12345';

async function withGate<T>(work: (port: number) => Promise<T>, password = PASSWORD) {
  const gate = createAppGate({ password, secret: 'fixed-test-secret', cookieSecure: false });
  let crash: unknown;
  const server = http.createServer(async (req, res) => {
    const [pathname, query = ''] = (req.url || '/').split('?');
    try {
      if (!(await gate(req, res, pathname, query))) res.writeHead(200).end('inside');
    } catch (error) {
      crash = error; // site() would lose the whole process here
      res.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const value = await work((server.address() as net.AddressInfo).port);
    assert.equal(crash, undefined);
    return value;
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const login = (port: number, next = '', password = PASSWORD) =>
  fetch(`http://127.0.0.1:${port}/login${next && '?next=' + next}`, {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({ password }),
  });

test('login: no "next" value can crash the server or leave the site', async () => {
  await withGate(async (port) => {
    const evil = ['/%0A', '/%C4%9F', '/%5Cevil.example', '/%09/evil.example', '//evil.example', '/a/..//evil.example', '/.//evil.example', 'https://evil.example', '/%'];
    for (const next of evil) {
      const res = await login(port, next);
      assert.equal(res.status, 303, next);
      const target = new URL(res.headers.get('location')!, `http://127.0.0.1:${port}`);
      assert.equal(target.hostname, '127.0.0.1', `${next} -> ${res.headers.get('location')}`);
    }
    assert.equal((await login(port, encodeURIComponent('/reports?a=1&b=2'))).headers.get('location'), '/reports?a=1&b=2');
    assert.equal((await login(port, encodeURIComponent('/#semesters'))).headers.get('location'), '/#semesters');
  });
});

test('login: guesses whose body arrives late still count towards the attempt limit', async () => {
  await withGate(async (port) => {
    const guesses = Array.from({ length: 30 }, () => {
      const body = new URLSearchParams({ password: 'wrong' }).toString();
      let status!: (code: number) => void;
      const done = new Promise<number>((resolve) => (status = resolve));
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: '/login', headers: { 'content-length': body.length } },
        (res) => (res.resume(), status(res.statusCode || 0)),
      );
      req.flushHeaders();
      return { send: () => req.end(body), done };
    });
    await new Promise((resolve) => setTimeout(resolve, 200)); // every request is past the first check
    guesses.forEach((g) => g.send());
    const codes = await Promise.all(guesses.map((g) => g.done));
    assert.equal(codes.filter((c) => c === 401).length, 5);
    assert.equal(codes.filter((c) => c === 429).length, 25);
  });
});

test('login: changing the password ends earlier sessions', async () => {
  const cookie = await withGate(async (port) => (await login(port)).headers.get('set-cookie')!.split(';')[0]);
  const visit = (port: number) => fetch(`http://127.0.0.1:${port}/`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(await withGate(async (port) => (await visit(port)).status), 200);
  assert.equal(await withGate(async (port) => (await visit(port)).status, 'another-test-password'), 302);
});

test('a database connection lost inside a transaction rejects the request only', async () => {
  // Fake PostgreSQL server: accepts the sign-in and BEGIN, then drops the connection.
  const message = (type: string, body: Buffer) => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const ready = message('Z', Buffer.from('I'));
  const fake = net.createServer((socket) => {
    let started = false;
    socket.on('error', () => {});
    socket.on('data', (data) => {
      if (!started) {
        started = true;
        socket.write(Buffer.concat([message('R', Buffer.alloc(4)), ready]));
      } else if (data.includes('BEGIN')) socket.write(Buffer.concat([message('C', Buffer.from('BEGIN\0')), ready]));
      else socket.destroy();
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const pool = new Pool({ connectionString: `postgres://u:p@127.0.0.1:${(fake.address() as net.AddressInfo).port}/d` });
  pool.on('error', () => {});
  const lost: unknown[] = [];
  const onLost = (error: unknown) => lost.push(error);
  process.on('uncaughtException', onLost);
  try {
    await assert.rejects(transaction(pool as unknown as Database, (client) => client.query('SELECT 1')));
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(lost, []);
  } finally {
    process.off('uncaughtException', onLost);
    await pool.end();
    await new Promise<void>((resolve) => fake.close(() => resolve()));
  }
});

test('stopping while a job is being claimed hands it back at once', async () => {
  const stop = new AbortController();
  const statements: string[] = [];
  const db = {
    async query(sql: string) {
      statements.push(sql);
      if (sql.includes('RETURNING j.id')) {
        stop.abort(); // Ctrl+C arrives before the worker can listen for it
        return { rows: [{ id: randomUUID(), term: randomUUID(), revision: 1, kind: 'courses', settings: { seconds: 5 } }] };
      }
      return { rows: sql.startsWith('SELECT state') ? [{ state: {} }] : [] };
    },
  } as unknown as Database;
  // A stand-in solver: Node cannot open prototype/run_job.py here, so only the hand-back counts.
  const python = process.env.PYTHON_BIN;
  const folder = await mkdtemp(path.join(os.tmpdir(), 'defterdar-stop-'));
  process.env.PYTHON_BIN = process.execPath;
  try {
    await runNext(db, stop.signal);
  } finally {
    if (python === undefined) delete process.env.PYTHON_BIN;
    else process.env.PYTHON_BIN = python;
    await rm(folder, { recursive: true });
  }
  assert.ok(!statements.some((sql) => sql.startsWith('SELECT state')), 'the solver was started after the stop');
  assert.ok(statements.at(-1)!.includes("status='queued'"), statements.at(-1));
});

function semester() {
  const state = emptyWorkspace() as Record<string, any>;
  state.campuses = [{ name: 'Main' }];
  state.buildings = [{ name: 'B1', campus: 'Main' }];
  state.faculties = [{ name: 'F' }];
  state.departments = [{ name: 'CS', abbreviation: 'CS', faculty: 'F' }];
  state.classroomTypes = [{ name: 'Classroom' }];
  state.instructors = [{ name: 'Ada', surname: 'Tester', email: 'ada@example.test', role: 'Instructor', faculty: 'F', department: 'CS', min: 0, max: 8, availability: {} }];
  const section: Record<string, any> = { name: 'CS 101-0', demand: 20, instructor: 'Ada Tester', classroom: '', day: '', start: '', end: '', pattern: '2+1' };
  const course: Record<string, any> = { code: 'CS 101', name: 'Intro', department: 'CS', patterns: '2+1', sections: [section], labs: [], distributions: [] };
  state.courses = [course];
  return { state, course, section };
}

test('a semester the solver would crash on, or PostgreSQL cannot store, is refused with a reason', () => {
  assert.equal(checked(semester().state).courses.length, 1);
  const cases: [string, (s: ReturnType<typeof semester>) => void][] = [
    ['text blocks', (s) => (s.section.blocks = '2')],
    ['negative blocks', (s) => (s.section.blocks = -1)],
    ['year zero', (s) => Object.assign(s.section, { fromDate: '0000-01-01', toDate: '2026-12-01' })],
    ['numeric equipment', (s) => (s.section.equipment = 5)],
    ['empty table rows', (s) => (s.state.modelInputs = { course: { tables: { academic_blocks: [{}] } } })],
    ['NUL character', (s) => (s.state.campuses[0].name = s.state.buildings[0].campus = 'Ma\0in')],
    ['broken emoji', (s) => (s.state.campuses[0].name = s.state.buildings[0].campus = 'Ma\ud83din')],
  ];
  for (const [what, change] of cases) {
    const s = semester();
    change(s);
    assert.throws(() => checked(s.state), { status: 422 }, what);
  }
});

test('an error in one request answers 500 and leaves the site running', async () => {
  let broken = true;
  const options = {
    get allowedHost(): string {
      if (broken) throw Error('unexpected');
      return 'example.test';
    },
  };
  const server = site({} as Database, 'fixed-test-secret', undefined, undefined, false, options);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as net.AddressInfo;
  const get = () =>
    new Promise<number>((done, fail) => {
      http.get({ port, host: '127.0.0.1', path: '/api/health', headers: { host: 'example.test' }, timeout: 3000 }, (res) => done(res.resume().statusCode!))
        .on('timeout', function (this: http.ClientRequest) { this.destroy(Error('no answer')); })
        .on('error', fail);
    });
  try {
    assert.equal(await get(), 500);
    broken = false;
    assert.equal(await get(), 200);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
