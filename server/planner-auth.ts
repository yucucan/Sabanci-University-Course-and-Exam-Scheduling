import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Database } from './database';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { transaction } from './transactions';

export class Problem extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export const token = () => randomBytes(32).toString('hex');
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export const sessionKey = (req: IncomingMessage) =>
  digest(/(?:^|;\s*)planner_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1] || '');
type Delivery = (email: string, code: string) => void;
// This label cannot be registered through the email sign-in flow.
export async function getLocalPlanner(db: Database) {
  const { rows } = await db.query(
    'INSERT INTO defterdar.planners(email) VALUES($1) ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id,email',
    ['Local planner'],
  );
  return { id: rows[0].id as string, email: rows[0].email as string, local: true };
}
export async function authenticate(db: Database, req: IncomingMessage) {
  const { rows } = await db.query(
    'SELECT p.id,p.email FROM defterdar.sessions s JOIN defterdar.planners p ON p.id=s.planner WHERE s.digest=$1 AND s.expires>now()',
    [sessionKey(req)],
  );
  return rows[0] as { id: string; email: string } | undefined;
}
export async function signIn(
  db: Database,
  res: ServerResponse,
  email: string,
  code: string | undefined,
  deliver?: Delivery,
) {
  email = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^\S+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new Problem(400, 'Enter a valid email.');
  if (code !== undefined && !/^\d{6,10}$/.test(code))
    throw new Problem(400, 'Enter the code from your message.');
  if (!deliver) throw new Problem(503, 'Start the local application to sign in.');
  if (!code) {
    const value = String(randomInt(100000, 1000000));
    const hash = digest(email + ':' + value);
    await db.query(
      "INSERT INTO defterdar.login_codes(email,digest,expires) VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,expires=excluded.expires,attempts=0",
      [email, hash],
    );
    deliver(email, value);
    return { sent: true };
  }
  const verified = await transaction(db, async (client) => {
    const { rows } = await client.query(
      'UPDATE defterdar.login_codes SET attempts=attempts+1 WHERE email=$1 AND expires>now() AND attempts<5 RETURNING digest',
      [email],
    );
    if (
      !rows.length ||
      !timingSafeEqual(Buffer.from(String(rows[0].digest)), Buffer.from(digest(email + ':' + code)))
    )
      return false;
    await client.query('DELETE FROM defterdar.login_codes WHERE email=$1', [email]);
    return true;
  });
  if (!verified) throw new Problem(401, 'Invalid or expired sign-in code.');
  const cookie = token();
  const { rows } = await db.query(
    `WITH person AS (INSERT INTO defterdar.planners(email) VALUES($1)
    ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id,email),
    session AS (INSERT INTO defterdar.sessions SELECT $2,id,now()+interval '8 hours' FROM person)
    SELECT * FROM person`,
    [email, digest(cookie)],
  );
  res.setHeader(
    'set-cookie',
    'planner_session=' + cookie + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800',
  );
  return { user: rows[0] };
}
