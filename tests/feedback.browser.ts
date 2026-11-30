import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../scripts/migrations';
import { site } from '../scripts/site';

test('independent desktop and phone sessions share, import and export persisted feedback', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const directory = await mkdtemp(path.join(tmpdir(),'defterdar-test-'));
  const db = new PGlite(directory);
  const server = site(db,'browser-tests');
  try {
    await migrate(db,sql=>db.exec(sql));
    await db.query(`INSERT INTO defterdar.feedback(request_id,kind,summary,details,rate_key)
      SELECT gen_random_uuid(),'improvement','Example ' || n,'Archived','fixture' FROM generate_series(1,101) n`);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const address=server.address();
    assert(address && typeof address!=='string');
    const url=`http://127.0.0.1:${address.port}/#feedback`;
    const pages=[];
    const errors:string[]=[];
    for(const width of [1440,390]){
      const context=await browser.newContext({viewport:{width,height:900}});
      const page=await context.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);
      const links=await page.locator('#sidebar nav a').evaluateAll(els=>els.map(el=>el.getAttribute('href')!));
      for(const hash of links){
        await page.locator(`#sidebar nav a[href="${hash}"]`).click();
        await page.waitForFunction(hash=>document.querySelector('#sidebar nav a.active')?.getAttribute('href')===hash,hash);
        assert(await page.locator('main h1').isVisible(),hash);
      }
      await page.locator('#sidebar nav a[href="#feedback"]').click();
      pages.push(page);
    }
    const [desktop, phone]=pages;
    await desktop.locator('[name="summary"]').fill('Offer a larger room');
    await desktop.locator('[name="details"]').fill('The exam needs more seats.');
    await desktop.locator('#feedback-form button[type="submit"]').click();
    await desktop.getByText('Feedback submitted.',{exact:true}).waitFor();
    await phone.reload();
    await phone.locator('#feedback-improvements').getByText('Offer a larger room').waitFor();
    await phone.locator('[name="kind"]').selectOption('bug');
    await phone.locator('[name="summary"]').fill('Check Friday closure');
    await phone.locator('[name="details"]').fill('Review the 12:40 block.');
    await phone.locator('#feedback-form button[type="submit"]').click();
    await phone.getByText('Feedback submitted.',{exact:true}).waitFor();
    await desktop.reload();
    await desktop.locator('#feedback-bugs').getByText('Check Friday closure').waitFor();

    const archive=[{kind:'bug',summary:'Old local report',details:'Saved before migration.',createdAt:'2026-11-01T00:00:00.000Z'}];
    await desktop.locator('#feedback-import summary').click();
    const choose=()=>desktop.locator('#feedback-import input').setInputFiles({
      name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive))
    });
    for(let attempt=0;attempt<2;attempt++){
      await choose();
      await desktop.locator('[data-import-preview]').getByText('bug · Old local report').waitFor();
      await desktop.locator('[data-publish]').click();
      await desktop.getByText('Shared 1 reports.',{exact:true}).waitFor();
    }
    let firstArchive:unknown;
    for(const page of pages){
      const pending=page.waitForEvent('download');
      await page.locator('#download-feedback').click();
      const download=await pending;
      const reports=JSON.parse(await readFile((await download.path())!,'utf8'));
      assert.equal(reports.length,104);
      assert.equal(reports.filter((r:{summary:string})=>r.summary==='Old local report').length,1);
      if(firstArchive)assert.deepEqual(reports,firstArchive);else firstArchive=reports;
    }

    await phone.route('**/api/feedback',route=>route.fulfill({status:503,body:'{}'}));
    await phone.locator('[name="summary"]').fill('Unsent draft');
    await phone.locator('[name="details"]').fill('Preserve until service returns.');
    await phone.locator('#feedback-form button[type="submit"]').click();
    await phone.getByText(/Your text is still in the form/).waitFor();
    await phone.reload();
    assert.equal(await phone.locator('[name="summary"]').inputValue(),'Unsent draft');
    await phone.unroute('**/api/feedback');
    await phone.locator('#feedback-form button[type="submit"]').click();
    await phone.getByText('Feedback submitted.',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    await db.close();
    const reopened=new PGlite(directory);
    try {
      assert.equal((await reopened.query<{n:number}>('SELECT count(*)::int AS n FROM defterdar.public_feedback')).rows[0].n,105);
    } finally { await reopened.close(); }
  } finally {
    await browser.close();
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
    if(!db.closed)await db.close();
    await rm(directory,{recursive:true,force:true});
  }
});
