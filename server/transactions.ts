import type { Database } from './database';
import type { Pool } from 'pg';
import type { PGlite } from '@electric-sql/pglite';

export async function transaction<T>(db: Database, work: (client: Database) => Promise<T>): Promise<T> {
  if ('transaction' in db) return (db as PGlite).transaction((client) => work(client));
  const client = await (db as Pool).connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection itself failed: report the original error and drop this connection.
      broken = true;
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
