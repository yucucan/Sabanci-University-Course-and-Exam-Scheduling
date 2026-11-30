import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import type { Database } from '../server/database';
import { migrate } from '../scripts/migrations';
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
      if (kind === 'courses' && process.env.WORKBOOK_DIR && settings.seconds === 30) {
        const limit = completed.report.placementLimit;
        assert.equal(limit.maximumPlaced, 704);
        assert.equal(completed.report.metrics.placed, limit.maximumPlaced);
        assert.equal(completed.report.metrics.hardViolations, 0);
        assert.deepEqual(limit.evidence.map((row: { minimumUnplaced: number }) => row.minimumUnplaced), [79, 3]);
      }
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
    await rpc('enqueue', { kind: 'exams', revision: before.revision, operation: stale, settings: {} });
    await db.query(
      "UPDATE defterdar.jobs SET status='running',lease=$2,deadline=now()-interval '1 minute',attempts=1 WHERE id=$1",
      [stale, randomUUID()],
    );
    assert.ok(await runNext(db));
    assert.equal((await rpc('run', { job: stale })).value.status, 'ready');
    await rpc('save', { state: before.state, revision: before.revision, operation: randomUUID() });
    assert.equal((await rpc('apply', { job: stale, operation: randomUUID() })).code, 409);
    const discard = randomUUID();
    await rpc('enqueue', { kind: 'exams', revision: before.revision + 1, operation: discard, settings: {} });
    await rpc('cancel', { job: discard });
    assert.equal(await runNext(db), false);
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
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (external) await external.end();
    else await embedded!.close();
  }
});
