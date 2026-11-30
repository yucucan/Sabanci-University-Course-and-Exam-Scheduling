import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openLocal } from '../scripts/local-database';
import { backup, restore } from '../scripts/backup';

test('local database lock, restart, backup, and recovery to a new folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'defterdar-recovery-'));
  const src = path.join(root, 'database'),
    dest = path.join(root, 'restored'),
    file = path.join(root, 'backup.tar.gz');
  try {
    const original = await openLocal(src);
    try {
      await original.db.query("INSERT INTO defterdar.terms(id,name) VALUES(gen_random_uuid(),'Fall')");
      await original.db.query(
        "SELECT * FROM defterdar.submit_feedback(gen_random_uuid(),'bug','Review room','Missing seats',NULL,'fixture')",
      );
      await original.db.exec(`INSERT INTO defterdar.planners(email) VALUES('fixture@example.test');
        INSERT INTO defterdar.members SELECT t.id,p.id,'owner' FROM defterdar.terms t CROSS JOIN defterdar.planners p;
        INSERT INTO defterdar.revisions(term,revision,operation,actor,label,state) SELECT term,1,gen_random_uuid(),planner,'Created semester','{"courses":[]}' FROM defterdar.members;
        INSERT INTO defterdar.jobs(id,term,revision,actor,kind,settings,status,lease) SELECT gen_random_uuid(),term,1,planner,'courses','{}','running',gen_random_uuid() FROM defterdar.members;
        INSERT INTO defterdar.sessions SELECT 'fixture',planner,now()+interval '1 hour' FROM defterdar.members;`);
      await assert.rejects(openLocal(src), /Another process/);
    } finally {
      await original.close();
    }
    const restarted = await openLocal(src);
    assert.equal(
      (await restarted.db.query<{ name: string }>('SELECT name FROM defterdar.terms')).rows[0].name,
      'Fall',
    );
    await restarted.close();
    await backup(src, file);
    await assert.rejects(backup(src, file), /EEXIST/);
    assert.deepEqual(await restore(file, dest), { semesters: 1, reports: 1 });
    await assert.rejects(restore(file, src), /EEXIST/);
    const recovered = await openLocal(dest);
    try {
      assert.equal(
        (await recovered.db.query<{ summary: string }>('SELECT summary FROM defterdar.public_feedback'))
          .rows[0].summary,
        'Review room',
      );
      const details = await recovered.db
        .query(`SELECT m.role,j.status,r.state,(SELECT count(*) FROM defterdar.sessions) AS active
        FROM defterdar.members m JOIN defterdar.revisions r USING(term) JOIN defterdar.jobs j USING(term,revision)`);
      assert.deepEqual(details.rows[0], {
        role: 'owner',
        status: 'queued',
        state: { courses: [] },
        active: 0,
      });
      await recovered.db.query("UPDATE defterdar.terms SET name='Copy'");
    } finally {
      await recovered.close();
    }
    const untouched = await openLocal(src);
    try {
      assert.equal(
        (await untouched.db.query<{ name: string }>('SELECT name FROM defterdar.terms')).rows[0].name,
        'Fall',
      );
    } finally {
      await untouched.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
