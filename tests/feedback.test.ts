import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import type { Database } from '../server/database';
import { migrate } from '../scripts/migrations';
import { site } from '../scripts/site';

test('shared feedback, retry, public archive, moderation and throttling', async () => {
  const external = process.env.TEST_DATABASE_URL ? new Pool({connectionString:process.env.TEST_DATABASE_URL}) : undefined;
  const embedded = external ? undefined : new PGlite();
  const db: Database = external ?? embedded!;
  const server = site(db, 'test secret');
  try {
    if (external) {
      const client = await external.connect();
      try {
        const {rows} = await client.query("SELECT to_regnamespace('defterdar') AS existing");
        assert.equal(rows[0].existing,null,'Use a fresh, dedicated test database.');
        for(let attempt=0;attempt<2;attempt++)await migrate(client,sql=>client.query(sql));
      } finally { client.release(); }
    } else {
      for(let attempt=0;attempt<2;attempt++)await migrate(embedded!,sql=>embedded!.exec(sql));
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/feedback`;
    const report = { kind:'bug', summary:'  Test report  ', details:'Exact steps' };
    const post = (entry: unknown, key = randomUUID()) => fetch(endpoint, {
      method:'POST', headers:{'content-type':'application/json','idempotency-key':key}, body:JSON.stringify(entry)
    });
    const key = randomUUID();
    const results = await Promise.all([post(report,key),post(report,key)]);
    assert.deepEqual(results.map(r=>r.status).sort(), [200,201]);
    const [a,b] = await Promise.all(results.map(r=>r.json()));
    assert.equal(a.id,b.id);
    assert.equal((await post({...report, details:'changed'},key)).status,409);
    for(const invalid of [null, [], {...report,kind:'invalid'}, {...report,summary:'  '},
      {...report,details:'x'.repeat(2001)}, {...report,originalDate:'2024-02-31T00:00:00.000Z'}])
      assert.equal((await post(invalid)).status,400);
    assert.equal((await fetch(endpoint,{method:'POST',body:'text'})).status,415);
    assert.equal((await fetch(endpoint,{method:'DELETE'})).status,405);
    const recent = await (await fetch(endpoint)).json();
    assert.equal(recent.entries[0].summary,'Test report');
    assert.deepEqual(Object.keys(recent.entries[0]).sort(), ['createdAt','details','id','kind','summary']);

    // Generate a larger archive independently of the public throttle.
    await db.query(`INSERT INTO defterdar.feedback(request_id,kind,summary,details,rate_key)
      SELECT gen_random_uuid(), 'improvement', 'Suggestion ' || n, 'Details', 'fixture' FROM generate_series(1,205) n`);
    const first = await (await fetch(endpoint+'?all=1')).json();
    assert.equal(first.complete,false);
    assert.equal(first.entries.length,100);
    const newEntry = await (await post({...report, summary:'after export started'})).json();
    const archive = [...first.entries];
    let cursor = first.nextBefore;
    while(cursor){
      const page = await (await fetch(endpoint+'?all=1&before='+cursor)).json();
      archive.push(...page.entries); cursor=page.nextBefore;
      assert.equal(page.complete,!cursor);
    }
    assert.equal(archive.length,206);
    assert.equal(new Set(archive.map(row=>row.id)).size,206);
    assert(!archive.some(row=>row.id===newEntry.id));
    assert.equal((await (await fetch(endpoint)).json()).entries.length,50);
    assert.equal((await fetch(endpoint+'?all=1&before=invalid')).status,400);
    await db.query('UPDATE defterdar.feedback SET hidden=true WHERE id=$1',[newEntry.id]);
    assert(!(await (await fetch(endpoint)).json()).entries.some((r: {id:string})=>r.id===newEntry.id));
    for(let n=2;n<30;n++)assert.equal((await post(report)).status,201);
    const limited=await post(report);
    assert.equal(limited.status,429);
    assert.equal(limited.headers.get('retry-after'),'600');
    assert.equal((await post(report,key)).status,200);
  } finally {
    if(server.listening)await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    if (external) await external.end(); else await embedded!.close();
  }
});
