import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openBusyTerm } from './helpers/scenes';
import { withSite } from './helpers/site';

// The sheets are drawn a few at a time; printing at once must still give all of them, on white paper.
test('printing at once gives every week, light in a dark theme', async () => {
  await withSite(async (site) => {
    const { page, url } = site;
    await openBusyTerm(site);
    await page.goto(url + '/#print/person');
    const said = Number((await page.getByText(/^\d+ pages/).innerText()).match(/\d+/)![0]);
    assert.ok(said > 200, String(said));
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    // One page for each person at least; a busy week may go on to a second.
    const pages = pdf.match(/\/Type\s*\/Page\b/g)!.length;
    assert.ok(pages >= said, `${pages} of ${said} pages`);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    assert.equal(await page.locator('.sheet').count(), said);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'lacivert');
    assert.deepEqual(site.errors, []);
  }, { worker: false, theme: 'lacivert' });
});
