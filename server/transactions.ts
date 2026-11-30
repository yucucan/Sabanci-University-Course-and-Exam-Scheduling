import type { Database } from './database';
import type { Pool } from 'pg';
import type { PGlite } from '@electric-sql/pglite';

export async function transaction<T>(db: Database, work: (client: Database) => Promise<T>): Promise<T> {
  if ('transaction' in db) return (db as PGlite).transaction((client) => work(client));
  const client = await (db as Pool).connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
