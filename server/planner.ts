import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Database } from './database';
import { randomUUID } from 'node:crypto';
import { authenticate, getLocalPlanner, signIn, sessionKey, digest, token, Problem } from './planner-auth';
import { checked, mergeState, storable } from './workspace-state';
import { transaction } from './transactions';

// A semester of 3,600 sections has 5.4 MB.
const LARGEST_SEMESTER = 15_000_000, LARGEST_REQUEST = 16_000_000;
/** The website sends the whole semester with every change: one that is stored has to fit in a request. */
function storedText(state: unknown): string {
  const text = JSON.stringify(state);
  if (Buffer.byteLength(text) > LARGEST_SEMESTER)
    throw new Problem(413, `This semester is too large to be changed later (more than ${LARGEST_SEMESTER / 1e6} MB). Split it into two.`);
  return text;
}

type Body = Record<string, any>;
const uuid = (value: unknown) =>
  typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
// Revision numbers are PostgreSQL integers: anything else is a bad request, not a server error.
const revisionNumber = (value: unknown, min = 1) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= 2147483647;
// Read-only actions do not lock the semester row, so polling never waits behind a save.
const READ_ONLY = new Set(['open', 'export', 'history', 'runs', 'run']);
function originHost(origin: string) {
  try {
    return new URL(origin).host;
  } catch {
    return null; // "null" or a malformed Origin is never same-origin
  }
}
async function body(req: IncomingMessage & { body?: unknown }): Promise<Body> {
  if (req.method !== 'POST') throw new Problem(405, 'Use POST.');
  if (
    req.headers['sec-fetch-site'] === 'cross-site' ||
    (req.headers.origin && originHost(req.headers.origin) !== req.headers.host)
  )
    throw new Problem(403, 'Cross-origin operation denied.');
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new Problem(415, 'Expected JSON.');
  let value = req.body;
  if (value === undefined) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > LARGEST_REQUEST) throw new Problem(413, `Request exceeds ${LARGEST_REQUEST / 1e6} MB.`);
      chunks.push(chunk);
    }
    value = Buffer.concat(chunks).toString('utf8');
  }
  try {
    if (typeof value === 'string') value = JSON.parse(value);
  } catch {
    throw new Problem(400, 'Invalid JSON.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Problem(400, 'Expected an object.');
  // A semester is about ten levels deep. Reading thousands of them would run out of stack.
  let level: unknown[] = [value];
  for (let depth = 0; level.length; depth++) {
    if (depth > 60) throw new Problem(400, 'The request is nested too deeply.');
    level = level.flatMap((v) => Object.values(v as object).filter((x) => x && typeof x === 'object'));
  }
  return value;
}
type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };
/** Deletes a semester with its history, runs and invitations. */
async function remove(client: Client, term: string) {
  for (const table of ['jobs', 'invitations', 'revisions', 'members'])
    await client.query(`DELETE FROM defterdar.${table} WHERE term=$1`, [term]);
  await client.query('DELETE FROM defterdar.terms WHERE id=$1', [term]);
}
export function plannerHandler(
  connect: () => Database,
  deliver?: (email: string, code: string) => void,
  operatorKey?: string,
  requireSignIn = true,
  cookieSecure = false,
  /** The rules a merged result breaks that the semester did not break before. */
  newConflicts?: (input: { kind: string; state: unknown; current: unknown; settings: unknown }) => Promise<string[]>,
) {
  let localPlanner: Awaited<ReturnType<typeof getLocalPlanner>> | undefined;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'private, no-store',
        vary: 'Cookie',
        'x-content-type-options': 'nosniff',
      });
      res.end(JSON.stringify(data));
    };
    try {
      const b = await body(req),
        db = connect();
      if (b.action === 'login') {
        if (req.headers['x-local-operator'] !== undefined) {
          if (!operatorKey || req.headers['x-local-operator'] !== operatorKey || b.code !== undefined)
            throw new Problem(403, 'Local operator credential required.');
          let localCode = '';
          await signIn(
            db,
            res,
            b.email,
            undefined,
            (_, code) => {
              localCode = code;
            },
            true,
            cookieSecure,
          );
          return send(200, { localCode });
        }
        return send(200, await signIn(db, res, b.email, b.code, deliver, false, cookieSecure));
      }
      if (b.action === 'logout') {
        await db.query('DELETE FROM defterdar.sessions WHERE digest=$1', [sessionKey(req)]);
        res.setHeader(
          'set-cookie',
          'planner_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' + (cookieSecure ? '; Secure' : ''),
        );
        return send(200, {});
      }
      let user = req.headers.cookie ? await authenticate(db, req) : undefined;
      if (!user && !requireSignIn) {
        localPlanner ??= await getLocalPlanner(db);
        user = localPlanner;
      }
      if (b.action === 'session') return send(200, { user: user || null, delivery: 'terminal' });
      if (!user) throw new Problem(401, 'Sign in to open a shared semester.');
      if (b.action === 'list')
        return send(200, {
          terms: (
            await db.query(
              `SELECT t.*,m.role,jsonb_array_length(r.state->'courses') AS courses
              FROM defterdar.terms t JOIN defterdar.members m ON m.term=t.id
              JOIN defterdar.revisions r ON r.term=t.id AND r.revision=t.revision
              WHERE planner=$1 AND NOT t.draft ORDER BY t.created_at DESC,t.name,t.id`,
              [user.id],
            )
          ).rows,
        });
      const output = await transaction(db, async (client) => {
        const one = async (sql: string, params: unknown[]) =>
          (await client.query(sql, params)).rows[0] as Body | undefined;
        if (b.action === 'create') {
          if (!uuid(b.operation) || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 120 || !storable(b.name))
            throw new Problem(400, 'Enter a semester name and operation ID.');
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [
            user.id,
            b.operation,
          ]);
          const prior = await one(
            'SELECT term FROM defterdar.revisions WHERE actor=$1 AND operation=$2 AND revision=1',
            [user.id, b.operation],
          );
          if (prior) return { term: prior.term };
          const state = checked(b.state),
            id = randomUUID();
          const draft = b.draft === true;
          if (draft) {
            // A draft that nobody came back to for an hour makes way; another tab may still be reading a newer one.
            const old = await client.query(
              "SELECT t.id FROM defterdar.terms t JOIN defterdar.members m ON m.term=t.id WHERE t.draft AND m.planner=$1 AND m.role='owner' AND NOT EXISTS (SELECT 1 FROM defterdar.revisions r WHERE r.term=t.id AND r.saved_at>now()-interval '1 hour')",
              [user.id],
            );
            for (const row of old.rows) await remove(client, String(row.id));
          }
          await client.query('INSERT INTO defterdar.terms(id,name,draft) VALUES($1,$2,$3)', [id, b.name.trim(), draft]);
          await client.query("INSERT INTO defterdar.members VALUES($1,$2,'owner')", [id, user.id]);
          await client.query(
            "INSERT INTO defterdar.revisions(term,revision,operation,actor,label,state) VALUES($1,1,$2,$3,'Created semester',$4)",
            [id, b.operation, user.id, storedText(state)],
          );
          return { term: id };
        }
        if (b.action === 'join') {
          const invite = await one(
            'DELETE FROM defterdar.invitations WHERE digest=$1 AND expires>now() RETURNING term,role',
            [digest(String(b.invite))],
          );
          if (!invite) throw new Problem(404, 'Invitation expired or already used.');
          await client.query(
            `INSERT INTO defterdar.members AS m VALUES($1,$2,$3)
            ON CONFLICT(term,planner) DO UPDATE SET role=CASE WHEN m.role='viewer' THEN excluded.role ELSE m.role END`,
            [invite.term, user.id, invite.role],
          );
          return { term: invite.term };
        }
        if (!uuid(b.term)) throw new Problem(400, 'Choose a semester.');
        const term = await one(
          'SELECT t.*,m.role FROM defterdar.terms t JOIN defterdar.members m ON m.term=t.id WHERE t.id=$1 AND m.planner=$2' +
            (READ_ONLY.has(b.action) ? '' : ' FOR UPDATE OF t'),
          [b.term, user.id],
        );
        if (!term) throw new Problem(404, 'Semester unavailable.');
        const rev = term.revision,
          param = [b.term, rev];
        const snapshot = async (n: number) =>
          (await one('SELECT state FROM defterdar.revisions WHERE term=$1 AND revision=$2', [b.term, n]))
            ?.state;
        if (b.action === 'open') return { ...term, state: await snapshot(rev) };
        if (b.action === 'export') {
          if (!revisionNumber(b.revision) || b.revision > rev)
            throw new Problem(404, 'Revision unavailable.');
          return {
            ...(await snapshot(b.revision)),
            _semester: {
              name: term.name,
              revision: b.revision,
              schemaVersion: 1,
            },
          };
        }
        if (b.action === 'history')
          return {
            history: (
              await client.query(
                'SELECT r.revision,r.label,r.saved_at,p.email FROM defterdar.revisions r JOIN defterdar.planners p ON p.id=r.actor WHERE r.term=$1 ORDER BY revision DESC LIMIT 100',
                [b.term],
              )
            ).rows,
          };
        if (b.action === 'runs')
          return {
            jobs: (
              await client.query(
                "SELECT id,kind,revision,settings,status,created_at,error,applied_revision,result->'metrics' AS metrics FROM defterdar.jobs WHERE term=$1 ORDER BY created_at DESC LIMIT 100",
                [b.term],
              )
            ).rows,
          };
        if (b.action === 'run') {
          if (!uuid(b.job)) throw new Problem(400, 'Missing job ID.');
          const job = await one(
            "SELECT id,kind,revision,status,settings,error,result-'candidate' AS report FROM defterdar.jobs WHERE term=$1 AND id=$2",
            [b.term, b.job],
          );
          if (!job) throw new Problem(404, 'Run unavailable.');
          return job;
        }
        if (term.role === 'viewer') throw new Problem(403, 'Editing requires an editor invitation.');
        if (b.action === 'invite') {
          if (term.role !== 'owner' || !['editor', 'viewer'].includes(b.role))
            throw new Problem(403, 'Only owners can invite members.');
          const secret = token();
          await client.query("INSERT INTO defterdar.invitations VALUES($1,$2,$3,now()+interval '7 days')", [
            digest(secret),
            b.term,
            b.role,
          ]);
          return { invite: secret };
        }
        if (b.action === 'rename') {
          // Naming a draft is what creates the semester.
          if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 120 || !storable(b.name))
            throw new Problem(400, 'Enter a semester name.');
          await client.query('UPDATE defterdar.terms SET name=$2,draft=false WHERE id=$1', [b.term, b.name.trim()]);
          return { name: b.name.trim() };
        }
        if (b.action === 'delete') {
          if (term.role !== 'owner') throw new Problem(403, 'Only the owner can delete a semester.');
          await remove(client, b.term);
          return {};
        }
        if (b.action === 'enqueue') {
          if (
            !uuid(b.operation) ||
            !['courses', 'exams', 'import'].includes(b.kind) ||
            !b.settings ||
            typeof b.settings !== 'object' ||
            JSON.stringify(b.settings).length > 8192
          )
            throw new Problem(400, 'Invalid run parameters.');
          const existing = await one('SELECT id,term FROM defterdar.jobs WHERE id=$1', [b.operation]);
          if (existing?.term === b.term.toLowerCase()) return { id: existing!.id };
          if (existing) throw new Problem(409, 'This run ID is already in use. Start the run again.');
          if (b.revision !== rev) throw new Problem(409, 'Refresh the semester before starting a run.');
          if (
            Array.isArray(b.settings) ||
            Object.keys(b.settings).some(
              (k) =>
                ![
                  'seconds',
                  'capacityMargin',
                  'weights',
                  'freezeTimes',
                  'avoidTeaching',
                  'reschedule',
                  'relaxations',
                  'engine',
                  'leaveOut',
                  'keep',
                  'examType',
                ].includes(k),
            ) ||
            (b.settings.keep !== undefined && !(b.kind === 'courses' && ['fill', 'fix'].includes(b.settings.keep))) ||
            (b.settings.examType !== undefined && !(b.kind === 'exams' && ['Final', 'Midterm'].includes(b.settings.examType))) ||
            (b.settings.engine !== undefined && !(b.kind === 'courses' && ['builtin', 'team'].includes(b.settings.engine))) ||
            ['freezeTimes', 'avoidTeaching', 'reschedule', 'leaveOut'].some(
              (k) => b.settings[k] !== undefined && typeof b.settings[k] !== 'boolean',
            )
          )
            throw new Problem(400, 'Unknown or invalid scenario setting.');
          if (b.settings.relaxations !== undefined) {
            const r = b.settings.relaxations;
            const boolKeys = [
              'nonLectureStaff',
              'teamLectures',
              'sameDayParts',
              'allowOverflow',
              'ignoreUnavailability',
            ];
            if (
              !r ||
              typeof r !== 'object' ||
              Array.isArray(r) ||
              Object.entries(r).some(
                ([k, v]) =>
                  k === 'academicBlocks'
                    ? !['strict', 'lectures_single', 'soft'].includes(v as string)
                    : !boolKeys.includes(k) || typeof v !== 'boolean',
              )
            )
              throw new Problem(400, 'Unknown or invalid constraint relaxation setting.');
          }
          if (b.kind !== 'import') {
            const s = b.settings,
              valid =
                b.kind === 'courses'
                  ? [
                      'unplaced',
                      'moved',
                      'room_change',
                      'morning_rec',
                      'instructor_pref',
                      'empty_seats',
                      'room_request',
                      'accessibility',
                      'preferred_calendar',
                      'soft_rule',
                      // Team model (model/comet_sighted.py) weights
                      'faculty_hour',
                      'order',
                      'samecode',
                      'spread_lec',
                      'spread_other',
                    ]
                  : ['unplaced', 'same_day', 'next_day', 'back_to_back', 'grading', 'room', 'empty_seats', 'crowding', 'wrong_type', 'same_week', 'week_load', 'missed_class'];
            const maxSeconds = s.engine === 'team' ? 900 : 120;
            if (
              (s.seconds !== undefined &&
                (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > maxSeconds)) ||
              (s.capacityMargin !== undefined &&
                (!Number.isFinite(s.capacityMargin) || s.capacityMargin < 0 || s.capacityMargin > 100))
            )
              throw new Problem(
                400,
                `Use 1–${maxSeconds} seconds and a seat margin of 0–100 percent.`,
              );
            if (
              s.weights !== undefined &&
              (!s.weights ||
                typeof s.weights !== 'object' ||
                Array.isArray(s.weights) ||
                Object.entries(s.weights).some(
                  ([k, v]) => !valid.includes(k) || typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e6,
                ))
            )
              throw new Problem(400, 'Choose supported numeric weights from 0 to 1,000,000 for this schedule.');
          }
          if (
            b.kind === 'import' &&
            (typeof b.upload !== 'string' ||
              b.upload.length > 3000000 ||
              !/^[A-Za-z0-9+/]+=*$/.test(b.upload))
          )
            throw new Problem(400, 'Choose an Excel workbook up to 2 MB.');
          const active = await one(
            "SELECT count(*)::int AS n FROM defterdar.jobs WHERE term=$1 AND status IN ('queued','running')",
            [b.term],
          );
          if (active!.n >= 5) throw new Problem(429, 'Five runs are already queued.');
          const made = await client.query(
            'INSERT INTO defterdar.jobs(id,term,revision,actor,kind,settings,upload) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id',
            [
              b.operation,
              ...param,
              user.id,
              b.kind,
              JSON.stringify(b.settings),
              b.kind === 'import' ? b.upload : null,
            ],
          );
          // The same ID sent for another semester at the same moment: the check above did not see it yet.
          if (!made.rows.length) throw new Problem(409, 'This run ID is already in use. Start the run again.');
          return { id: b.operation };
        }
        if (b.action === 'cancel') {
          if (!uuid(b.job)) throw new Problem(400, 'Missing job ID.');
          await client.query(
            "UPDATE defterdar.jobs SET status='cancelled',lease=NULL,upload=NULL WHERE term=$1 AND id=$2 AND status IN ('queued','running','ready')",
            [b.term, b.job],
          );
          return {};
        }
        if (!uuid(b.operation)) throw new Problem(400, 'Missing operation ID.');
        const saved = await one('SELECT revision FROM defterdar.revisions WHERE term=$1 AND operation=$2', [
          b.term,
          b.operation,
        ]);
        if (saved) return { revision: rev, operationRevision: saved.revision, state: await snapshot(rev) };
        let state, label;
        const current = await snapshot(rev);
        if (b.action === 'save') {
          if (!revisionNumber(b.revision) || b.revision > rev) throw new Problem(409, 'Unknown base revision.');
          const base = await snapshot(b.revision);
          if (!base) throw new Problem(409, 'Unknown base revision.');
          // Validate and normalize the draft before merging, so a malformed draft is rejected
          // instead of being merged (duplicate IDs, a missing state).
          const edited = checked(b.state);
          state = edited;
          if (b.revision !== rev) {
            const merged = mergeState(base, edited, current);
            try {
              state = checked(merged);
            } catch (e) {
              // Both semesters are sound alone: the two changes do not go together (one class name added twice).
              throw new Problem(409, 'Another planner changed something that does not go together with your changes. Your draft is available to export. ' + (e as Error).message);
            }
          }
          label = 'Edited workspace';
        } else if (b.action === 'undo') {
          if (!revisionNumber(b.target, 2) || b.target > rev)
            throw new Problem(400, 'Choose a revision to undo.');
          const base = await snapshot(b.target);
          if (!base) throw new Problem(404, 'Revision unavailable.');
          state = checked(mergeState(base, await snapshot(b.target - 1), current));
          label = 'Undid revision ' + b.target;
        } else if (b.action === 'apply') {
          if (!uuid(b.job)) throw new Problem(400, 'Missing job ID.');
          const job = await one('SELECT * FROM defterdar.jobs WHERE term=$1 AND id=$2 FOR UPDATE', [
            b.term,
            b.job,
          ]);
          if (job?.status === 'applied' && job.kind === 'import' && job.result?.metrics?.changed === 0)
            return { revision: rev, state: current };
          if (!job || job.status !== 'ready') throw new Problem(409, 'This result is no longer available. Create it again.');
          if (job.kind === 'import' && job.result.metrics.changed === 0) {
            await client.query("UPDATE defterdar.jobs SET status='applied',applied_revision=$2 WHERE id=$1", [
              job.id,
              rev,
            ]);
            return { revision: rev, state: current };
          }
          state = checked(job.result.candidate);
          if (job.revision !== rev) {
            // The semester was edited while the run worked: keep both, unless they changed the same thing.
            try {
              state = checked(mergeState(await snapshot(job.revision), state, current));
            } catch (e) {
              if (!(e instanceof Problem)) throw e;
              throw new Problem(409, 'You changed some of the same classes while this result was being made. Create it again.');
            }
            // Two changes that are fine alone can clash together: a class moved here, and the result in its new place.
            if (job.kind !== 'import' && newConflicts) {
              // A run that relaxed rules is checked with the rules it ended with.
              const settings = job.result.provenance?.effectiveSettings ?? job.settings;
              const conflicts = await newConflicts({ kind: job.kind, state, current, settings }).catch((e) => {
                console.error('Could not check a merged result:', e);
                throw new Problem(503, 'The result could not be checked against your later changes. Try again.');
              });
              if (conflicts.length)
                throw new Problem(409, 'This result clashes with changes you made while it was being made. Create it again.');
            }
          }
          // The plan's answer to "Classes continue during the exams" comes with the plan, and goes with it on undo.
          // A run that relaxed its rules may have dropped that one: what counts is what it ended with.
          const during = (job.result.provenance?.effectiveSettings ?? job.settings)?.avoidTeaching, rules = (state.modelInputs?.rules || {}) as Record<string, unknown>;
          if (job.kind === 'exams' && typeof during === 'boolean' && during !== Boolean(rules.classesDuringExams)) {
            state.modelInputs ??= {};
            state.modelInputs.rules = { ...rules, classesDuringExams: during };
          }
          label = 'Applied ' + job.kind + ' run';
          await client.query("UPDATE defterdar.jobs SET status='applied',applied_revision=$2 WHERE id=$1", [
            job.id,
            rev + 1,
          ]);
        } else throw new Problem(400, 'Unknown workspace operation.');
        await client.query(
          'INSERT INTO defterdar.revisions(term,revision,operation,actor,label,state) VALUES($1,$2,$3,$4,$5,$6)',
          [b.term, rev + 1, b.operation, user.id, label, storedText(state)],
        );
        await client.query('UPDATE defterdar.terms SET revision=$2 WHERE id=$1', [b.term, rev + 1]);
        return { revision: rev + 1, operationRevision: rev + 1, state };
      });
      send(200, output);
    } catch (error) {
      if (!(error instanceof Problem))
        console.error('Planner request failed', error instanceof Error ? error.name : 'unknown');
      send(error instanceof Problem ? error.status : 500, {
        error: error instanceof Problem ? error.message : 'Workspace service unavailable.',
      });
    }
  };
}
