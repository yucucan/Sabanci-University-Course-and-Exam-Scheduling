import { openLocal } from './local-database';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { operatorFile } from './local-code';

import { postgres, type Database } from '../server/database';
import { getLocalPlanner } from '../server/planner-auth';
import { transaction } from '../server/transactions';
import { checked } from '../server/workspace-state';
import { migrate } from './migrations';
import { site } from './site';
import { workLoop } from './worker';

async function seedDefaultDatabaseSemester(db: Database) {
  try {
    // Only the first start gets the example: a planner who deleted every semester meant it.
    const countRes = await db.query('SELECT (SELECT count(*) FROM defterdar.terms)+(SELECT count(*) FROM defterdar.planners) AS n');
    if (Number((countRes.rows[0] as { n?: number } | undefined)?.n ?? 0) > 0) return;
    const candidates = [
      [path.resolve('local-imports/semester-874cb788d0b0.json'), 'Fall 2026'],
      [path.resolve('local-imports/past-semesters/defterdar/semester-202601.json'), 'Fall 2026'],
    ] as const;
    for (const [filePath, semesterName] of candidates) {
      try {
        const raw = JSON.parse(await readFile(filePath, 'utf8'));
        const state = checked(raw);
        const seeded = await transaction(db, async (client) => {
          await client.query('SELECT pg_advisory_xact_lock(51290102)');
          const existing = await client.query('SELECT count(*)::int AS n FROM defterdar.terms');
          if (Number((existing.rows[0] as { n?: number } | undefined)?.n ?? 0) > 0) return false;
          const planner = await getLocalPlanner(client);
          const termId = randomUUID();
          await client.query('INSERT INTO defterdar.terms(id,name) VALUES($1,$2)', [termId, semesterName]);
          await client.query("INSERT INTO defterdar.members VALUES($1,$2,'owner')", [termId, planner.id]);
          await client.query(
            "INSERT INTO defterdar.revisions(term,revision,operation,actor,label,state) VALUES($1,1,$2,$3,'Initial database workspace',$4)",
            [termId, randomUUID(), planner.id, JSON.stringify(state)],
          );
          return true;
        });
        if (seeded) console.log(`Added the starting semester: ${semesterName}`);
        return;
      } catch {}
    }
  } catch {}
}

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  const signInSetting = process.env.PLANNER_REQUIRE_SIGN_IN ?? '0';
  if (!['0', '1'].includes(signInSetting)) throw Error('PLANNER_REQUIRE_SIGN_IN must be 0 or 1.');
  const cloudMode = Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_ENVIRONMENT_NAME ||
      process.env.RAILWAY_PUBLIC_DOMAIN ||
      process.env.APP_PASSWORD ||
      process.env.ALLOWED_HOST ||
      process.env.DATABASE_URL,
  );
  if (cloudMode) {
    if (!process.env.APP_PASSWORD) {
      console.warn('APP_PASSWORD is not set; cloud requests will return 503 until configured.');
    }
    if (!process.env.SECRET_KEY) {
      console.warn('SECRET_KEY is not set; using an ephemeral random secret (login sessions reset on restart).');
    }
    if (!process.env.DATABASE_URL && !process.env.LOCAL_DB_DIR) {
      console.warn('Neither DATABASE_URL nor LOCAL_DB_DIR is set; data will not persist across container redeploys.');
    }
  }
  const embedded = process.env.DATABASE_URL || process.env.LOCAL_POSTGRES_URL ? undefined : await openLocal();
  const db = embedded?.db ?? postgres();
  if (!embedded) {
    const client = await postgres().connect();
    try {
      await migrate(client, (sql) => client.query(sql));
    } finally {
      client.release();
    }
  }
  if (signInSetting !== '1') await seedDefaultDatabaseSemester(db);
  const secret =
    process.env.FEEDBACK_RATE_SECRET ||
    process.env.SECRET_KEY ||
    (cloudMode ? randomBytes(32).toString('hex') : 'local-loopback');
  const operatorKey = randomBytes(32).toString('hex');
  const server = site(
    db,
    secret,
    (email, code) => console.log('Local sign-in code for ' + email + ' — ' + code),
    operatorKey,
    signInSetting === '1',
    {
      allowRemoteHost: cloudMode,
      allowedHost: process.env.ALLOWED_HOST,
      appPassword: process.env.APP_PASSWORD,
      appSecret: process.env.SECRET_KEY || undefined,
      cookieSecure: process.env.SESSION_COOKIE_SECURE !== '0',
      requireAppPassword: cloudMode,
      // Railway's edge adds the visitor's address to the request; so must any other proxy named here.
      trustProxy: Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PUBLIC_DOMAIN) || process.env.TRUST_PROXY === '1',
    },
  );
  const workerStop = new AbortController();
  let worker: Promise<void> | undefined;
  const host = process.env.HOST || (cloudMode ? '0.0.0.0' : '127.0.0.1');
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
    console.log(`Defterdar is available at http://${host}:${port}`);
  });
  const stop = () => {
    workerStop.abort();
    // Idle keep-alive connections would otherwise hold close() open.
    server.closeIdleConnections();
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
