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
export function calculate(input: unknown, signal: AbortSignal): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { PYTHONUTF8: '1' };
    for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LD_LIBRARY_PATH'])
      if (process.env[k]) env[k] = process.env[k];
    const proc = spawn(interpreter(), ['prototype/run_job.py'], { signal, windowsHide: true, env });
    const output: Buffer[] = [];
    let size = 0,
      detail = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 16_000_000) proc.kill();
      else output.push(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      detail = (detail + chunk.toString()).slice(-1500);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) return reject(Error(detail.trim() || 'Worker stopped before producing a preview.'));
      try {
        resolve(JSON.parse(Buffer.concat(output).toString()));
      } catch {
        reject(Error('Worker returned an incomplete preview.'));
      }
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(JSON.stringify(input));
  });
}

export async function runNext(db: Database) {
  const lease = randomUUID();
  await db.query(
    "UPDATE defterdar.jobs SET status='failed',error='Worker retry limit reached',lease=NULL,upload=NULL WHERE status='running' AND deadline<now() AND attempts>=3",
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
  const timeout = setTimeout(() => controller.abort(), 180_000);
  const heartbeat = setInterval(async () => {
    try {
      const q = await db.query(
        "UPDATE defterdar.jobs SET deadline=now()+interval '60 seconds' WHERE id=$1 AND lease=$2 AND status='running' RETURNING id",
        args,
      );
      if (!q.rows.length) controller.abort();
    } catch {
      controller.abort();
    }
  }, 10_000);
  try {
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
    await db.query(
      "UPDATE defterdar.jobs SET status='failed',error=$3,lease=NULL,upload=NULL WHERE id=$1 AND lease=$2 AND status='running'",
      [...args, err instanceof Error ? err.message.slice(0, 1500) : 'Worker failed'],
    );
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeout);
  }
  return true;
}
export async function workLoop(db: Database, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      if (await runNext(db)) continue;
    } catch (err) {
      console.error('Worker polling failed', err instanceof Error ? err.name : 'unknown');
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
}
