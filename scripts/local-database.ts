import { PGlite } from '@electric-sql/pglite';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { migrate } from './migrations';

export const dataDirectory = () => path.resolve(process.env.LOCAL_DB_DIR || '.feedback-data');

// The OS releases this exclusive SQLite transaction on exit, including abnormal termination.
// The scheduling data itself lives in PGlite. The small lock file contains no workspace data.
export async function openLocal(directory = dataDirectory(), image?: Blob) {
  await mkdir(directory, { recursive: true });
  directory = await realpath(directory);
  const lock = new DatabaseSync(directory + '.lock.sqlite');
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch {
    lock.close();
    throw Error(
      'Another process is using ' + directory + '. Stop the local server before opening this database again.',
    );
  }
  let db: PGlite | undefined;
  try {
    db = new PGlite(directory, image ? { loadDataDir: image } : {});
    await migrate(db, (sql) => db!.exec(sql));
    return {
      db,
      close: async () => {
        try {
          await db!.close();
        } finally {
          lock.close();
        }
      },
    };
  } catch (e) {
    try {
      await db?.close();
    } finally {
      lock.close();
    }
    throw e;
  }
}
