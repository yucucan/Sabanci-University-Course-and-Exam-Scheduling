import { postgres, type Database } from '../server/database';
import { openLocal } from './local-database';
import { migrate } from './migrations';

async function main() {
  const embedded = process.env.DATABASE_URL || process.env.LOCAL_POSTGRES_URL ? undefined : await openLocal();
  const client = embedded ? undefined : await postgres().connect();
  const db: Database = embedded?.db ?? client!;
  try {
    if (client) await migrate(client, (sql) => client.query(sql));
    const [command, id, action] = process.argv.slice(2);
    if (command === 'migrate') console.log('Local database migrations are up to date.');
    else if (command === 'moderate' && /^\d+$/.test(id) && ['hide', 'restore'].includes(action)) {
      const result = await db.query('UPDATE defterdar.feedback SET hidden=$1 WHERE id=$2 RETURNING id', [
        action === 'hide',
        id,
      ]);
      if (!result.rows.length) throw Error('Unknown feedback ID.');
      console.log('Updated report', id);
    } else throw Error('Use migrate or moderate <report-id> <hide|restore>.');
  } finally {
    if (embedded) await embedded.close();
    else {
      client!.release();
      await postgres().end();
    }
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
