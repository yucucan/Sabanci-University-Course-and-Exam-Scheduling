import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import type { Database } from '../server/database';
import { migrate } from '../scripts/migrations';
import { emptyWorkspace } from '../server/workspace-state';
import { site } from '../scripts/site';
import { runNext } from '../scripts/worker';

test('private semesters, concurrent revisions, staged workbook and solver jobs', async () => {
  const external = process.env.TEST_DATABASE_URL
    ? new Pool({ connectionString: process.env.TEST_DATABASE_URL })
    : undefined;
  const embedded = external ? undefined : new PGlite();
  const db: Database = external ?? embedded!;
  if (external) {
    const client = await external.connect();
    try {
      await migrate(client, (sql) => client.query(sql));
    } finally {
      client.release();
    }
  } else await migrate(embedded!, (sql) => embedded!.exec(sql));
  const codes = new Map<string, string>();
  const operatorKey = randomUUID();
  const server = site(db, 'test', (email, code) => codes.set(email, code), operatorKey, true);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/planner';
  async function call(action: string, fields: Record<string, unknown> = {}, cookie = '') {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ action, ...fields }),
    });
    return {
      code: res.status,
      value: await res.json(),
      cookie: res.headers.get('set-cookie')?.split(';')[0] || '',
    };
  }
  async function login(email: string) {
    await call('login', { email });
    const r = await call('login', { email, code: codes.get(email) });
    assert.equal(r.code, 200, JSON.stringify(r.value));
    assert.ok(r.cookie);
    return r.cookie;
  }
  try {
    // A new sign-in code is refused for a minute after each one sent, not only after the first.
    assert.equal((await call('login', { email: 'cooldown@example.edu' })).code, 200);
    assert.equal((await call('login', { email: 'cooldown@example.edu' })).code, 429);
    await db.query("UPDATE defterdar.login_codes SET sent_at=now()-interval '61 seconds', expires=now()+interval '8 minutes' WHERE email='cooldown@example.edu'");
    assert.equal((await call('login', { email: 'cooldown@example.edu' })).code, 200);
    assert.equal((await call('login', { email: 'cooldown@example.edu' })).code, 429);
    for (const [key, expected] of [
      ['invalid', 403],
      [operatorKey, 200],
    ] as const) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-local-operator': key },
        body: JSON.stringify({ action: 'login', email: 'terminal@example.test' }),
      });
      assert.equal(r.status, expected);
      if (expected === 200) assert.match((await r.json()).localCode, /^\d{6}$/);
    }
    assert.equal((await call('session')).value.user, null);
    assert.equal((await call('list')).code, 401);
    const owner = await login('owner@example.test'),
      editor = await login('editor@example.test');
    const state = Object.fromEntries(
      'campuses buildings faculties departments buildingScores classroomTypes courseTypes timeStructure campusTravel buildingTravel campusBuildingTravel instructors classrooms courses standardRules orderRules hardConstraints softConstraints exams examWindows'
        .split(' ')
        .map((k) => [k, []]),
    );
    const create = await call('create', { operation: randomUUID(), name: 'Test term', state }, owner);
    assert.equal(create.code, 200, JSON.stringify(create.value));
    const term = create.value.term;
    const rpc = async (action: string, fields: Record<string, unknown> = {}, cookie = owner) =>
      call(action, { term, ...fields }, cookie);
    assert.equal((await rpc('open', {}, editor)).code, 404);
    const invitation = await rpc('invite', { role: 'editor' });
    assert.equal((await rpc('join', { invite: invitation.value.invite }, editor)).code, 200);
    const base = (await rpc('open')).value;
    const editA = structuredClone(base.state),
      editB = structuredClone(base.state);
    editA.campuses.push({ _id: randomUUID(), name: 'North' });
    editB.campuses.push({ _id: randomUUID(), name: 'South' });
    for (const [i, state] of [editA, editB].entries()) {
      const saved = await rpc('save', { state, revision: 1, operation: randomUUID() }, i ? editor : owner);
      assert.equal(saved.code, 200, JSON.stringify(saved.value));
    }
    const current = (await rpc('open')).value;
    assert.equal(current.state.campuses.length, 2);
    const dirty = structuredClone(current.state);
    dirty.campuses[0].name = 'Edited';
    await rpc('save', { state: dirty, revision: current.revision, operation: randomUUID() });
    dirty.campuses[0].name = 'Conflict';
    assert.equal(
      (await rpc('save', { state: dirty, revision: current.revision, operation: randomUUID() }, editor)).code,
      409,
    );
    const viewer = await login('viewer@example.test');
    const v = await rpc('invite', { role: 'viewer' });
    await rpc('join', { invite: v.value.invite }, viewer);
    assert.equal((await rpc('undo', { target: 2, operation: randomUUID() }, viewer)).code, 403);
    const promotion = await rpc('invite', { role: 'editor' });
    assert.equal((await rpc('join', { invite: promotion.value.invite }, viewer)).code, 200);
    assert.equal((await rpc('open', {}, viewer)).value.role, 'editor');
    async function run(kind: string, settings: Record<string, unknown>, upload?: string) {
      const before = (await rpc('open')).value;
      const operation = randomUUID();
      const params = { kind, revision: before.revision, operation, settings, upload };
      const start = await rpc('enqueue', params);
      assert.equal(start.code, 200, JSON.stringify(start.value));
      assert.equal((await rpc('enqueue', params)).value.id, operation);
      assert.ok(await runNext(db));
      const completed = (await rpc('run', { job: operation })).value;
      assert.equal(
        completed.status,
        'ready',
        JSON.stringify({ error: completed.error, violations: completed.report?.violations?.slice(0, 5) }),
      );
      assert.equal((await rpc('open', {}, editor)).value.revision, before.revision);
      const applied = await rpc('apply', { job: operation, operation: randomUUID() }, editor);
      assert.equal(applied.code, 200, JSON.stringify(applied.value.error));
      console.log(kind, completed.report.metrics, completed.report.roomStage ?? '');
      return completed.report.metrics;
    }
    const before = (await rpc('open')).value;
    const bad = randomUUID();
    await rpc('enqueue', {
      kind: 'import',
      revision: before.revision,
      operation: bad,
      settings: {},
      upload: 'YQ==',
    });
    assert.ok(await runNext(db));
    assert.equal((await rpc('run', { job: bad })).value.status, 'failed');
    assert.equal((await rpc('open')).value.revision, before.revision);
    const stale = randomUUID();
    await rpc('enqueue', { kind: 'exams', revision: before.revision, operation: stale, settings: { avoidTeaching: true } });
    await db.query(
      "UPDATE defterdar.jobs SET status='running',lease=$2,deadline=now()-interval '1 minute',attempts=1 WHERE id=$1",
      [stale, randomUUID()],
    );
    assert.ok(await runNext(db));
    assert.equal((await rpc('run', { job: stale })).value.status, 'ready');
    await rpc('save', { state: before.state, revision: before.revision, operation: randomUUID() });
    // Edited while the run worked: the result still goes in, on top of the edit.
    const edited = (await rpc('open')).value;
    assert.equal(edited.revision, before.revision + 1);
    const merged = await rpc('apply', { job: stale, operation: randomUUID() });
    assert.equal(merged.code, 200, JSON.stringify(merged.value));
    assert.equal(merged.value.revision, before.revision + 2);
    // Whether classes continue during the exams is kept with the accepted plan, not before it.
    assert.equal(edited.state.modelInputs?.rules?.classesDuringExams, undefined);
    assert.equal(merged.value.state.modelInputs.rules.classesDuringExams, true);
    // A result is used once.
    assert.equal((await rpc('apply', { job: stale, operation: randomUUID() })).code, 409);
    const discard = randomUUID();
    await rpc('enqueue', { kind: 'exams', revision: before.revision + 2, operation: discard, settings: {} });
    await rpc('cancel', { job: discard });
    assert.equal(await runNext(db), false);
    const revNow = (await rpc('open')).value.revision;
    assert.equal(
      (
        await rpc('enqueue', {
          kind: 'courses',
          revision: revNow,
          operation: randomUUID(),
          settings: { relaxations: { unknownOption: true } },
        })
      ).code,
      400,
    );
    assert.equal(
      (
        await rpc('enqueue', {
          kind: 'courses',
          revision: revNow,
          operation: randomUUID(),
          settings: { relaxations: { academicBlocks: 'invalid' } },
        })
      ).code,
      400,
    );
    const fitTermCreate = await call(
      'create',
      {
        operation: randomUUID(),
        name: 'Fit relaxation test',
        state: {
          ...state,
          campuses: [{ _id: randomUUID(), name: 'Tuzla' }],
          buildings: [{ _id: randomUUID(), name: 'FENS', campus: 'Tuzla' }],
          faculties: [{ _id: randomUUID(), name: 'Engineering' }],
          departments: [{ _id: randomUUID(), name: 'Computer Science', abbreviation: 'CS', faculty: 'Engineering' }],
          classroomTypes: [{ _id: randomUUID(), name: 'Classroom' }],
          timeStructure: [{ _id: randomUUID(), day: 'Monday', start: '08:40', end: '09:30' }],
          instructors: [
            {
              _id: randomUUID(),
              name: 'Ada',
              surname: 'Lovelace',
              email: 'ada@su.edu',
              faculty: 'Engineering',
              department: 'CS',
              min: 0,
              max: 8,
            },
          ],
          classrooms: [
            {
              _id: randomUUID(),
              code: 'R1',
              name: 'Room 1',
              capacity: 40,
              examCapacity: 20,
              type: 'Classroom',
              campus: 'Tuzla',
              building: 'FENS',
              gap: 0,
            },
          ],
          courses: [
            {
              _id: randomUUID(),
              code: 'CS999',
              name: 'Large Seminar',
              department: 'CS',
              patterns: '1',
              sections: [
                {
                  _id: randomUUID(),
                  name: 'CS999-A',
                  demand: 55,
                  instructor: 'Ada Lovelace',
                  day: '',
                  start: '',
                  end: '',
                  classroom: '',
                },
              ],
              labs: [],
              distributions: [],
            },
          ],
        },
      },
      owner,
    );
    assert.equal(fitTermCreate.code, 200, JSON.stringify(fitTermCreate.value));
    const fitTerm = fitTermCreate.value.term;
    const strictOp = randomUUID();
    await call(
      'enqueue',
      { term: fitTerm, kind: 'courses', revision: 1, operation: strictOp, settings: { seconds: 5 } },
      owner,
    );
    assert.ok(await runNext(db));
    const strictRun = (await call('run', { term: fitTerm, job: strictOp }, owner)).value;
    assert.equal(strictRun.status, 'ready');
    assert.equal(strictRun.report.metrics.unplaced, 1);
    assert.equal(strictRun.report.diagnostics.unplacedCount, 1);
    const fitOp = randomUUID();
    await call(
      'enqueue',
      { term: fitTerm, kind: 'courses', revision: 1, operation: fitOp, settings: { seconds: 5, fitAll: true } },
      owner,
    );
    assert.ok(await runNext(db));
    const fitRun = (await call('run', { term: fitTerm, job: fitOp }, owner)).value;
    assert.equal(fitRun.status, 'ready');
    assert.equal(fitRun.report.metrics.placed, 1);
    assert.equal(fitRun.report.metrics.unplaced, 0);
    assert.ok(fitRun.report.relaxationReport.totalExceptions >= 1);
    assert.equal((await call('open', { term: fitTerm }, owner)).value.revision, 1);
    assert.equal((await call('apply', { term: fitTerm, job: fitOp, operation: randomUUID() }, owner)).code, 200);
    assert.equal((await call('open', { term: fitTerm }, owner)).value.revision, 2);
    const repairOp = randomUUID();
    const repairEnq = await call(
      'enqueue',
      { term: fitTerm, kind: 'courses', revision: 2, operation: repairOp, settings: { seconds: 5, repairMode: true } },
      owner,
    );
    assert.equal(repairEnq.code, 200);
    assert.ok(await runNext(db));
    const repairRun = (await call('run', { term: fitTerm, job: repairOp }, owner)).value;
    assert.equal(repairRun.status, 'ready');
    assert.ok(repairRun.report.disruption);
    // The run gives CS998 the only hour Ada has left; meanwhile CS999 is moved to that hour.
    const latest = (await call('open', { term: fitTerm }, owner)).value;
    const two = structuredClone(latest.state);
    two.timeStructure = ['08:40', '09:40'].map((start, i) => ({ _id: randomUUID(), day: 'Monday', start, end: ['09:30', '10:30'][i] }));
    const placed = { day: 'MONDAY', start: '08:40', end: '09:30', classroom: 'R1' };
    Object.assign(two.courses[0].sections[0], { demand: 20, ...placed });
    two.courses.push({ ...structuredClone(two.courses[0]), _id: randomUUID(), code: 'CS998', name: 'Small Seminar' });
    two.courses[1].sections = [{ ...two.courses[0].sections[0], _id: randomUUID(), name: 'CS998-A', day: '', start: '', end: '', classroom: '' }];
    const ready = await call('save', { term: fitTerm, state: two, revision: latest.revision, operation: randomUUID() }, owner);
    assert.equal(ready.code, 200, JSON.stringify(ready.value));
    const clashOp = randomUUID();
    await call('enqueue', { term: fitTerm, kind: 'courses', revision: ready.value.revision, operation: clashOp, settings: { seconds: 5, keep: 'fill' } }, owner);
    assert.ok(await runNext(db));
    const clashRun = (await call('run', { term: fitTerm, job: clashOp }, owner)).value;
    assert.equal(clashRun.report?.metrics.unplaced, 0, JSON.stringify(clashRun.error));
    const now = (await call('open', { term: fitTerm }, owner)).value;
    Object.assign(now.state.courses[0].sections[0], { start: '09:40', end: '10:30' });
    assert.equal((await call('save', { term: fitTerm, state: now.state, revision: now.revision, operation: randomUUID() }, owner)).code, 200);
    const refused = await call('apply', { term: fitTerm, job: clashOp, operation: randomUUID() }, owner);
    assert.equal(refused.code, 409, JSON.stringify(refused.value));
    assert.match(refused.value.error, /clashes with changes/);
    assert.equal((await call('open', { term: fitTerm }, owner)).value.revision, now.revision + 1);
    if (process.env.WORKBOOK_DIR) {
      for (const [file, count, key] of [
        ['Course', 786, 'sections'],
        ['Exam', 296, 'exams'],
      ] as const) {
        const upload = (
          await readFile(process.env.WORKBOOK_DIR + '/' + file + '_Data_Fall2026.xlsx')
        ).toString('base64');
        const result = await run('import', {}, upload);
        assert.equal(result[key], count);
        const twice = await run('import', {}, upload);
        assert.equal(twice.changed, 0);
      }
    }
    await run('courses', { seconds: Number(process.env.COURSE_SECONDS || 8) });
    await run('exams', { seconds: 10, avoidTeaching: false });
    const solver = await fetch(new URL('/api/solver', url));
    assert.equal(solver.status, 200);
    assert.equal(typeof ((await solver.json()) as { ready: unknown }).ready, 'boolean');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (external) await external.end();
    else await embedded!.close();
  }
});

test('a semester is a draft until it is named, and can be renamed and deleted', async () => {
  const db = new PGlite();
  await migrate(db, (sql) => db.exec(sql));
  const server = site(db, 'test');
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/planner';
  const call = async (action: string, fields: Record<string, unknown> = {}) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields }),
    });
    return { code: res.status, value: (await res.json()) as any };
  };
  const names = async () => (await call('list')).value.terms.map((t: { name: string }) => t.name);
  try {
    const state = emptyWorkspace();
    const create = (name: string, draft: boolean) => call('create', { name, draft, operation: randomUUID(), state });
    const kept = (await create('Fall 2026', false)).value.term;
    const first = (await create('Reading', true)).value.term;
    assert.deepEqual(await names(), ['Fall 2026']);
    // A file read in another tab stays; a draft that nobody came back to makes way for the next.
    const second = (await create('Reading', true)).value.term;
    assert.equal((await call('open', { term: first })).code, 200);
    await db.query("UPDATE defterdar.revisions SET saved_at=now()-interval '2 hours' WHERE term=$1", [first]);
    await call('delete', { term: (await create('Reading', true)).value.term });
    assert.equal((await call('open', { term: first })).code, 404);
    assert.equal((await call('open', { term: second })).code, 200);
    assert.equal((await call('rename', { term: second, name: ' ' })).code, 400);
    assert.equal((await call('rename', { term: second, name: ' Spring 2027 ' })).value.name, 'Spring 2027');
    assert.deepEqual((await names()).sort(), ['Fall 2026', 'Spring 2027']);
    const operation = randomUUID();
    await call('enqueue', { term: kept, kind: 'exams', revision: 1, operation, settings: {} });
    assert.equal((await call('delete', { term: kept })).code, 200);
    assert.deepEqual(await names(), ['Spring 2027']);
    assert.equal((await call('delete', { term: kept })).code, 404);
    assert.equal(await runNext(db), false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  }
});
