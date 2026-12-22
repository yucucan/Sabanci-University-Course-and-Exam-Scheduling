import { mkdir, readFile, writeFile, link, unlink, access, copyFile, rm, constants } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openLocal, dataDirectory } from './local-database';

export async function backup(directory: string, output: string) {
  await access(path.join(directory, 'PG_VERSION'));
  const from = await openLocal(directory);
  try {
    const destination = path.resolve(output);
    const relative = path.relative(path.resolve(directory), destination);
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
      throw Error('Put the backup outside the active data folder.');
    await mkdir(path.dirname(destination), { recursive: true });
    const bytes = await (await from.db.dumpDataDir('gzip')).arrayBuffer();
    const temporary = destination + '.' + randomUUID() + '.partial';
    await writeFile(temporary, Buffer.from(bytes), { flag: 'wx', mode: 0o600 });
    try {
      try {
        await link(temporary, destination);
      } catch (error) {
        // FAT32/exFAT drives and some network shares have no hard links: copy, still never overwriting.
        const code = (error as NodeJS.ErrnoException).code;
        if (!['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EACCES', 'EOPNOTSUPP'].includes(code || '')) throw error;
        await copyFile(temporary, destination, constants.COPYFILE_EXCL);
      }
    } finally {
      await unlink(temporary);
    }
    return destination;
  } finally {
    await from.close();
  }
}
export async function restore(input: string, directory: string) {
  const blob = new Blob([await readFile(input)]);
  // Reserve a new directory atomically. A previous installation can never be overwritten.
  await mkdir(directory, { recursive: false });
  let restored;
  try {
    restored = await openLocal(directory, blob);
  } catch (error) {
    // Remove the half-written folder this call created, so that the restore can be retried.
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  try {
    await restored.db.exec(`BEGIN;
      DELETE FROM defterdar.sessions;
      DELETE FROM defterdar.login_codes;
      DELETE FROM defterdar.invitations;
      UPDATE defterdar.jobs SET status='queued',lease=NULL,deadline=NULL WHERE status='running';
      COMMIT;`);
    const counts = await restored.db.query(
      'SELECT (SELECT count(*) FROM defterdar.terms) AS semesters,(SELECT count(*) FROM defterdar.feedback) AS reports',
    );
    return counts.rows[0];
  } finally {
    await restored.close();
  }
}
async function main() {
  const [command, filename, target] = process.argv.slice(2);
  if (process.env.DATABASE_URL || process.env.LOCAL_POSTGRES_URL) throw Error('Use pg_dump and pg_restore for standalone PostgreSQL.');
  if (command === 'backup') {
    const dest =
      filename || path.join('local-backups', new Date().toISOString().replace(/[:.]/g, '-') + '.tar.gz');
    console.log('Saved database backup to', await backup(dataDirectory(), dest));
  } else if (command === 'restore' && filename && target) {
    console.log('Restored into', path.resolve(target), await restore(filename, target));
  } else throw Error('Use npm run db:backup or npm run db:restore -- <backup.tar.gz> <new-directory>.');
}
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
