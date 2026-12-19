import { Pool } from 'pg';

export interface Database {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

let pool: Pool | undefined;
// node-postgres also reads host/hostaddr from the query string (?host=...), which would override
// the host part of the URL: check the host that will really be used.
function isLocalAddress(address: string) {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) return false;
  if (url.searchParams.has('hostaddr')) return false;
  const host = url.searchParams.get('host') ?? url.hostname;
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host) || (url.searchParams.has('host') && host.startsWith('/'));
}
export function postgres(): Pool {
  const remoteUrl = process.env.DATABASE_URL;
  const localUrl = process.env.LOCAL_POSTGRES_URL;
  const address = remoteUrl || localUrl;
  if (!address || (!remoteUrl && !isLocalAddress(address))) {
    throw new Error('Set LOCAL_POSTGRES_URL to a PostgreSQL server on this computer.');
  }
  if (!pool) {
    pool = new Pool({
      connectionString: address,
      max: 4,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 15000,
      allowExitOnIdle: true,
    });
    pool.on('error', (error) => console.error('Idle database connection failed', error.name));
  }
  return pool;
}
