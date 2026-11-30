import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from '../server/database';

// Call with a single dedicated connection. Local startup applies migrations before listening.
export async function migrate(db: Database, exec: (sql: string) => Promise<unknown>) {
  const directory = path.join(__dirname, '../db/migrations');
  const names = (await readdir(directory)).filter(name => /^\d+_.+\.sql$/.test(name)).sort();
  await exec('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(51290101)');
    await exec(`CREATE SCHEMA IF NOT EXISTS defterdar;
      CREATE TABLE IF NOT EXISTS defterdar.migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    for (const name of names) {
      const sql = await readFile(path.join(directory, name), 'utf8');
      const checksum = createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      const { rows } = await db.query('SELECT checksum FROM defterdar.migrations WHERE name=$1', [name]);
      if (rows.length) {
        if (rows[0].checksum !== checksum) throw new Error(`Applied migration has changed: ${name}`);
      } else {
        await exec(sql);
        await db.query('INSERT INTO defterdar.migrations(name, checksum) VALUES ($1,$2)', [name, checksum]);
      }
    }
    await exec('COMMIT');
  } catch (error) {
    await exec('ROLLBACK');
    throw error;
  }
}
