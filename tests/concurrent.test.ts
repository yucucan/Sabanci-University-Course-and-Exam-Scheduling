// Requests that arrive at the same moment. The database in memory (PGlite) runs one transaction after another, so a
// missing lock shows only on a real PostgreSQL: TEST_DATABASE_URL, which CI has.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type net from 'node:net';
import { Pool } from 'pg';
import { migrate } from '../scripts/migrations';
import { site } from '../scripts/site';
import { runNext } from '../scripts/worker';
import { checked, emptyWorkspace } from '../server/workspace-state';

type Row = Record<string, any>;
const address = process.env.TEST_DATABASE_URL, real = address ? {} : { skip: 'needs a PostgreSQL server (TEST_DATABASE_URL)' };
const name = 'concurrent_' + randomUUID().slice(0, 8), python = process.env.PYTHON_BIN;
let admin: Pool, db: Pool, server: http.Server;

before(async () => {
  if (!address) return;
  admin = new Pool({ connectionString: address });
  await admin.query(`CREATE DATABASE ${name}`);
  const own = new URL(address);
  own.pathname = '/' + name;
  db = new Pool({ connectionString: own.href, max: 20 });
  const client = await db.connect();
  await migrate(client as never, (sql: string) => client.query(sql) as never);
  client.release();
  server = site(db as never, 'secret', () => {}, 'operator-key');
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
after(async () => {
  if (!address) return;
  if (python === undefined) delete process.env.PYTHON_BIN;
  else process.env.PYTHON_BIN = python;
  server.closeAllConnections();
  server.close();
  await db.end();
  await admin.query(`DROP DATABASE ${name}`);
  await admin.end();
});

async function call(action: string, fields: Row = {}) {
  const res = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/api/planner`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }),
  });
  return { code: res.status, value: (await res.json()) as Row };
}
const state = checked({
  ...emptyWorkspace(), campuses: [{ name: 'M' }], buildings: [{ name: 'B', campus: 'M' }], classroomTypes: [{ name: 'C' }],
  classrooms: Array.from({ length: 16 }, (_, i) => ({ code: 'R' + i, name: 'R' + i, capacity: 50, type: 'C', campus: 'M', building: 'B', gap: 0 })),
}) as Row;
const semester = async () => (await call('create', { name: 'T', operation: randomUUID(), state })).value.term as string;
const run = (term: string, operation = randomUUID()) => call('enqueue', { term, revision: 1, operation, kind: 'courses', settings: {} });
const codes = (all: { code: number }[]) => all.map((x) => x.code).sort();

test('sixteen people change one semester at the same moment, and every change is kept', real, async () => {
  const term = await semester();
  const edits = state.classrooms.map((_: Row, i: number) => {
    const mine = structuredClone(state);
    mine.classrooms[i].capacity = 100 + i;
    return { term, revision: 1, operation: randomUUID(), state: mine };
  });
  // Each request arrives twice, as after a lost answer.
  assert.deepEqual(codes(await Promise.all([...edits, ...edits].map((e) => call('save', e)))), Array(32).fill(200));
  const now = (await call('open', { term })).value;
  assert.deepEqual(now.state.classrooms.map((r: Row) => r.capacity), Array.from({ length: 16 }, (_, i) => 100 + i));
});

test('one run ID for two semesters at the same moment: one gets it, the other a clear refusal', real, async () => {
  for (let i = 0; i < 12; i++) {
    const id = randomUUID(), [a, b] = await Promise.all([semester(), semester()]);
    assert.deepEqual(codes(await Promise.all([run(a, id), run(b, id)])), [200, 409]);
  }
});

test('twelve runs asked for at once: five wait, and six workers do each of them once', real, async () => {
  await db.query("UPDATE defterdar.jobs SET status='cancelled'");
  const term = await semester(), asked = await Promise.all(Array.from({ length: 12 }, () => run(term)));
  assert.deepEqual(codes(asked), [...Array(5).fill(200), ...Array(7).fill(429)]);
  process.env.PYTHON_BIN = '/bin/false'; // a solver that stops at once
  let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (await runNext(db as never)) done++; }));
  assert.equal(done, 5);
  assert.deepEqual((await db.query('SELECT attempts FROM defterdar.jobs WHERE term=$1', [term])).rows.map((r) => r.attempts), [1, 1, 1, 1, 1]);
});
