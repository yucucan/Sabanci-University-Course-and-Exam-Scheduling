// Regression tests for bugs found in the December 2026 review. Each test failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import type { Database } from '../server/database';
import { createAppGate } from '../server/app-gate';
import { transaction } from '../server/transactions';
import { checked, emptyWorkspace, mergeState } from '../server/workspace-state';
import { plannerHandler } from '../server/planner';
import { migrate } from '../scripts/migrations';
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

test('login: another site can neither use up the guesses nor sign anyone out', async () => {
  await withGate(async (port) => {
    const from = (site: string, path: string) =>
      fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', redirect: 'manual', headers: { 'sec-fetch-site': site }, body: new URLSearchParams({ password: 'wrong' }) });
    for (let i = 0; i < 8; i++) assert.equal((await from('cross-site', '/login')).status, 403);
    const out = await from('cross-site', '/logout');
    assert.deepEqual([out.status, out.headers.get('set-cookie')], [403, null]);
    assert.equal((await login(port)).status, 303);
    assert.equal((await from('same-origin', '/logout')).status, 303);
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

const meeting = { _id: 'a', name: 'A-1', demand: 20, day: 'MONDAY', start: '08:40', end: '09:30', classroom: 'R1' };
const withMeeting = (change: Record<string, unknown>) =>
  ({ ...emptyWorkspace(), courses: [{ _id: 'c', code: 'A', sections: [{ ...meeting, ...change }], labs: [] }] }) as never;

test('two moves of one class are never combined into a third place', () => {
  const merge = (mine: Record<string, unknown>, theirs: Record<string, unknown>) =>
    (mergeState(withMeeting({}), withMeeting(mine), withMeeting(theirs)) as never as { courses: { sections: (typeof meeting)[] }[] }).courses[0].sections[0];
  const conflict = { status: 409 };
  assert.throws(() => merge({ day: 'TUESDAY' }, { start: '09:40', end: '10:30' }), conflict);
  assert.throws(() => merge({ day: 'TUESDAY' }, { classroom: 'R2' }), conflict);
  assert.equal(merge({ day: 'TUESDAY' }, { day: 'TUESDAY' }).day, 'TUESDAY');
  const both = merge({ day: 'TUESDAY' }, { demand: 25 });
  assert.deepEqual([both.day, both.demand], ['TUESDAY', 25]);
});

test('login: an address in a header counts only behind a proxy that is known to write it', async () => {
  const attempts = async (trustProxy: boolean, header: (i: number) => string) => {
    const server = site({} as Database, 'fixed-test-secret', undefined, undefined, false, { appPassword: PASSWORD, appSecret: 'x', cookieSecure: false, trustProxy });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as net.AddressInfo;
    const codes: number[] = [];
    for (let i = 0; i < 12; i++)
      codes.push((await fetch(`http://127.0.0.1:${port}/login`, { method: 'POST', redirect: 'manual', headers: { 'x-forwarded-for': header(i) }, body: new URLSearchParams({ password: 'wrong' }) })).status);
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    return codes.filter((c) => c === 429).length > 0;
  };
  assert.equal(await attempts(false, (i) => '10.0.0.' + i), true, 'made-up addresses');
  assert.equal(await attempts(true, (i) => '10.0.0.' + i), false, 'visitors behind a proxy');
  assert.equal(await attempts(true, (i) => `10.0.0.${i}, 203.0.113.7`), true, 'made-up address before the one the proxy adds');
});

test('accepting a run: checked with the settings it ended with, and a check that cannot run says so', async () => {
  const db = new PGlite();
  await migrate(db, (sql) => db.exec(sql));
  let asked: unknown, answer: () => string[] = () => [];
  const handler = plannerHandler(() => db as never, undefined, undefined, false, false, async (input) => ((asked = input.settings), answer()));
  const server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as net.AddressInfo;
  const call = async (action: string, fields: Record<string, unknown>) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/planner`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
    return { code: res.status, value: (await res.json()) as Record<string, any> };
  };
  try {
    const made = await call('create', { name: 'T', operation: randomUUID(), state: emptyWorkspace() });
    assert.equal(made.code, 200, JSON.stringify(made.value));
    const term = made.value.term, job = randomUUID();
    const enqueue = (settings: unknown, operation = job) => call('enqueue', { term, kind: 'courses', revision: 1, operation, settings });
    for (const old of [{ fitAll: true }, { repairMode: true }, { relaxations: { hardRulesToSoft: true } }]) assert.equal((await enqueue({ seconds: 5, ...old }, randomUUID())).code, 400, 'a setting that no longer exists is refused, not ignored');
    // What Create timetable sends (frontend/src/site/run.ts).
    const sent = { seconds: 600, engine: 'team', leaveOut: true, keep: 'fill', capacityMargin: 0, weights: { moved: 10 }, relaxations: { nonLectureStaff: true, teamLectures: true } };
    assert.equal((await enqueue({ ...sent, leaveOut: 'yes' }, randomUUID())).code, 400);
    const site = randomUUID();
    assert.equal((await enqueue(sent, site)).code, 200);
    assert.deepEqual((await db.query<{ settings: unknown }>('SELECT settings FROM defterdar.jobs WHERE id=$1', [site])).rows[0].settings, sent);
    await call('cancel', { term, job: site });
    assert.equal((await enqueue({ seconds: 5 })).code, 200);
    const opened = (await call('open', { term })).value;
    const used = { seconds: 5, relaxations: { allowOverflow: true } };
    const result = { candidate: opened.state, metrics: {}, provenance: { effectiveSettings: used } };
    await db.query("UPDATE defterdar.jobs SET status='ready',result=$2 WHERE id=$1", [job, JSON.stringify(result)]);
    const saved = await call('save', { term, revision: 1, operation: randomUUID(), state: { ...opened.state, campuses: [{ name: 'New' }] } });
    assert.equal(saved.code, 200, JSON.stringify(saved.value));
    answer = () => { throw Error('python is missing'); };
    const failed = await call('apply', { term, job, operation: randomUUID() });
    assert.deepEqual([failed.code, failed.value.error], [503, 'The result could not be checked against your later changes. Try again.']);
    answer = () => [];
    assert.equal((await call('apply', { term, job, operation: randomUUID() })).code, 200);
    assert.deepEqual(asked, used);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await db.close();
  }
});

test('a proctor named for a room that the exam has just left is a conflict, not a hidden name', () => {
  const exam = { _id: 'E1', type: 'Final', course: 'CS101', demand: 60, duration: 120, date: '2027-01-04', start: '09:00', end: '11:00', classroom: 'R1', extraRooms: ['R2'], invigilator: '', roomDetails: [] };
  const withExam = (change: object) => ({ ...emptyWorkspace(), exams: [{ ...exam, ...change }] }) as never;
  const merged = (mine: object, theirs: object) => (mergeState(withExam({}), withExam(mine), withExam(theirs)) as never as { exams: (typeof exam)[] }).exams[0];
  const named = { roomDetails: [{ room: 'R2', staff: 'p@x.invalid' }] };
  assert.throws(() => merged({ extraRooms: [] }, named), /Another planner changed/);
  assert.throws(() => merged(named, { extraRooms: ['R3'] }), /Another planner changed/);
  assert.deepEqual(merged({ extraRooms: ['R2', 'R3'] }, named).roomDetails, named.roomDetails);
});

test('moves of two meetings of one class are never combined either', () => {
  // Found by api-fuzz.test.ts: both saves were accepted and the class met twice at the same hour.
  const second = { _id: 'm', day: 'TUESDAY', start: '08:40', end: '09:30', classroom: 'R1', fixedTime: false };
  const merge = (mine: Record<string, unknown>, theirs: Record<string, unknown>) =>
    (mergeState(withMeeting({ additionalMeetings: [second] }), withMeeting({ additionalMeetings: [second], ...mine }), withMeeting({ additionalMeetings: [second], ...theirs })) as never as { courses: { sections: Record<string, any>[] }[] }).courses[0].sections[0];
  const moved = { additionalMeetings: [{ ...second, day: 'WEDNESDAY' }] };
  assert.throws(() => merge({ day: 'WEDNESDAY' }, moved), { status: 409 });
  assert.equal(merge(moved, { demand: 25 }).additionalMeetings[0].day, 'WEDNESDAY');
  assert.equal(merge({ additionalMeetings: [{ ...second, fixedTime: true }] }, { day: 'MONDAY', start: '09:40', end: '10:30' }).additionalMeetings[0].fixedTime, true, 'a lock is not a move');
});

/** The planner's requests on a database of its own. */
async function withPlanner(work: (call: (action: string, fields: Record<string, unknown>) => Promise<{ code: number; value: Record<string, any> }>, db: PGlite) => Promise<void>) {
  const db = new PGlite();
  await migrate(db, (sql) => db.exec(sql));
  const handler = plannerHandler(() => db as never, undefined, undefined, false);
  const server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as net.AddressInfo;
  try {
    await work(async (action, fields) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/planner`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
      return { code: res.status, value: (await res.json()) as Record<string, any> };
    }, db);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await db.close();
  }
}

test('a course that is called like one of the demonstration gets nothing from it', () => {
  const course = { code: 'EE200', name: 'EE200', department: 'EE', patterns: '', sections: [], labs: [], distributions: [] };
  const state = checked({ ...emptyWorkspace(), faculties: [{ name: 'F' }], departments: [{ name: 'EE', abbreviation: 'EE', faculty: 'F' }], courses: [course] });
  const { _id, ...stored } = state.courses[0] as unknown as Record<string, unknown>;
  assert.deepEqual(Object.entries(stored).filter(([key, value]) => value !== '' && !(key in course)), [['scheduleStatus', 'On']]);
});

test('requests to the planner: every semester that can be stored can be changed, and nothing else is stored', () => withPlanner(async (call) => {
  const code = async (state: unknown) => (await call('create', { name: 'T', operation: randomUUID(), state })).code;
  const padded = (mb: number) => { const state = checked(emptyWorkspace()); state.modelInputs = { note: 'x'.repeat(mb * 1e6) } as never; return state; };
  const { value: { term } } = await call('create', { name: 'Large', operation: randomUUID(), state: padded(6) });
  const { state } = (await call('open', { term })).value;
  const save = async (revision: number, next: unknown) => (await call('save', { term, revision, operation: randomUUID(), state: next })).code;
  assert.equal(await save(1, { ...state, campuses: [{ _id: randomUUID(), name: 'North' }] }), 200);
  assert.equal(await save(2, padded(15.5)), 413);
  assert.equal(await code(padded(15.5)), 413);
  // Nested so deeply that reading it would run out of stack.
  let deep: unknown = 1;
  for (let i = 0; i < 3000; i++) deep = [deep];
  assert.equal(await code({ ...emptyWorkspace(), modelInputs: deep }), 400);
}));

test('requests to the planner: two changes that do not go together, a run of an old revision, and an accepted run', () => withPlanner(async (call, db) => {
  const course = (code: string) => ({ _id: randomUUID(), code, name: code, department: 'A', patterns: '', sections: [], labs: [], distributions: [] });
  const { value: { term } } = await call('create', { name: 'T', operation: randomUUID(), state: checked({ ...emptyWorkspace(), faculties: [{ name: 'F' }], departments: [{ name: 'A', abbreviation: 'A', faculty: 'F' }] }) });
  const { state } = (await call('open', { term })).value;
  const save = () => call('save', { term, revision: 1, operation: randomUUID(), state: { ...state, courses: [course('A 9')] } });
  assert.equal((await save()).code, 200);
  const second = await save();
  assert.deepEqual([second.code, /^Another planner changed/.test(second.value.error)], [409, true]);
  const enqueue = (revision: number, operation = randomUUID()) => call('enqueue', { term, kind: 'courses', revision, operation, settings: { seconds: 5 } });
  assert.equal((await enqueue(1)).code, 409);
  const job = randomUUID();
  assert.equal((await enqueue(2, job)).code, 200);
  await db.query("UPDATE defterdar.jobs SET status='applied' WHERE id=$1", [job]);
  assert.equal((await call('cancel', { term, job })).code, 200);
  assert.equal((await call('run', { term, job })).value.status, 'applied', 'an accepted run cannot be cancelled');
}));

test('requests to the planner: one run ID in two semesters, and the rule an accepted exam plan was made with', () => withPlanner(async (call, db) => {
  const create = async () => (await call('create', { name: 'T', operation: randomUUID(), state: emptyWorkspace() })).value.term;
  const term = await create(), other = await create(), job = randomUUID();
  const settings = { seconds: 5, avoidTeaching: true, weights: { back_to_back: 3, empty_seats: 0.01, crowding: 1 } };
  assert.equal((await call('enqueue', { term, kind: 'exams', revision: 1, operation: job, settings })).code, 200);
  assert.equal((await call('enqueue', { term: other, kind: 'exams', revision: 1, operation: job, settings })).code, 409);
  const { state } = (await call('open', { term })).value;
  // "Relax the rules step by step" let exams overlap classes, so the plan does not keep that rule.
  const result = { candidate: state, metrics: {}, provenance: { effectiveSettings: { ...settings, avoidTeaching: false } } };
  await db.query("UPDATE defterdar.jobs SET status='ready',result=$2 WHERE id=$1", [job, JSON.stringify(result)]);
  const applied = await call('apply', { term, job, operation: randomUUID() });
  assert.deepEqual([applied.code, applied.value.state.modelInputs?.rules], [200, undefined]);
}));
