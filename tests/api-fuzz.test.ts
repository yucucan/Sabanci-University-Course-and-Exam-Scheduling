// Random requests and random sequences of edits against the real endpoints, on a database in memory.
//   npm run test:api                                   the same examples every time
//   FUZZ_EXAMPLES=2000 npx tsx --test tests/api-fuzz.test.ts     a search for new failures
// fast-check shrinks every failure to a minimal one and prints it. Such a request becomes a named
// test in backend-regressions.test.ts; this file only searches.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import fc from 'fast-check';
import { plannerHandler } from '../server/planner';
import { checked, emptyWorkspace } from '../server/workspace-state';
import { migrate } from '../scripts/migrations';
import { site } from '../scripts/site';

const MORE = Number(process.env.FUZZ_EXAMPLES || 0);
const runs = (usual: number) => (MORE ? { numRuns: MORE } : { numRuns: usual, seed: 2026 });
type Row = Record<string, any>;

let db: PGlite, open: http.Server, gated: http.Server, merging: http.Server;
const listen = async (server: http.Server) => (await new Promise<void>((done) => server.listen(0, '127.0.0.1', done)), server);
before(async () => {
  db = new PGlite();
  await migrate(db, (sql) => db.exec(sql));
  open = await listen(site(db as never, 'fuzz-secret', () => {}, 'operator-key'));
  gated = await listen(site(db as never, 'fuzz-secret', () => {}, undefined, true, { appPassword: 'fuzz-password', appSecret: 'x', cookieSecure: false }));
  const planner = plannerHandler(() => db as never, undefined, undefined, false, false, async () => []);
  merging = await listen(http.createServer((req, res) => void planner(req, res)));
});
after(async () => {
  for (const server of [open, gated, merging]) {
    server?.closeAllConnections();
    server?.close();
  }
  await db?.close();
});

function request(server: http.Server, options: http.RequestOptions, body?: string | Buffer) {
  return new Promise<{ status: number; type: string; text: string }>((done, fail) => {
    const req = http.request({ host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, timeout: 8000, agent: false, ...options, headers: { ...options.headers, ...(body !== undefined && { 'content-length': Buffer.byteLength(body) }) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode!, type: String(res.headers['content-type'] || ''), text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', fail);
    });
    req.on('timeout', () => req.destroy(Error('no answer in 8 seconds')));
    req.on('error', fail);
    req.end(body);
  });
}
async function call(server: http.Server, action: unknown, fields: Row = {}) {
  const res = await request(server, { method: 'POST', path: '/api/planner', headers: { 'content-type': 'application/json' } }, JSON.stringify({ action, ...fields }));
  return { code: res.status, value: JSON.parse(res.text) as Row };
}
/** What every endpoint promises for any request: an answer, no server error, and a reason with each refusal. */
function sound(res: { status: number; type: string; text: string }, api: boolean) {
  assert.ok(res.status >= 200 && res.status < 500, `${res.status} ${res.text.slice(0, 300)}`);
  if (!api) return;
  assert.match(res.type, /^application\/json/);
  const value = JSON.parse(res.text);
  if (res.status >= 400) assert.ok(typeof value.error === 'string' && value.error.length > 0, res.text.slice(0, 300));
}

// Values that upset parsers, databases and JavaScript itself.
const odd = fc.oneof(
  fc.constantFrom<unknown>(null, '', ' ', 0, -1, 1.5, 1e21, 2147483648, true, [], {}, [[]], '\0', 'a\0b', '\ud83d', '__proto__', { __proto__: null }, 'null', '1', "'; DROP TABLE x;--", '🧪', 'İ', randomUUID(), 'x'.repeat(5000)),
  fc.string({ unit: 'binary', maxLength: 30 }),
  fc.jsonValue({ maxDepth: 3 }),
);
const ACTIONS = ['login', 'logout', 'session', 'list', 'create', 'join', 'open', 'export', 'history', 'runs', 'run', 'invite', 'rename', 'delete', 'enqueue', 'cancel', 'save', 'undo', 'apply'];

test('any request to any address gets a proper answer', async () => {
  const header = fc.oneof(fc.constantFrom('', 'null', 'x', '%', '127.0.0.1', '::1', 'a, b', 'planner_session=' + 'a'.repeat(64), 'defterdar_app=x.y', '0', '-1'), fc.string({ maxLength: 20 }).map((s) => s.replace(/[^\x20-\x7e]/g, '')));
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.constantFrom('GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'PATCH'),
      fc.oneof(
        fc.constantFrom('/', '/health', '/api/health', '/api/planner', '/api/feedback', '/api/feedback?all=1&before=9223372036854775807', '/login', '/login?next=/%0A', '/logout', '/index.html', '/build/x.js', '/build/..%2f..%2fpackage.json', '/%', '//', '/api/planner?x'),
        fc.string({ maxLength: 12 }).map((s) => '/' + encodeURI(s.replace(/[\ud800-\udfff]/g, ''))),
        fc.string({ maxLength: 12 }).map((s) => '/api/feedback?all=1&before=' + s.replace(/[^\x21-\x7e]/g, '')),
      ),
      fc.dictionary(fc.constantFrom('origin', 'cookie', 'x-forwarded-for', 'idempotency-key', 'sec-fetch-site', 'x-local-operator', 'accept-language'), header, { maxKeys: 3 }),
      fc.constantFrom('application/json', 'application/json; charset=utf-8', 'text/plain', 'application/x-www-form-urlencoded', ''),
      fc.oneof(fc.string({ unit: 'binary', maxLength: 40 }), odd.map((v) => JSON.stringify(v)), fc.record({ kind: fc.constantFrom('bug', 'improvement', 'x'), summary: odd, details: odd }, { requiredKeys: [] }).map((v) => JSON.stringify(v))),
      async (locked, method, path, headers, type, body) => {
        const res = await request(locked ? gated : open, { method, path, headers: { ...headers, ...(type && { 'content-type': type }) } }, body);
        const api = /^\/api\/(planner|feedback)(\?|$)/.test(path) && method !== 'HEAD' && !locked;
        sound(res, api);
        if (locked && res.status === 200) assert.ok(/^\/(health|api\/health|login)(\?|$)/.test(path) || method === 'HEAD', `${method} ${path} is open without the password`);
      },
    ),
    runs(400),
  );
});

function semester() {
  const slot = (h: number) => ({ start: `${String(h).padStart(2, '0')}:40`, end: `${String(h + 1).padStart(2, '0')}:30` });
  const section = (code: string, i: number) => ({
    name: `${code}-${i}`, demand: 10, instructor: 'Şule İnan', classroom: 'R1', day: 'MONDAY', ...slot(8 + i), pattern: '1+1',
    additionalMeetings: [{ day: 'TUESDAY', ...slot(8 + i), classroom: 'R1', fixedTime: false }],
  });
  return {
    ...emptyWorkspace(), campuses: [{ name: 'Main' }], buildings: [{ name: 'B1', campus: 'Main' }], faculties: [{ name: 'F' }],
    departments: [{ name: 'CS', abbreviation: 'CS', faculty: 'F' }], classroomTypes: [{ name: 'Classroom' }],
    classrooms: ['R1', 'R2'].map((code) => ({ code, name: code, capacity: 50, type: 'Classroom', campus: 'Main', building: 'B1', gap: 0 })),
    instructors: [{ name: 'Şule', surname: 'İnan', email: 'sule@example.test', role: 'Instructor', faculty: 'F', department: 'CS', min: 0, max: 8, availability: {} }],
    timeStructure: ['Monday', 'Tuesday', 'Wednesday'].flatMap((day) => [8, 9, 10, 11].map((h) => ({ day, ...slot(h) }))),
    courses: ['ÇĞ 101', '数学 1'].map((code) => ({ code, name: code, department: 'CS', patterns: '1+1', sections: [section(code, 0), section(code, 1)], labs: [], distributions: [] })),
  } as Row;
}

test('any field of a correct planner request can be wrong', async () => {
  const start = { state: checked(semester()) };
  const made = await call(open, 'create', { name: 'Fuzz', operation: randomUUID(), state: start.state });
  assert.equal(made.code, 200, JSON.stringify(made.value));
  const other = (await call(open, 'create', { name: 'Other', operation: randomUUID(), state: start.state })).value.term;
  const term = made.value.term, elsewhere = randomUUID();
  assert.equal((await call(open, 'enqueue', { term: other, kind: 'courses', revision: 1, operation: elsewhere, settings: {} })).code, 200);
  const correct = (action: string): Row => ({
    action, term, name: 'Fuzz', revision: 1, target: 2, operation: randomUUID(), job: elsewhere, kind: 'courses', role: 'editor', invite: 'x', email: `${randomUUID()}@example.test`,
    settings: { seconds: 5, engine: 'team', leaveOut: true, weights: { moved: 1 }, relaxations: { teamLectures: true } }, state: start.state, upload: 'UEsDBA==',
  });
  const known = fc.constantFrom<unknown>(elsewhere, other, 'exams', 'import', 2, { seconds: 0 }, { seconds: 1e9 }, { weights: { moved: 1e999 } }, { weights: [] }, { relaxations: { academicBlocks: ['soft'] } }, { keep: ['fill'] }, { engine: ['team'] });
  await fc.assert(
    fc.asyncProperty(
      fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...ACTIONS) }, { weight: 1, arbitrary: fc.constant('enqueue') }),
      fc.dictionary(fc.constantFrom('term', 'name', 'revision', 'target', 'operation', 'job', 'kind', 'role', 'invite', 'email', 'code', 'settings', 'state', 'upload', 'draft', 'action'), fc.oneof(odd, known), { minKeys: 1, maxKeys: 2 }),
      async (action, wrong) => {
        const b: Row = { ...correct(action), ...(action === 'login' ? {} : { email: undefined }), ...wrong };
        if (b.action === 'delete' && b.term === term) return; // the semester under test stays
        await db.query("UPDATE defterdar.jobs SET status='cancelled' WHERE term=$1", [term]); // the queue stays short
        sound(await request(open, { method: 'POST', path: '/api/planner', headers: { 'content-type': 'application/json' } }, JSON.stringify(b)), true);
      },
    ),
    runs(500),
  );
  assert.deepEqual(checked((await call(open, 'open', { term: other })).value.state), checked((await call(open, 'export', { term: other, revision: 1 })).value));
});

test('a semester with any part replaced is refused with a reason, or stored and opened again unchanged', async () => {
  const base = semester();
  const paths: (string | number)[][] = [];
  (function walk(value: unknown, at: (string | number)[]) {
    if (at.length) paths.push(at);
    if (value && typeof value === 'object') for (const key of Object.keys(value)) walk((value as Row)[key], [...at, Array.isArray(value) ? Number(key) : key]);
  })(base, []);
  await fc.assert(
    fc.asyncProperty(fc.constantFrom(...paths), fc.oneof(odd, fc.constantFrom<unknown>('24:00', '08:40', '2027-02-30', 'SUNDAY', 'R9', 1e9)), async (at, value) => {
      const state = structuredClone(base);
      let spot: Row = state;
      for (const key of at.slice(0, -1)) spot = spot[key];
      spot[at.at(-1)!] = value;
      const res = await call(open, 'create', { name: 'State', operation: randomUUID(), state });
      assert.ok([200, 422].includes(res.code), JSON.stringify(res.value).slice(0, 300));
      if (res.code !== 200) return assert.ok(res.value.error);
      const stored = (await call(open, 'open', { term: res.value.term })).value;
      assert.deepEqual(checked(structuredClone(stored.state)), stored.state, 'what is stored must still be valid');
      const again = await call(open, 'save', { term: res.value.term, revision: 1, operation: randomUUID(), state: stored.state });
      assert.equal(again.code, 200, JSON.stringify(again.value).slice(0, 300));
      assert.deepEqual(again.value.state, stored.state);
      await call(open, 'delete', { term: res.value.term });
    }),
    runs(250),
  );
});

// ---- Several planners at once: nothing is lost, mixed up or changed twice. ----
const SECTIONS = [[0, 0], [0, 1], [1, 0], [1, 1]];
const spotOf = (state: Row, [c, i]: number[]): Row | undefined => state.courses[c].sections.find((s: Row) => s.name.endsWith('-' + i));
/** What the test compares: for each class, its places as one value and its size. */
const view = (state: Row) =>
  Object.fromEntries(SECTIONS.map((at) => {
    const s = spotOf(state, at);
    return [at.join(), s ? { place: [s, ...(s.additionalMeetings || [])].map((m: Row) => [m.day, m.start, m.end, m.classroom].join(' ')).join(' + '), demand: s.demand } : null];
  }));
type Edit = { at: number; what: 'first' | 'second' | 'demand' | 'delete'; to: number };
function edit(state: Row, { at, what, to }: Edit) {
  const s = spotOf(state, SECTIONS[at]);
  if (!s) return;
  const where = { day: ['MONDAY', 'TUESDAY', 'WEDNESDAY'][to % 3], classroom: to % 2 ? 'R1' : 'R2' };
  if (what === 'first') Object.assign(s, where);
  else if (what === 'second') Object.assign(s.additionalMeetings[0], where);
  else if (what === 'demand') s.demand = to;
  else state.courses[SECTIONS[at][0]].sections = state.courses[SECTIONS[at][0]].sections.filter((x: Row) => x !== s);
}
/** The outcome the planners expect: each change kept, or a refusal when two of them decided the same thing differently. */
function combine(base: Row, mine: Row, theirs: Row): Row | 'conflict' {
  const out: Row = {}, same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const key of Object.keys(base)) {
    const [b, m, t] = [base[key], mine[key], theirs[key]];
    if (same(b, m) || same(m, t)) out[key] = t;
    else if (same(b, t)) out[key] = m;
    else if (!b || !m || !t) return 'conflict';
    else {
      out[key] = {};
      for (const f of ['place', 'demand']) {
        if (!same(b[f], m[f]) && !same(b[f], t[f]) && !same(m[f], t[f])) return 'conflict';
        out[key][f] = same(b[f], m[f]) ? t[f] : m[f];
      }
    }
  }
  return out;
}

test('any order of edits, runs, undos and repeated requests keeps every change exactly once', async () => {
  const change = fc.record({ at: fc.nat(3), what: fc.constantFrom<Edit['what']>('first', 'second', 'demand', 'first', 'second', 'demand', 'delete'), to: fc.nat(5) });
  const step = fc.oneof(
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('save' as const), behind: fc.nat(3), edits: fc.array(change, { minLength: 1, maxLength: 2 }) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('apply' as const), behind: fc.nat(3), edits: fc.array(change, { minLength: 1, maxLength: 2 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('undo' as const), behind: fc.nat(3) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('repeat' as const), behind: fc.nat(3) }) },
  );
  const still = (await call(merging, 'create', { name: 'Still', operation: randomUUID(), state: semester() })).value.term;
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 7 }), async (steps) => {
      const term = (await call(merging, 'create', { name: 'T', operation: randomUUID(), state: semester() })).value.term;
      const states = [(await call(merging, 'open', { term })).value.state as Row]; // states[r - 1] is revision r
      const done: { action: string; fields: Row; revision: number }[] = [];
      for (const s of steps) {
        const rev = states.length, now = states[rev - 1];
        const from = Math.max(1, rev - s.behind), operation = randomUUID();
        let expected: Row | 'conflict', action: string, fields: Row;
        if (s.kind === 'repeat') {
          const old = done.at(-1 - s.behind);
          if (!old) continue;
          const again = await call(merging, old.action, old.fields);
          assert.deepEqual([again.code, again.value.revision, again.value.operationRevision], [200, rev, old.revision], 'a repeated request must change nothing');
          assert.deepEqual(again.value.state, now);
          continue;
        }
        if (s.kind === 'undo') {
          if (from < 2) continue;
          [action, fields] = ['undo', { term, target: from, operation }];
          expected = combine(view(states[from - 1]), view(states[from - 2]), view(now));
        } else {
          const mine = structuredClone(states[from - 1]);
          s.edits.forEach((e) => edit(mine, e));
          expected = combine(view(states[from - 1]), view(mine), view(now));
          if (s.kind === 'save') [action, fields] = ['save', { term, revision: from, operation, state: mine }];
          else {
            const job = randomUUID();
            await db.query("INSERT INTO defterdar.jobs(id,term,revision,actor,kind,settings,status,result) SELECT $1,$2,$3,planner,'courses','{}','ready',$4 FROM defterdar.members WHERE term=$2",
              [job, term, from, JSON.stringify({ candidate: mine, metrics: {} })]);
            [action, fields] = ['apply', { term, job, operation }];
          }
        }
        const res = await call(merging, action, fields);
        if (expected === 'conflict') assert.equal(res.code, 409, `${action}: two different decisions about one thing were mixed`);
        else {
          assert.deepEqual([res.code, res.value.revision], [200, rev + 1], JSON.stringify(res.value).slice(0, 200));
          assert.deepEqual(view(res.value.state), expected);
          states.push(res.value.state);
          done.push({ action, fields, revision: rev + 1 });
        }
        const opened = (await call(merging, 'open', { term })).value;
        assert.deepEqual([opened.revision, opened.state], [states.length, states.at(-1)]);
      }
      for (let r = 1; r <= states.length; r++) {
        const { _semester, ...kept } = (await call(merging, 'export', { term, revision: r })).value;
        assert.deepEqual(kept, states[r - 1], 'history must not change');
      }
      assert.equal((await call(merging, 'delete', { term })).code, 200);
      assert.equal((await call(merging, 'open', { term })).code, 404);
      assert.equal((await call(merging, 'open', { term: still })).value.revision, 1, 'another semester was touched');
    }),
    runs(120),
  );
});
