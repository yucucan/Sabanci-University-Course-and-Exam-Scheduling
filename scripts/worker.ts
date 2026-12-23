import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '../server/database';
import { checked } from '../server/workspace-state';

function interpreter() {
  const executable = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  const installed = path.resolve('.venv', executable);
  return (
    process.env.PYTHON_BIN ||
    (existsSync(installed) ? installed : process.platform === 'win32' ? 'python' : 'python3')
  );
}
const ERROR_MARK = 'DEFTERDAR-ERROR: ';
export const calculate = (input: unknown, signal: AbortSignal) => python('prototype/run_job.py', input, signal);
/** The rules a result breaks once it is merged with later edits, without those broken before. */
export const newConflicts = async (input: unknown): Promise<string[]> =>
  (await python('prototype/check_merge.py', input, AbortSignal.timeout(60_000))).conflicts;

type SolverStatus = Record<string, any>;
let checking: Promise<SolverStatus> | null = null;
let known: { status: SolverStatus; until: number } | null = null;
/** Whether the timetable maker (Gurobi) can run here: { ready, reason }. The check starts a process that
 *  takes a licence, so callers share one check, and its answer is kept for a while. */
export function solverStatus(fresh = false): Promise<SolverStatus> {
  if (checking) return checking;
  if (!fresh && known && Date.now() < known.until) return Promise.resolve(known.status);
  checking = python('prototype/solver_status.py', null, AbortSignal.timeout(60_000))
    .catch((): SolverStatus => ({ ready: false, reason: 'missing' }))
    .then((status) => {
      known = { status, until: Date.now() + (status.ready ? 600_000 : 60_000) };
      return status;
    })
    .finally(() => { checking = null; });
  return checking;
}
function python(script: string, input: unknown, signal: AbortSignal): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { PYTHONUTF8: '1' };
    for (const k of [
      'PATH',
      'Path',
      'SystemRoot',
      'TEMP',
      'TMP',
      'TMPDIR',
      'LANG',
      'LD_LIBRARY_PATH',
      // Team model engine: Gurobi licence lookup (gurobi.lic is searched in the home folder) and options
      'HOME',
      'USERPROFILE',
      'GUROBI_HOME',
      'GRB_LICENSE_FILE',
      'GRB_WLSACCESSID',
      'GRB_WLSSECRET',
      'GRB_LICENSEID',
      'TEAM_MODEL_ROOM_CLASSES',
    ])
      if (process.env[k]) env[k] = process.env[k];
    const proc = spawn(interpreter(), [script], { signal, windowsHide: true, env });
    const output: Buffer[] = [];
    let size = 0,
      detail = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 16_000_000) proc.kill();
      else output.push(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      detail = (detail + chunk.toString()).slice(-4000);
    });
    proc.on('error', (error) =>
      reject(
        signal.aborted
          ? Error('The run took longer than its limit and was stopped. Try again with a longer time.')
          : Error("The solver could not be started. Python and the site's own programs have to be set up on the server (npm run setup:local)."),
      ),
    );
    proc.on('close', (code) => {
      if (code !== 0) {
        // Solvers may print banners on stderr; the worker marks its own error line.
        const marked = detail.lastIndexOf(ERROR_MARK);
        const message = marked >= 0 ? detail.slice(marked + ERROR_MARK.length) : detail;
        return reject(Error(message.trim().slice(-1500) || 'The solver stopped before it had a result. Try again.'));
      }
      try {
        resolve(JSON.parse(Buffer.concat(output).toString()));
      } catch {
        reject(Error('The result of the solver did not arrive whole. Try again.'));
      }
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(JSON.stringify(input));
  });
}

export async function runNext(db: Database, stop?: AbortSignal) {
  const lease = randomUUID();
  await db.query(
    "UPDATE defterdar.jobs SET status='failed',error='The run stopped three times without a result. Try again.',lease=NULL,upload=NULL WHERE status='running' AND deadline<now() AND attempts>=3",
  );
  const claim = await db.query(
    `WITH next AS (SELECT id FROM defterdar.jobs WHERE status='queued' OR
    (status='running' AND deadline<now() AND attempts<3) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE defterdar.jobs j SET status='running',lease=$1,deadline=now()+interval '60 seconds', attempts=attempts+1
    FROM next WHERE j.id=next.id RETURNING j.id,j.term,j.revision,j.kind,j.settings,j.upload`,
    [lease],
  );
  const job = claim.rows[0];
  if (!job) return false;
  const args = [job.id, lease],
    controller = new AbortController();
  // The Python worker stops itself at the run's budget; allow room for loading,
  // checking and reporting (the team model may run for up to 900 seconds).
  const budget = Number((job.settings as { seconds?: unknown } | null)?.seconds) || 30;
  const timeout = setTimeout(() => controller.abort(), (Math.min(900, budget) + 180) * 1000);
  // Shutting down (Ctrl+C) stops the solver at once; the job is handed back for the next start.
  const shutdown = () => controller.abort();
  stop?.addEventListener('abort', shutdown, { once: true });
  if (stop?.aborted) shutdown(); // it arrived while the job was being claimed
  // The lease lasts 60 seconds and is renewed every 10: a few failed renewals in a row (a busy or
  // briefly unreachable database) are tolerated; a lost lease (another worker) stops at once.
  let missedBeats = 0;
  const heartbeat = setInterval(async () => {
    try {
      const q = await db.query(
        "UPDATE defterdar.jobs SET deadline=now()+interval '60 seconds' WHERE id=$1 AND lease=$2 AND status='running' RETURNING id",
        args,
      );
      missedBeats = 0;
      if (!q.rows.length) controller.abort();
    } catch {
      if (++missedBeats >= 3) controller.abort();
    }
  }, 10_000);
  try {
    controller.signal.throwIfAborted();
    const revision = await db.query('SELECT state FROM defterdar.revisions WHERE term=$1 AND revision=$2', [
      job.term,
      job.revision,
    ]);
    const result = await calculate({ ...job, state: revision.rows[0].state }, controller.signal);
    result.candidate = checked(result.candidate);
    const error = result.violations?.length
      ? 'Review detected ' + result.violations.length + ' hard violations.'
      : null;
    await db.query(
      "UPDATE defterdar.jobs SET result=$3,lease=NULL,upload=NULL,status=$4,error=$5 WHERE id=$1 AND lease=$2 AND status='running'",
      [...args, JSON.stringify(result), error ? 'failed' : 'ready', error],
    );
  } catch (err) {
    if (stop?.aborted)
      // Not the job's fault: queue it again (without counting this attempt) for the next start.
      await db
        .query(
          "UPDATE defterdar.jobs SET status='queued',lease=NULL,deadline=NULL,attempts=greatest(attempts-1,0) WHERE id=$1 AND lease=$2 AND status='running'",
          args,
        )
        .catch(() => {});
    else
      await db.query(
        "UPDATE defterdar.jobs SET status='failed',error=$3,lease=NULL,upload=NULL WHERE id=$1 AND lease=$2 AND status='running'",
        [...args, err instanceof Error ? err.message.slice(0, 1500) : 'The solver stopped before it had a result. Try again.'],
      );
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeout);
    stop?.removeEventListener('abort', shutdown);
  }
  return true;
}
export async function workLoop(db: Database, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      if (await runNext(db, signal)) continue;
    } catch (err) {
      console.error('Worker polling failed', err instanceof Error ? err.name : 'unknown');
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, 1200);
      function done() {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done, { once: true });
    });
  }
}
