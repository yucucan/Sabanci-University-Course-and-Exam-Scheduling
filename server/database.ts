import { Pool } from 'pg';

export interface Database {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

let pool: Pool | undefined;
export function postgres(): Pool {
  const address=process.env.LOCAL_POSTGRES_URL;
  if(!address||!['localhost','127.0.0.1','[::1]'].includes(new URL(address).hostname))throw new Error('Set LOCAL_POSTGRES_URL to a PostgreSQL server on this computer.');
  if (!pool) {
    pool = new Pool({ connectionString: address, max: 4,
      connectionTimeoutMillis: 5000, idleTimeoutMillis: 15000, allowExitOnIdle: true });
    pool.on('error', error => console.error('Idle database connection failed', error.name));
  }
  return pool;
}
