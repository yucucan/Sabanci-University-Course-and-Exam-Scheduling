import { openLocal } from './local-database';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { operatorFile } from './local-code';

import { postgres } from '../server/database';
import { migrate } from './migrations';
import { site } from './site';
import { workLoop } from './worker';

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  const signInSetting = process.env.PLANNER_REQUIRE_SIGN_IN ?? '0';
  if (!['0', '1'].includes(signInSetting)) throw Error('PLANNER_REQUIRE_SIGN_IN must be 0 or 1.');
  const embedded = process.env.LOCAL_POSTGRES_URL ? undefined : await openLocal();
  const db = embedded?.db ?? postgres();
  if (!embedded) {
    const client = await postgres().connect();
    try {
      await migrate(client, (sql) => client.query(sql));
    } finally {
      client.release();
    }
  }
  const secret = process.env.FEEDBACK_RATE_SECRET || 'local-loopback';
  const operatorKey = randomBytes(32).toString('hex');
  const server = site(
    db,
    secret,
    (email, code) => console.log('Local sign-in code for ' + email + ' — ' + code),
    operatorKey,
    signInSetting === '1',
  );
  const workerStop = new AbortController();
  let worker: Promise<void> | undefined;
  const host = '127.0.0.1';
  server.once('error', async (error) => {
    console.error('Could not start local server:', error.message);
    workerStop.abort();
    await worker;
    if (embedded) await embedded.close();
    else await postgres().end();
    process.exitCode = 1;
  });
  server.listen(port, host, async () => {
    const file = operatorFile(port);
    try {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, operatorKey, { mode: 0o600 });
    } catch {
      console.warn('Use this terminal for sign-in codes. The separate terminal helper is unavailable.');
    }
    worker = workLoop(db, workerStop.signal);
    console.log(`Defterdar is available at http://${host}:${port}/#semesters`);
  });
  const stop = () => {
    workerStop.abort();
    server.close(async () => {
      await worker;
      if (embedded) await embedded.close();
      else await postgres().end();
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
